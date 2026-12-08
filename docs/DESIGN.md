# Semaphore design document

Semaphore is self-hosted team chat, run on a company's own servers. There is no cloud or hosted version. This document records how it works, the rules it must keep, and why things are the way they are. It's for anyone changing the code, human or AI. The README covers usage; this covers design.

Keep this file current. When a change makes a statement here untrue, update it in the same commit.

---

## 1. Ground rules

These are product promises or hard constraints. Several are enforced by tests; don't weaken those tests to make a change pass.

| Rule | Why | Enforced by |
| --- | --- | --- |
| **Self-hosted only; never contact outside services.** No CDNs, web fonts, analytics, telemetry or third-party scripts. | The landing page promises it, and it's the core reason to choose Semaphore. | `src/lib/no-third-parties.test.ts` scans `src/` and `static/` for external URLs |
| **All configuration is in `config.toml`. No environment variables.** | The owner's explicit requirement: one place to configure everything. | `src/lib/about.test.ts` fails if docs, the Dockerfile or examples tell admins to set env vars; the Dockerfile has no `ENV` |
| **A config file is required in production.** `node server.ts` and `npm run backup` exit with a clear message if none is found. (`npm run dev` alone falls back to defaults.) | No silent defaults on a real server. | `scripts/server.test.ts`, `scripts/backup.test.ts` |
| **Emails are never shown to anyone but their owner.** Other users are only ever described as `PublicUser` (`id`, `handle`, `displayName`, `avatar`). Revealing *that* an email is registered (at signup) is acceptable; linking an email to a handle or name is not. | Privacy requirement from the owner. | `src/lib/server/privacy.test.ts`, plus email checks in several other tests |
| **Schema migrations are append-only.** Never edit or reorder an existing entry in `MIGRATIONS`; add a new one. | Real databases (including the owner's dev DB) have already applied them. | Review; `db.test.ts` checks upgrades from older versions |
| **The landing page text (`src/lib/about.ts`) must be true of the code.** | It's read by companies evaluating the product. | `src/lib/about.test.ts` checks specific claims (Argon2id, no encryption-at-rest claims, run recipes match the Dockerfile) |
| **Write unit tests for everything testable.** | `AGENTS.md`. | — |
| **Ask before adding non-Node dependencies** (system packages, Nix inputs). npm packages are fine. | `AGENTS.md`. The dev environment is a Nix flake. | — |
| **One server, one process.** No horizontal scaling. | Explicitly not a goal; keeps everything (rate limits, the live-update socket registry) simple and in memory. | — |

---

## 2. Architecture

```
browser ──HTTP + WebSocket──▶ reverse proxy (TLS, admin's) ──▶ node server.ts
                                                        │ loads config.toml, passes [server] to the adapter,
                                                        │ forwards /realtime upgrades to the app (§6.9)
                                                        ▼
                                          @sveltejs/adapter-node (build/index.js)
                                                        │
                                       src/hooks.server.ts
                                         init():   open DB (+migrate), uploads folder, sweep, backups
                                         handle(): session → locals.user, access policy (routing.ts)
                                                        │
                                  src/routes/**  (thin: parse input, call domain, map errors)
                                                        │
                                  src/lib/server/**  (domain logic: plain functions taking `db`)
                                         │                                   │
                                  SQLite (node:sqlite)              uploads folder (files)
                                  data/chat.db + WAL                random names, see §6.6
```

- **Stack:** SvelteKit 3 (Svelte 5 runes), TypeScript, `@sveltejs/adapter-node`, Node 26, SQLite via the built-in `node:sqlite`. Runtime npm dependencies: `smol-toml` (config), `busboy` (streaming multipart) and `ws` (the live-update WebSocket server). There are no native addons. `pdfjs-dist` (the PDF viewer, §6.6) is a dev dependency because Vite bundles it into the browser code. Its optional `@napi-rs/canvas` is a prebuilt native module that PDF.js only uses under Node. It gets installed at build time but is never loaded, and `npm prune --omit=dev` keeps it out of the runtime image.
- **Domain logic lives in plain functions** in `src/lib/server/*.ts` that take a `db` as their first argument and throw `ChatError(status, message)`. Routes stay thin: they parse input, call the domain, and translate errors with `orError` (loads, giving an error page) or `failFrom` (actions, giving `fail()` with `{ error }`). This is what makes almost everything unit-testable against an in-memory database.
- **Live updates use a WebSocket** at `/realtime` (§6.9). Actions push new messages and mentions to the people allowed to see them, once the write has committed. There is no polling.

### 2.1 Startup (`node server.ts`)

1. `server.ts` resolves the config path: `--config <path>` if given (it must exist), else `./config.toml`, else `/etc/semaphore/config.toml`. If none exists, it prints `NO_CONFIG_MESSAGE` and exits 1.
2. It parses and validates the file (`config.ts`). Unknown sections or keys and bad values are errors.
3. It writes `[server]` and the upload size cap into `process.env` for the adapter (`adapterEnvironment()`), and clears related variables so stray env vars can't override the file. This is the **only** use of env vars, and it's internal plumbing.
4. It hands the loaded config to the app through `globalThis[Symbol.for('semaphore.config')]`, then imports `build/index.js`.
5. `hooks.server.ts` `init()` then:
   - opens the database, applying migrations;
   - checks that the uploads folder is writable (failing loudly if not), and sweeps orphaned uploads;
   - starts accepting `/realtime` sockets (`startRealtime`, §6.9);
   - starts the backup schedule.
6. The adapter's module awaits `init` before it listens, and exports its `http.Server`. `server.ts` passes that server to `forwardUpgrades(server, 'reject')`, which sends WebSocket upgrades for `/realtime` to the app and refuses any others, and to `installShutdown`, which handles SIGINT/SIGTERM/SIGQUIT (§9).

Under `vite dev`, `instance.ts` finds the config itself (never reading `process.argv`, which belongs to Vite) and falls back to defaults. A plugin in `vite.config.ts` calls `forwardUpgrades(..., 'ignore')` on Vite's server, leaving Vite's own hot-reload socket alone. In dev, `init` only runs on the first HTTP request, so until then `/realtime` answers 503 and clients retry.

### 2.2 Code map

| Path | Responsibility |
| --- | --- |
| `server.ts` | Production entry point (§2.1) |
| `scripts/backup.ts` | `npm run backup [-- --config path]`: on-demand backup |
| `scripts/pdfjs-assets.ts` | Vite plugin: serves PDF.js's data files at `/pdfjs/` in dev and copies them into the client build (§6.6) |
| `src/hooks.server.ts` | `init` (startup) and `handle` (session lookup + access policy) |
| `src/lib/server/db.ts` | Connection, `PRAGMAS`, `MIGRATIONS`, `transaction()` |
| `src/lib/server/config.ts` | `config.toml` schema, validation, config lookup, adapter env mapping |
| `src/lib/server/instance.ts` | Process-wide singletons: `getConfig()`, `getDb()`, `getLoginLimiters()` |
| `src/lib/server/auth.ts` | Accounts, handles, Argon2id hashing, sessions |
| `src/lib/server/login.ts`, `rate-limit.ts` | `attemptLogin` with per-email and per-IP lockouts |
| `src/lib/server/chat.ts` | Groups, channels, messages, DMs, DM invites, membership, attachments in the DB, tab order |
| `src/lib/server/invite-links.ts` | Shareable invite links |
| `src/lib/server/mentions.ts` | Recording and listing @mentions |
| `src/lib/server/multipart.ts` | Streaming upload receiver (busboy → disk) |
| `src/lib/server/uploads.ts` | MIME sniffing, filename sanitising, safe response headers, orphan sweep |
| `src/lib/server/avatars.ts` | Profile pictures: set/remove, lookup for serving, headers (§6.11) |
| `src/lib/server/backup.ts` | SQLite online backups, retention, schedule |
| `src/lib/server/routing.ts` | Which paths need login, and where to go after login |
| `src/lib/server/realtime.ts` | The `/realtime` socket: `Hub` (open sockets by user), handshake checks, heartbeat, `publishChannelMessage` / `publishDirectMessage` |
| `src/lib/server/realtime-bridge.ts` | Hands the HTTP server's upgrades to the app's handler (run directly by Node from `server.ts`, §11) |
| `src/lib/server/shutdown.ts` | Graceful shutdown on SIGINT/SIGTERM/SIGQUIT (run directly by Node from `server.ts`; §9) |
| `src/lib/server/http.ts` | `orError`, `failFrom`, `parseId`, `safeRedirectPath`, `isSameOrigin`, `requireUser` |
| `src/lib/server/types.ts` | `PublicUser`, `Account`, `ChatError` |
| `src/lib/*.ts` (non-server) | Shared by browser and server: `files.ts` (limits, `formatBytes`), `mentions.ts` (parser), `forms.ts` (error wording), `reorder.ts`, `toasts.ts`, `notifications.ts`, `realtime-events.ts` (socket event types and matching), `realtime-client.ts` (the browser's socket), `stick-to-bottom.ts`, `last-channel.ts` (returning to a group's last channel), `pdf-viewer.ts` (PDF.js options, zoom and page helpers), `pdfjs.ts` (loads PDF.js on first use), `about.ts` (landing copy) |
| `src/lib/components/` | Svelte components (`MessageComposer`, `Attachments`, `ImageViewer`, `PdfViewer`, `GroupTabs`, `Toasts`, `Landing`, `DrawerToggle`, `DrawerScrim`, …) |
| `src/routes/` | Pages, actions and `+server.ts` endpoints (§5) |

---

## 3. Data model

SQLite, accessed with `node:sqlite` `DatabaseSync`. The connection tuning in `PRAGMAS` is applied on every open: WAL, `synchronous=NORMAL`, a 64 MiB cache, 256 MiB mmap, an in-memory temp store, a 5 s `busy_timeout`, and `foreign_keys=ON`. Foreign keys matter: cascading deletes rely on them.

| Table | Columns (`?` = nullable) | Notes |
| --- | --- | --- |
| `users` | id, email (unique, NOCASE), handle (unique, NOCASE), display_name, password_hash, created_at, avatar_name? (unique), avatar_type?, deleted_at? | `email` is private (§1). `password_hash` is PHC Argon2id, or legacy `saltHex:hashHex` scrypt. `avatar_name` is the profile picture's stored file (§6.11). A deleted account's row stays, scrubbed, with `deleted_at` set (§6.13) |
| `sessions` | id, user_id, expires_at | `id` = SHA-256 of the cookie token; 30-day expiry |
| `groups` | id (AUTOINCREMENT), name, owner_id, created_at | The owner is the "group creator" |
| `group_members` | group_id, user_id, role (`owner`/`member`), joined_at, position? | PK (group_id, user_id). `position` is that user's tab order (NULL = unarranged) |
| `channels` | id (AUTOINCREMENT), group_id, name, created_at, uploads_enabled, disappear_after? | Names are unique per group, slugified. A group always keeps ≥ 1 channel. `disappear_after` in seconds, NULL = kept (§6.16) |
| `messages` | id, channel_id, user_id, body, created_at, expires_at? | `body` may be `''` when the message has attachments. `expires_at` (ms) fixed when sent; NULL = kept |
| `invites` | id (AUTOINCREMENT), group_id, inviter_id, invitee_id, status (`pending`/`accepted`/`declined`) | Delivered as a DM |
| `direct_messages` | id, sender_id, recipient_id, body, invite_id?, created_at, expires_at? | `invite_id` set NULL if the invite's group is deleted. `expires_at` as for `messages` |
| `dm_settings` | user_low, user_high (PK pair, CHECK low < high), disappear_after? | One row per conversation that has had its disappearing setting changed (§6.16). Goes with either account |
| `invite_links` | id, token (unique), group_id, created_by, created_at, expires_at?, max_uses?, revoked_at?, uses | NULL `expires_at` = never; NULL `max_uses` = unlimited |
| `mentions` | id, message_id, user_id | Only for members of the message's group, never self |
| `attachments` | id, message_id?, direct_message_id?, stored_name (unique), original_name, mime_type, size, created_at | CHECK: exactly one of message_id / direct_message_id. `mime_type` is sniffed, never the client's claim |
| `channel_pins` | channel_id (PK), message_id, pinned_by, pinned_at | At most one pinned message per channel (§6.15). Goes with its channel or message (cascade) |

AUTOINCREMENT is used on tables whose ids appear in URLs and can be deleted (groups, channels, invites, links, attachments), so a stale link can never resolve to a newer row.

### 3.1 Migration history (`PRAGMA user_version`)

| v | Change |
| --- | --- |
| 1 | Baseline schema. Uses `IF NOT EXISTS`, so databases from before versioning (user_version 0) adopt it unchanged |
| 2 | `invite_links` rebuilt with nullable `expires_at` and new `max_uses`; `mentions` table added |
| 3 | `channels.uploads_enabled`; `attachments` table added |
| 4 | `attachments` rebuilt so a file can belong to a DM (`direct_message_id`), with the one-owner CHECK |
| 5 | `group_members.position` (per-user tab order) |
| 6 | `users.avatar_name` and `avatar_type` (profile pictures), with a unique index on `avatar_name` |
| 7 | `users.deleted_at` (deleted accounts) |
| 8 | `channel_pins` (one pinned message per channel) |
| 9 | Disappearing messages: `channels.disappear_after`, `dm_settings`, `expires_at` on `messages` and `direct_messages` (partial indexes) |

Each migration runs in its own transaction. A database newer than the app refuses to open. **Next change = migration 10.**

---

## 4. Identity, authentication and permissions

### 4.1 Accounts and sessions
- Users register with email, a **handle** (3–20 characters of `[a-z0-9_]`, stored lowercase, leading `@` stripped, unique, changeable in Settings) and a display name. People find each other by handle only.
- **Passwords** use Argon2id via Node's built-in async `crypto.argon2` (OWASP: m = 19 MiB, t = 2, p = 1, 16-byte random salt, 32-byte tag), stored in PHC format. Hashing runs on libuv's thread pool, so it never blocks the event loop. Legacy scrypt hashes still verify and are re-hashed on the next successful login (`needsRehash`).
- Signup hashes **before** its duplicate checks, so the checks and the insert run with no `await` in between, and two simultaneous signups can't both pass.
- An unknown email is verified against a dummy hash, so it costs the same time as a wrong password.
- **Sessions:** a random 32-byte token goes in an httpOnly, SameSite=Lax cookie (Secure outside dev); only its SHA-256 is stored.

### 4.2 Login rate limiting (`login.ts`, `rate-limit.ts`)
- **Two limiters:** per normalized email (default 5 free failures) and per client IP (default 30), both set under `[login]` in config, where 0 disables one.
- **Lockouts** start at 1 minute and double per further failure, capped at 15 minutes. A key is forgotten after an hour with no failures.
- **While locked out, even the correct password is refused** (with a 429 and `Retry-After`), and no hashing is done.
- **Unknown emails** are limited and answered exactly like real ones.
- **A success clears the email's count but not the IP's**, so an attacker can't reset the IP count by logging into an account of their own between guesses.
- **Storage is in memory**: fine for one process; a restart clears it.
- **Behind a proxy**, set `[server] address_header` or every client looks like one IP.

### 4.3 Access policy (`routing.ts`, applied in `handle`)
- `/` is public: guests get the landing page, members the welcome page.
- `/invite/*` is public.
- `/login` and `/register` are for guests only. A logged-in user is redirected, to the invite if one was carried.
- `/api/*` is never redirected; each endpoint returns 401 itself.
- Everything else requires login and redirects to `/login`.

### 4.4 Who can do what

| Action | Group member | Group creator | Others |
| --- | --- | --- | --- |
| See a group, its channels, members, messages | ✓ | ✓ | 404 (existence isn't leaked) |
| Post in a channel; attach files (if uploads on for server + channel) | ✓ | ✓ | 404 |
| Invite by handle (DM invite); create invite links | ✓ | ✓ | — |
| Revoke an invite link | own links | any link | — |
| Create/delete channels; toggle a channel's uploads | — | ✓ | — |
| Remove members (not a ban; their own links are revoked) | — | ✓ | — |
| Delete the group | — | ✓ | — |
| Leave the group | ✓ | — (can delete it instead) | — |
| Open a channel file | ✓ | ✓ | 404 |
| Open a DM file | only the two people in that DM | | 404 |

Domain functions enforce all of this. Routes never check permissions themselves beyond calling them. A member is refused with 403, a non-member with 404.

---

## 5. Routes

| Route | Purpose |
| --- | --- |
| `/` | Landing page (guest) / welcome page (member): their direct messages, a "message @handle" form, and About. Actions `createGroup` and `openInvite` (both used by the + dialog), `startDm` |
| `/login`, `/register`, `/logout` | Auth. `?invite=<token>` is carried through and lands on the invite afterwards |
| `/settings` | Profile picture, handle and display name; notification permission; own email; download your data; delete your account. Actions: `profile`, `avatar` (streaming upload), `removeAvatar`, `deleteAccount` |
| `/settings/export` | Download everything held about you, as JSON (§6.13) |
| `/groups/[groupId]` | Group overview: invite by handle, invite links (create/revoke), members (remove), delete group (creator) or leave group (members). Actions: `createChannel`, `deleteChannel`, `deleteGroup`, `leaveGroup`, `invite`, `createLink`, `revokeLink`, `removeMember` |
| `/groups/[groupId]/channels/[channelId]` | Channel: messages, pinned bar, members panel, composer. Actions: `send` (streaming upload), `setUploads`, `setDisappear`, `pin`, `unpin` |
| `/dm`, `/dm/[userId]` | DM list, conversation. `/dm` action `open` (the sidebar's @handle box: an unknown handle is a small error under the box, never an error page). `/dm/[userId]` actions: `send` (streaming upload), `setDisappear`, `respond` (accept/decline invite) |
| `/invite/[token]` | Invite link landing: sign-up prompt for guests, auto-join (via POST) for members |
| `/files/[id]` | Serve an attachment to people allowed to see it (§6.6) |
| `/avatars/[name]` | Serve someone's current profile picture to any logged-in user (§6.11) |
| `/realtime` | WebSocket for live updates (§6.9). Not a SvelteKit route: handled on the HTTP server's `upgrade` event |
| `PUT /api/group-order` | Save the user's tab order (JSON; checks `Origin` itself, §7) |
| `POST /api/page` | Page someone you share a group with (JSON `{ userId }`; checks `Origin` itself; §6.12) |

---

## 6. Features

### 6.1 Groups and channels
- Creating a group makes the creator its owner and adds `#general`.
- Channel names are slugs ("Off Topic" becomes `off-topic`).
- Deleting a channel or group cascades through the database, and the route then deletes that channel's or group's files from disk, using the stored names the domain function returns.
- **Leaving** (`leaveGroup`): from the group page (non-creators get a "Leave group" section) or by right-clicking the group's tab (§6.14).
  - The creator can't leave; they can delete the group.
  - Like removal, the invite links you made for it are revoked.
  - A group with no creator (they deleted their account, §6.13) is deleted, with its files, once its last member leaves.
- The creator can remove a member from the group page's member list or from a channel's members panel (the × beside each name). Both post to the group page's `removeMember` action, with the same confirmation (`removeMemberMessage`). The panel's form uses `confirmSubmit(…, { stay: true })`, so it reloads the channel instead of following SvelteKit's default of going to the action's page.

### 6.2 Direct messages
- Started by `@handle`: from the welcome page, the DM sidebar, or a member list.
- The welcome page lists your conversations, most recent first, each with a one-line preview of the latest message ("You: …" if it was yours). These come from `listConversations` / `previewText`; a message that is only files reads "Sent a file" or "Sent N files". An invite's stored text is worded for its recipient, so its preview is built from the invite's group instead (`invitePreview`): "You invited them to join X" for the inviter, "Invited you to join X" for the invitee, with no "You:" prefix. The list reloads when a `direct-message` event arrives (§6.9).
- A DM can carry files.
- A DM invite to a group is a DM with `invite_id` set, rendered as an Accept/Decline card.

### 6.3 Invites
- **By handle:** creates `invites` plus a DM from the inviter. One pending invite per person per group.
- **Links (`/invite/<128-bit token>`):** created by any member, with an expiry (30 minutes to 30 days, or never) and a use limit (1 to 100, or unlimited), chosen only from fixed lists (`invite-options.ts`).
  - **Uses** are claimed atomically, so a 1-use link can't be redeemed twice.
  - **Guests** see who invited them and are prompted to sign up. **Logged-in visitors** are joined by a POST the page submits itself, so a GET never changes state.
  - **Redeeming** a link also accepts any pending DM invite to the same group.
  - **Pasting a link:** the + dialog (`NewGroupDialog.svelte`) has a second form, "join one with an invite link", posting to `/?/openInvite`.
    - `inviteTokenFromPaste` accepts a full link, one without the scheme, or just the code, and redirects to `/invite/<token>`, whose page joins as usual. So there's no second joining path.
    - A link for another host is refused with a message naming that server, rather than a confusing "invalid link".

### 6.4 @mentions and notifications
- `mentions.ts` (shared) parses `@handle` only as a standalone word, so emails don't match.
- Mentions are recorded for group members only, never for yourself.
- When a message is posted, each recorded mention is pushed to that user's sockets as a `mention` event (`mentionNoticesForMessage`, §6.9). Nothing is replayed: mentions made while you had no tab open never notify.
- The root layout shows a browser `Notification` unless you're already viewing that channel. Permission is requested from a click: the top-bar button or Settings.
- Every open tab gets the event, but they all use the same notification tag, so the browser shows one notification.
- **Direct messages notify the same way:**
  - The `direct-message` event carries the sender's `PublicUser`, so the recipient's tab can show their name and picture.
  - The notification shows a one-line preview (`directMessagePreview`: text, "Invited you to join X", or "Sent N files") and links to the conversation.
  - No notification for your own messages echoed to your other tabs, or when you're already viewing that conversation (`shouldNotifyDirectMessage`). Tag `semaphore-dm-<id>`.
- Removed members stop receiving mentions from that group.

### 6.5 Group tab order
- Drag and drop (HTML5 DnD), or Alt+←/→ on a focused tab, with a screen-reader announcement.
- The new order shows immediately (a writable `$derived` override in `GroupTabs.svelte`) and is saved with `PUT /api/group-order`. If saving fails it reverts and shows a popup.
- `reorderGroups` only accepts exactly the user's own set of groups.
- **Returning to the last channel:** a group's tab opens the channel last open in that group. Otherwise it opens the group's first channel, in sidebar order (by name). The group page (settings, invites, members) is reached from the group name at the top of the channel sidebar.
  - The memory is per browser and per user, in `localStorage` (`semaphore:last-channels:<userId>`, via `last-channel.svelte.ts`). It's deliberately not stored on the server.
  - The root layout records each page shown (`afterVisit` in `last-channel.ts`).
  - The root layout also sends each group's current channel ids (`channelIdsByGroup`), so a tab only links to a remembered channel that still exists.
  - If one was deleted by someone else while the tab was open, the first click shows the not-found page and the channel is forgotten, so the next click goes to the first channel.
  - The server renders links to each group's first channel; the remembered ones apply after hydration.

### 6.6 Uploads
- **Config:** `[uploads] enabled`, `directory`, and `max_file_size_mb` (≤ 1024). There's a per-channel switch for the group creator; DMs follow the server setting only.
- **Streaming:** `multipart.ts` parses multipart with busboy and pipes each file straight to `<dir>/<32-hex>.partial`, then renames it.
  - Memory stays flat: a 500 MB upload raised server memory by about 70 MB in testing.
  - Whether files are allowed is decided **before** reading the body.
  - The per-file limit is enforced while streaming, giving busboy one spare byte so a file exactly at the limit is accepted.
  - The whole request is capped by the adapter's `BODY_SIZE_LIMIT`, which is 10 files × the per-file limit + 1 MB.
  - Any failure deletes every file written for that request.
  - Files keep their attachment order.
- **Limits:** up to 10 files per message (`MAX_FILES_PER_MESSAGE` in `files.ts`, shared with the browser, which checks size, count and emptiness before uploading). Text is optional when files are attached.
- **Attaching** (`MessageComposer.svelte`, helpers in `file-drop.ts`): with the paperclip, by pasting, or by dropping files anywhere on a page with a message box.
  - All three *add* to what's attached; Remove clears it all.
  - The composer keeps the list and mirrors it into the file input, which is what the form submits.
  - Additions are checked together with what's already attached. If they don't fit, a popup explains and the earlier attachments stay.
  - **Paste:** only a paste of files alone attaches (a copied image or screenshot). A paste carrying text pastes the text as usual. The browser's generic `image.png` is renamed `pasted-image-<time>.png`.
  - **Drop:** only drags carrying files are handled, so group-tab reordering and text drags are untouched.
    - A "Drop to attach" overlay shows while dragging, or the reason uploads are off.
    - The drop is caught on the window, so a dropped file is never opened in place of the app.
- **Serving (`/files/[id]`):**
  - Access is checked on every request.
  - Images (PNG, JPEG, GIF, WebP, AVIF) are recognised **from their bytes** and served inline.
  - A plain click on an image opens it large in the page's image viewer instead of a new tab.
    - The viewer is `ImageViewer.svelte`, one per page in the root layout, opened via `image-viewer.svelte.ts`. It's a native modal `<dialog>` that closes with Escape, ×, a backdrop click or navigation.
    - Modifier and middle clicks still open a tab (`opensInViewer`), and the link still works without JavaScript.
  - MP3s are also recognised from their bytes (an ID3v2 tag, or an MPEG Layer III frame header; AAC and other layers don't match). They're served inline as `audio/mpeg` and shown with the browser's own `<audio controls>` player, with the file name as a download link.
  - The type is decided once, at upload. MP3s uploaded before this was added are still recorded as plain files and stay download links. The owner chose not to re-check old uploads.
  - **PDFs** are recognised from their bytes (`%PDF-` and a version digit at the start; the format allows up to 1 KB of junk first, but only 16 bytes are sniffed). They're recorded as `application/pdf` (`isPdf` on the attachment), but **still served as downloads**, like any other non-image. The browser's own PDF viewer never runs on them.
    - A plain click opens them in `PdfViewer.svelte` (one per page in the root layout, opened via `pdf-viewer.svelte.ts`, a native modal `<dialog>` like the image viewer). Modifier clicks and no JavaScript download the file.
    - PDF.js fetches `/files/<id>` itself (with byte ranges for large files) and draws each page onto a canvas as it scrolls near the view (an `IntersectionObserver` per page). Canvases follow the device pixel ratio, capped at 16.7 megapixels (`canvasSize`).
    - The toolbar has a page box, zoom (steps relative to fit-to-width; `+`/`-`/`0` keys), and Download. Zooming keeps the same page in view.
    - PDF.js is loaded with a dynamic `import()` on first use, so other pages don't download it. Its worker is bundled by Vite. Its data files (CMaps, standard fonts, wasm image decoders, an ICC profile) are fetched by name from `/pdfjs/<folder>/`, so `scripts/pdfjs-assets.ts` serves them from `node_modules` in dev and emits them into the client build. Nothing comes from a CDN (§1).
    - **Uploaded PDFs are untrusted**, so `documentOptions` sets `isEvalSupported: false` (font code is never compiled with `new Function`, the route of CVE-2024-4367) and `enableXfa: false`. No annotation or text layer is drawn, so links and forms inside a PDF do nothing. PDF scripts never run: PDF.js's scripting sandbox isn't loaded, and its QuickJS files aren't shipped.
    - As with MP3s, PDFs uploaded before this was added stay plain download links.
  - Everything else, including SVG and HTML, is served as `application/octet-stream` with `Content-Disposition: attachment`.
  - A single byte `Range` is honoured (206, or 416 when unsatisfiable; `parseRange`). Audio needs it to seek, and Safari won't play audio at all without it.
  - Every response also sends `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`.
  - Filenames are sanitised and RFC 5987-encoded.
- **Cleanup:** files are deleted along with their channel or group. At startup, files older than 1 hour that match the naming pattern and that no attachment *or profile picture* refers to are swept. Other files in the folder are never touched.
- **Errors:** every send failure becomes a popup (`Toasts.svelte`, wording from `forms.ts` `describeSendFailure`), and the text and files are kept for a retry. Without JavaScript, the error appears inline.

### 6.7 Organization branding
- `[organization] name` marks the instance as run by one company. It appears in the top bar, on the landing page ("This Semaphore server is run by …") and on the login, signup and invite pages (`AuthBrand.svelte`).
- The wording comes from `about.ts`: `eyebrow`, `runBy` and `footer`.

### 6.8 Landing page
- Guests at `/` see `Landing.svelte`, whose copy lives in `about.ts` (§1: it must stay true).
- It covers the no-cloud positioning, privacy points, features, honest operating notes (TLS, passing WebSockets through the proxy, and disk encryption are the admin's job), and run recipes for Docker and from source.

### 6.9 Live updates (`/realtime` WebSocket)
- **Wiring:** the handler lives in the app bundle (it needs the database and sessions), but the HTTP server belongs to `server.ts` or Vite. They meet through a global slot in `realtime-bridge.ts` (§2.1). The `Hub` is also kept on a global, so dev-server reloads don't lose open sockets.
- **Handshake:** the `Origin` must equal `[server] origin` or, if that isn't set, match the request's `Host`. Under `vite dev` the configured origin is ignored (`socketOrigin`), as SvelteKit does for forms; otherwise a local `config.toml` with a production-style origin silently refused every dev socket (a real bug). Refused origins are logged once each. The session cookie is then checked with `validateSession`, because SvelteKit's `handle` never runs for upgrades. Failures get a plain 403 or 401.
- **Events** (`realtime-events.ts`), sent as JSON, server to client only:
  - `channel-message` `{ groupId, channelId, message }`, to every member of the group;
  - `direct-message` `{ senderId, recipientId, message }`, to both people (this includes invite DMs);
  - `mention` `{ notice }`, to the person mentioned.
  - `page` `{ from, at }`, to the person paged (§6.12).
  - `channel-pin` `{ groupId, channelId, pin }`, to every member of the group, when a channel's pin is set (`pin`) or cleared (`null`) (§6.15).
  - `channel-disappear` `{ groupId, channelId, disappearAfter }`, to every member of the group, and `dm-disappear` `{ userIds, by, disappearAfter }`, to both people in the conversation, when a disappearing-messages setting changes (§6.16).
- **Recipients are looked up when sending**, so removing someone from a group stops their updates at once. A message is the same `Message` / `DirectMessage` shape the pages load, so it renders identically.
- **Publishing:** the `send` actions (channel and DM) and the group `invite` action call `publishChannelMessage` / `publishDirectMessage` after the write commits. Publishing logs errors and never throws, because the message is already saved.
- **Heartbeat** every 30s: each socket is pinged, and one that didn't answer the previous ping is dropped. Its session is also re-checked, and if it has ended (logged out anywhere) the socket closes with code 4401. The ping also stops proxies timing out idle sockets.
- **Browser** (`realtime-client.ts`): the root layout opens one socket per tab while logged in, keyed on the user id so data reloads don't reopen it. It reconnects with backoff (1s doubling to 30s, with jitter) and stops on 4401. After a reconnect it calls `refreshAll()` once, to catch up on anything missed while disconnected.
- **Pages:** the channel and DM pages keep a `live` list of pushed messages and show `mergeById(data.messages, live)`. Your own post arrives both ways (pushed, and reloaded by the form); the merge drops the duplicate. `stickToBottom` keeps the list at the newest message unless you've scrolled up.
- **Not live:** anything outside the open conversation (group tabs, channel list, the DM sidebar, the pending-invites badge, invite status changes). These update on navigation. The one exception is the welcome page's conversation list, which reloads on a `direct-message` event.

### 6.14 Right-click menus
- **The component:** one per page (`ContextMenu.svelte` in the root layout), opened through `context-menu.svelte.ts`. Any element gets a menu with `{@attach withContextMenu(label, () => items)}`.
  - It opens at the pointer, kept on screen (`menuPosition`), or at the element when opened from the keyboard (Menu key / Shift+F10).
  - ↑/↓ move between items. Escape, a click elsewhere, scrolling, resizing or navigating close it.
  - With no items, the browser's own menu shows.
- **Group tabs:** "Open X", and "Leave group…" (confirmed, then posted to `?/leaveGroup` with `deserialize`; you're taken home if you were in that group, and the tabs refresh). The creator sees a disabled note instead.
- **People** (`personContextMenu`): "Message X", plus "Page X" where you share a group (channels and member lists).
  - Attached to message authors' pictures and names (wrapped in a `display: contents` span, so layout is unchanged), member-list rows, the DM header, the DM sidebar and the welcome page's conversations.
  - None for yourself or deleted accounts.
- **Touch:** Android browsers fire `contextmenu` on a long press; iOS Safari doesn't, so on iPhones the tap menus (`MemberMenu`) and the group page remain the way in.

### 6.13 Deleting your account, and exporting your data (`account.ts`)
- **Deleting (Settings, `deleteAccount` action):**
  - The password is re-checked through `attemptLogin`, so the login lockouts apply and it can't be used to guess passwords. Then a confirmation.
  - **The owner's choices:** messages stay, shown as "Deleted user"; groups they created carry on with **no owner**, so nobody can manage channels there any more.
  - So the user row stays, scrubbed:
    - email becomes `deleted-<id>@deleted.invalid`, and handle becomes `~deleted-<id>`, which no real handle can match, so it can't be registered, found or mentioned (`isDeletedHandle`);
    - the name becomes "Deleted user", the password hash `!` (never verifies), the picture is removed and its file deleted, and `deleted_at` is set.
  - The original email and handle are free again.
  - **Also removed:** all sessions (sockets close at the next heartbeat), all memberships, and mentions of them. Their pending invites are declined and their invite links revoked.
  - A group left with no members at all is deleted (with its files), as nobody could reach it again.
  - **Afterwards:** handle lookups skip deleted accounts (`findPublicUserByHandle`), so they can't be messaged or invited. Sending a DM to one is a 410. Their old DM threads stay readable to the other person, with no message box, and their handle is never shown.
- **Exporting (`/settings/export`):**
  - A JSON download (`semaphore-<handle>-<date>.json`) with their account (including their own email), profile picture (base64), groups and roles, channel messages, all their DM conversations (both directions), invites sent and received, invite links, mentions of them, and session expiries.
  - Other people appear only as id, handle and display name. No password hashes or session tokens.
  - Attached files are listed with their `/files/<id>` links rather than embedded.

### 6.15 Pinned messages (`pins.ts`)
- **One per channel:** each channel has at most one pinned message (`channel_pins`, keyed by channel). Pinning another replaces it. It goes away with its channel, group or message (cascade).
- **Who can pin:**
  - Only the group creator can pin or unpin (`requireOwner`), and only a message in that same channel.
  - Members are refused with 403 and outsiders with 404, as for other channel settings.
- **The pinned bar:** a yellow bar between the message list and the composer, so it stays at the bottom of the chat while messages scroll.
  - It shows "Pinned · author · time" and a one-line preview (`pinPreview` in `src/lib/pins.ts`: the text, or the attached files' names).
  - Clicking it scrolls to the message and flashes it; if it's older than the messages loaded, a popup says so.
  - The creator has an × to unpin.
- **In the list:** the pinned message has a yellow edge and a "Pinned" tag. The creator gets a pin button on each message (faint until hovered; always visible on touch screens) that pins it, or unpins it if it's the current pin.
- **Live:** the `pin`/`unpin` actions push `channel-pin` to the group (`publishChannelPin`). The page keeps the pin in a writable `$derived` that follows the loaded data (so switching channels shows that channel's pin) and is overwritten by pushed changes.

### 6.16 Disappearing messages (`disappearing.ts`)
- **Where it's set:**
  - In a channel, by the group creator only (members get 403, outsiders 404). Members see a timer badge in the header while it's on.
  - In a DM conversation, by either person, without the other's agreement (as in most chat apps). The other person's header updates live and they get a popup saying who changed it. It can't be changed in a conversation with a deleted account.
  - Choices: Off, 5 minutes, 1 hour, 8 hours, 1 day, 1 week, 4 weeks (`DISAPPEAR_AFTER_OPTIONS` in `src/lib/disappearing.ts`). Anything else is refused with 400.
- **Fixed when sent:** each message's `expires_at` is set when it's posted, from the setting at that moment. Changing the setting only affects messages sent afterwards: old ones don't vanish early, and ones already gone don't come back. Invites sent as DMs never expire.
- **Never shown once expired:** every read of messages uses `notExpired(alias)` (db.ts), which compares against the database clock. That covers the channel and DM lists, the conversation list, attachments (404), the pinned bar and the data export. So an expired message is hidden even before it's deleted.
- **Deleted:** `startExpirySweeper` (started in `hooks.server.ts`, stopped on shutdown) runs at startup and every 30 s. It deletes expired messages in one transaction and then removes their files from disk. Their attachments, mentions and pins go by cascade.
- **In the browser:** each disappearing message has a small timer (tooltip "Disappears at …"). `expiryClock` hides a message the moment it expires, without a reload. It doesn't tick: it sets one timer for the next expiry (`wakeAtNextExpiry`, capped at the browser's ~24.8-day timer limit).
- **Limits:** it deletes from Semaphore only. Anyone in the conversation can still copy, screenshot or download a message first, and copies in backups made before it expired remain until those backups are pruned.

### 6.12 Paging
- **Starting a page:**
  - Clicking a member's name, in a channel's members panel or the group page's member list, opens a menu (`MemberMenu.svelte`, a native `<details>`) with **Send a message** and **Page**. Your own name is plain text.
  - **Page** posts to `/api/page`, and the result is shown in a popup: "Paged X", "X doesn't have Semaphore open", or the error.
- **Server (`paging.ts`):**
  - Only people who share a group can page each other (404 otherwise, which looks the same as an unknown user).
  - A pair can page once per `PAGE_COOLDOWN_MS` (30 s): 429 with `Retry-After`. The in-memory `PageLimiter` is fine, as the app is one process (§1).
  - The `page` event goes to every open socket of the person. If they have none, the pager is told and the cooldown isn't used up.
- **Receiving one (`PageAlert.svelte` in the root layout):**
  - A full-screen alert dialog: "X needs you", with **Open conversation** (to the DM) and **Dismiss**.
  - Several pages stack, and a repeat from the same person replaces their earlier one.
  - Escape dismisses it, but a backdrop click doesn't (it's meant to be noticed).
  - If the tab is hidden and notifications are allowed, a browser notification is raised too (`requireInteraction`).
- **Not synced across tabs:** dismissing in one tab doesn't dismiss the others.

### 6.11 Profile pictures
- **Storage:**
  - Stored in the uploads folder like attachments: random 32-hex name, image type sniffed from the bytes.
  - `users.avatar_name` / `avatar_type` point at the file. A new picture gets a new name, and the old file is deleted.
  - Pictures follow `[uploads] enabled`: with uploads off, settings says pictures are off and everyone shows initials.
- **Rules (`avatars.ts`):**
  - Only inline-safe images (PNG, JPEG, GIF, WebP, AVIF); never SVG or HTML.
  - At most `MAX_AVATAR_BYTES` (2 MB), enforced while streaming.
- **Browser side (`avatar-resize.ts`):** before upload, the picture is cropped to its centred square and shrunk to 256 px WebP (PNG where WebP isn't available). A typical photo ends up a few KB. Without JavaScript the original is uploaded, within the size limit.
- **Serving (`/avatars/<name>`):**
  - Any logged-in user can load anyone's *current* picture, like their name and handle. Replaced names are a 404.
  - Headers: `nosniff`, a sandbox CSP, and `immutable` caching, which is safe because a name never changes content.
  - Guests can't load pictures, so pages guests see (the invite preview) don't show them.
- **Display (`Avatar.svelte`):**
  - The picture, or up to two initials on a per-user colour (`avatarColor`). The palette is tested for at least 4.5:1 contrast with white.
  - It's decorative (`alt=""` / `aria-hidden`) because the name is always beside it.
  - Shown on messages, member lists, DM lists, the welcome page and the top bar.
  - A mention notification uses the mentioner's picture as its icon.
- **Not live:** someone else's new picture appears on your next page load.

### 6.10 Phones and narrow windows
One breakpoint, `max-width: 760px` (`NARROW_SCREEN` in `drawer.ts`; a test keeps it equal to the CSS). Below it:
- **The page never scrolls.** `.app` is `height: 100dvh` (dynamic viewport units follow the mobile address bar; plain `vh` would put the bottom under the toolbar), and `html:has(.app)` has `overflow: hidden; overscroll-behavior: none`. Every pane (messages, `.padded` pages, sidebars) scrolls inside itself. Guest pages (landing, login) still scroll normally.
- **Safe areas:** the viewport meta has `viewport-fit=cover`, so the page draws under the notch / Dynamic Island and home indicator. The top bar, bottom bar and workspace are padded with `env(safe-area-inset-*)`, which is zero on other devices. `interactive-widget=resizes-content` makes the keyboard shrink the layout (where supported) instead of covering the composer.
- **Group tabs** become a bar fixed along the bottom. It hides while the composer has focus, to leave room for the keyboard.
- **DMs are the first "server"** in that bar: an "@" icon (`.dm-tab` in the root layout), pinned at the left outside the scrolling group list, carrying the pending-invites badge. The top bar's "Direct messages" link is hidden on phones, and `.dm-tab` is hidden on wide screens, so only one is ever shown.
- **Channel list:** a drawer from the left. **DM list:** a drawer from the right; at `/dm` itself the list is the page. `DrawerToggle` (in page headers) opens one, and `DrawerScrim` closes it (tap outside, Escape, or any navigation). Which drawer is open is shared state in `drawer.svelte.ts`. A closed drawer is `visibility: hidden`, so it's out of the tab order and hidden from screen readers.
- **Members panel:** an overlay with a close button, closed by default. It keeps a separate open/closed state for narrow and wide screens, and CSS picks the one that applies, so there's no flash of the panel before hydration.
- **Labels:** `.label-long` / `.label-short` swap wording ("File uploads" → "Files", "tabs above" → "tabs below"). The notification prompt becomes a bell, with its text kept for screen readers (`.collapse-label`).
- **Fields use at least 16px text**, because iOS Safari zooms the page into any smaller field when it's focused.

### 6.17 Light and dark mode
The page follows the device's light/dark setting; there's no switch in the app.
- `:root` in `app.css` sets `color-scheme: light dark`. Every colour that sits on a page surface is a custom property there, written `light-dark(light, dark)`. Rules use the tokens, never a literal.
- **Two accent and error tokens.** `--accent` and `--error` are for text, borders and outlines, so they get lighter in dark mode. `--accent-bg` and `--error-bg` stay the same in both, because white text sits on them (buttons, badges).
- **Always-dark surfaces keep literals:** the top bar, bottom tab bar, page alert, image viewer and the landing page's code block look the same in both schemes. The signal yellow (`--signal`, `#e9b949`) also stays the same.
- The PDF viewer is always dark too, like the image viewer.
- `color-scheme` lets the browser theme scrollbars and native controls. Inputs, selects and dialogs still set `--panel` / `--text` explicitly, so they match the app.
- `app.html` has one `theme-color` meta per scheme, matching `--topbar`.
- `src/lib/theme.test.ts` checks text/surface token pairs for at least 4.5:1 contrast in both schemes, and that `theme-color` matches `--topbar`. In light mode, `--accent` on `--bg` and on `--accent-soft` falls short (about 4:1). That was true before dark mode existed, so those two pairs are checked only in dark mode.

---

## 7. Security notes (summary)

- **CSRF:** SvelteKit checks `Origin` for form submissions, which needs `[server] origin` set correctly in production. JSON endpoints that change state check it themselves with `isSameOrigin` (`PUT /api/group-order`, `POST /api/page`). The `/realtime` handshake checks `Origin` too (`originAllowed`). WebSockets ignore the same-origin policy, and the Lax session cookie still goes along from other origins on the same site.
- **Open redirects:** `safeRedirectPath` only allows same-site paths under an expected prefix. Invite tokens are format-checked before being put in a URL.
- **Enumeration:** non-members get 404 for groups, channels and files. Login gives the same message and timing for unknown emails. Signup may reveal that an email exists (accepted).
- **Uploads:** random storage names, sniffed types, forced download for non-images, nosniff plus a sandbox CSP, a streaming size limit, and access checks per request.
- **Not provided (stated honestly on the landing page):** end-to-end encryption, encryption at rest, built-in TLS.

---

## 8. Configuration

`config.example.toml` documents every option; `docker/config.example.toml` is the starting point for containers. The sections are:
- `[organization]`: name
- `[server]`: host, port, origin, address_header, xff_depth
- `[database]`: path
- `[backup]`: enabled, directory, interval_hours, keep
- `[login]`: max_failures_per_account, max_failures_per_address
- `[uploads]`: enabled, directory, max_file_size_mb

Relative paths resolve against the config file's folder. To add a setting:
1. Extend `DEFAULTS` and `Config` and parse it in `parseConfig`, with a clear error.
2. Document it in **both** example files.
3. Add tests. `config.test.ts` checks that `config.example.toml` equals the defaults.

---

## 9. Operations

- **Shutdown** (SIGINT, SIGTERM — `docker stop` — or SIGQUIT; `shutdown.ts`): `server.ts` calls `installShutdown`, which replaces the Node adapter's own SIGINT/SIGTERM handlers (they knew nothing of sockets or the database).
  - **The sequence:**
    1. Stop accepting, and close idle keep-alive connections.
    2. The app's `stopAccepting`, registered from `init` via `setAppShutdown`: live sockets get close code 1001 (open WebSockets would otherwise hold the server open; browsers reconnect after a restart), and backups stop, waiting for one under way.
    3. In-flight requests get up to `SHUTDOWN_GRACE_MS` (8 s, inside Docker's 10 s before SIGKILL), then the rest are cut off.
    4. `closeDb` checkpoints the write-ahead log into the database file and closes it.
    5. Exit 0, or 1 if a step failed.
  - A second signal exits at once.
  - Under `vite dev`, Vite handles signals itself.

- **Backups** (`backup.ts`): SQLite's Online Backup API via `node:sqlite` `backup()`.
  - Each backup is a consistent snapshot, including WAL contents (proven by a test against a plain file copy). It's written as `.partial`, converted to rollback-journal mode so it's a single self-contained file, checked with `quick_check`, then renamed to `semaphore-<UTC time>.db`.
  - Whether one is due is judged from the newest file, so restarts don't skip or repeat one.
  - Retention keeps the newest `keep` backups, and only files matching the naming pattern are ever deleted.
  - **Uploads are not included**: back up `[uploads] directory` separately.
  - **To restore:** stop Semaphore, copy the backup over the database, delete `-wal`/`-shm`, then start it again.
- **Docker:** a multi-stage build.
  - The build stage runs on `$BUILDPLATFORM`. There are no native modules, so it never needs emulation.
  - The runtime image is `node:26-alpine`, running as the `node` user with volumes `/data` and `/backups`. It has **no built-in config**: mount one at `/etc/semaphore/config.toml`, or it exits.
  - It runs as UID 1000. Bind-mounted host folders Docker created are owned by root, and so aren't writable. So at startup the database, uploads and backup folders are each checked (`openDb`, `init`), and a problem stops the server with `unwritableFolderMessage`: the setting, folder, error code, the user it runs as, and the `chown` to fix it. Before this, the database case was a raw `EACCES` crash, and an unwritable backup folder only failed later, quietly.
  - It holds `build/` plus only the source files Node runs directly: `server.ts`, `scripts/backup.ts` and what they import, copied one by one. A missed import crashes the container at startup with `ERR_MODULE_NOT_FOUND` (it happened with `src/lib/files.ts`), so `src/lib/dockerfile.test.ts` follows their imports and fails if the Dockerfile doesn't copy one.
  - The health check probes `127.0.0.1:3000/`, so keep port 3000.
- **CI** (`.github/workflows/docker.yml`): runs the tests and type-check, then builds `linux/amd64` and `linux/arm64` and pushes to `ghcr.io/randomairborne/semaphore`.
  - Pushes to `main` publish `latest` and `sha-…`; `vX.Y.Z` tags publish semver tags; pull requests only build.
  - The GHCR package's visibility is set by the owner in GitHub's web UI.

---

## 10. Testing

- **Commands:**
  - `npm test` runs `svelte-kit sync && vitest run`. Tests live in `src/**` and `scripts/**`.
  - `npm run test:coverage` adds a coverage report.
  - `npm run check` runs svelte-check.
- **Domain tests** use `testDb()` (an in-memory DB with every migration applied) and `makeUser()`. `makeUser` inserts users directly with **one precomputed hash** instead of hashing per user; real signup is covered in `auth.test.ts`.
- **Route and hook tests** (`src/routes/*-routes.test.ts`, `src/hooks.server.test.ts`) call the real loads, actions and endpoints directly, against a real database, uploads folder and realtime hub:
  - `vi.mock('#lib/server/instance.ts', () => import('#lib/server/test-instance.ts'))` swaps the process-wide singletons for a fresh in-memory database and temp uploads folder per test (`freshInstance()` / `disposeInstance()`).
  - `route-test-utils.ts` builds requests (`formRequest`, multipart when given files), events (`event`), and a recording cookie jar (`fakeCookies`). `outcome()` turns whatever a handler did (returned, `fail()`, `redirect()`, `error()`) into one value to assert on, and `listen(getHub(), userId)` records realtime pushes.
  - Anything importing `$app/env` (session cookies, hooks) needs `vi.mock('$app/env', …)`, since tests run without the SvelteKit plugin.
  - Keep test files in `src/routes` free of a `+` prefix; SvelteKit reserves those names.
- **Rune modules** (`*.svelte.ts`) are tested in `*.svelte.test.ts` files; `vitest.config.ts` includes the Svelte plugin to compile them.
- **Coverage:** `npm run test:coverage` (v8; HTML report in `coverage/`, which is git-ignored). `server.ts` and `scripts/backup.ts` show 0% because their tests run them as subprocesses.
- **Script tests** spawn the real `node server.ts` / `scripts/backup.ts` from temp folders.
- **Avoid sleeps in tests.** Await the real thing instead (e.g. `startBackupSchedule(...).firstRun`). Fixed sleeps proved flaky under load.
- **What unit tests can't reach:** UI behaviour (drag and drop, popups, notifications) has its logic extracted into pure modules that are tested (`reorder.ts`, `toasts.ts`, `forms.ts`, `notifications.ts`, `files.ts`, `realtime-events.ts`, `realtime-client.ts` with a fake socket, `drawer.ts`), but the components themselves are only checked by running the built server and inspecting responses. For layout, the installed Chrome can be driven headless over the DevTools protocol, using Node's built-in `WebSocket` (no npm package): `Emulation.setDeviceMetricsOverride` plus `Emulation.setSafeAreaInsetsOverride` emulate a phone with a Dynamic Island, and `Page.captureScreenshot` takes a screenshot. Under the sandbox, Chrome has to be started outside it.

---

## 11. SvelteKit 3 notes (differs from SvelteKit 2)

- **Config:** passed to `sveltekit({...})` in `vite.config.ts`; there's no `svelte.config.js`.
- **`$lib` is gone:** use `#lib`, mapped through `imports` in `package.json`, with **explicit `.ts` extensions**: `#lib/server/chat.ts`.
- **Imports:**
  - `tsconfig.json` extends `$app/tsconfig`.
  - `$app/environment` became `$app/env`.
  - `SubmitFunction` and `ActionResult` come from `$app/forms`; `Handle` and `ServerInit` from `@sveltejs/kit/hooks`.
  - `invalidateAll` still exists, but this code uses `refreshAll`.
- **Env vars:** these would be declared in `src/env.ts`. Semaphore deliberately has none.
- **`ActionResult`:** results carry `location`, and `App.Error` includes `status`.
- **Generated tsconfig:** `npm install` deletes the generated `node_modules/$app/tsconfig`; run `svelte-kit sync` (which `npm test` and `npm run check` already do).
- **Shared code run directly by Node:** files used by `server.ts` / `scripts/` (`config.ts`, `backup.ts`, `files.ts`, `realtime-bridge.ts`) must use **explicit `.ts` relative imports** and only TypeScript that type-stripping can run (no enums, no parameter properties). They must also be copied into the Docker image (checked by `dockerfile.test.ts`, §9).

---

## 12. Decision log

| Decision | Reason |
| --- | --- |
| `node:sqlite` instead of `better-sqlite3` | Built into Node 26; no native addon to compile in the Nix shell or in Docker |
| ~~Polling instead of websockets~~ (replaced, see next row) | One server, small audience; far simpler, works through any proxy |
| WebSockets (`ws` package) instead of polling | Owner's request: messages should arrive instantly, without a request every 3s from every tab. Live payloads rather than "something changed, refetch". No fallback poll; a reconnect triggers one refresh. Cost: the admin's proxy must forward upgrades. `ws` is a pure-JS npm package, so there are no native modules |
| Domain functions take `db` and throw `ChatError` | Unit-testable without HTTP; consistent error mapping |
| Handles for discovery, emails private | Owner requirement (§1) |
| Creator-only channel management | Owner asked for creators to add/delete channels and groups |
| Removing a member isn't a ban | Simplicity; their own links are revoked. A ban list is a possible follow-up |
| Argon2id (async), legacy scrypt upgraded on login | OWASP guidance; async avoids blocking the single event loop |
| In-memory login limiter | Single process; restarts are rare and not attacker-triggerable |
| Config only in TOML; `server.ts` bridges to the adapter's env | Owner requirement; the adapter only reads env, so we set it internally and clear strays |
| Config required in production; none built into the image | Owner requirement: fail loudly rather than run on defaults |
| Streaming uploads with busboy | `request.formData()` buffers the whole body in memory |
| Image type sniffed from bytes; non-images forced to download | Prevents stored XSS through uploaded HTML/SVG |
| Backups converted to rollback-journal mode | A WAL-mode copy left orphaned `-wal`/`-shm` files that pruning never removed (real bug, fixed) |
| Own graceful shutdown instead of the adapter's | The adapter's handler waited on open WebSockets (up to 30 s, past Docker's 10 s SIGKILL), never closed the database or stopped backups, and ignored SIGQUIT |
| Dark mode via `light-dark()` tokens, following the device only | Owner's request: no toggle, just match the system. One set of tokens in `:root`, so no duplicated `@media (prefers-color-scheme)` rules |
| PDFs shown with PDF.js, bundled; the file itself still served as a download | Owner's request. The browser's built-in viewer would need PDFs served inline in Semaphore's origin, and it doesn't work under the sandbox CSP anyway. PDF.js draws to canvases from fetched bytes, so the download headers stay as strict as for any file. Bundled and self-served, because a CDN would break §1 |
| AUTOINCREMENT for URL-visible ids | Deleted channel ids were being reused, so stale links opened the wrong channel |

---

## 13. Known limitations and possible follow-ups

- **Messages:** no editing or deleting (other than disappearing messages, §6.16), and no message search.
- **Bans:** removed members can rejoin through someone else's link or a new invite.
- **Notifications:** only while a Semaphore tab is open (no Web Push, by design). Mentions made while no tab was connected are never notified.
- **Live updates:** need the reverse proxy to forward WebSocket upgrades; without that, pages only update when reloaded. Only the open conversation and mentions are live (§6.9). There are no unread counts.
- **Backups:** uploads aren't included in the automatic backups.
- **Tab reordering:** HTML5 drag and drop doesn't work with touch. Keyboard reordering works, but there's no touch-specific gesture.
- **`npm run dev`:** uses defaults when no `config.toml` exists, unlike production.
- **Uploads:** files are a single upload per message submit (no resumable or chunked uploads, and no progress bar).
- **PDF viewer:** pages are pictures only. There's no text selection, search, outline/thumbnails, clickable links, form filling or printing from the viewer (download the file for those). Password-protected PDFs aren't opened (the viewer says so). PDFs uploaded before the viewer existed stay downloads.

---

## 14. Working in this repository

- **The owner runs `npm run dev` against `data/chat.db`.** Saving a server file reloads it, so **new migrations apply to their real database immediately**. Make migrations safe, additive or copy-and-rebuild, and test upgrading from the previous version.
- **Git-ignored local state:** `config.toml` (local testing config), `data/`, `backups/`, `uploads/`, `build/`, `.svelte-kit/`.
- **Commits:** stage files by name and review `git diff --cached --stat`. The owner also edits files (e.g. `flake.nix`), so don't sweep their changes into unrelated commits.
- **Commit messages** end with the `Co-Authored-By` attribution line.
- **Verifying a change:** build (`npm run build`), then start `node server.ts --config <temp config>` on a spare port and drive it with `curl`. Form actions need `Origin` and `x-sveltekit-action: true` headers; JSON endpoints need a matching `Origin`. To check live updates, connect with the `ws` package from a Node script, sending the session cookie and a matching `Origin`.
