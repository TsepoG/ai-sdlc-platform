// @ts-check

/**
 * What to show while a load is not ready: a loading line or the error. Null once it is ready.
 * @param {{ load: { status: string, error?: Error } }} props The load.
 * @returns {import('react').ReactElement | null} The status, if any.
 */
export function Status({ load }) {
  if (load.status === 'loading') {
    return <p aria-live="polite">Loading…</p>;
  }
  if (load.status === 'error') {
    return (
      <p role="alert" className="error">
        {load.error?.message}
      </p>
    );
  }
  return null;
}
