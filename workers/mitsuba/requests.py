"""Checks every line from the socket against contracts/worker/mitsuba-request.schema.json, which is
generated from the client's zod schema. The client has checked it already; this side does not rely on it."""
import json
from pathlib import Path

from jsonschema import Draft202012Validator
from jsonschema.exceptions import best_match

SCHEMA_FILE = Path(__file__).resolve().parents[2] / "contracts" / "worker" / "mitsuba-request.schema.json"
SCHEMA = json.loads(SCHEMA_FILE.read_text())
# One validator per method, so that an error names the field of the method that was asked for.
VALIDATORS = {branch["properties"]["method"]["const"]: Draft202012Validator(branch) for branch in SCHEMA["oneOf"]}


class RequestError(Exception):
    """A line that is not a valid request. Nothing was done for it."""

    def __init__(self, message, request_id=None):
        super().__init__(message)
        self.request_id = request_id


def refuse_constant(name):
    raise ValueError(f"{name} is not a number a request may hold")


def parse_line(line):
    """(id, method, params) of one line; RequestError names the field that is wrong."""
    try:
        request = json.loads(line, parse_constant=refuse_constant)
    except ValueError as error:
        raise RequestError(f"the request is not JSON: {error}") from None
    if not isinstance(request, dict):
        raise RequestError("the request is not a JSON object")
    request_id = request.get("id")
    method = request.get("method")
    validator = VALIDATORS.get(method) if isinstance(method, str) else None
    if validator is None:
        raise RequestError(f"method: {method!r} is not one of {', '.join(VALIDATORS)}", request_id)
    error = best_match(validator.iter_errors(request))
    if error is not None:
        field = ".".join(str(part) for part in error.absolute_path)
        raise RequestError(f"{field}: {error.message}" if field else error.message, request_id)
    params = request.get("params", {})
    if method == "render":
        check_render(params, request_id)
    return request_id, method, params


def check_render(params, request_id):
    """What the schema cannot say."""
    if params["integrator"] == "aov" and not params.get("aovs"):
        raise RequestError("params.aovs: an aov render needs at least one pass", request_id)
    if Path(params["sceneFolder"]).name != params["sceneRevision"]:
        raise RequestError("params.sceneFolder: it is not the folder of params.sceneRevision", request_id)
