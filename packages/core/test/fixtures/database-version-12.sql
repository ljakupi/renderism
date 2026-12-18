-- The tables of a database at version 12, as the code before issue #151 made them (from its sqlite_master).
CREATE TABLE projects (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    building_type TEXT NOT NULL DEFAULT '', style_notes TEXT NOT NULL DEFAULT '',
    stage TEXT NOT NULL DEFAULT 'upload', budget_usd REAL NOT NULL DEFAULT 25,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, start_mode TEXT, brief_scene TEXT NOT NULL DEFAULT '', brief_look TEXT NOT NULL DEFAULT '', brief_views TEXT NOT NULL DEFAULT '', sides TEXT, sun TEXT, shared_elements TEXT);
CREATE TABLE inputs (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL, filename TEXT NOT NULL,
    rel_path TEXT NOT NULL, mime TEXT NOT NULL DEFAULT '', size_bytes INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, width INTEGER, height INTEGER);
CREATE TABLE jobs (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, type TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
    progress REAL NOT NULL DEFAULT 0, message TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL DEFAULT '{}',
    result TEXT, error TEXT, created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER, reason TEXT);
CREATE TABLE artifacts (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL, rel_path TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '', meta TEXT NOT NULL DEFAULT '{}', job_id TEXT, created_at INTEGER NOT NULL);
CREATE TABLE approvals (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'gate', title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL, resolved_at INTEGER);
CREATE TABLE cost_ledger (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, provider TEXT NOT NULL, kind TEXT NOT NULL,
    amount_usd REAL NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, turn_id TEXT, view TEXT);
CREATE TABLE agent_sessions (
    project_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE messages (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE INDEX idx_inputs_project ON inputs(project_id);
CREATE INDEX idx_jobs_project ON jobs(project_id, created_at);
CREATE INDEX idx_artifacts_project ON artifacts(project_id, created_at);
CREATE INDEX idx_approvals_project ON approvals(project_id, created_at);
CREATE INDEX idx_cost_project ON cost_ledger(project_id);
CREATE INDEX idx_messages_project ON messages(project_id, created_at);
CREATE TABLE views (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, input_id TEXT, rel_path TEXT NOT NULL,
    name TEXT NOT NULL, view_group TEXT, position INTEGER NOT NULL, included INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, review TEXT, review_note TEXT NOT NULL DEFAULT '');
CREATE INDEX idx_views_project ON views(project_id, position);
CREATE UNIQUE INDEX idx_views_input ON views(input_id) WHERE input_id IS NOT NULL;
CREATE INDEX idx_cost_turn ON cost_ledger(turn_id);
CREATE TABLE marks (
    id TEXT NOT NULL, project_id TEXT NOT NULL, view_id TEXT NOT NULL, position INTEGER NOT NULL,
    shape TEXT NOT NULL, kind TEXT NOT NULL, points TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (project_id, id));
CREATE INDEX idx_marks_view ON marks(view_id);
CREATE TABLE requested_changes (
    project_id TEXT PRIMARY KEY, id TEXT NOT NULL, changes TEXT NOT NULL, confirmed INTEGER NOT NULL DEFAULT 0);
