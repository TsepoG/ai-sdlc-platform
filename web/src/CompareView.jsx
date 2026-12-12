// @ts-check
import { Link, useParams } from 'react-router';
import { Status } from './Status.jsx';
import { useApi } from './use-api.js';

/**
 * Give each diff part a stable key: where it starts in the combined text, and its kind.
 * @param {import('./types.js').VersionDiff['parts']} parts Parts in order.
 * @returns {(import('./types.js').VersionDiff['parts'][number] & { key: string })[]} Keyed parts.
 */
function withKeys(parts) {
  const keyed = [];
  let offset = 0;
  for (const part of parts) {
    keyed.push({ ...part, key: `${part.change}-${offset}` });
    offset += part.text.length;
  }
  return keyed;
}

/**
 * A line diff of two versions of the same artifact, computed on the server.
 * @returns {import('react').ReactElement} The page.
 */
export function CompareView() {
  const { from, to } = useParams();
  const load = useApi(`/versions/${from}/diff/${to}`);
  if (load.status !== 'ready') {
    return <Status load={load} />;
  }
  const diff = /** @type {import('./types.js').VersionDiff} */ (load.data);
  const parts = withKeys(diff.parts);
  return (
    <>
      <h1>
        Version {diff.from.number} compared with version {diff.to.number}
      </h1>
      <p>
        <Link to={`/versions/${diff.to.id}`}>Back to version {diff.to.number}</Link>
      </p>
      <p className="muted">
        <del>Removed lines</del> · <ins>added lines</ins>
      </p>
      <pre className="diff">
        {parts.map((part) => {
          if (part.change === 'added') {
            return <ins key={part.key}>{part.text}</ins>;
          }
          if (part.change === 'removed') {
            return <del key={part.key}>{part.text}</del>;
          }
          return <span key={part.key}>{part.text}</span>;
        })}
      </pre>
    </>
  );
}
