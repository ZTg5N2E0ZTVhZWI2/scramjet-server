Scramjet Render project - complete package

Project contents:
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

The original root-level files and dependency lockfiles are preserved.
The src/index.js and public/* files are the updated versions from the current
Scramjet Render bundle.

Deployment:
1. Upload the contents of this folder to the connected GitHub repository.
2. Keep the Render service configured to use the repository's render.yaml.
3. Set the Render environment variable KEY to a long random secret.
4. Set the Apps Script RENDER_BASE_URL and RENDER_KEY properties accordingly.

Note: ZIP integrity and JavaScript syntax can be checked locally, but a successful
Render deployment and live-site compatibility have not been verified here.
