// @ts-check
import { NavLink } from 'react-router';
import { signOut } from './api.js';
import { useApi } from './use-api.js';

/** Shown on every page where only synthetic data may be used and drafts go to the model. */
export const DATA_BANNER = 'Dev: synthetic data only. Drafts are sent to Anthropic.';

/**
 * The frame around every signed-in screen: the data banner where it applies, navigation, who is
 * signed in, and sign-out.
 * @param {{ me: { name: string, roles: string[] }, children: import('react').ReactNode }} props Person
 *   and screen.
 * @returns {import('react').ReactElement} The layout.
 */
export function Layout({ me, children }) {
  const permissions = useApi('/me/permissions');
  const info = useApi('/platform-info');
  const showBanner =
    info.status === 'ready' &&
    /** @type {import('./types.js').PlatformInfo} */ (info.data).dataConfirmationRequired;
  /**
   * Whether the caller's roles allow an action anywhere.
   * @param {string} action Action.
   * @returns {boolean} True when allowed.
   */
  const may = (action) =>
    permissions.status === 'ready' &&
    /** @type {Record<string, boolean>} */ (permissions.data)[action] === true;
  return (
    <>
      {showBanner ? (
        <p className="data-banner" role="note">
          {DATA_BANNER}
        </p>
      ) : null}
      <header className="top">
        <span className="brand">AI SDLC platform</span>
        <nav aria-label="Main">
          <NavLink to="/" end>
            Inbox
          </NavLink>
          <NavLink to="/initiatives" end>
            Initiatives
          </NavLink>
          {may('initiative.create') ? <NavLink to="/initiatives/new">New request</NavLink> : null}
          {may('trial.read') ? <NavLink to="/trial">Trial</NavLink> : null}
        </nav>
        <span className="who">
          {me.name} <small>({me.roles.join(', ')})</small>
        </span>
        <button type="button" onClick={signOut}>
          Sign out
        </button>
      </header>
      <main>{children}</main>
    </>
  );
}
