import { integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const id = () => text("id").primaryKey();
const createdAt = () => integer("created_at").notNull();
const projectId = () => text("project_id").notNull();

export const projects = sqliteTable("projects", {
  id: id(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  buildingType: text("building_type").notNull().default(""),
  styleNotes: text("style_notes").notNull().default(""),
  stage: text("stage").notNull().default("upload"),
  budgetUsd: real("budget_usd").notNull().default(25),
  /** How the project starts: null until chosen in the upload step. */
  startMode: text("start_mode"),
  /** The render brief: what the building is made of, and the photographic look. Every render prompt includes both. */
  briefScene: text("brief_scene").notNull().default(""),
  briefLook: text("brief_look").notNull().default(""),
  /** The view map: where each camera stands, and which elements the views share. Written before the first render. */
  briefViews: text("brief_views").notNull().default(""),
  /** The names of what more than one view shows, as the view map gives them, as a JSON list; null while none was saved. */
  sharedElements: text("shared_elements"),
  /** The sides of the building and the cameras of the views (`BuildingSides`), and the one sun set against them (`StoredSun`), as JSON; null until there are any. */
  sides: text("sides"),
  sun: text("sun"),
  createdAt: createdAt(),
  updatedAt: integer("updated_at").notNull(),
});

export const inputs = sqliteTable("inputs", {
  id: id(),
  projectId: projectId(),
  kind: text("kind").notNull(),
  filename: text("filename").notNull(),
  relPath: text("rel_path").notNull(),
  mime: text("mime").notNull().default(""),
  sizeBytes: integer("size_bytes").notNull().default(0),
  /** Pixels as the image is displayed (after a photo's rotation); null for a file that is not a readable image, or not yet measured. */
  width: integer("width"),
  height: integer("height"),
  createdAt: createdAt(),
});

export const jobs = sqliteTable("jobs", {
  id: id(),
  projectId: projectId(),
  type: text("type").notNull(),
  status: text("status").notNull().default("queued"),
  progress: real("progress").notNull().default(0),
  message: text("message").notNull().default(""),
  payload: text("payload").notNull().default("{}"),
  result: text("result"),
  error: text("error"),
  /** A failed job's reason for the architect; `error` keeps the technical text. */
  reason: text("reason"),
  /** Whether a restart of the app interrupted it and it was queued again: that happens once. */
  requeued: integer("requeued", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
  startedAt: integer("started_at"),
  finishedAt: integer("finished_at"),
});

export const artifacts = sqliteTable("artifacts", {
  id: id(),
  projectId: projectId(),
  kind: text("kind").notNull(),
  relPath: text("rel_path").notNull(),
  label: text("label").notNull().default(""),
  meta: text("meta").notNull().default("{}"),
  jobId: text("job_id"),
  createdAt: createdAt(),
});

export const approvals = sqliteTable("approvals", {
  id: id(),
  projectId: projectId(),
  kind: text("kind").notNull().default("gate"),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  status: text("status").notNull().default("pending"),
  note: text("note").notNull().default(""),
  createdAt: createdAt(),
  resolvedAt: integer("resolved_at"),
});

export const costLedger = sqliteTable("cost_ledger", {
  id: id(),
  projectId: projectId(),
  provider: text("provider").notNull(),
  kind: text("kind").notNull(),
  amountUsd: real("amount_usd").notNull(),
  meta: text("meta").notNull().default("{}"),
  /** The request the charge belongs to: the id of the user's message that started the turn. Null outside a turn (a 4K click) and for older charges. */
  turnId: text("turn_id"),
  /** The image of the view an image was made of, as in a render's meta.source. */
  view: text("view"),
  createdAt: createdAt(),
});

export const agentSessions = sqliteTable("agent_sessions", {
  projectId: text("project_id").primaryKey(),
  sessionId: text("session_id").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const messages = sqliteTable("messages", {
  id: id(),
  projectId: projectId(),
  role: text("role").notNull(),
  kind: text("kind").notNull(),
  data: text("data").notNull().default("{}"),
  createdAt: createdAt(),
});

/** The shot list: every view of a project, whatever its origin, with its name, group, place and whether it is rendered. */
export const views = sqliteTable("views", {
  id: id(),
  projectId: projectId(),
  /** The uploaded file the view comes from; null for views of other origins. */
  inputId: text("input_id"),
  /** The image the view is rendered from; a render's meta.source. */
  relPath: text("rel_path").notNull(),
  name: text("name").notNull(),
  /** "exterior", "interior", or null until someone sorts it. */
  group: text("view_group"),
  position: integer("position").notNull(),
  included: integer("included", { mode: "boolean" }).notNull().default(true),
  /** The user's decision on the chosen render: "approved", "needs-changes", or null for none yet. */
  review: text("review"),
  /** What needs changing; "" unless review is "needs-changes". */
  reviewNote: text("review_note").notNull().default(""),
  createdAt: createdAt(),
  /** JSON: where a view of the 3D model comes from (`modelViewSource`); null for a view of an uploaded image. */
  source: text("source"),
  /** Raised by every change of the source; 1 for a new view and for every image view. */
  revision: integer("revision").notNull().default(1),
});

/** Every source a view of the 3D model has had, with the keys later results are made stale by. */
export const viewRevisions = sqliteTable("view_revisions", {
  id: id(),
  projectId: projectId(),
  viewId: text("view_id").notNull(),
  revision: integer("revision").notNull(),
  /** JSON: the view's source at this revision. */
  source: text("source").notNull(),
  geometryKey: text("geometry_key").notNull(),
  /** Null while the view has no camera. */
  cameraKey: text("camera_key"),
  createdAt: createdAt(),
}, (table) => [uniqueIndex("idx_view_revisions_view").on(table.viewId, table.revision)]);

/** What the user drew on a view. The id comes from the page, so it is unique within its project only. */
export const marks = sqliteTable("marks", {
  id: text("id").notNull(),
  projectId: projectId(),
  viewId: text("view_id").notNull(),
  /** The mark's place among those of its view. */
  position: integer("position").notNull(),
  shape: text("shape").notNull(),
  kind: text("kind").notNull(),
  /** JSON: [x, y] pairs, as fractions of the view's displayed width and height. */
  points: text("points").notNull(),
  note: text("note").notNull().default(""),
}, (table) => [primaryKey({ columns: [table.projectId, table.id] })]);

/** The project's one list of requested changes, made from the marks. */
export const requestedChanges = sqliteTable("requested_changes", {
  projectId: text("project_id").primaryKey(),
  /** Another one for every list, so a yes counts for the list that was shown. */
  id: text("id").notNull(),
  /** JSON: `storedChanges` in marks.ts. */
  changes: text("changes").notNull(),
  confirmed: integer("confirmed", { mode: "boolean" }).notNull().default(false),
});
