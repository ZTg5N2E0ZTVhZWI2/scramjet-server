Scramjet Render / Apps Script package

Included original project files:
- src/index.js
- public/open.html
- public/open.js
- public/register-sw.js
- public/sw.js
- Dockerfile
- LICENSE
- apps-script.gs
- package.json
- pnpm-lock.yaml
- pnpm-workspace.yaml
- render.yaml

Route compatibility:
- /health                 health check (returns "ok")
- /api/launch             authenticated Apps Script launch API
- /open?...               signed Scramjet application shell
- /scramjet/<encoded-url> legacy URL form; redirects to a signed /open URL
- /scram/, /libcurl/, /baremux/ static Scramjet dependencies
- /wisp/                  signed Wisp websocket transport

TLS / Libcurl update:
- Updated @mercuryworkshop/libcurl-transport from 1.5.2 to ^2.0.6.
- The Docker build refreshes pnpm-lock.yaml with --no-frozen-lockfile so
  the old pinned 1.5.2 dependency is not retained during installation.
- This update keeps TLS certificate verification enabled.

Render setup:
1. Keep the repository root as the Render service root.
2. Deploy with the included Dockerfile / render.yaml.
3. Set Render environment variable KEY to a long random secret.
4. In Apps Script > Project Settings > Script Properties, set:
   RENDER_BASE_URL = https://scramjet-server.onrender.com
   RENDER_KEY = exactly the same value as Render KEY
5. Redeploy the Apps Script web app after updating its code.

Direct legacy URL example:
https://scramjet-server.onrender.com/scramjet/https%3A%2F%2Fwww.google.com%2F

Security note:
The /scramjet/ compatibility route accepts public HTTP(S) destinations and redirects
into a short-lived signed session. Private/local network destinations are blocked.
Do not publish your Render KEY or put it in a public repository.

Validation performed for this archive:
- ZIP integrity test
- Node.js syntax checks for src/index.js and public JavaScript files
- Static inspection of package manifest and Docker build command

Not verified:
- Live Render deployment
- Whether this dependency update resolves the reported TLS handshake error on the live target
- Actual Scramjet browsing against external sites
- Runtime compatibility of installed dependency versions


2026-12-05 fix: libcurl-transport 2.x no longer exports libcurlPath.
The server now locates the installed browser bundle with createRequire().resolve()
without importing the browser-only package in Node.


Transport compatibility note (2026-12-05):
This project uses Scramjet 1.1.0 with bare-mux 2.1.9. Keep
@mercuryworkshop/libcurl-transport on the compatible 1.x line (^1.5.2).
Do not upgrade it to 2.x unless migrating the Scramjet engine and transport
interface together. The pnpm lockfile is kept in sync and Docker uses
--frozen-lockfile to prevent an unintended major-version change.
