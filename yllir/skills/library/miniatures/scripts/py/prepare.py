#!/usr/bin/env python3
"""Prepare a raw miniature mesh for printing (research R8, R9, R10).

Steps: load, orient to Z-up, scale to the printed height and stand it on
Z=0, remove stray shells, close small holes, fix face orientation,
decimate to a triangle budget, cut the feet flat, merge a round base and
write a binary STL plus a provenance file (prepare.json).

Usage: python prepare.py --raw <file> --out-dir <job folder> --up-axis z|y
       --height-mm <float> --base-mm <float> --base-thickness-mm <float>
       --budget-triangles <int> [--front-axis=+x|-x|+y|-y]
       (use the = form for -x and -y, or argparse reads them as options)
"""

import argparse
import json
import os
import sys
import time

try:
    import manifold3d
    import numpy as np
    import trimesh
except ImportError as error:
    # Nothing else is printed before this, so the Node side gets the reason instead of a traceback.
    print("result: failed")
    print("error: missing-package")
    print(f"message: {' '.join(str(error).split())}")
    sys.exit(1)

FEET_CUT_MM = 0.5
BASE_OVERLAP_MM = 0.4
BASE_SECTIONS = 128
MAX_HOLE_EDGES = 64
FRAGMENT_VOLUME_RATIO = 0.005
FRAGMENT_EXTENT_MM = 2.0
DECIMATION_RESERVE = 2000
ROUND_DIGITS = 2
RAY_DIRECTIONS = np.array(
    [
        (1.0, 0.3713, 0.1897),
        (-0.2311, 1.0, 0.4127),
        (0.3301, -0.1773, 1.0),
    ]
)
RAY_DIRECTIONS = RAY_DIRECTIONS / np.linalg.norm(RAY_DIRECTIONS, axis=1, keepdims=True)
# Turn about Z (degrees) that brings each front axis to -Y, where the preview camera stands.
FRONT_TURN_DEG = {"+x": -90.0, "-x": 90.0, "+y": 180.0, "-y": 0.0}


class PrepareError(Exception):
    """A failure with a short machine-readable code."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def one_line(text):
    """Collapse a message to a single line."""
    return " ".join(str(text).split())


def load_mesh(raw_path):
    """Load the raw file as one welded triangle mesh."""
    try:
        loaded = trimesh.load(raw_path, force="mesh", process=True)
    except Exception as error:  # trimesh raises several types for bad files
        raise PrepareError("unreadable-mesh", f"cannot read the file: {one_line(error)}") from error
    if not isinstance(loaded, trimesh.Trimesh) or len(loaded.faces) == 0:
        raise PrepareError("empty-mesh", "the file contains no triangles")
    loaded.merge_vertices()
    return loaded


def orient(mesh, up_axis):
    """Turn a Y-up model into Z-up; a Z-up model is left as it is."""
    if up_axis == "y":
        mesh.apply_transform(trimesh.transformations.rotation_matrix(np.pi / 2, [1, 0, 0]))


def face_front(mesh, front_axis):
    """Turn about Z so the model's front axis points to -Y (the front camera side)."""
    turn = FRONT_TURN_DEG[front_axis]
    if turn:
        mesh.apply_transform(trimesh.transformations.rotation_matrix(np.radians(turn), [0, 0, 1]))


def centre_and_stand(mesh):
    """Centre the XY bounding box on 0 and put the lowest point on Z=0."""
    low, high = mesh.bounds
    mesh.apply_translation([-(low[0] + high[0]) / 2, -(low[1] + high[1]) / 2, -low[2]])


def scale_and_place(mesh, height_mm):
    """Scale so the Z extent equals height_mm, then centre and stand. Returns the factor."""
    extent_z = mesh.extents[2]
    if extent_z <= 0:
        raise PrepareError("flat-mesh", "the model has no height")
    factor = height_mm / extent_z
    mesh.apply_scale(factor)
    centre_and_stand(mesh)
    return float(factor)


