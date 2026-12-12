// @ts-check
import { fastifyStatic } from '@fastify/static';
import { notFoundHandler } from '../error-handler.js';

/** Where the web app is served (ADR 0008): one prefix, so no app route can shadow an API route. */
export const APP_PATH = '/app/';

const INDEX = 'index.html';
/** Vite names built assets by content hash, so a cached copy never goes stale. */
const IMMUTABLE = 'public, max-age=31536000, immutable';
/** Everything else, above all index.html, is checked with the server on every load. */
const REVALIDATE = 'no-cache';

/**
 * Whether a path under the app names a client-side route (no file extension in its last
 * segment), which gets the app's index.html, rather than a file that is missing (a 404).
 * @param {string} url Request URL.
 * @returns {boolean} True for an app route.
 */
function isAppRoute(url) {
  const path = url.split('?')[0];
  const last = path.slice(path.lastIndexOf('/') + 1);
  return !last.includes('.');
}

/**
 * Serve the built web app from `root` under `/app/`, with index.html for the app's own routes
 * (the SPA fallback, only under `/app/`), and send `/` to the app, keeping the query (a failed
 * sign-in returns to `/?signInError=…`). API routes, `/auth/*` and `/health` are untouched.
 * @param {import('fastify').FastifyInstance} app Fastify instance.
 * @param {{ root: string }} options Absolute path of the built app (holding index.html).
 * @returns {Promise<void>} Resolves when registered.
 */
export async function webAppRoutes(app, { root }) {
  app.get('/', async (request, reply) => {
    const query = request.url.indexOf('?');
    return reply.redirect(query === -1 ? APP_PATH : `${APP_PATH}${request.url.slice(query)}`);
  });

  app.register(
    async (scope) => {
      await scope.register(fastifyStatic, {
        root,
        prefix: '/',
        cacheControl: false,
        dotfiles: 'ignore',
        setHeaders: (reply, path) => {
          reply.header('cache-control', path.includes('/assets/') ? IMMUTABLE : REVALIDATE);
        },
      });
      scope.setNotFoundHandler(async (request, reply) => {
        if (request.method !== 'GET' || !isAppRoute(request.url)) {
          return notFoundHandler(request, reply);
        }
        return reply.header('cache-control', REVALIDATE).sendFile(INDEX);
      });
    },
    { prefix: APP_PATH.slice(0, -1) },
  );
}
