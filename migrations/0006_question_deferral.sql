-- 0006: questions that converge (Brief template v3). A question can now also be:
--   deferred    left for the next stage to settle; needs no answer now and never blocks
--   superseded  replaced by a later draft that no longer asks it
-- Both changes are audited (question.deferred, question.superseded).
ALTER TABLE open_questions DROP CONSTRAINT open_questions_status_check;
ALTER TABLE open_questions ADD CONSTRAINT open_questions_status_check
  CHECK (status IN ('open', 'answered', 'deferred', 'superseded'));
ALTER TABLE open_questions ADD CONSTRAINT open_questions_deferred_not_blocking
  CHECK (status <> 'deferred' OR NOT blocking);
-- The agent's order, most important first. Questions of one draft share a timestamp.
ALTER TABLE open_questions ADD COLUMN position integer NOT NULL DEFAULT 0;
