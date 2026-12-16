"""Persistent Blender worker.

Started once by the app:
    blender -b --factory-startup --python-exit-code 1 --python server.py -- --socket /path/to.sock

Speaks newline-delimited JSON over a Unix socket, one request at a time:
    -> {"id": 1, "method": "preview", "params": {...}}
    <- {"id": 1, "result": {...}}   or   {"id": 1, "error": "message"}

Keeping one Blender alive avoids the start-up cost per call (and the one-time Cycles
kernel load). The worker holds one .blend open at a time and switches when a request
names another file.
"""
import argparse
import ast
import builtins
import contextlib
import io
import json
import math
import os
import socket
import sys
import time
import traceback

import bpy
from mathutils import Vector

PARENT = os.getppid()
MAX_TEXT = 8000


# ----------------------------------------------------------------------------- scene files

def current_file():
    return bpy.data.filepath or None


def new_scene(path):
    """Empty metric scene saved at `path`."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=path)


def ensure_open(path, create=True):
    """Make `path` the open file. Returns True if it was created."""
    path = os.path.abspath(path)
    if current_file() and os.path.abspath(current_file()) == path:
        return False
    if os.path.exists(path):
        bpy.ops.wm.open_mainfile(filepath=path)
        return False
    if not create:
        raise RuntimeError("scene file does not exist: " + path)
    new_scene(path)
    return True


def hide_tags(hidden):
    """Leave the tags of an imported model with these names out of pictures, and have all its others in them.

    As in SketchUp, a tag that is switched off takes with it everything inside its groups, whatever tag
    that is on. An object is in the collection of its own tag only, so what is inside is hidden by itself,
    and marked: it is shown again when its tags are, and what a script has hidden stays hidden."""
    off = set()
    for collection in bpy.data.collections:
        if "tag" in collection:
            collection.hide_render = collection["tag"] in hidden
            if collection.hide_render:
                off.update(collection.objects)
    for obj in bpy.context.scene.objects:
        around = obj.parent
        while around and around not in off:
            around = around.parent
        if around and not obj.hide_render:
            obj.hide_render = obj["hidden_by_tag"] = True
        elif not around and "hidden_by_tag" in obj:
            obj.hide_render = False
            del obj["hidden_by_tag"]


def revert():
    if current_file() and os.path.exists(current_file()):
        bpy.ops.wm.open_mainfile(filepath=current_file())


# ----------------------------------------------------------------------------- scene info

def world_bounds(objects):
    lo = Vector((math.inf,) * 3)
    hi = Vector((-math.inf,) * 3)
    found = False
    for obj in objects:
        if obj.type != "MESH":
            continue
        for corner in obj.bound_box:
            p = obj.matrix_world @ Vector(corner)
            lo = Vector(map(min, lo, p))
            hi = Vector(map(max, hi, p))
            found = True
    if not found:
        return None
    return [round(v, 3) for v in lo], [round(v, 3) for v in hi]


def scene_info(limit=200):
    scene = bpy.context.scene
    objects = list(scene.objects)
    listed = []
    for obj in objects[:limit]:
        listed.append({
            "name": obj.name,
            "type": obj.type,
            "location": [round(v, 3) for v in obj.location],
            "dimensions": [round(v, 3) for v in obj.dimensions],
            "collection": obj.users_collection[0].name if obj.users_collection else None,
            "materials": [slot.material.name for slot in obj.material_slots if slot.material],
        })
    bounds = world_bounds(objects)
    return {
        "file": current_file(),
        "units": scene.unit_settings.system,
        "object_count": len(objects),
        "objects": listed,
        "truncated": len(objects) > limit,
        "bounds": {"min": bounds[0], "max": bounds[1]} if bounds else None,
        "cameras": [o.name for o in objects if o.type == "CAMERA"],
        "lights": [o.name for o in objects if o.type == "LIGHT"],
        "materials": [m.name for m in bpy.data.materials][:limit],
        "collections": [c.name for c in bpy.data.collections][:limit],
    }


# ----------------------------------------------------------------------------- exec guard
# A guardrail against accidents and obviously wrong code, not a security boundary:
# code that runs inside Blender can always reach the machine through bpy itself.

DENIED_MODULES = {
    "subprocess", "socket", "urllib", "http", "requests", "ctypes", "shutil", "multiprocessing",
    "webbrowser", "ftplib", "smtplib", "telnetlib", "pty", "signal", "importlib", "pip", "ensurepip",
}
DENIED_CALLS = {"eval", "exec", "compile", "__import__", "input", "breakpoint", "exit", "quit"}
DENIED_OS_ATTRS = {
    "system", "popen", "remove", "unlink", "rmdir", "removedirs", "rename", "renames", "replace",
    "kill", "fork", "chmod", "chown", "symlink", "link", "truncate", "putenv",
}


def check_code(code):
    tree = ast.parse(code)
    for node in ast.walk(tree):
        names = []
        if isinstance(node, ast.Import):
            names = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            names = [node.module or ""]
        for name in names:
            if name.split(".")[0] in DENIED_MODULES:
                raise PermissionError("import of '%s' is not allowed in scene scripts" % name)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in DENIED_CALLS:
            raise PermissionError("'%s()' is not allowed in scene scripts" % node.func.id)
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id == "os":
            if node.attr in DENIED_OS_ATTRS or node.attr.startswith(("exec", "spawn")):
                raise PermissionError("'os.%s' is not allowed in scene scripts" % node.attr)
    return tree


def guarded_open(project_dir):
    root = os.path.realpath(project_dir) + os.sep

    def _open(file, mode="r", *args, **kwargs):
        writing = any(flag in mode for flag in "wax+")
        if writing and isinstance(file, (str, bytes, os.PathLike)):
            target = os.path.realpath(os.fspath(file))
            if not (target + os.sep).startswith(root):
                raise PermissionError("scene scripts may only write inside the project folder")
        return builtins.open(file, mode, *args, **kwargs)

    return _open


def run_code(code, project_dir, save):
    """Run a bpy script against the open scene. All-or-nothing: on error the scene is
    reloaded from disk, so a half-applied script never stays in memory."""
    started = time.time()
    out = io.StringIO()
    try:
        tree = check_code(code)
        scope = {"__name__": "__scene_script__", "bpy": bpy, "Vector": Vector, "math": math,
                 "PROJECT_DIR": project_dir, "hide_tags": hide_tags, "open": guarded_open(project_dir)}
        previous_cwd = os.getcwd()
        os.chdir(project_dir)
        try:
            with contextlib.redirect_stdout(out):
                exec(builtins.compile(tree, "<scene_script>", "exec"), scope)
        finally:
            os.chdir(previous_cwd)
    except BaseException as error:  # noqa: BLE001 - report everything back to the caller
        if isinstance(error, (KeyboardInterrupt, SystemExit)):
            raise
        frames = traceback.extract_tb(sys.exc_info()[2])
        line = next((f.lineno for f in reversed(frames) if f.filename == "<scene_script>"), None)
        if isinstance(error, SyntaxError):
            line = error.lineno
        revert()
        return {
            "ok": False,
            "error": "%s: %s" % (type(error).__name__, error),
            "line": line,
            "stdout": out.getvalue()[-MAX_TEXT:],
            "reverted": True,
            "seconds": round(time.time() - started, 2),
        }
    if save:
        bpy.ops.wm.save_mainfile()
    return {
        "ok": True,
        "stdout": out.getvalue()[-MAX_TEXT:],
        "saved": bool(save),
        "object_count": len(bpy.context.scene.objects),
        "seconds": round(time.time() - started, 2),
    }


# ----------------------------------------------------------------------------- preview

CLAY_NAME = "__preview_clay"


def clay_material():
    mat = bpy.data.materials.get(CLAY_NAME) or bpy.data.materials.new(CLAY_NAME)
    mat.diffuse_color = (0.8, 0.8, 0.78, 1.0)
    mat.roughness = 0.9
    return mat


def preview(params):
    """Fast look at the scene. Never changes what is saved: everything it touches is
    restored, and temporary objects are removed."""
    scene = bpy.context.scene
    render = scene.render
    view_layer = bpy.context.view_layer
    out = params["out"]
    width = int(params.get("width", 960))
    height = int(params.get("height", 540))
    mode = params.get("mode", "shaded")  # shaded | clay
    view = params.get("view", "perspective")  # perspective | top
    bounds = world_bounds(scene.objects)
    if bounds is None:
        raise RuntimeError("the scene has no mesh objects yet, so there is nothing to preview")

    saved = {
        "engine": render.engine, "camera": scene.camera, "res_x": render.resolution_x,
        "res_y": render.resolution_y, "pct": render.resolution_percentage, "filepath": render.filepath,
        "override": view_layer.material_override, "film_transparent": render.film_transparent,
        "format": render.image_settings.file_format, "color_mode": render.image_settings.color_mode,
        "color_depth": render.image_settings.color_depth, "world": scene.world,
        "light_type": scene.display.shading.light, "color_type": scene.display.shading.color_type,
        "shadows": scene.display.shading.show_shadows, "cavity": scene.display.shading.show_cavity,
        "view_transform": scene.view_settings.view_transform,
        "outline": scene.display.shading.show_object_outline, "single": tuple(scene.display.shading.single_color),
        "samples": getattr(scene.cycles, "samples", None) if hasattr(scene, "cycles") else None,
    }
    temp_objects = []
    temp_data = []
    started = time.time()
    try:
        cam_data = bpy.data.cameras.new("__preview_cam")
        cam = bpy.data.objects.new("__preview_cam", cam_data)
        scene.collection.objects.link(cam)
        temp_objects.append(cam)
        temp_data.append(cam_data)
        lo, hi = Vector(bounds[0]), Vector(bounds[1])
        if view == "top":
            cut = params.get("cut_height")
            centre = (lo + hi) / 2
            cam_data.type = "ORTHO"
            span_x, span_y = hi.x - lo.x, hi.y - lo.y
            cam_data.ortho_scale = max(span_x, span_y * width / height, 0.5) * 1.08
            top = hi.z + 10.0
            cam.location = (centre.x, centre.y, top)
            cam.rotation_euler = (0.0, 0.0, 0.0)
            # A cut height slices the building like a floor plan: nothing above it is drawn.
            cam_data.clip_start = (top - (lo.z + float(cut))) if cut is not None else 0.1
            cam_data.clip_end = top - lo.z + 10.0
        elif params.get("camera"):
            existing = scene.objects.get(params["camera"])
            if existing is None or existing.type != "CAMERA":
                raise RuntimeError("no camera named '%s' in the scene" % params["camera"])
            cam.matrix_world = existing.matrix_world.copy()
            cam_data = existing.data.copy()  # its lens or height, its frame and how far it sees
            cam.data = cam_data
            temp_data.append(cam_data)
        else:
            eye, target = Vector(params["eye"]), Vector(params["target"])
            if (target - eye).length < 1e-4:
                raise RuntimeError("eye and target are the same point")
            cam.location = eye
            cam.rotation_euler = (target - eye).to_track_quat("-Z", "Y").to_euler()
            cam_data.lens = float(params.get("lens", 20))
            cam_data.sensor_width = 36.0
            cam_data.clip_start = 0.05
            cam_data.clip_end = max(1000.0, (hi - lo).length * 4)

        scene.camera = cam
        render.resolution_x, render.resolution_y, render.resolution_percentage = width, height, 100
        if hasattr(render.image_settings, "media_type"):
            render.image_settings.media_type = "IMAGE"
        render.image_settings.file_format = "PNG"
        render.image_settings.color_mode = "RGB"
        render.image_settings.color_depth = "8"
        render.filepath = out
        render.film_transparent = False

        # Plan views and clay views use Workbench: flat, fast and independent of the scene's lighting.
        # So does a shaded view of a scene with no lights yet, which EEVEE would render black.
        has_lights = any(o.type == "LIGHT" for o in scene.objects)
        workbench = mode == "clay" or view == "top" or not has_lights
        engine = params.get("engine") or ("BLENDER_WORKBENCH" if workbench else "BLENDER_EEVEE")
        if engine == "BLENDER_WORKBENCH":
            shading = scene.display.shading
            shading.light = "FLAT" if view == "top" else "STUDIO"
            shading.color_type = "SINGLE" if mode == "clay" else "MATERIAL"
            shading.single_color = (0.8, 0.8, 0.78)
            shading.show_shadows = view != "top"
            shading.show_cavity = True
            shading.show_object_outline = True
            if view == "top":
                scene.view_settings.view_transform = "Standard"  # true white paper, not tone-mapped grey
                paper = bpy.data.worlds.new("__preview_world")
                paper.color = (1.0, 1.0, 1.0)
                scene.world = paper
                temp_data.append(paper)
        elif mode == "clay":
            view_layer.material_override = clay_material()
        if engine in ("BLENDER_EEVEE", "CYCLES") and not has_lights and scene.world is None:
            # Unlit scene: add a plain sky so a shaded preview is not black.
            world = bpy.data.worlds.new("__preview_world")
            world.color = (0.9, 0.92, 0.95)
            scene.world = world
            temp_data.append(world)
        if engine == "CYCLES":
            scene.cycles.samples = int(params.get("samples", 16))
            scene.cycles.use_denoising = True
            scene.cycles.device = "GPU"
        render.engine = engine
        bpy.ops.render.render(write_still=True)
    finally:
        render.engine = saved["engine"]
        scene.camera = saved["camera"]
        render.resolution_x, render.resolution_y = saved["res_x"], saved["res_y"]
        render.resolution_percentage = saved["pct"]
        render.filepath = saved["filepath"]
        render.film_transparent = saved["film_transparent"]
        render.image_settings.file_format = saved["format"]
        render.image_settings.color_mode = saved["color_mode"]
        render.image_settings.color_depth = saved["color_depth"]
        view_layer.material_override = saved["override"]
        scene.world = saved["world"]
        scene.display.shading.light = saved["light_type"]
        scene.display.shading.color_type = saved["color_type"]
        scene.display.shading.show_shadows = saved["shadows"]
        scene.display.shading.show_cavity = saved["cavity"]
        scene.display.shading.show_object_outline = saved["outline"]
        scene.view_settings.view_transform = saved["view_transform"]
        scene.display.shading.single_color = saved["single"]
        if saved["samples"] is not None:
            scene.cycles.samples = saved["samples"]
        for obj in temp_objects:
            bpy.data.objects.remove(obj, do_unlink=True)
        for block in temp_data:
            if isinstance(block, bpy.types.Camera):
                bpy.data.cameras.remove(block)
            elif isinstance(block, bpy.types.World):
                bpy.data.worlds.remove(block)
        clay = bpy.data.materials.get(CLAY_NAME)
        if clay is not None:
            bpy.data.materials.remove(clay)
    if not os.path.exists(out):
        raise RuntimeError("Blender finished without writing the preview image")
    return {"out": out, "engine": engine, "width": width, "height": height,
            "seconds": round(time.time() - started, 2),
            "bounds": {"min": bounds[0], "max": bounds[1]}}


# ----------------------------------------------------------------------------- dispatch

def handle(method, params):
    if method == "ping":
        return {"blender": bpy.app.version_string, "file": current_file(), "pid": os.getpid()}
    if method == "shutdown":
        raise SystemExit(0)
    blend = params.get("blend")
    if not blend:
        raise RuntimeError("missing 'blend' (path of the scene file)")
    if method == "open":
        created = ensure_open(blend, params.get("create", True))
        return {"created": created, **scene_info()}
    if method == "info":
        ensure_open(blend, params.get("create", True))
        return scene_info(int(params.get("limit", 200)))
    if method == "exec":
        ensure_open(blend, True)
        return run_code(params["code"], params["project_dir"], params.get("save", True))
    if method == "close":
        # The file is about to be removed: what was open is not what the next request for it finds.
        if current_file() and os.path.abspath(current_file()) == os.path.abspath(blend):
            bpy.ops.wm.read_factory_settings(use_empty=True)
        return {}
    if method == "preview":
        ensure_open(blend, False)
        return preview(params)
    raise RuntimeError("unknown method: " + str(method))


def serve(sock_path):
    if os.path.exists(sock_path):
        os.unlink(sock_path)
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(sock_path)
    server.listen(1)
    server.settimeout(1.0)
    print("renderism worker listening on", sock_path, flush=True)
    try:
        while True:
            if os.getppid() != PARENT:  # the app died; do not linger
                return
            try:
                conn, _ = server.accept()
            except socket.timeout:
                continue
            with conn:
                conn.settimeout(1.0)
                buffer = b""
                while True:
                    if os.getppid() != PARENT:
                        return
                    try:
                        chunk = conn.recv(65536)
                    except socket.timeout:
                        continue
                    if not chunk:
                        break
                    buffer += chunk
                    while b"\n" in buffer:
                        line, buffer = buffer.split(b"\n", 1)
                        if not line.strip():
                            continue
                        request = json.loads(line)
                        reply = {"id": request.get("id")}
                        try:
                            reply["result"] = handle(request.get("method"), request.get("params") or {})
                        except SystemExit:
                            conn.sendall((json.dumps({"id": request.get("id"), "result": {"bye": True}}) + "\n").encode())
                            return
                        except BaseException as error:  # noqa: BLE001
                            if isinstance(error, KeyboardInterrupt):
                                raise
                            traceback.print_exc()
                            reply["error"] = "%s: %s" % (type(error).__name__, error)
                        conn.settimeout(None)
                        conn.sendall((json.dumps(reply) + "\n").encode())
                        conn.settimeout(1.0)
    finally:
        server.close()
        if os.path.exists(sock_path):
            os.unlink(sock_path)


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--socket", required=True)
    serve(parser.parse_args(argv).socket)
