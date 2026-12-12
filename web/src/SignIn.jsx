// @ts-check
import { useId, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { api } from './api.js';
import { Status } from './Status.jsx';
import { useApi } from './use-api.js';

/** Messages for `?signInError=`, set by the server when a sign-in fails. */
const SIGN_IN_ERRORS = /** @type {Record<string, string>} */ ({
  failed: 'Sign-in did not work. Please try again.',
  expired: 'Sign-in took too long and expired. Please try again.',
});

/** The roles the dev sign-in form offers (the platform's five). */
const DEV_ROLES = ['requester', 'contributor', 'product-owner', 'auditor', 'platform-admin'];

/**
 * The sign-in screen: the provider's sign-in button, or (local only) the dev sign-in form.
 * @param {{ onSignedIn: () => void }} props Called once a dev sign-in has started a session.
 * @returns {import('react').ReactElement} The screen.
 */
export function SignIn({ onSignedIn }) {
  const methods = useApi('/auth/methods');
  const location = useLocation();
  const [params] = useSearchParams();
  // Own keys only, so a crafted `?signInError=constructor` shows nothing.
  const code = params.get('signInError') ?? '';
  const error = Object.hasOwn(SIGN_IN_ERRORS, code) ? SIGN_IN_ERRORS[code] : null;
  const returnTo = `/app${location.pathname}`;
  const offered =
    methods.status === 'ready'
      ? /** @type {{ provider: boolean, devSignIn: boolean }} */ (methods.data)
      : { provider: false, devSignIn: false };
  return (
    <main className="narrow">
      <h1>AI SDLC platform</h1>
      {error === null ? null : (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <Status load={methods} />
      {offered.provider ? (
        <a className="button" href={`/auth/login?returnTo=${encodeURIComponent(returnTo)}`}>
          Sign in
        </a>
      ) : null}
      {offered.devSignIn ? <DevSignIn onSignedIn={onSignedIn} /> : null}
    </main>
  );
}

/**
 * Local and test only: start a session as anyone, with any roles, without an identity provider.
 * @param {{ onSignedIn: () => void }} props Called once signed in.
 * @returns {import('react').ReactElement} The form.
 */
function DevSignIn({ onSignedIn }) {
  const id = useId();
  const [roles, setRoles] = useState(['requester', 'contributor', 'product-owner']);
  const [error, setError] = useState(/** @type {string | null} */ (null));
  /** @param {import('react').FormEvent<HTMLFormElement>} event Submit. */
  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api('/auth/dev-sign-in', {
        method: 'POST',
        body: {
          userId: form.get('userId'),
          name: form.get('name'),
          email: form.get('email'),
          roles,
        },
      });
      onSignedIn();
    } catch (failure) {
      setError(/** @type {Error} */ (failure).message);
    }
  };
  /** @param {string} role Role to add or remove. */
  const toggle = (role) =>
    setRoles((now) => (now.includes(role) ? now.filter((r) => r !== role) : [...now, role]));
  return (
    <form onSubmit={submit} className="stack">
      <h2>Dev sign-in (local only)</h2>
      <label htmlFor={`${id}-user`}>User ID</label>
      <input id={`${id}-user`} name="userId" required defaultValue="u-owner" />
      <label htmlFor={`${id}-name`}>Name</label>
      <input id={`${id}-name`} name="name" required defaultValue="Synthetic Owner" />
      <label htmlFor={`${id}-email`}>Email</label>
      <input
        id={`${id}-email`}
        name="email"
        type="email"
        required
        defaultValue="owner@example.com"
      />
      <fieldset>
        <legend>Roles</legend>
        {DEV_ROLES.map((role) => (
          <label key={role} className="inline">
            <input type="checkbox" checked={roles.includes(role)} onChange={() => toggle(role)} />{' '}
            {role}
          </label>
        ))}
      </fieldset>
      {error === null ? null : (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit">Sign in</button>
    </form>
  );
}
