# Product Returns browser tests

Run from the repository root with Node.js, npm dependencies, Docker Desktop in Linux-container mode, installed Chrome, and a current Next.js production build. When building for local test preparation, explicitly set a loopback-only test DATABASE_URL and test-only signing secrets. The browser command provisions its own database and overrides the build-time environment for the running server.

- `npm run test:e2e` runs headless against a disposable PostgreSQL 16 container.
- `npm run test:e2e:headed` runs the same suite in visible Chrome.
- `npm run test:e2e:report` opens the latest local HTML report.

The runner uses port 3428 for Next.js. Set `RETURNS_E2E_PORT` to an unused local port if needed. It assigns a loopback PostgreSQL port, verifies the database identity, and runs all migrations and the authenticated fixture workflow before opening the browser. Use the harness entry points. The Playwright config expects its origin and synthetic credentials from the harness.

Failure screenshots and HTML reports stay local and ignored by Git. Tracing is disabled to avoid capturing credentials or session cookies. The mobile project uses viewport and touch emulation. Linux CI will need a supported browser installation or a managed Playwright browser, plus access to an isolated PostgreSQL service. There is no browser CI workflow enabled.
