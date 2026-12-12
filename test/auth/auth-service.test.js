// @ts-check
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuthService, hashToken } from '../../src/auth/index.js';
import { createTestDatabase } from '../db/test-database.js';

const LIFETIMES = { idleMs: 2 * 3_600_000, maxMs: 12 * 3_600_000 };
const PROFILE = { subject: 'sub-1', email: 'owner@example.com', displayName: 'Synthetic Owner' };
const START = new Date('2026-12-12T08:00:00Z');

/** @type {import('../db/test-database.js').TestDatabase} */
let db;
/** @type {Date} */
let clock;
/** @type {import('../../src/auth/index.js').AuthService} */
let auth;

beforeAll(async () => {
  db = await createTestDatabase();
});

afterAll(async () => {
  await db.close();
});

beforeEach(() => {
  clock = START;
  auth = createAuthService({ pool: db.pool, lifetimes: LIFETIMES, now: () => clock });
});

/**
 * Move the clock forward.
 * @param {number} ms Milliseconds.
 * @returns {void}
 */
function advance(ms) {
  clock = new Date(clock.getTime() + ms);
}

/**
 * Audit events of one action.
 * @param {string} action Action.
 * @returns {Promise<Record<string, unknown>[]>} Rows.
 */
async function auditRows(action) {
  const { rows } = await db.pool.query('SELECT * FROM audit_events WHERE action = $1', [action]);
  return rows;
}

describe('AuthService sign-in', () => {
  it('records the user, starts a session and stores only the hash of its token', async () => {
    const { token, expiresAt, user } = await auth.signIn(PROFILE, ['product-owner'], 'oidc');

    const { rows } = await db.pool.query('SELECT * FROM sessions WHERE user_id = $1', [user.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).toBe(hashToken(token));
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(expiresAt).toEqual(new Date(START.getTime() + LIFETIMES.maxMs));
  });

  it('keeps one user per subject and refreshes their name and email', async () => {
    const first = await auth.signIn({ ...PROFILE, subject: 'sub-2' }, [], 'oidc');
    const second = await auth.signIn(
      { subject: 'sub-2', email: 'new@example.com', displayName: 'New Name' },
      [],
      'oidc',
    );

    expect(second.user).toEqual({
      id: first.user.id,
      email: 'new@example.com',
      displayName: 'New Name',
    });
  });

  it('audits the sign-in with the method and roles, never the token', async () => {
    const { token, user } = await auth.signIn(
      { ...PROFILE, subject: 'sub-3' },
      ['auditor'],
      'oidc',
    );

    const events = (await auditRows('user.signed_in')).filter((row) => row.actor_id === user.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actor_type: 'user',
      entity_type: 'user',
      entity_id: user.id,
      data: { method: 'oidc', roles: ['auditor'] },
    });
    expect(JSON.stringify(events)).not.toContain(token);
  });
});

describe('AuthService sessions', () => {
  it('finds the live session with the user and roles', async () => {
    const { token, user } = await auth.signIn(PROFILE, ['requester'], 'dev');

    expect(await auth.findSession(token)).toEqual({ user, roles: ['requester'] });
  });

  it('finds nothing for an unknown token', async () => {
    expect(await auth.findSession('not-a-token')).toBeUndefined();
  });

  it('ends a session left idle for the idle timeout', async () => {
    const { token } = await auth.signIn(PROFILE, ['requester'], 'dev');

    advance(LIFETIMES.idleMs);

    expect(await auth.findSession(token)).toBeUndefined();
  });

  it('keeps a session in use alive past the idle timeout, recording when it was seen', async () => {
    const { token } = await auth.signIn(PROFILE, ['requester'], 'dev');
    advance(LIFETIMES.idleMs - 60_000);
    await auth.findSession(token);

    advance(60_000);

    expect(await auth.findSession(token)).toBeDefined();
  });

  it('does not write last seen more than once a minute', async () => {
    const { token } = await auth.signIn(PROFILE, ['requester'], 'dev');
    advance(30_000);

    await auth.findSession(token);

    const { rows } = await db.pool.query(
      'SELECT last_seen_at FROM sessions WHERE token_hash = $1',
      [hashToken(token)],
    );
    expect(rows[0].last_seen_at).toEqual(START);
  });

  it('ends a session at its absolute expiry however busy it is', async () => {
    const { token } = await auth.signIn(PROFILE, ['requester'], 'dev');
    for (let hour = 1; hour < 12; hour += 1) {
      advance(3_600_000);
      expect(await auth.findSession(token)).toBeDefined();
    }

    advance(3_600_000);

    expect(await auth.findSession(token)).toBeUndefined();
  });
});

describe('AuthService pending sign-ins', () => {
  const REQUEST = { state: 'st', nonce: 'no', codeVerifier: 'cv', returnTo: '/app/' };

  it('stores a pending sign-in by the hash of its token and gives it back once', async () => {
    const token = await auth.saveAuthRequest(REQUEST);

    expect(await auth.takeAuthRequest(token)).toEqual(REQUEST);
    expect(await auth.takeAuthRequest(token)).toBeUndefined();
  });

  it('refuses a pending sign-in older than ten minutes', async () => {
    const token = await auth.saveAuthRequest(REQUEST);

    advance(600_000);

    expect(await auth.takeAuthRequest(token)).toBeUndefined();
  });
});

describe('AuthService sign-out and clean-up', () => {
  it('deletes the session and audits the sign-out', async () => {
    const { token, user } = await auth.signIn({ ...PROFILE, subject: 'sub-out' }, [], 'dev');

    await auth.signOut(token);

    expect(await auth.findSession(token)).toBeUndefined();
    const events = (await auditRows('user.signed_out')).filter((row) => row.actor_id === user.id);
    expect(events).toHaveLength(1);
  });

  it('audits nothing when the session was already gone', async () => {
    const before = (await auditRows('user.signed_out')).length;

    await auth.signOut('unknown-token');

    expect(await auditRows('user.signed_out')).toHaveLength(before);
  });

  it('deletes expired and idle sessions and unfinished sign-ins, keeping live ones', async () => {
    await db.pool.query('DELETE FROM sessions');
    const old = await auth.signIn(PROFILE, [], 'dev');
    await db.pool.query(
      `INSERT INTO auth_requests (token_hash, state, nonce, code_verifier, return_to, expires_at)
       VALUES ($1, 's', 'n', 'v', '/', $2)`,
      [hashToken('pending'), new Date(START.getTime() + 600_000)],
    );
    advance(LIFETIMES.idleMs);
    const live = await auth.signIn(PROFILE, [], 'dev');

    expect(await auth.deleteExpired()).toEqual({ sessions: 1, authRequests: 1 });
    expect(await auth.findSession(live.token)).toBeDefined();
    expect(await auth.findSession(old.token)).toBeUndefined();
  });
});
