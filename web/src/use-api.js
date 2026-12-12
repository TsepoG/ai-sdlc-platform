// @ts-check
import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

/**
 * @template T
 * @typedef {{ status: 'loading' } | { status: 'error', error: Error } | { status: 'ready', data: T }} Load
 */

/**
 * Load a GET route, and load it again when its path changes or `reload` is called.
 * @param {string} path API path.
 * @returns {Load<unknown> & { reload: () => void }} What has loaded so far; callers cast `data`
 *   to the route's shape (types.js).
 */
export function useApi(path) {
  const [load, setLoad] = useState(/** @type {Load<unknown>} */ ({ status: 'loading' }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    api(path).then(
      (data) => current && setLoad({ status: 'ready', data }),
      (error) => current && setLoad({ status: 'error', error }),
    );
    return () => {
      current = false;
    };
  }, [path, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...load, reload };
}
