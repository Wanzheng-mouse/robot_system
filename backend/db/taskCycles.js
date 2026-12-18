// Keep the cycle ledger in the same SQLite statement as the task transition.
// A retry creates another attempt of the same logical cycle. Resume reopens it.
export const cycleSchema = `
CREATE TABLE IF NOT EXISTS task_cycles (
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  cycle_no INTEGER NOT NULL, attempt INTEGER NOT NULL, status TEXT NOT NULL,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, ended_at TEXT,
  plan_run_id TEXT, object_ref TEXT, workpiece_id TEXT, capture_id TEXT,
  error_code TEXT, error_msg TEXT, PRIMARY KEY(task_id,attempt)
);
CREATE INDEX IF NOT EXISTS cycle_lookup ON task_cycles(task_id,status,cycle_no);
CREATE TRIGGER IF NOT EXISTS cycle_claim AFTER UPDATE OF status ON tasks
WHEN NEW.status='running' AND OLD.status='queued'
BEGIN
  INSERT INTO task_cycles(task_id,cycle_no,attempt,status,plan_run_id,object_ref,workpiece_id,capture_id)
  VALUES(NEW.id, 1+max(
    COALESCE((SELECT MAX(cycle_no) FROM task_cycles WHERE task_id=NEW.id AND status='completed'),0),
    COALESCE(CAST(json_extract(NEW.payload,'$.completedCycles') AS INTEGER),0)
  ), NEW.attempts,'running',NEW.plan_run_id,NEW.object_ref,
    json_extract(NEW.payload,'$.recipeSnapshot.part.code'),
    COALESCE(json_extract(NEW.config_snapshot,'$.captureId'),json_extract(NEW.payload,'$.captureId')))
  ON CONFLICT(task_id,attempt) DO UPDATE SET status='running',ended_at=NULL,error_code=NULL,error_msg=NULL
    WHERE status IN ('paused','interrupted');
END;
CREATE TRIGGER IF NOT EXISTS cycle_finish AFTER UPDATE OF status ON tasks
WHEN NEW.status IN ('completed','cancelled','failed','interrupted','paused','queued')
BEGIN
  UPDATE task_cycles SET
    status=CASE WHEN OLD.status='running' AND json_extract(NEW.payload,'$.completedCycles') >
        COALESCE(json_extract(OLD.payload,'$.completedCycles'),0) THEN 'completed'
        WHEN NEW.status='queued' THEN 'failed' ELSE NEW.status END,
    ended_at=CASE WHEN NEW.status='paused' AND NEW.payload=OLD.payload THEN NULL ELSE CURRENT_TIMESTAMP END,
    error_code=NEW.error_code,error_msg=NEW.error_msg
  WHERE task_id=NEW.id AND attempt=NEW.attempts AND status IN ('running','paused','interrupted')
    AND (NEW.status!='queued' OR OLD.status='running');
END;
CREATE TRIGGER IF NOT EXISTS cycle_cleanup AFTER DELETE ON tasks
BEGIN DELETE FROM task_cycles WHERE task_id=OLD.id; END;
CREATE TRIGGER IF NOT EXISTS freeze_task_config BEFORE UPDATE OF config_snapshot ON tasks
WHEN NEW.config_snapshot IS NOT OLD.config_snapshot
BEGIN SELECT RAISE(ABORT,'任务配置快照不可覆盖'); END;
`;
