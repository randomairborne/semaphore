# Semaphore

> For how Semaphore works inside (ground rules, architecture, data model, decisions), see [docs/DESIGN.md](docs/DESIGN.md).

Semaphore is self-hosted team chat, meant to run on your own servers. There is no cloud version. It's a small SvelteKit 3 app backed by SQLite (Node's built-in `node:sqlite`, so there's no native addon to build). It's meant for a single server, not for scale.

- Users register and log in with **email + password**. Passwords are hashed with **Argon2id** (Node's built-in async `crypto.argon2`, OWASP parameters, random per-password salt). Hashing runs on libuv's thread pool, so it never blocks other requests. Older scrypt hashes still work and are upgraded on the user's next login. Sessions use httpOnly cookies, and only a hash of each session token is stored.
- **Login rate limiting.** After repeated failures, an email address is locked out (5 failures by default), and so is a client IP (30 by default). The first lockout lasts 1 minute and doubles with each further failure, up to 15 minutes. While locked out, even the correct password is refused. Unknown emails are counted and answered exactly like wrong passwords, so the limiter doesn't reveal which accounts exist. Limits are set under `[login]` in `config.toml`.
- Everyone picks a unique **@handle**, which they can change under Settings. Handles are how people find each other: invites and new DMs work by handle only.
- **Emails are private.** Only the account owner ever sees their own email. Functions that describe other users return `PublicUser` (`id`, `handle`, `displayName`), which has no email field. `src/lib/server/privacy.test.ts` checks this.
- Any user can create a **group**, which appears as a tab across the top. Each person can **reorder their own tabs** by dragging them, or with Alt+←/→ on a focused tab. The order is saved to their account (`group_members.position`), so it follows them across devices and doesn't affect anyone else. Each new group gets a `#general` channel. Channels run down the left, and an open channel shows a panel of its members.
- The group's creator can add and delete **channels** (a group always keeps at least one) and delete the whole group.
- Any group member can **invite** another user by handle. The invite arrives as a **direct message** that the invitee can accept or decline.
- Any member can create a shareable **invite link** (`/invite/<token>`). The creator picks an expiry (30 minutes to 30 days, or never) and a use limit (1 to 100, or unlimited). The defaults are 7 days and unlimited. A link can be revoked by its creator or the group creator. A visitor without an account is asked to sign up and lands in the group afterwards. A logged-in visitor is joined automatically.
- The group creator can **remove members**. This also revokes the invite links that person made for the group. It is not a ban, so they can be invited back.
- **Disappearing messages:** a channel (set by the group creator) or a DM conversation (set by either person) can have new messages deleted 5 minutes to 4 weeks after they're sent, files included. It's set from the timer menu in the chat header.
- **Pinned messages:** the group creator can pin one message per channel (the pin button on a message). It's shown to everyone in a yellow bar at the bottom of the chat; clicking it jumps to the message.
- **Right-click menus:** right-click a group tab to open or leave it, or someone's picture or name to message (or page) them. Members can also leave from the group's page; the creator can't leave (they can delete the group).
- **Your account:** Settings has **Download my data** (everything held about you, as a JSON file) and **Delete my account** (needs your password). Deleting erases your email, handle, name, password and picture; your messages stay, shown as "Deleted user", and groups you created carry on without an owner.
- **Paging:** click someone's name in a member list and choose **Page** to show them a full-screen "you're needed" alert, with a button to open your conversation. You can only page people in your groups, once every 30 seconds each.
- **Profile pictures** are set in Settings and shown beside people's names. They're cropped square and shrunk in the browser before upload, stored with the other uploads, and need `[uploads] enabled`. People without one show their initials.
- **Images and files** can be attached to channel messages and direct messages (up to 10 per message). Uploads stream straight to disk, so even large files don't use much memory. Files are limited to `[uploads] max_file_size_mb`, and the browser checks the size before uploading. Images are shown inline, MP3s get a player so they can be listened to in place, PDFs open in a built-in viewer (PDF.js, served by Semaphore itself), and other files are download links. Group creators can switch uploads off per channel from the channel header. If sending fails, a popup says why, and the message and its files stay so you can fix it and resend. See [Uploads](#uploads).
- **@mentions** of group members are highlighted. The mentioned person gets a browser notification (Notification API) if they allowed it, either from the top-bar prompt or under Settings.
- New messages appear **live**, over a WebSocket at `/realtime`: in the channel or conversation you have open, and as @mention notifications. Other pages (tabs, the DM list, the invites badge) update when you navigate. Your reverse proxy must pass WebSockets through; see [Reverse proxy and live updates](#reverse-proxy-and-live-updates).

## Commands

```sh
npm install
npm run dev        # dev server
npm test           # unit tests (vitest, in-memory SQLite)
npm run check      # svelte-check / TypeScript
npm run build && npm start   # production server: node server.ts
npm run backup     # take a backup now (safe while the server runs)
```

## Configuration: `config.toml`

**All configuration lives in `config.toml`. Semaphore reads no environment variables.** Semaphore uses, in order:
1. the file given with `--config` (`node server.ts --config /path/to/config.toml`, or `npm run backup -- --config …`). It must exist.
2. `./config.toml`
3. `/etc/semaphore/config.toml`

**A config file is required:** if none is found, `node server.ts` and `npm run backup` print where they looked and exit. (`npm run dev` alone falls back to the defaults, so development works without one.) Copy `config.example.toml` to get started; it documents every option. Unknown keys are an error, so typos don't go unnoticed. Relative paths resolve against the folder the config file is in.

```toml
[organization]
name = "Acme Corp"        # optional: shows which company runs this server

[server]
host = "0.0.0.0"
port = 3000
origin = "https://chat.example.internal"   # set in production
address_header = "X-Forwarded-For"         # behind a reverse proxy
xff_depth = 1

[database]
path = "data/chat.db"

[backup]
enabled = true
directory = "backups"   # put this on separate storage
interval_hours = 24     # back up when the newest backup is this old
keep = 14               # newest backups to keep; 0 keeps all

[login]
max_failures_per_account = 5
max_failures_per_address = 30

[uploads]
enabled = true
directory = "uploads"   # back this up too; not part of the SQLite backups
max_file_size_mb = 10
```

- **`[organization] name`** marks the instance as run by one company. The name appears in the app's top bar, on the landing page ("This Semaphore server is run by Acme Corp."), and on the login, signup and invite pages.
- **`[server] origin`** is the public URL, and should be set in production. SvelteKit uses it to reject cross-site form posts, so it must match what browsers see (`https://` when a TLS proxy is in front).
- **Behind a reverse proxy**, Semaphore sees every request as coming from the proxy, so the per-IP login limit would count the whole company as one client. Set `address_header` to the header your proxy puts the real client IP in, and `xff_depth` to the number of proxies. If you can't, set `max_failures_per_address = 0` under `[login]`. The per-email limit still protects every account.

`server.ts` is the production entry point. It loads the config and passes `[server]` to SvelteKit's Node adapter, which only accepts those settings through the process environment. Any stray variables of those names are overwritten or cleared, so `config.toml` always wins. Under `npm run dev`, Vite chooses the port and `[server]` is ignored.

## Backups

Backups use SQLite's own Online Backup API (through `node:sqlite`'s `backup()`). Each one is a consistent snapshot taken while the app keeps running, including writes still in the WAL. A test in `src/lib/server/backup.test.ts` proves this against a plain file copy.

- Each backup is written as `.partial`, checked with `PRAGMA quick_check`, then renamed to `semaphore-<UTC time>.db`, so a half-written file never looks like a backup.
- Whether a backup is due is judged from the newest file in the folder, so restarts neither skip nor repeat one. Pruning only ever deletes files matching that naming pattern.
- `npm run backup` takes one on demand, using the same config.

**Restoring:** stop Semaphore. Copy the backup over the database file, and delete any `chat.db-wal` and `chat.db-shm` next to it. Then start Semaphore again.

**Uploaded files are not in these backups.** They live in `[uploads] directory`. Back that folder up with your usual file backups (rsync, snapshots), ideally around the same time as the database.

## Uploads

- **Streaming:** uploads are parsed as they arrive (`src/lib/server/multipart.ts`, using busboy). Each file is piped straight to disk, so memory use stays flat whatever the file size: receiving a 500 MB file raised the server's memory by about 70 MB in testing. Whether files are allowed in that conversation is decided before any byte is stored. If any file in a message is refused, every file from that request is deleted.
- **Storage:** files are stored in `[uploads] directory` under random 32-character names. The name the uploader used is only kept in the database, never used on disk. Each file is written as `.partial`, then renamed once complete.
- **Who can open them:** files are served at `/files/<id>`. Channel files go only to members of the group they were posted in, and DM files only to the two people in that conversation. Everyone else gets the same 404 as for a file that doesn't exist, and removed group members lose access too.
- **Images vs. downloads:** whether a file is shown inline is decided from its bytes (PNG, JPEG, GIF, WebP, AVIF), never from its name or the browser's claim. Everything else, including SVG and HTML, is served as `application/octet-stream` with `Content-Disposition: attachment`. Every response also sends `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`, so an uploaded file can't run scripts in Semaphore's pages.
- **PDFs** are also recognised from their bytes. They're still served as downloads, but clicking one opens it in Semaphore's own viewer, which draws the pages with PDF.js. PDF.js, its worker and its data files (fonts, CMaps, image decoders) are bundled into the build and served from `/pdfjs/`, never from a CDN. Scripts, forms and links inside PDFs are never run or made clickable.
- **Size limit:** each file is capped by `max_file_size_mb` while it streams, so at most that much is ever written for it. A whole request is also capped at 10 × that, plus 1 MB. Either way the sender gets "Files can be at most … MB."
- **Cleanup:** deleting a channel or group deletes its files. At startup, Semaphore also removes files no message refers to (left by crashes or interrupted uploads) once they're over an hour old. It only touches files that match its naming pattern.
- **Turning uploads off:** with `enabled = false`, nobody can upload, but existing files are still served. Group creators can also turn uploads off for a single channel; files already posted there stay. DMs follow the server-wide setting only.
- **Errors:** with JavaScript on, every send failure becomes a popup: files that are too large, too many or empty (caught before uploading), refusals, oversized requests and lost connections. The message and its files stay in place. Without JavaScript, the error is shown under the message box.

## Reverse proxy and live updates

Each open Semaphore tab keeps a WebSocket to `/realtime`, which is how new messages and mention notifications arrive. The proxy in front of Semaphore must forward the upgrade, or nothing updates live (pages still work, and show new messages when reloaded). Caddy does this by default. For nginx:

```nginx
location / {
	proxy_pass http://127.0.0.1:3000;
	proxy_http_version 1.1;
	proxy_set_header Upgrade $http_upgrade;
	proxy_set_header Connection $connection_upgrade;  # map $http_upgrade → "upgrade" / "close"
	proxy_set_header Host $host;
}
```

The server pings each socket every 30 seconds, so a proxy's idle timeout of 60 seconds or more (nginx's default) is enough. Sockets are only accepted from pages on `[server] origin` (or, if that isn't set, from the host the request was sent to).

## Docker

Every push to `main` publishes `ghcr.io/randomairborne/semaphore:latest` for `linux/amd64` and `linux/arm64`. A `vX.Y.Z` tag publishes `X.Y.Z`, `X.Y` and `X`. See `.github/workflows/docker.yml`.

```sh
cp docker/config.example.toml config.toml   # then set origin, etc.
docker run -d --name semaphore -p 3000:3000 \
  -v ./config.toml:/etc/semaphore/config.toml:ro \
  -v semaphore-data:/data \
  -v /mnt/backups/semaphore:/backups \
  ghcr.io/randomairborne/semaphore:latest
```

- **The image has no built-in config; you must mount one** at `/etc/semaphore/config.toml`. Without one, the container prints where it looked and exits. Start from `docker/config.example.toml`, which already points `[database] path` under `/data`, `[backup] directory` at `/backups`, and `[server]` at port 3000 (the port the health check uses).
- The database is in the `/data` volume and backups go to `/backups`.
- The container runs as the unprivileged `node` user (UID 1000).
  - Named volumes (like `semaphore-data` above) take the image's ownership, so they just work.
  - Host folders bind-mounted at `/data` or `/backups` (like `/mnt/backups/semaphore`) must be writable by UID 1000. Docker creates a missing host folder owned by root, which the container can't write to, and Semaphore then stops at startup naming the folder.
  - Create the host folders first, or fix their owner:

  ```sh
  sudo mkdir -p /mnt/backups/semaphore
  sudo chown -R 1000:1000 /mnt/backups/semaphore   # and any host folder you mount at /data
  ```
- Take a backup on demand with `docker exec semaphore npm run backup`.
- `docker stop` (SIGTERM), Ctrl-C (SIGINT) or SIGQUIT shut down gracefully: requests in progress get up to 8 seconds to finish, open browser tabs are told to reconnect, a backup in progress completes, and the database is closed cleanly. A second signal exits immediately.
- Put a TLS-terminating reverse proxy in front of it. Semaphore serves plain HTTP on port 3000. Set `[server] origin` and `address_header` in your config (see above). The proxy must also pass WebSocket upgrades through to `/realtime` (see [Reverse proxy and live updates](#reverse-proxy-and-live-updates)).

## Layout

| Path | Purpose |
| --- | --- |
| `src/lib/server/db.ts` | Connection, tuning, and numbered schema `MIGRATIONS` (tracked in `PRAGMA user_version`). Add new migrations at the end; never edit an applied one. |
| `src/lib/server/auth.ts` | Accounts, handles, password hashing, sessions |
| `src/lib/components/Logo.svelte` | Semaphore logo (also `static/favicon.svg`) |
| `src/lib/server/chat.ts` | Groups, channels, messages, DMs, invites, plus permission checks |
| `src/lib/server/http.ts` | Maps `ChatError` to SvelteKit `error()`/`fail()` |
| `src/lib/server/invite-links.ts` | Invite links: create, preview, redeem, revoke |
| `src/lib/mentions.ts`, `src/lib/server/mentions.ts` | Parsing @mentions; recording them and building their notifications |
| `src/lib/server/realtime.ts`, `src/lib/server/realtime-bridge.ts` | Live updates: the `/realtime` WebSocket, and pushing new messages and mentions to it |
| `src/lib/realtime-client.ts`, `src/lib/realtime-events.ts` | The browser's end of the socket, and the event types both sides share |
| `src/lib/server/routing.ts` | Access policy: which paths need login, and where to go after login |
| `src/lib/server/config.ts` | Loads and validates `config.toml` |
| `src/lib/server/multipart.ts` | Streams uploaded files from a request straight to disk |
| `src/lib/server/uploads.ts`, `src/lib/files.ts` | Sniffing, serving and cleaning up uploaded files; shared size limits |
| `src/lib/toasts.ts`, `src/lib/components/Toasts.svelte` | Popup error notifications |
| `src/lib/components/GroupTabs.svelte`, `src/lib/reorder.ts`, `src/routes/api/group-order/+server.ts` | Reorderable group tabs and saving their order |
| `src/routes/files/[id]/+server.ts` | Serves an attachment to members of its group |
| `src/lib/server/login.ts`, `src/lib/server/rate-limit.ts` | Login attempts and their per-email / per-IP rate limits |
| `src/lib/server/backup.ts`, `scripts/backup.ts` | Scheduled and on-demand SQLite backups |
| `server.ts` | Production entry point: loads `config.toml` (`--config`), configures the Node adapter, starts it |
| `src/hooks.server.ts` | Startup (`init`: open DB, start backups), then session lookup and `routing.ts` on each request |
| `src/routes/` | `login`, `register`, `groups/[groupId]/channels/[channelId]`, `dm/[userId]` |

SQLite tuning (WAL, `synchronous=NORMAL`, 64 MiB cache, 256 MiB mmap and others) is set in `PRAGMAS` in `src/lib/server/db.ts`.

Logged-out visitors see a public landing page at `/`. Its text lives in `src/lib/about.ts` and must stay true of the code. `src/lib/no-third-parties.test.ts` fails if app code ever references an external host.

Domain logic lives in plain functions that take a `db`. Routes stay thin, and the rules can be unit-tested without a server.

## SvelteKit 3 notes

- Config is passed to `sveltekit({...})` in `vite.config.ts`. There is no `svelte.config.js`.
- `$lib` became `#lib`, mapped through `imports` in `package.json`. Imports need explicit `.ts` extensions.
- Env vars are declared in `src/env.ts` and read from `$app/env/private`. `$app/environment` is now `$app/env`.
