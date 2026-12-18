"""Persistent Mitsuba worker.

Started on first use by packages/physical/src/worker.ts:
    python -I server.py --socket /path/to.sock [--variant scalar_rgb]

Speaks newline-delimited JSON over a Unix socket, one request at a time. What it accepts is
contracts/worker/mitsuba-request.schema.json:
    -> {"id": 1, "method": "render", "params": {...}}
    <- {"id": 1, "result": {...}}   or   {"id": 1, "error": "message"}

Keeping one process alive saves the start of Mitsuba and the compiled kernels on every call, and
keeps the last scenes loaded (scene.py).
"""
import argparse
import json
import os
import socket
import sys
import threading
import time
import traceback

# `python -I` leaves the script's own folder out of the module path.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import mitsuba as mi  # noqa: E402

from requests import RequestError, parse_line  # noqa: E402

# In this order. llvm_ad_rgb needs the LLVM library and fails to initialise without it.
VARIANTS = ("metal_ad_rgb", "llvm_ad_rgb", "scalar_rgb")


def choose_variant(wanted):
    """Set the variant of this process, once: the one asked for, or the first that initialises here."""
    failures = []
    for name in (wanted,) if wanted else VARIANTS:
        try:
            mi.set_variant(name)
            mi.load_dict({"type": "scene"})  # the backend is started here, not at the first request
            return
        except Exception as error:  # what a missing backend raises differs by backend
            failures.append(f"{name}: {error}")
    raise SystemExit("no Mitsuba variant could be started here:\n" + "\n".join(failures))


def exit_with_parent():
    """End this process when the app is gone, also in the middle of a render."""
    parent = os.getppid()

    def watch():
        while os.getppid() == parent:
            time.sleep(1)
        os._exit(0)

    threading.Thread(target=watch, daemon=True).start()


def handle(line, render):
    """The answer to one line, and whether to stop after it."""
    request_id = None
    try:
        request_id, method, params = parse_line(line)
        if method == "shutdown":
            return {"id": request_id, "result": {}}, True
        if method == "status":
            return {"id": request_id, "result": {"mitsubaVersion": mi.__version__, "variant": mi.variant(), "pid": os.getpid()}}, False
        render(params)
        return {"id": request_id, "result": {}}, False
    except RequestError as error:
        return {"id": error.request_id if request_id is None else request_id, "error": str(error)}, False
    except Exception as error:
        traceback.print_exc()
        return {"id": request_id, "error": f"{type(error).__name__}: {error}"}, False


def serve(path):
    from render import render  # uses the types of the chosen variant, so not before there is one

    unfinished = path + ".new"
    for left in (path, unfinished):  # by a worker that was killed
        if os.path.exists(left):
            os.remove(left)
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    # Appears under its name only once it accepts connections, and only for this user.
    server.bind(unfinished)
    os.chmod(unfinished, 0o600)
    server.listen(1)
    os.rename(unfinished, path)
    print(f"ready: Mitsuba {mi.__version__}, {mi.variant()}", flush=True)
    try:
        while True:
            connection, _ = server.accept()
            with connection, connection.makefile("rw", encoding="utf-8", newline="\n") as stream:
                for line in stream:
                    if not line.strip():
                        continue
                    answer, stop = handle(line, render)
                    stream.write(json.dumps(answer) + "\n")
                    stream.flush()
                    if stop:
                        return
    finally:
        server.close()
        if os.path.exists(path):
            os.remove(path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--socket", required=True)
    parser.add_argument("--variant", choices=VARIANTS)
    options = parser.parse_args()
    exit_with_parent()
    choose_variant(options.variant)
    serve(options.socket)