def connected_face_labels(mesh):
    """Label each triangle with its component (triangles sharing an edge are connected)."""
    parent = list(range(len(mesh.faces)))

    def find(index):
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    for first, second in mesh.face_adjacency.tolist():
        root_a, root_b = find(first), find(second)
        if root_a != root_b:
            parent[root_a] = root_b
    return np.array([find(index) for index in range(len(parent))])


def split_shells(mesh):
    """Split a mesh into its connected shells, each with its own vertices."""
    labels = connected_face_labels(mesh)
    shells = []
    for label in np.unique(labels):
        used, inverse = np.unique(mesh.faces[labels == label], return_inverse=True)
        shells.append(trimesh.Trimesh(vertices=mesh.vertices[used], faces=inverse.reshape(-1, 3), process=False))
    return shells


def describe(shell):
    """Triangle count and rounded extents of one shell, for the provenance file."""
    return {
        "triangles": int(len(shell.faces)),
        "extents_mm": [round(float(value), ROUND_DIGITS) for value in shell.extents],
    }


def pick_main(shells):
    """The largest shell by absolute volume, or by area when no shell is watertight."""
    use_volume = any(shell.is_watertight for shell in shells)
    if use_volume:
        return max(shells, key=lambda shell: abs(shell.volume))
    return max(shells, key=lambda shell: shell.area)


def count_crossings(mesh, origin, direction):
    """Triangles of mesh that a ray from origin along direction crosses (Moller-Trumbore, all triangles)."""
    v0 = mesh.vertices[mesh.faces[:, 0]]
    edge1 = mesh.vertices[mesh.faces[:, 1]] - v0
    edge2 = mesh.vertices[mesh.faces[:, 2]] - v0
    p_vec = np.cross(direction, edge2)
    det = np.einsum("ij,ij->i", edge1, p_vec)
    usable = np.abs(det) > 1e-12
    safe_det = np.where(usable, det, 1.0)
    t_vec = origin - v0
    u = np.einsum("ij,ij->i", t_vec, p_vec) / safe_det
    q_vec = np.cross(t_vec, edge1)
    v = (q_vec @ direction) / safe_det
    t = np.einsum("ij,ij->i", edge2, q_vec) / safe_det
    hit = usable & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 1e-9)
    return int(np.count_nonzero(hit))


def is_inside(shell, main):
    """Ray parity along three fixed off-axis rays: inside when at least two have an odd count.

    Off-axis rays avoid exact hits on vertices and edges, which would count one crossing twice.
    """
    origin = np.asarray(shell.centroid, dtype=float)
    odd_votes = 0
    for direction in RAY_DIRECTIONS:
        if count_crossings(main, origin, direction) % 2 == 1:
            odd_votes += 1
    return odd_votes >= 2


def is_fragment(shell, main):
    """A tiny shell: well under 0.5% of the main volume and under 2 mm in every direction."""
    small_volume = abs(shell.volume) < FRAGMENT_VOLUME_RATIO * abs(main.volume)
    small_size = bool(np.all(shell.extents < FRAGMENT_EXTENT_MM))
    return small_volume and small_size


def classify_shells(shells):
    """Return (kept shells, removed records, flagged records) with the main shell first."""
    main = pick_main(shells)
    kept = [main]
    removed = []
    flagged = []
    for shell in shells:
        if shell is main:
            continue
        record = describe(shell)
        if is_inside(shell, main):
            removed.append({"kind": "internal-shell", **record})
        elif is_fragment(shell, main):
            removed.append({"kind": "small-fragment", **record})
        else:
            kept.append(shell)
            flagged.append({"kind": "external-shell", **record})
    return kept, removed, flagged


def boundary_edges(faces):
    """Directed edges used by one face only (the open boundary), in face orientation."""
    directed = set()
    for a, b, c in faces.tolist():
        directed.update(((a, b), (b, c), (c, a)))
    return [(u, v) for (u, v) in directed if (v, u) not in directed]


def chain_loops(edges):
    """Chain boundary edges into loops. Each loop is (vertex ids, closed flag)."""
    successor = dict(edges)
    loops = []
    while successor:
        start = next(iter(successor))
        loop = [start]
        node = successor.pop(start, None)
        while node is not None and node != start:
            loop.append(node)
            node = successor.pop(node, None)
        loops.append((loop, node == start))
    return loops


