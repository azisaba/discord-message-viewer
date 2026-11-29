# discord-message-viewer

The HTTP server uses Hono with the Node.js adapter and renders pages with Hono JSX.
Requires Node.js 24 or later, pnpm (version pinned in `package.json`), and an existing MySQL-compatible database.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm start
```

Set `DB_HOST`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` for the database. `DB_PORT` defaults to 3306. The server listens on `PORT` (default 3000). Open `/messages/list` to browse channels.

Uploads are enabled when `UPLOAD_SECRET` contains at least 50 characters. Send that value in the `Authorization` header and the attachment as the multipart field `file` to `POST /attachments/upload`. `UPLOAD_MAX_BYTES` defaults to 64 MiB. Set `UPLOAD_FORCE_SECURE_URL=true` to return HTTPS attachment URLs when TLS terminates at a reverse proxy.
