// The saved scenes of a SketchUp file as cameras.
import type { Page } from "openskp";
import type { Matrix, ModelCamera } from "./format.ts";

export const METRES_PER_INCH = 0.0254;

type Vector = [number, number, number];
const minus = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vector, b: Vector): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** The vector at length 1, or null when it has (almost) no length or is not made of numbers. */
function unit(v: Vector): Vector | null {
  const length = Math.hypot(...v);
  return length > 1e-6 && Number.isFinite(length) ? [v[0] / length, v[1] / length, v[2] / length] : null;
}

/** Where a camera stands and how it is turned. A Blender camera looks along its own -z, with y upwards. */
function cameraMatrix(eye: Vector, target: Vector, up: Vector | null): Matrix | null {
  const forward = unit(minus(target, eye));
  if (!forward) return null;
  // Looking along its own up direction a camera has no right side; y is up then, as on a plan.
  const right = (up && unit(cross(forward, up))) ?? unit(cross(forward, [0, 0, 1])) ?? unit(cross(forward, [0, 1, 0]));
  if (!right) return null;
  const top = cross(right, forward);
  return [0, 1, 2].flatMap((i) => [right[i]!, top[i]!, -forward[i]!, eye[i]! * METRES_PER_INCH]).concat(0, 0, 0, 1);
}

/** The camera of a saved scene, or null when the scene keeps no view. `boundsM` are two opposite corners of the model. */
export function sceneCamera(page: Page, boundsM: [Vector, Vector]): ModelCamera | null {
  const matrix = page.useCamera !== false && page.eye && page.target && cameraMatrix(page.eye, page.target, page.up);
  if (!matrix || !page.eye) return null;
  const eyeM = page.eye.map((value) => value * METRES_PER_INCH);
  const farthest = Math.hypot(...eyeM.map((value, i) => Math.max(Math.abs(boundsM[0][i]! - value), Math.abs(boundsM[1][i]! - value))));
  const camera = {
    name: page.name, matrix, reachM: Math.max(1000, farthest * 1.1),
    hiddenTags: page.useHiddenLayers === false ? [] : page.hiddenLayers,
  };
  if (page.parallel) return page.orthoHeight > 0 ? { ...camera, projection: "parallel", heightM: page.orthoHeight * METRES_PER_INCH } : null;
  // SketchUp's angle is taken as the vertical one (docs/skp-reader.md, "For the chosen reader").
  return page.fov > 0 && page.fov < 180 ? { ...camera, projection: "perspective", fovDeg: page.fov } : null;
}
