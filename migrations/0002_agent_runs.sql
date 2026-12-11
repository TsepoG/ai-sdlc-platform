-- 0002: agent runs (Phase 03). Names no schema, like 0001.

-- Agent runs are audited as their own entity.
ALTER DOMAIN entity_type DROP CONSTRAINT entity_type_check;
ALTER DOMAIN entity_type ADD CONSTRAINT entity_type_check CHECK (VALUE IN (
  'initiative', 'stage_run', 'step_run', 'artifact', 'artifact_version', 'review_package',
  'gate_run', 'decision', 'open_question', 'comment', 'job', 'external_link', 'agent_run'
));

-- A drafting step whose agent failed after its retries waits, paused, for someone to re-run it
-- (core-design section 5: an agent error pauses, it never reworks upstream).
ALTER TABLE step_runs DROP CONSTRAINT step_runs_state_check;
ALTER TABLE step_runs ADD CONSTRAINT step_runs_state_check
  CHECK (state IN ('pending', 'running', 'waiting', 'done', 'failed', 'skipped', 'paused'));

-- Which cycle a run drafted for, how it ended and when. A run whose stage moved on while it was
-- drafting is superseded and writes nothing. error_code is a reason code, never a message.
ALTER TABLE agent_runs DROP CONSTRAINT agent_runs_status_check;
ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_status_check
  CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'superseded'));
ALTER TABLE agent_runs
  ADD COLUMN cycle integer CHECK (cycle > 0),
  ADD COLUMN error_code text,
  ADD COLUMN started_at timestamptz,
  ADD COLUMN completed_at timestamptz;
CREATE INDEX agent_runs_stage_run_idx ON agent_runs (stage_run_id);

-- Per-job attempt limit; NULL uses the worker's default. Agent runs use a small limit because
-- each attempt can cost model tokens.
ALTER TABLE jobs ADD COLUMN max_attempts integer CHECK (max_attempts > 0);
