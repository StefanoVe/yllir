"""Generate a raw 3D mesh from one RGBA image with TripoSR (the "triposr" route).

Called by the miniatures skill as:
  python generate.py --image <rgba.png> --out-dir <job folder> --ready <ready.json> [--seed 42] [--resolution 256]

ready.json (written by the installer) gives the TripoSR code checkout ("code"),
the local weights folder ("weights") and the offline environment ("env"). Nothing
is downloaded, and the background is never removed: the image must already have
a transparent background.

Output in the job folder: raw.obj (vertices and faces only) and generate.json.
On stdout: "result: ok" with the raw and report paths, or "result: failed" with an
error code and one message line (exit 1). Tracebacks go to stderr only.
"""

import argparse
import contextlib
import json
import os
import sys
import time
import traceback
import types

FOREGROUND_RATIO = 0.85
BACKGROUND_GRAY = 0.5
CHUNK_SIZE = 8192
MARCHING_CUBES_RESOLUTION = 256
UP_AXIS = "z"
# Measured on a real run: the TripoSR figure faces +X.
FRONT_AXIS = "+x"


class GenerationFailed(Exception):
    """A known failure: a result code for the caller and one message line."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def parse_args():
    """Read the command line."""
    parser = argparse.ArgumentParser(description="Generate a raw mesh from one image with TripoSR.")
    parser.add_argument("--image", required=True, help="RGBA PNG with a transparent background")
    parser.add_argument("--out-dir", required=True, help="Job folder for raw.obj and generate.json")
    parser.add_argument("--ready", required=True, help="ready.json written by the installer")
    parser.add_argument("--seed", type=int, default=42, help="Random seed (default: 42)")
    parser.add_argument(
        "--resolution",
        type=int,
        default=MARCHING_CUBES_RESOLUTION,
        help=f"Marching cubes grid size (default: {MARCHING_CUBES_RESOLUTION})",
    )
    return parser.parse_args()


def load_ready(path):
    """Read the installer's ready.json."""
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def apply_environment(ready):
    """Set the installer's environment and offline flags, keeping any value already set."""
    for key, value in ready.get("env", {}).items():
        os.environ.setdefault(key, value)
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")


def load_rgba(path):
    """Open the image as RGBA and refuse images without a usable alpha channel."""
    from PIL import Image

    image = Image.open(path).convert("RGBA")
    if image.getchannel("A").getextrema() in ((255, 255), (0, 0)):
        raise GenerationFailed(
            "no-alpha",
            "the image has no transparent background; remove the background first",
        )
    return image


def marching_cubes(volume, threshold):
    """Stand-in for torchmcubes.marching_cubes, built on scikit-image.

    Returns vertices with the axis order torchmcubes uses (x is the last array axis)
    and int64 faces. A volume that does not cross the threshold has no surface and
    gives empty tensors.
    """
    import numpy
    import torch
    from skimage import measure

    array = volume.detach().cpu().numpy()
    if not array.min() <= threshold <= array.max():
        return torch.zeros((0, 3)), torch.zeros((0, 3), dtype=torch.long)
    verts, faces, _normals, _values = measure.marching_cubes(array, level=threshold)
    verts = torch.from_numpy(verts[:, ::-1].copy()).float()
    faces = torch.from_numpy(faces.astype(numpy.int64))
    return verts, faces


def install_stand_ins():
    """Register the rembg and torchmcubes stand-ins before the tsr package imports them."""
    sys.modules["rembg"] = types.ModuleType("rembg")
    torchmcubes = types.ModuleType("torchmcubes")
    torchmcubes.marching_cubes = marching_cubes
    sys.modules["torchmcubes"] = torchmcubes


def local_hub_download(weights):
    """Build a replacement for hf_hub_download that reads from the local weights folder."""

    def download(repo_id, filename, **kwargs):
        path = os.path.join(weights, *repo_id.split("/"), *filename.split("/"))
        if not os.path.exists(path):
            raise FileNotFoundError(f"missing local weight file {repo_id}/{filename}")
        return path

    return download


