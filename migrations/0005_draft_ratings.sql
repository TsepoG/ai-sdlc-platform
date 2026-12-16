-- 0005: trial feedback (Phase 05). A product owner rates how useful an agent's draft was; one
-- rating per person per run, which they can change. Each change is also audited (draft.rated).
CREATE TABLE draft_ratings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_run_id uuid NOT NULL REFERENCES agent_runs (id),
  initiative_id uuid NOT NULL REFERENCES initiatives (id),
  rater_id text NOT NULL,
  rating text NOT NULL CHECK (rating IN ('useful', 'partly_useful', 'not_useful')),
  comment text CHECK (comment IS NULL OR length(comment) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (agent_run_id, rater_id)
);
CREATE INDEX draft_ratings_initiative_idx ON draft_ratings (initiative_id);