def fill_small_holes(mesh):
    """Close loops of at most MAX_HOLE_EDGES edges with a fan. Returns (mesh, filled, left)."""
    new_vertices = []
    new_faces = []
    filled = 0
    left = 0
    first_new = len(mesh.vertices)
    for loop, closed in chain_loops(boundary_edges(mesh.faces)):
        if not closed or len(loop) < 3 or len(loop) > MAX_HOLE_EDGES:
            left += 1
            continue
        centre_id = first_new + len(new_vertices)
        new_vertices.append(mesh.vertices[loop].mean(axis=0))
        count = len(loop)
        for i in range(count):
            new_faces.append([loop[(i + 1) % count], loop[i], centre_id])
        filled += 1
    if not filled:
        return mesh, filled, left
    vertices = np.vstack([mesh.vertices, np.array(new_vertices)])
    faces = np.vstack([mesh.faces, np.array(new_faces, dtype=np.int64)])
    return trimesh.Trimesh(vertices=vertices, faces=faces, process=False), filled, left


def fix_orientation(mesh):
    """Make the face winding consistent and outward. Returns True when any face changed."""
    before = mesh.faces.copy()
    trimesh.repair.fix_winding(mesh)
    trimesh.repair.fix_inversion(mesh)
    return not np.array_equal(before, mesh.faces)


def decimate(mesh, budget):
    """Quadric decimation to the budget when the mesh is over it. Returns (mesh, decimated)."""
    target = budget - DECIMATION_RESERVE
    if len(mesh.faces) <= target:
        return mesh, False
    return mesh.simplify_quadric_decimation(face_count=target), True


def cut_feet(mesh):
    """Cut the lowest FEET_CUT_MM flat (capped by manifold3d) and stand the model on Z=0 again.

    A figure that is not a closed solid cannot be capped; it is returned unchanged,
    and the base merge then fails visibly.
    """
    try:
        cut = from_manifold(to_manifold(mesh).trim_by_plane([0, 0, 1], FEET_CUT_MM))
    except manifold3d.ManifoldError:
        return mesh
    cut.apply_translation([0, 0, -cut.bounds[0][2]])
    return cut


def make_base(base_mm, thickness_mm):
    """Round base centred on XY, its top BASE_OVERLAP_MM into the figure."""
    base = trimesh.creation.cylinder(radius=base_mm / 2, height=thickness_mm, sections=BASE_SECTIONS)
    base.apply_translation([0, 0, BASE_OVERLAP_MM - thickness_mm / 2])
    return base


def to_manifold(mesh):
    """Build a manifold3d solid; raises ManifoldError when the mesh is not a closed solid."""
    vertices = np.ascontiguousarray(mesh.vertices, dtype=np.float32)
    faces = np.ascontiguousarray(mesh.faces, dtype=np.uint32)
    return manifold3d.Manifold(manifold3d.Mesh(vert_properties=vertices, tri_verts=faces))


def from_manifold(solid):
    """Convert a manifold3d solid back to a trimesh."""
    out = solid.to_mesh()
    vertices = np.asarray(out.vert_properties)[:, :3]
    return trimesh.Trimesh(vertices=vertices, faces=np.asarray(out.tri_verts), process=False)


def single_body_problem(mesh):
    """Why the merged mesh is not one closed body, or None when it is."""
    if len(mesh.faces) == 0:
        return "the merged model has no faces"
    if not mesh.is_watertight:
        return "the merged model is not watertight"
    bodies = len(split_shells(mesh))
    if bodies != 1:
        return f"the merged model has {bodies} separate bodies"
    return None


def merge_base(figure, base):
    """Union the figure and the base. Returns (mesh, base_merge, base_merge_message)."""
    plain = trimesh.util.concatenate([figure, base])
    try:
        union = to_manifold(figure) + to_manifold(base)
        if union.status() != manifold3d.Error.NoError:
            return plain, "failed", f"the union reported {union.status()}"
        merged = from_manifold(union)
    except manifold3d.ManifoldError as error:
        return plain, "failed", f"the figure is not a closed solid: {one_line(error)}"
    problem = single_body_problem(merged)
    if problem is not None:
        return merged, "failed", problem
    return merged, "ok", None