def load_model(weights):
    """Build TripoSR from its local config and checkpoint; return the model and its device."""
    import torch
    from omegaconf import OmegaConf
    from tsr.models.tokenizers import image as image_tokenizer
    from tsr.system import TSR

    # The DINO tokenizer only needs the config of facebook/dino-vitb16; its weights
    # come from the TripoSR checkpoint.
    image_tokenizer.hf_hub_download = local_hub_download(weights)
    model_dir = os.path.join(weights, "stabilityai", "TripoSR")
    cfg = OmegaConf.load(os.path.join(model_dir, "config.yaml"))
    OmegaConf.resolve(cfg)
    model = TSR(cfg)
    state = torch.load(os.path.join(model_dir, "model.ckpt"), map_location="cpu", weights_only=True)
    model.load_state_dict(state)
    model.renderer.set_chunk_size(CHUNK_SIZE)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model.to(device)
    return model, device


def prepare_image(rgba):
    """Crop and centre the foreground, then composite it over the neutral gray TripoSR expects."""
    import numpy
    from PIL import Image
    from tsr.utils import resize_foreground

    foreground = numpy.array(resize_foreground(rgba, FOREGROUND_RATIO)).astype(numpy.float32) / 255.0
    alpha = foreground[:, :, 3:4]
    rgb = foreground[:, :, :3] * alpha + (1 - alpha) * BACKGROUND_GRAY
    return Image.fromarray((rgb * 255.0).astype(numpy.uint8))


def generate_mesh(model, device, image, resolution):
    """Run the model on the image and extract the surface at the given grid size; return the trimesh mesh."""
    import torch

    with torch.no_grad():
        scene_codes = model([image], device=device)
        meshes = model.extract_mesh(scene_codes, False, resolution=resolution)
    return meshes[0]


def write_outputs(out_dir, vertices, faces, details):
    """Write raw.obj and generate.json into the job folder; return both paths."""
    import trimesh

    raw_path = os.path.join(out_dir, "raw.obj")
    report_path = os.path.join(out_dir, "generate.json")
    trimesh.Trimesh(vertices, faces, process=False).export(raw_path)
    report = {
        "route": "triposr",
        "up_axis": UP_AXIS,
        "front_axis": FRONT_AXIS,
        "vertices": int(len(vertices)),
        "faces": int(len(faces)),
        **details,
    }
    with open(report_path, "w", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2)
        handle.write("\n")
    return raw_path, report_path


def run(args):
    """Generate the mesh for one image, write the job folder and return the two paths."""
    ready = load_ready(args.ready)
    apply_environment(ready)
    rgba = load_rgba(args.image)

    import torch

    sys.path.insert(0, ready["code"])
    install_stand_ins()
    model, device = load_model(ready["weights"])
    torch.manual_seed(args.seed)
    image = prepare_image(rgba)

    started = time.perf_counter()
    mesh = generate_mesh(model, device, image, args.resolution)
    seconds = time.perf_counter() - started
    vertices, faces = mesh.vertices, mesh.faces
    if len(vertices) == 0 or len(faces) == 0:
        raise GenerationFailed("empty-mesh", "the model produced an empty mesh")

    out_dir = os.path.abspath(args.out_dir)
    os.makedirs(out_dir, exist_ok=True)
    raw_path, report_path = write_outputs(
        out_dir,
        vertices,
        faces,
        {
            "seconds": float(seconds),
            "device": device,
            "seed": args.seed,
            "resolution": args.resolution,
        },
    )
    return raw_path, report_path


def run_quietly(args):
    """Run the generation with library prints sent to stderr, so stdout keeps only the result lines."""
    with contextlib.redirect_stdout(sys.stderr):
        return run(args)


def one_line(text):
    """Collapse text to a single line for the message field."""
    return " ".join(str(text).split())


def report_failure(code, message):
    """Print the failure lines on stdout and exit with status 1."""
    print("result: failed")
    print(f"error: {code}")
    print(f"message: {one_line(message)}")
    sys.exit(1)


def is_out_of_memory(error):
    """True for torch out-of-memory errors (torch.OutOfMemoryError is a RuntimeError)."""
    if type(error).__name__ == "OutOfMemoryError":
        return True
    return isinstance(error, RuntimeError) and "out of memory" in str(error).lower()


def main():
    """Entry point: generate, and turn every failure into the result lines."""
    args = parse_args()
    try:
        raw_path, report_path = run_quietly(args)
    except GenerationFailed as failure:
        report_failure(failure.code, failure.message)
    except Exception as error:
        traceback.print_exc(file=sys.stderr)
        code = "out-of-memory" if is_out_of_memory(error) else "failed"
        report_failure(code, f"{type(error).__name__}: {error}")
    print("result: ok")
    print(f"raw: {raw_path}")
    print(f"report: {report_path}")


if __name__ == "__main__":
    main()
