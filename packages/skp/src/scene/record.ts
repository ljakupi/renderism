// What the SketchUp reader writes into import.json: the record of every reader, with the settings of the file
// and what stands round the building.
import { importRecordSchema, provenanceSchema } from "@renderism/scene";
import { z } from "zod";
import { siteSchema } from "../model/format.ts";
import { sunSettingsSchema } from "./settings.ts";

/** Who the reader is. Another version reads every file anew. */
export const ADAPTER = { id: "sketchup-openskp", version: "1" };

export const skpImportRecordSchema = importRecordSchema.extend({
  /** Told from the geometry; null when it could not be. */
  site: siteSchema.extend({ provenance: provenanceSchema }).nullable(),
  /**
   * The sun settings as the file has them, for the architect to confirm. `geoReferenced` is false for the
   * location that SketchUp gives every new model. Private: the location is never sent to an outside service.
   */
  settingsFromFile: sunSettingsSchema.extend({ geoReferenced: z.boolean(), provenance: provenanceSchema }).optional(),
});
export type SkpImportRecord = z.infer<typeof skpImportRecordSchema>;