def prepare(args):
    """Run every step and write prepared.stl and prepare.json. Returns (base_merge, message)."""
    started = time.monotonic()
    os.makedirs(args.out_dir, exist_ok=True)
    mesh = load_mesh(args.raw)
    raw_triangles = int(len(mesh.faces))
    orient(mesh, args.up_axis)
    face_front(mesh, args.front_axis)
    scale_factor = scale_and_place(mesh, args.height_mm)

    kept, removed, flagged = classify_shells(split_shells(mesh))
    figure = trimesh.util.concatenate(kept)
    centre_and_stand(figure)  # the stray shells are gone: centre the kept figure, not the raw box
    figure, holes_filled, holes_left = fill_small_holes(figure)
    normals_fixed = fix_orientation(figure)

    triangles_before = int(len(figure.faces))
    figure, decimated = decimate(figure, args.budget_triangles)
    figure = cut_feet(figure)
    merged, base_merge, message = merge_base(figure, make_base(args.base_mm, args.base_thickness_mm))
    merged.apply_translation([0, 0, -merged.bounds[0][2]])

    merged.export(os.path.join(args.out_dir, "prepared.stl"), file_type="stl")
    record = {
        "up_axis": args.up_axis,
        "front_axis": args.front_axis,
        "scale_factor": scale_factor,
        "height_mm": args.height_mm,
        "base_mm": args.base_mm,
        "base_thickness_mm": args.base_thickness_mm,
        "raw_triangles": raw_triangles,
        "removed": removed,
        "flagged": flagged,
        "holes_filled": holes_filled,
        "holes_left": holes_left,
        "normals_fixed": bool(normals_fixed),
        "decimated": bool(decimated),
        "triangles_before_decimation": triangles_before,
        "prepared_triangles": int(len(merged.faces)),
        "base_merge": base_merge,
        "base_merge_message": message,
        "bbox_mm": [round(float(value), ROUND_DIGITS) for value in merged.extents],
        "seconds": round(time.monotonic() - started, 2),
    }
    with open(os.path.join(args.out_dir, "prepare.json"), "w", encoding="utf-8") as handle:
        json.dump(record, handle, indent=2)
        handle.write("\n")
    return base_merge


def parse_args(argv):
    """Command line of the preparation step."""
    parser = argparse.ArgumentParser(description="Prepare a raw miniature mesh for printing.")
    parser.add_argument("--raw", required=True, help="raw mesh file (obj, stl or ply)")
    parser.add_argument("--out-dir", required=True, help="job folder that receives the outputs")
    parser.add_argument("--up-axis", required=True, choices=["z", "y"])
    parser.add_argument("--height-mm", required=True, type=float)
    parser.add_argument("--base-mm", required=True, type=float)
    parser.add_argument("--base-thickness-mm", required=True, type=float)
    parser.add_argument("--budget-triangles", required=True, type=int)
    parser.add_argument("--front-axis", default="-y", choices=list(FRONT_TURN_DEG),
                        help="axis the model faces (default -y, the preview front)")
    return parser.parse_args(argv)


def fail(code, message):
    """Print the failure lines and return the exit code."""
    print("result: failed")
    print(f"error: {code}")
    print(f"message: {one_line(message)}")
    return 1


def main(argv=None):
    """Entry point: prints the result lines and returns the exit code."""
    args = parse_args(argv)
    try:
        base_merge = prepare(args)
    except PrepareError as error:
        return fail(error.code, str(error))
    except ImportError as error:  # trimesh imports fast_simplification only when it decimates
        return fail("missing-package", str(error))
    except Exception as error:  # reported as one line, never a traceback
        return fail("failed", str(error))
    out_dir = os.path.abspath(args.out_dir)
    print("result: ok")
    print(f"prepared: {os.path.join(out_dir, 'prepared.stl')}")
    print(f"prepare: {os.path.join(out_dir, 'prepare.json')}")
    print(f"base_merge: {base_merge}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
