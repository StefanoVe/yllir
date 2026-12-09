"""Generate a raw 3D mesh from one RGBA image with TRELLIS.2 (the "trellis" route).

Called by the miniatures skill as:
  python generate.py --image <rgba.png> --out-dir <job folder> --ready <ready.json>
                     [--seed 42] [--pipeline-type 512|1024|1024_cascade]

ready.json (written by the installer) gives the TRELLIS.2 checkout ("trellis2"),
the port's stub modules ("stubs"), the local weights folder ("weights") and the
environment ("env"). Only the geometry models are loaded: the texture models, the
background remover and any download are never used, so the image must already
have a transparent background. Metal extensions are not installed, so the sparse
backends are the plain ones.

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

PIPELINE_TYPES = ("512", "1024", "1024_cascade")
SPARSE_RESOLUTION = {"512": 32, "1024": 64, "1024_cascade": 32}
CASCADE_RESOLUTIONS = (512, 1024)
MAX_NUM_TOKENS = 49152
TRELLIS_ENVIRONMENT = {
    "PYTORCH_ENABLE_MPS_FALLBACK": "1",
    "ATTN_BACKEND": "sdpa",
    "SPARSE_ATTN_BACKEND": "sdpa",
    "SPARSE_CONV_BACKEND": "none",
}
GEOMETRY_MODELS = (
    "sparse_structure_flow_model",
    "sparse_structure_decoder",
    "shape_slat_flow_model_512",
    "shape_slat_flow_model_1024",
    "shape_slat_decoder",
)
WATCHDOG_SIGNATURES = ("non-zero size", "BVH needs at least 8 triangles")
EMPTY_MESH_MESSAGE = (
    "the graphics card stopped the generation; "
    "closing other apps or external displays may help"
)
UP_AXIS = "z"
# Not yet measured on a real run; "-y" is a placeholder until a TRELLIS mesh is checked.
FRONT_AXIS = "-y"


class GenerationFailed(Exception):
    """A known failure: a result code for the caller and one message line."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


class NoBackgroundRemoval:
    """Stand-in for the RMBG-2.0 background remover; the image must already have transparency."""

    def __init__(self, *args, **kwargs):
        pass

    def to(self, device):
        return self

    def cuda(self):
        return self

    def cpu(self):
        return self

    def __call__(self, *args, **kwargs):
        raise RuntimeError("background removal is not available; the image must have transparency")


def parse_args():
    """Read the command line."""
    parser = argparse.ArgumentParser(description="Generate a raw mesh from one image with TRELLIS.2.")
    parser.add_argument("--image", required=True, help="RGBA PNG with a transparent background")
    parser.add_argument("--out-dir", required=True, help="Job folder for raw.obj and generate.json")
    parser.add_argument("--ready", required=True, help="ready.json written by the installer")
    parser.add_argument("--seed", type=int, default=42, help="Random seed (default: 42)")
    parser.add_argument(
        "--pipeline-type", default="512", choices=PIPELINE_TYPES,
        help="Pipeline resolution (default: 512)",
    )
    return parser.parse_args()


def load_ready(path):
    """Read the installer's ready.json."""
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def apply_environment(ready):
    """Set the installer's environment, the TRELLIS backends and the offline flags.

    Existing values are kept (setdefault). Must run before torch is imported.
    """
    for key, value in ready.get("env", {}).items():
        os.environ.setdefault(key, value)
    for key, value in TRELLIS_ENVIRONMENT.items():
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


def local_model_path(weights, name, value):
    """Absolute path, without extension, of one geometry model in the local weights."""
    if name == "sparse_structure_decoder":
        # Its value already names its repository (microsoft/TRELLIS-image-large/...).
        return os.path.join(weights, value)
    return os.path.join(weights, "microsoft", "TRELLIS.2-4B", value)


def local_pipeline_config(weights):
    """Read the pinned pipeline.json and point it at the local weights.

    Keeps the five geometry models, the sampler and normalization entries, and the
    DINOv3 image model; drops the texture models.
    """
    pinned = os.path.join(weights, "microsoft", "TRELLIS.2-4B", "pipeline.json")
    with open(pinned, encoding="utf-8") as handle:
        config = json.load(handle)
    args = config["args"]
    args["models"] = {
        name: local_model_path(weights, name, args["models"][name])
        for name in GEOMETRY_MODELS
    }
    args["image_cond_model"]["args"]["model_name"] = os.path.join(
        weights, "facebook", "dinov3-vitl16-pretrain-lvd1689m",
    )
    return config


