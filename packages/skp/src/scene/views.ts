// The saved scenes of a SketchUp file as views: the camera, what each scene hides and where it cuts.
import { hold, info, warn, type Camera, type Finding, type Occurrence, type Scene, type SectionPlane } from "@renderism/scene";
import type { Page, SkpModel } from "openskp";
import { METRES_PER_INCH, sceneCamera } from "../model/cameras.ts";
import { definitionsOf } from "../model/lineage.ts";
import { UNTAGGED, type PlacedObject } from "../model/objects.ts";
import type { FileSettings, SavedSceneSettings } from "./settings.ts";

type View = Scene["views"][number];
type Vector = [number, number, number];
/** The parts of the model, and the occurrences they became: one for each, in the same order. */
export type Placed = { objects: PlacedObject[]; occurrences: Occurrence[] };

/** The scenes that keep a camera. `boundsM` are two opposite corners of the model; `settings` is null when skppy read none. */
export function savedViews(model: SkpModel, placed: Placed, boundsM: [Vector, Vector], settings: FileSettings | null): { views: View[]; findings: Finding[] } {
  const views: View[] = [];
  const findings: Finding[] = [];
  const angleAssumed: string[] = [];
  const isHarmless = harmlessIds(model);
  for (const [i, page] of model.pages.entries()) {
    const read = settingsOf(page, i, model, settings);
    const camera = viewCamera(page, boundsM, read);
    if (!camera) continue;
    const id = `v${i + 1}`;
    if (camera.projection === "perspective" && typeof read?.fov_is_height !== "boolean") angleAssumed.push(id);
    const { ids, unresolved } = hiddenOccurrences(page, placed, isHarmless);
    if (unresolved) {
      findings.push(hold(
        "hidden-objects-unresolved",
        `The saved scene “${page.name}” hides something that could not be found in the model, so the view would show it.`,
        "In SketchUp, put what the scene hides on a tag of its own, switch that tag off in the scene and update the scene. Then save and add the file again.",
        [id],
      ));
    }
    if (showsWhatWasHidden(page, model, placed)) {
      findings.push(hold(
        "hidden-objects-unresolved",
        `The saved scene “${page.name}” shows something that was hidden when the file was saved, and the view would leave it out.`,
        "In SketchUp, open this scene, save the file and add it again. If scenes differ in what they hide, put each option on a tag of its own and switch the tags in the scenes instead.",
        [id],
      ));
    }
    const { planes, unread } = sectionPlanes(page, model, read);
    if (unread) findings.push(sectionHold(page.name, id, read !== null));
    views.push({ id, name: page.name, camera, hiddenLayers: hiddenLayers(page, model), hiddenOccurrences: ids, sectionPlanes: planes });
  }
  if (views.length) {
    findings.push(warn(
      "aspect-from-window",
      "SketchUp does not save the shape of the picture with a scene: it follows the window. The saved views have no proportions of their own.",
      "Choose the proportions of each view before it is rendered.",
      views.map((view) => view.id),
    ));
  }
  if (angleAssumed.length) {
    findings.push(info(
      "fov-axis-assumed",
      "The file could not be asked whether the camera's angle is measured over the height or the width of the picture. The height was taken, which is what SketchUp does unless it is set otherwise.",
      "Compare the view with its scene in SketchUp.",
      angleAssumed,
    ));
  }
  return { views, findings };
}

/** What skppy read of a scene. Null when it read other scenes than the reader, so that nothing is said of the wrong one. */
function settingsOf(page: Page, index: number, model: SkpModel, settings: FileSettings | null): SavedSceneSettings | null {
  const scene = settings?.scenes?.length === model.pages.length ? settings.scenes[index] : undefined;
  return scene && scene.name === page.name ? scene : null;
}

function viewCamera(page: Page, boundsM: [Vector, Vector], read: SavedSceneSettings | null): Camera | null {
  const camera = sceneCamera(page, boundsM);
  if (!camera || !page.eye || !page.target) return null;
  // The camera's own y axis: at a right angle to its direction also where the scene's is not.
  const up: Vector = [camera.matrix[1] ?? 0, camera.matrix[5] ?? 0, camera.matrix[9] ?? 0];
  const frame = { position: inMetres(page.eye), target: inMetres(page.target), up, aspect: null };
  return camera.projection === "parallel"
    ? { ...frame, projection: "parallel", heightM: camera.heightM }
    : { ...frame, projection: "perspective", fovDeg: camera.fovDeg, fovAxis: read?.fov_is_height === false ? "horizontal" : "vertical", shift: null };
}

const inMetres = ([x, y, z]: Vector): Vector => [x * METRES_PER_INCH, y * METRES_PER_INCH, z * METRES_PER_INCH];

