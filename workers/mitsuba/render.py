"""Draws a request and writes its passes: one raw little-endian file each, beauty.png for people, and passes.json
(contracts/worker/mitsuba-result.schema.json) last."""
import json
import time
from pathlib import Path

import drjit as dr
import mitsuba as mi
import numpy as np

from camera import forward, sensor
from scene import SceneCache

# How many samples are in flight at once on a variant that traces them all together (Metal, LLVM). Each takes
# memory: 1400 × 934 at 4096 samples per pixel in one go ran out of the 24 GB of an Apple M2.
SAMPLES_IN_FLIGHT = 2**27

cache = SceneCache()


def render(params):
    started = time.perf_counter()
    scene, was_loaded = cache.get(params["sceneRevision"], params["sceneFolder"])
    load_ms = (time.perf_counter() - started) * 1000 if was_loaded else 0

    started = time.perf_counter()
    scene.light(params["environment"])
    view = sensor(params["camera"], params["width"], params["height"], params["rfilter"])
    passes = {}
    if params["integrator"] == "path":
        passes["beauty"] = draw(scene, view, mi.load_dict({"type": "path", "max_depth": params["maxDepth"]}), params)[..., :3]
    if params.get("aovs"):
        passes |= first_hit_passes(scene, view, params)
    render_ms = (time.perf_counter() - started) * 1000

    write(Path(params["outputFolder"]), params, passes, scene.shapes, {"loadMs": round(load_ms, 1), "renderMs": round(render_ms, 1)})


def draw(scene, view, integrator, params):
    """The picture an integrator makes, height × width × channels. Drawn in rounds that fit in memory, each with
    random numbers of its own, and averaged."""
    spp = params["spp"]
    rounds = rounds_of(spp, params["width"] * params["height"]) if dr.is_jit_v(mi.Float) else [spp]
    # Not seed, seed + 1, …: a render with the next seed would then repeat these samples.
    seeds = np.random.SeedSequence(params["seed"]).generate_state(len(rounds))
    total = 0.0
    for samples, seed in zip(rounds, seeds):
        picture = mi.render(scene.scene, sensor=view, integrator=integrator, spp=samples, seed=int(seed))
        total = total + np.array(picture, dtype=np.float64) * (samples / spp)
    return total.astype(np.float32)


def rounds_of(spp, pixels):
    """`spp` as a sum of powers of two, none too large for memory. On Metal any other number of samples per
    pixel takes three times as long per sample (128 at 1400 × 934 on an M2: 3.5 s as 64 + 64, 10.5 s as 43 + 43 + 42)."""
    largest = 1 << (max(1, SAMPLES_IN_FLIGHT // pixels).bit_length() - 1)
    rest = spp % largest
    return [largest] * (spp // largest) + [1 << bit for bit in reversed(range(rest.bit_length())) if rest >> bit & 1]


# The channels of Mitsuba's `aov` integrator that each requested pass is made of.
AOVS = {"depth": "depth:position", "normal": "normal:sh_normal", "albedo": "albedo:albedo", "shape": "shape:shape_index"}


def first_hit_passes(scene, view, params):
    """What each pixel's rays meet first, averaged over them; a ray that meets nothing counts as 0."""
    wanted = [name for name in AOVS if name in params["aovs"]]
    integrator = mi.load_dict({"type": "aov", "aovs": ",".join(AOVS[name] for name in wanted), "hit": {"type": "depth"}})
    names = integrator.aov_names()
    if "shape" in wanted and dr.is_jit_v(mi.Float) and scene.shapes:
        integrator = ShapeIndex(integrator, scene.scene)
    # A wrapped integrator puts the nested one's colour once more in front.
    picture = draw(scene, view, integrator, params)[..., -len(names):]

    def channels(*suffixes):
        return picture[..., [names.index(suffix) for suffix in suffixes]]

    passes = {}
    for name in wanted:
        if name == "depth":
            # Mitsuba's own depth is the distance along the ray. The axial one, from the mean position of the
            # hits: the background is 0 in it, so the camera's own share is taken off by coverage.
            axis = forward(params["camera"])
            along = channels("depth.X", "depth.Y", "depth.Z").astype(np.float64) @ axis
            coverage = channels("hit.A").astype(np.float64)
            passes[name] = along[..., None] - coverage * np.dot(params["camera"]["position"], axis)
        elif name == "normal":
            passes[name] = channels("normal.X", "normal.Y", "normal.Z")
        elif name == "albedo":
            passes[name] = channels("albedo.R", "albedo.G", "albedo.B")
        else:
            passes[name] = channels("shape.I")
    return passes


class ShapeIndex(mi.SamplingIntegrator):
    """The `aov` integrator with its shape index made the shape's place in this scene, + 1.

    On Metal and LLVM Mitsuba numbers the shapes of every scene the process holds together, and gives a number
    that has become free to the next shape, so its own index depends on what else was loaded before."""

    def __init__(self, passes, scene):
        super().__init__(mi.Properties())
        self.passes = passes
        self.channel = passes.aov_names().index("shape.I")
        numbers = np.array(dr.reinterpret_array(mi.UInt32, scene.shapes_dr()))
        places = np.zeros(numbers.max() + 1, dtype=np.uint32)
        places[numbers] = np.arange(1, len(numbers) + 1)
        self.places = mi.UInt32(places)

    def aov_names(self):
        return self.passes.aov_names()

    def sample(self, scene, sampler, ray, medium=None, active=True):
        color, hit, values = self.passes.sample(scene, sampler, ray, medium, active)
        values = list(values)
        values[self.channel] = mi.Float(dr.gather(mi.UInt32, self.places, mi.UInt32(values[self.channel])))
        return color, hit, values


def write(folder, params, passes, shapes, timings):
    folder.mkdir(parents=True, exist_ok=True)
    files = {}
    for name, values in passes.items():
        file = f"{name}.f32"
        np.ascontiguousarray(values, dtype="<f4").tofile(folder / file)
        files[name] = {"file": file, "dtype": "float32", "channels": values.shape[2]}
    if "beauty" in passes:
        picture = mi.Bitmap(np.ascontiguousarray(passes["beauty"]), mi.Bitmap.PixelFormat.RGB)
        picture.convert(mi.Bitmap.PixelFormat.RGB, mi.Struct.Type.UInt8, srgb_gamma=True).write(str(folder / "beauty.png"))
    record = {
        "width": params["width"], "height": params["height"], "variant": mi.variant(), "mitsubaVersion": mi.__version__,
        "spp": params["spp"], "seed": params["seed"], "timings": timings, "shapes": shapes, "passes": files,
    }
    (folder / "passes.json").write_text(json.dumps(record), encoding="utf-8")