def load_pipeline(weights, job_dir):
    """Load the geometry-only TRELLIS.2 pipeline from a local pipeline.json copy."""
    from trellis2.pipelines import rembg as rembg_module
    from trellis2.pipelines.trellis2_image_to_3d import Trellis2ImageTo3DPipeline

    # Replace the background remover before loading, so RMBG-2.0 is never loaded.
    rembg_module.BiRefNet = NoBackgroundRemoval
    Trellis2ImageTo3DPipeline.model_names_to_load = list(GEOMETRY_MODELS)
    config_dir = os.path.join(job_dir, "trellis-config")
    os.makedirs(config_dir, exist_ok=True)
    with open(os.path.join(config_dir, "pipeline.json"), "w", encoding="utf-8") as handle:
        json.dump(local_pipeline_config(weights), handle, indent=2)
    return Trellis2ImageTo3DPipeline.from_pretrained(config_dir)


def sample_geometry(pipeline, rgba, seed, pipeline_type):
    """Run the geometry half of the TRELLIS.2 pipeline; return the first decoded mesh.

    Mirrors Trellis2ImageTo3DPipeline.run() up to the shape decoder. The texture
    sampler is not called because its weights are not installed.
    """
    import torch

    models = pipeline.models
    with torch.no_grad():
        image = pipeline.preprocess_image(rgba)
        torch.manual_seed(seed)
        cond_512 = pipeline.get_cond([image], 512)
        cond_1024 = None if pipeline_type == "512" else pipeline.get_cond([image], 1024)
        coords = pipeline.sample_sparse_structure(cond_512, SPARSE_RESOLUTION[pipeline_type], 1, {})
        if pipeline_type == "512":
            shape_slat = pipeline.sample_shape_slat(
                cond_512, models["shape_slat_flow_model_512"], coords, {})
            resolution = 512
        elif pipeline_type == "1024":
            shape_slat = pipeline.sample_shape_slat(
                cond_1024, models["shape_slat_flow_model_1024"], coords, {})
            resolution = 1024
        else:
            shape_slat, resolution = pipeline.sample_shape_slat_cascade(
                cond_512, cond_1024,
                models["shape_slat_flow_model_512"], models["shape_slat_flow_model_1024"],
                CASCADE_RESOLUTIONS[0], CASCADE_RESOLUTIONS[1],
                coords, {}, MAX_NUM_TOKENS,
            )
        meshes, _subs = pipeline.decode_shape_slat(shape_slat, resolution)
    return meshes[0]


def mesh_arrays(mesh):
    """Vertices and faces of a TRELLIS mesh as numpy arrays."""
    return mesh.vertices.cpu().numpy(), mesh.faces.cpu().numpy()


def is_watchdog_error(error):
    """True for the errors the macOS GPU watchdog leaves behind (see trellis_mac_generate.py)."""
    return isinstance(error, (IndexError, AssertionError)) and any(
        signature in str(error) for signature in WATCHDOG_SIGNATURES
    )


def write_outputs(out_dir, vertices, faces, details):
    """Write raw.obj and generate.json into the job folder; return both paths."""
    import trimesh

    raw_path = os.path.join(out_dir, "raw.obj")
    report_path = os.path.join(out_dir, "generate.json")
    trimesh.Trimesh(vertices, faces, process=False).export(raw_path)
    report = {
        "route": "trellis",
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

    sys.path.insert(0, ready["trellis2"])
    sys.path.append(ready["stubs"])
    out_dir = os.path.abspath(args.out_dir)
    os.makedirs(out_dir, exist_ok=True)
    pipeline = load_pipeline(ready["weights"], out_dir)
    device = torch.device("mps") if torch.backends.mps.is_available() else torch.device("cpu")
    pipeline.to(device)

    started = time.perf_counter()
    try:
        mesh = sample_geometry(pipeline, rgba, args.seed, args.pipeline_type)
    except (IndexError, AssertionError) as error:
        if is_watchdog_error(error):
            raise GenerationFailed("empty-mesh", EMPTY_MESH_MESSAGE) from error
        raise
    seconds = time.perf_counter() - started
    vertices, faces = mesh_arrays(mesh)
    if len(vertices) == 0 or len(faces) == 0:
        raise GenerationFailed("empty-mesh", EMPTY_MESH_MESSAGE)

    raw_path, report_path = write_outputs(
        out_dir,
        vertices,
        faces,
        {
            "seconds": float(seconds),
            "device": device.type,
            "seed": args.seed,
            "pipeline_type": args.pipeline_type,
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
