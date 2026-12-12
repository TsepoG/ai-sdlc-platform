# 0008. A React web app served by the same service

**Status:** Accepted (2026-12-12), owner's decision of 11 Dec 2026.

## Context

Phase 04 needs a browser interface for the Brief loop: create a request, read and edit versions,
compare them, answer questions, submit and decide. The platform is one Fastify service in one
image, and sign-in uses a server-side session cookie (ADR 0007).

## Decision

1. **React, built with Vite**, in `web/`. The source is JavaScript (ES modules, `.jsx`) with JSDoc
   types checked by `tsc`, like the rest of the repo (ADR 0001). There is no UI component
   framework, just plain, accessible HTML and simple CSS.
2. **Served by the API service, from the same origin.** The Docker build stage builds `web/` into
   static files, and Fastify serves them with `@fastify/static`. There is one image, one deploy and
   one origin, so there is no CORS, and the session cookie is first-party.
3. **The app lives under `/app/`.** The API keeps the paths from core-design section 10 at the root
   (`/initiatives`, `/versions/:id` and so on), and `/` redirects to `/app/`.
   - The single-page-app fallback (any unknown path returns `index.html`) applies only under
     `/app/`, so it never hides an API 404, `/auth/*` or `/health`.
4. **Same quality bar as the server:**
   - ESLint with `@eslint-react/eslint-plugin`, `eslint-plugin-react-hooks` and
     `eslint-plugin-jsx-a11y-x`. The last is a fork pinned to an exact version, because
     `eslint-plugin-jsx-a11y` does not support ESLint 10 yet; switch back when it does.
   - Prettier.
   - Vitest with Testing Library in jsdom, at 90% coverage or more.
   - React and the other web packages are dev dependencies: they are bundled at build time, so the
     runtime image carries only the built files.
5. **The server is the real check.** The UI hides or disables what the user's roles don't allow, but
   every permission is enforced by the API.

## Consequences

- A strict Content Security Policy works, because the built app has no inline script or style.
  Components must not use `style` attributes.
- Front end and API change together in one PR and deploy together, with no version skew.
- Serving the app from the API task adds static files to the image, which is small at this scale. A
  CDN can be put in front later without changing the app.
- A separate front-end repo or a server-rendered framework would need a new ADR.
