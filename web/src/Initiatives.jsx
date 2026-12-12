// @ts-check
import { Link, useSearchParams } from 'react-router';
import { Status } from './Status.jsx';
import { useApi } from './use-api.js';

const PAGE_SIZE = 25;

/**
 * The list of Initiatives, most recently updated first, a page at a time.
 * @returns {import('react').ReactElement} The list.
 */
export function Initiatives() {
  const [params, setParams] = useSearchParams();
  const offset = Math.max(0, Number(params.get('offset')) || 0);
  const page = useApi(`/initiatives?limit=${PAGE_SIZE}&offset=${offset}`);
  /** @param {number} to New offset. */
  const go = (to) => setParams(to === 0 ? {} : { offset: String(to) });
  return (
    <>
      <h1>Initiatives</h1>
      <p>
        <Link to="/initiatives/new">New request</Link>
      </p>
      <Status load={page} />
      {page.status === 'ready' ? (
        <PageOf
          list={/** @type {import('./types.js').InitiativeList} */ (page.data)}
          offset={offset}
          go={go}
        />
      ) : null}
    </>
  );
}

/**
 * One page of the list, with the controls to move between pages.
 * @param {{ list: import('./types.js').InitiativeList, offset: number, go: (offset: number) => void }} props
 *   The page, where it starts, and how to move.
 * @returns {import('react').ReactElement} The page.
 */
function PageOf({ list, offset, go }) {
  return (
    <>
      {list.items.length === 0 ? <p className="muted">No Initiatives yet.</p> : null}
      <table>
        <thead>
          <tr>
            <th scope="col">Initiative</th>
            <th scope="col">Status</th>
            <th scope="col">Stage</th>
            <th scope="col">Step</th>
            <th scope="col">Updated</th>
          </tr>
        </thead>
        <tbody>
          {list.items.map((item) => (
            <tr key={item.id}>
              <td>
                <Link to={`/initiatives/${item.id}`}>
                  {item.key} {item.title}
                </Link>
              </td>
              <td>{item.status}</td>
              <td>{item.currentStageKey}</td>
              <td>{item.currentStep === null ? '—' : item.currentStep.key}</td>
              <td>{new Date(item.updatedAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <nav aria-label="Pages" className="pages">
        <button type="button" disabled={offset === 0} onClick={() => go(offset - PAGE_SIZE)}>
          Previous
        </button>
        <span>
          {list.total === 0 ? 0 : offset + 1}–{Math.min(offset + PAGE_SIZE, list.total)} of{' '}
          {list.total}
        </span>
        <button
          type="button"
          disabled={offset + PAGE_SIZE >= list.total}
          onClick={() => go(offset + PAGE_SIZE)}
        >
          Next
        </button>
      </nav>
    </>
  );
}