/** The tags that are off in a scene. One that does not keep its tags leaves them as they are in the file. */
const hiddenLayers = (page: Page, model: SkpModel): string[] =>
  page.useHiddenLayers === false ? model.layers.filter((layer) => layer.hidden).map((layer) => layer.name) : page.hiddenLayers;

/** The parts a scene hides, and whether it hides something that is none of them. One that does not keep them leaves them as they are in the file. */
function hiddenOccurrences(page: Page, { objects, occurrences }: Placed, isHarmless: (id: number) => boolean): { ids: string[]; unresolved: boolean } {
  const idsWhere = (test: (object: PlacedObject) => boolean) => occurrences.filter((_, i) => objects[i] && test(objects[i])).map(({ id }) => id);
  const keepsObjects = page.useHiddenObjects !== false;
  const listed = new Set(keepsObjects || page.useHiddenGeometry !== false ? page.hiddenEntityIds : []);
  const parts = new Set(objects.map(({ entityId }) => entityId));
  return {
    ids: idsWhere(({ entityId, hidden }) => (keepsObjects ? entityId !== null && listed.has(entityId) : hidden)),
    unresolved: [...listed].some((id) => !parts.has(id) && !isHarmless(id)),
  };
}

/**
 * Whether a scene shows something that is hidden in the file. A scene that keeps what it hides says so of
 * everything directly in the model, and what it does not list it shows; what is hidden inside a group is
 * hidden in every scene.
 */
function showsWhatWasHidden(page: Page, model: SkpModel, { objects }: Placed): boolean {
  const listed = new Set(page.hiddenEntityIds);
  const off = new Set(hiddenLayers(page, model));
  const shows = (id: number | null, tag: string) => (id === null || !listed.has(id)) && !off.has(tag);
  if (page.useHiddenGeometry !== false && model.root.faces.some((face) => face.hidden && shows(face.id, face.layer || UNTAGGED))) return true;
  if (page.useHiddenObjects === false) return false;
  /** Per object, whether it is in a hidden part of the model that the scene shows. */
  const shown: boolean[] = [];
  for (const { parent, hidden, entityId, tag } of objects) {
    shown.push((parent === null ? hidden : shown[parent] === true) && shows(entityId, tag));
  }
  return objects.some(({ mesh }, i) => mesh !== null && shown[i]);
}

/** Whether an id is of something that no view shows anyway: an edge, or a face that is hidden in the model itself. */
function harmlessIds(model: SkpModel): (id: number) => boolean {
  let ids: Set<number> | undefined;
  return (id) => (ids ??= new Set(definitionsOf(model).flatMap(({ edges, faces }) => [...edges, ...faces.filter((face) => face.hidden)].map((entity) => entity.id)))).has(id);
}

/** The active cuts of a scene, and whether it has, or may have, one that is not among them. */
function sectionPlanes(page: Page, model: SkpModel, read: SavedSceneSettings | null): { planes: SectionPlane[]; unread: boolean } {
  if (page.useSectionPlanes === false) return { planes: [], unread: false };
  // The reader knows the section planes of a file, but not which of them a scene has switched on.
  if (!read?.section_planes) return { planes: [], unread: hasSectionPlanes(model) };
  const planes = read.section_planes.flatMap((plane) => planeInMetres(plane) ?? []);
  return { planes, unread: planes.length < read.section_planes.length || (read.other_section_planes ?? 0) > 0 };
}

export const hasSectionPlanes = (model: SkpModel): boolean => definitionsOf(model).some((definition) => definition.sectionPlanes.length > 0);

/**
 * A plane of SketchUp, ax + by + cz + d = 0 in inches. Its normal points to the viewer of the cut, so to the
 * side that is taken away, as in the scene contract (docs/skp-reader.md, "Section planes").
 */
function planeInMetres([a, b, c, d]: [number, number, number, number]): SectionPlane | null {
  const length = Math.hypot(a, b, c);
  if (!(length > 0)) return null;
  const normal: Vector = [a / length, b / length, c / length];
  const distance = (-d / length) * METRES_PER_INCH;
  return { point: [normal[0] * distance, normal[1] * distance, normal[2] * distance], normal };
}

const sectionHold = (scene: string, view: string, read: boolean): Finding => read
  ? hold(
    "section-plane-unapplied",
    `The saved scene “${scene}” has a section cut that cannot be used here, so the view would show more of the model than the scene does.`,
    "In SketchUp, place the section plane outside any group or component, switch it on and update the scene. Then save and add the file again.",
    [view],
  )
  : hold(
    "section-plane-unapplied",
    `The model has section planes, and it could not be read whether the saved scene “${scene}” is cut by one.`,
    "If the scene has no cut, delete the section planes in SketchUp, save and add the file again. If it has one, have the app set up again so that it can read section cuts.",
    [view],
  );
