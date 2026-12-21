"""Generate a raw 3D mesh from one RGBA image with Hunyuan3D-2 on MLX (the "hunyuan3d" route).

Called by the miniatures skill as:
  python generate.py --image <rgba.png> --out-dir <job folder> --ready <ready.json> [--seed 42] [--resolution 512]

ready.json (written by the installer) gives the runtime code folder ("code", the
hy3dmlx package), the local weights folder ("weights") and the offline environment
("env"). Nothing is downloaded, and the background is never removed: the image must
already have a transparent background.

Output in the job folder: raw.obj (vertices and faces only) and generate.json, which
records up_axis "y" (the runtime's export). On stdout: "result: ok" with the raw and
report paths, or "result: failed" with an error code and one message line (exit 1).
Tracebacks go to stderr only.
"""

import argparse
import contextlib
import json
import os
import sys
import time
import traceback

MODEL_ID = "tencent/Hunyuan3D-2"
MODEL_FOLDER = "hunyuan3d-dit-v2-0"
MODEL_FILES = ("config.yaml", "model.fp16.safetensors")
RUNTIME_COMMIT = "292331f4d26ddb80b9dcea6bcb5629ff82f12b82"
ROUTE = "hunyuan3d"
DEFAULT_RESOLUTION = 512
MIN_RESOLUTION = 128
MAX_RESOLUTION = 768
DEFAULT_SEED = 42
STEPS = 40
GUIDANCE = 5.0
NUM_CHUNKS = 8192
QUANTIZE_BITS = 8
CACHE_LIMIT_BYTES = 256 * 1024**2
MEMORY_LIMIT_BYTES = 8 * 1024**3
UP_AXIS = "y"


class GenerationFailed(Exception):
    """A known failure: a result code for the caller and one message line."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def parse_args():
    """Read the command line."""
    parser = argparse.ArgumentParser(description="Generate a raw mesh from one image with Hunyuan3D-2 (MLX).")
    parser.add_argument("--image", required=True, help="RGBA PNG with a transparent background")
    parser.add_argument("--out-dir", required=True, help="Job folder for raw.obj and generate.json")
    parser.add_argument("--ready", required=True, help="ready.json written by the installer")
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED, help=f"Random seed (default: {DEFAULT_SEED})")
    parser.add_argument(
        "--resolution",
        type=int,
        default=DEFAULT_RESOLUTION,
        help=f"Octree resolution, {MIN_RESOLUTION}..{MAX_RESOLUTION} (default: {DEFAULT_RESOLUTION})",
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


def check_resolution(resolution):
    """Refuse an octree resolution outside the range the runtime was run with."""
    if not MIN_RESOLUTION <= resolution <= MAX_RESOLUTION:
        raise GenerationFailed(
            "bad-resolution",
            f"the resolution must be between {MIN_RESOLUTION} and {MAX_RESOLUTION}, not {resolution}",
        )


def check_image(path):
    """Refuse images without a usable alpha channel, as the TripoSR route does."""
    from PIL import Image

    with Image.open(path) as image:
        rgba = image.convert("RGBA")
    if rgba.getchannel("A").getextrema() in ((255, 255), (0, 0)):
        raise GenerationFailed(
            "no-alpha",
            "the image has no transparent background; remove the background first",
        )


def check_weights(weights):
    """Return the model folder, or refuse when a weight file is missing (nothing is downloaded)."""
    model_dir = os.path.join(weights, "tencent", "Hunyuan3D-2", MODEL_FOLDER)
    for name in MODEL_FILES:
        if not os.path.isfile(os.path.join(model_dir, name)):
            raise GenerationFailed("missing-weights", f"missing local weight file {MODEL_FOLDER}/{name}")
    return model_dir


def write_outputs(out_dir, vertices, faces, details):
    """Write raw.obj and generate.json into the job folder; return both paths."""
    import trimesh

    raw_path = os.path.join(out_dir, "raw.obj")
    report_path = os.path.join(out_dir, "generate.json")
    trimesh.Trimesh(vertices=vertices, faces=faces, process=False).export(raw_path)
    report = {
        "route": ROUTE,
        "up_axis": UP_AXIS,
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
    check_resolution(args.resolution)
    ready = load_ready(args.ready)
    apply_environment(ready)
    check_image(args.image)
    model_dir = check_weights(ready["weights"])

    sys.path.insert(0, ready["code"])
    import mlx.core as mx
    import numpy as np
    from hy3dmlx.pipeline import Hunyuan3DShapePipeline

    mx.set_cache_limit(CACHE_LIMIT_BYTES)
    mx.set_memory_limit(MEMORY_LIMIT_BYTES)
    pipe = Hunyuan3DShapePipeline.from_pretrained(model_dir, dtype=mx.float16, quantize=QUANTIZE_BITS)

    started = time.perf_counter()
    # The image path goes to the pipeline as it is: the runtime does its own preprocessing.
    mesh = pipe.generate(
        args.image,
        num_inference_steps=STEPS,
        guidance_scale=GUIDANCE,
        octree_resolution=args.resolution,
        num_chunks=NUM_CHUNKS,
        seed=args.seed,
        octree_decode=True,
        compile_dit=False,
    )
    seconds = time.perf_counter() - started
    vertices = np.asarray(mesh.vertices)
    faces = np.asarray(mesh.faces)
    if len(faces) == 0 or len(vertices) == 0 or not np.isfinite(vertices).all():
        raise GenerationFailed("empty-mesh", "the model produced an empty or invalid mesh")

    out_dir = os.path.abspath(args.out_dir)
    os.makedirs(out_dir, exist_ok=True)
    raw_path, report_path = write_outputs(
        out_dir,
        vertices,
        faces,
        {
            "model": MODEL_ID,
            "runtime": "Hunyuan3D-MLX",
            "runtime_commit": RUNTIME_COMMIT,
            "seconds": float(seconds),
            "seed": args.seed,
            "resolution": args.resolution,
            "steps": STEPS,
            "guidance": GUIDANCE,
            "quantization_bits": QUANTIZE_BITS,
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
    """True for MLX or Metal out-of-memory errors."""
    text = str(error).lower()
    return "out of memory" in text or "insufficient memory" in text


def is_no_gpu(error):
    """True when MLX has no Metal device (for example in a sandbox without GPU access)."""
    return "no metal device" in str(error).lower()


def main():
    """Entry point: generate, and turn every failure into the result lines."""
    args = parse_args()
    try:
        raw_path, report_path = run_quietly(args)
    except GenerationFailed as failure:
        report_failure(failure.code, failure.message)
    except Exception as error:
        traceback.print_exc(file=sys.stderr)
        code = "failed"
        if is_out_of_memory(error):
            code = "out-of-memory"
        elif is_no_gpu(error):
            code = "no-gpu"
        report_failure(code, f"{type(error).__name__}: {error}")
    print("result: ok")
    print(f"raw: {raw_path}")
    print(f"report: {report_path}")


if __name__ == "__main__":
    main()
