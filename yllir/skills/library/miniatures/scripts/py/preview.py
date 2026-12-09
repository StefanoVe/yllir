#!/usr/bin/env python3
"""Render a 2x2 preview PNG of a prepared miniature (research R12).

Four orthographic views at 15 degrees of elevation: front, back, left
three-quarter (azimuth -45) and right three-quarter (azimuth +45). Flat
shading, back faces culled, triangles painted far to near with PIL.
Only standard library, numpy, trimesh and PIL are used.

Usage: python preview.py --mesh <stl> --out <png> [--cell 512]
Also writes <png without extension>.json next to the image.
"""

import argparse
import json
import os
import sys
import time

import numpy as np
import trimesh
from PIL import Image, ImageDraw, ImageFont

VIEWS = (("front", 0.0), ("back", 180.0), ("left 3/4", -45.0), ("right 3/4", 45.0))
ELEVATION_DEG = 15.0
MARGIN = 0.08
MODEL_GREY = 170
AMBIENT = 0.25
BACKGROUND = 235
LABEL_INK = 30
LABEL_OFFSET = 8
UP = np.array([0.0, 0.0, 1.0])


class PreviewError(Exception):
    """A failure with a short machine-readable code."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def one_line(text):
    """Collapse a message to a single line."""
    return " ".join(str(text).split())


def load_mesh(mesh_path):
    """Load the model as one triangle mesh."""
    try:
        loaded = trimesh.load(mesh_path, force="mesh")
    except Exception as error:  # trimesh raises several types for bad files
        raise PreviewError("unreadable-mesh", f"cannot read the file: {one_line(error)}") from error
    if not isinstance(loaded, trimesh.Trimesh) or len(loaded.faces) == 0:
        raise PreviewError("empty-mesh", "the file contains no triangles")
    return loaded


def view_frame(azimuth_deg):
    """Unit vector towards the camera, and the screen right and up vectors."""
    az = np.radians(azimuth_deg)
    el = np.radians(ELEVATION_DEG)
    toward = np.array([np.sin(az) * np.cos(el), -np.cos(az) * np.cos(el), np.sin(el)])
    right = np.cross(-toward, UP)
    right /= np.linalg.norm(right)
    up = np.cross(right, -toward)
    return toward, right, up


def screen_points(vertices, centre, right, up, scale, cell, origin):
    """Project world points to pixel positions inside one cell of the 2x2 canvas."""
    rel = vertices - centre
    x = rel @ right * scale + cell / 2 + origin[0]
    y = cell / 2 - (rel @ up) * scale + origin[1]
    return np.column_stack([x, y])


def draw_view(draw, mesh, view, frame, scale, cell, origin):
    """Paint the visible triangles of one view, far to near, flat grey."""
    toward, right, up = frame
    facing = mesh.face_normals @ toward
    visible = np.nonzero(facing > 0)[0]
    depth = mesh.triangles_center[visible] @ toward
    order = visible[np.argsort(depth)]
    screen = screen_points(mesh.vertices, mesh.bounds.mean(axis=0), right, up, scale, cell, origin)
    corners = screen[mesh.faces[order]].reshape(-1, 6).tolist()
    shades = (MODEL_GREY * (AMBIENT + (1 - AMBIENT) * facing[order])).astype(int).tolist()
    for polygon, shade in zip(corners, shades):
        draw.polygon(polygon, fill=shade)
    font = ImageFont.load_default()
    draw.text((origin[0] + LABEL_OFFSET, origin[1] + LABEL_OFFSET), view[0], fill=LABEL_INK, font=font)


def render(mesh, cell):
    """Render the four views into one 2x2 grayscale image."""
    diagonal = float(np.linalg.norm(mesh.extents))
    if diagonal <= 0:
        raise PreviewError("empty-mesh", "the model has no size")
    scale = cell / (diagonal * (1 + MARGIN))
    canvas = Image.new("L", (2 * cell, 2 * cell), BACKGROUND)
    draw = ImageDraw.Draw(canvas)
    for index, view in enumerate(VIEWS):
        origin = ((index % 2) * cell, (index // 2) * cell)
        frame = view_frame(view[1])
        draw_view(draw, mesh, view, frame, scale, cell, origin)
    return canvas


def preview(args):
    """Render the image and its metadata file. Returns the metadata record."""
    started = time.monotonic()
    mesh = load_mesh(args.mesh)
    canvas = render(mesh, args.cell)
    out_dir = os.path.dirname(os.path.abspath(args.out))
    os.makedirs(out_dir, exist_ok=True)
    canvas.save(args.out, format="PNG")
    record = {
        "views": [name for name, _ in VIEWS],
        "triangles": int(len(mesh.faces)),
        "cell": args.cell,
        "seconds": round(time.monotonic() - started, 2),
    }
    with open(os.path.splitext(args.out)[0] + ".json", "w", encoding="utf-8") as handle:
        json.dump(record, handle, indent=2)
        handle.write("\n")
    return record


def parse_args(argv):
    """Command line of the preview step."""
    parser = argparse.ArgumentParser(description="Render a 2x2 preview PNG of a miniature.")
    parser.add_argument("--mesh", required=True, help="STL file to render")
    parser.add_argument("--out", required=True, help="PNG file to write")
    parser.add_argument("--cell", type=int, default=512, help="pixels per view (default 512)")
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
        preview(args)
    except PreviewError as error:
        return fail(error.code, str(error))
    except Exception as error:  # reported as one line, never a traceback
        return fail("failed", str(error))
    print("result: ok")
    print(f"preview: {os.path.abspath(args.out)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
