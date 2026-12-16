// Issue #115 (W25 · Sun control for uploaded images): the contract of the sun, for the tests of every
// package. Exported by @renderism/core; what needs no database also by @renderism/core/sun, which the
// browser can load.
//
// Every angle is in degrees from 0 up to (not including) 360, clockwise as seen from above, all from the same zero.
//
//   BuildingSides: the view map as data, written by the assistant beside the text one (a project of one
//     apartment uses the sides of that apartment). `sides`: each side's name and where it faces.
//     `cameras`: for a view (its file), where the camera `looks`, and which sides it `shows`: outside, the
//     sides of the building in the picture; inside, the sides whose windows are in the picture. `north`
//     is where north is, null unless the user has said so.
//   Sun: `direction` is where the sun stands, `height` is degrees above the horizon, 0 to 90.
//
//   setSides(projectId, sides): Project     stored as project.sides (null until there are any)
//   setSun(projectId, sun, by?): Project    stored as project.sun = { ...sun, by } (null until there is
//     one); `by` is "user" unless the assistant chose it. Needs project.sides.
//     Sides written anew may count from another zero: the sun keeps its place on the building, told by the
//     sides or the views both have in common. Having neither is refused while there is a sun. `north` left
//     out keeps what is known of it when they have something in common, and is null when they have not.
//     A camera that is sent replaces the one its view had. The camera of a view that is left out is kept,
//     counted from the same zero as the rest, while the view is in the project and every side it shows is
//     among the sides; otherwise it goes.
//     Both refuse what is not valid, with a sentence and nothing stored, and tell open pages (project.updated).
//   sunName(sun, sides): string             the sun against the building, as the user reads it: how high,
//     the light, the side it comes from, or both sides when it stands midway between two that are less than
//     half a turn apart. Elsewhere, as with few sides known, it is placed "clockwise of" or "anticlockwise
//     of" a side, as seen from above, with the degrees before it ("about 50° clockwise of the street side"),
//     or "opposite" one. Suns more than 45 degrees apart have different names. Compass names only when
//     `north` is known.
//   sunInView(sun, sides, view): string     the sun as the request of that view states it. It holds
//     sunName(sun, sides), the same in every view, and then for this camera:
//       where the light comes from: "left", "right", "behind the camera", "towards the camera" (against
//         the light); midway between two of them, both;
//       outside, "<side> is lit" or "<side> is in shade" for each side the view shows;
//       inside, that the sun comes through the windows of a shown side it stands before, or "no direct sun".
//     Overcast has no lit and no shaded sides. A view without a camera in `cameras` gets no words for
//     the frame and no claim on its sides.
//   viewsWithOtherSun(views, renders, sun): View[]   the included views whose render (chosenRender) was
//     made with another sun than this one, or with none on record; none while `sun` is null. `renders`
//     are newest first, as renderAgain of drawn-changes takes them.
//
//   A render records the sun it was made with: meta.sun = { direction, height, light, name }.
import type { Artifact, Project } from "../../src/index.ts";

export type SunLight = "clear" | "soft" | "overcast";
export type Sun = { direction: number; height: number; light: SunLight };
export type StoredSun = Sun & { by: "user" | "assistant" };
export type BuildingSides = { sides: { name: string; faces: number }[]; cameras: { view: string; looks: number; shows: string[] }[]; north: number | null };
export type SunProject = Project & { sun: StoredSun | null; sides: BuildingSides | null };
type ViewLike = { relPath: string; group: "exterior" | "interior" | null };
export type SunApi = {
  setSides(projectId: string, sides: BuildingSides): SunProject;
  setSun(projectId: string, sun: Sun, by?: StoredSun["by"]): SunProject;
  sunName(sun: Sun, sides: BuildingSides): string;
  sunInView(sun: Sun, sides: BuildingSides, view: ViewLike): string;
  viewsWithOtherSun<V extends { relPath: string; included: boolean }>(views: readonly V[], renders: readonly Pick<Artifact, "kind" | "meta">[], sun: Sun | null): V[];
};

/** The functions of @renderism/core this issue adds, typed here so that the tests load before they exist. */
export const sunOf = (core: object) => core as unknown as SunApi;
/** A project as it is stored now, with the fields this issue adds. */
export const storedIn = (core: { requireProject(id: string): Project }, id: string) => core.requireProject(id) as SunProject;

export const SIDES = [{ name: "street side", faces: 0 }, { name: "car park side", faces: 90 }, { name: "garden side", faces: 180 }, { name: "neighbour side", faces: 270 }];
/** The sides of a building and three cameras: at the street, in the garden, and at the corner of street and neighbour. */
export const sidesOf = (street: string, garden: string, corner: string): BuildingSides => ({
  sides: SIDES,
  cameras: [
    { view: street, looks: 180, shows: ["street side"] },
    { view: garden, looks: 0, shows: ["garden side"] },
    { view: corner, looks: 135, shows: ["street side", "neighbour side"] },
  ],
  north: null,
});
export const sun = (direction: number, rest: Partial<Sun> = {}): Sun => ({ direction, height: 20, light: "clear", ...rest });
