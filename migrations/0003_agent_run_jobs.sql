-- 0003: link agent runs to the job that started them (Phase 03), so a retried job never
-- drafts twice: a job whose run already finished skips. Re-runs a person asks for are new jobs.
ALTER TABLE agent_runs ADD COLUMN job_id uuid REFERENCES jobs (id);
CREATE INDEX agent_runs_job_idx ON agent_runs (job_id);
