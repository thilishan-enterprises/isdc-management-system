<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

For application UI work, follow [the shared UI standards](docs/application-ui-standards.md).

For paginated directories, reuse `DataTable`, the shared directory pagination helpers, and `PageWorkspace` with `DirectoryContent` where the table owns scrolling. Keep exact filtered totals, the shared Rows per page selector, the header and the footer available. Keep form and embedded tables in the normal page flow.

Treat the client's operational database as live once the owner begins entering real records. Use a separate disposable or development database for development, browser verification, destructive testing, and synthetic data. The one-time cleanup is a terminal-only owner operation governed by [the cleanup runbook](docs/operational-data-cleanup.md).
