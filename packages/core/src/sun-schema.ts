// What a sun and the sides of a building have to be, whoever sends them, and reading them from a project's row.
import { z } from "zod";
import { SUN_LIGHTS, type BuildingSides, type StoredSun } from "./sun.ts";

const DIRECTION = "A direction is given in degrees, from 0 up to but not including 360.";
const angle = z.number({ error: DIRECTION }).min(0, DIRECTION).lt(360, DIRECTION);
const HEIGHT = "The height of the sun is given in degrees above the horizon, from 0 to 90.";

export const sunInput = z.object({
  direction: angle,
  height: z.number({ error: HEIGHT }).min(0, HEIGHT).max(90, HEIGHT),
  light: z.enum(SUN_LIGHTS, { error: "The light is clear, soft or overcast." }),
}, { error: "That sun could not be read, so it was not saved." });

/** The longest name of a side, in characters: it stands in every request and beside the diagram. */
export const MAX_SIDE_NAME = 60;
const sideName = z.string({ error: "Every side needs a name." }).trim().min(1, "Every side needs a name.")
  .max(MAX_SIDE_NAME, `The name of a side can be at most ${MAX_SIDE_NAME} characters long.`)
  .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u, "The name of a side is one line of plain text.");

/** A building has at least one side here, and no more than can be told apart by a direction. */
const MAX_SIDES = 12;
export const buildingSides = z.object({
  sides: z.array(z.object({ name: sideName, faces: angle })).min(1, "At least one side of the building is needed.").max(MAX_SIDES, `A building can have at most ${MAX_SIDES} sides here; leave out short returns.`),
  cameras: z.array(z.object({ view: z.string(), looks: angle, shows: z.array(sideName).max(MAX_SIDES) })).max(200),
  north: angle.nullable(),
});
/** As `setSides` takes them: `north` left out keeps what is known of it. */
export const buildingSidesInput = buildingSides.extend({ north: angle.nullable().optional() });

const storedSun = sunInput.extend({ by: z.enum(["user", "assistant"]) });

/** The sun and the sides as a project's row holds them, as JSON. */
export const sunFromRow = (value: string | null): StoredSun | null => (value === null ? null : storedSun.parse(JSON.parse(value)));
export const sidesFromRow = (value: string | null): BuildingSides | null => (value === null ? null : buildingSides.parse(JSON.parse(value)));
