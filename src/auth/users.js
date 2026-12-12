// @ts-check

/**
 * @typedef {object} UserProfile
 * @property {string} subject The identity provider's stable ID for the person.
 * @property {string} email Email address.
 * @property {string} displayName Name shown in the UI.
 */

/**
 * Record a person at sign-in: create them the first time, otherwise refresh their email and name
 * (they may change at the provider) and the sign-in time.
 * @param {import('./session-store.js').Db} db Pool or transaction.
 * @param {UserProfile} profile Who signed in.
 * @param {Date} now Current time.
 * @returns {Promise<import('./session-store.js').SessionUser>} The user.
 */
export async function upsertUser(db, { subject, email, displayName }, now) {
  const { rows } = await db.query(
    `INSERT INTO users (subject, email, display_name, created_at, last_sign_in_at)
     VALUES ($1, $2, $3, $4, $4)
     ON CONFLICT (subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name,
           last_sign_in_at = EXCLUDED.last_sign_in_at
     RETURNING id, email, display_name`,
    [subject, email, displayName, now],
  );
  return { id: rows[0].id, email: rows[0].email, displayName: rows[0].display_name };
}
