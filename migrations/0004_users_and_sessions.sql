-- 0004: people who sign in, their server-side sessions, and pending sign-ins (Phase 04, ADR 0007).
-- Sessions and sign-in requests are short-lived working data, not history: they are deleted when
-- they expire. What happened is in the audit trail (user.signed_in, user.signed_out).

-- Audit events about people and their sessions.
ALTER DOMAIN entity_type DROP CONSTRAINT entity_type_check;
ALTER DOMAIN entity_type ADD CONSTRAINT entity_type_check CHECK (VALUE IN (
  'initiative', 'stage_run', 'step_run', 'artifact', 'artifact_version', 'review_package',
  'gate_run', 'decision', 'open_question', 'comment', 'job', 'external_link', 'agent_run', 'user'
));

-- One row per person, keyed by the identity provider's stable subject. Their `id` is the actor
-- ID in versions, decisions and audit events; the UI shows `display_name`.
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text NOT NULL UNIQUE CHECK (length(subject) BETWEEN 1 AND 255),
  email text NOT NULL,
  display_name text NOT NULL,
  created_at timestamptz NOT NULL,
  last_sign_in_at timestamptz NOT NULL
);

-- Only the SHA-256 of the session token is stored: a database read never yields a usable cookie.
-- Roles are copied from the ID token at sign-in.
CREATE TABLE sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid NOT NULL REFERENCES users (id),
  roles text[] NOT NULL,
  created_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- A sign-in started at /auth/login and not yet finished at /auth/callback: what the callback must
-- check (state, nonce) and prove (the PKCE verifier). Used once, then deleted.
CREATE TABLE auth_requests (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  state text NOT NULL,
  nonce text NOT NULL,
  code_verifier text NOT NULL,
  return_to text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX auth_requests_expires_idx ON auth_requests (expires_at);
