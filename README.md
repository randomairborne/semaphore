# Semaphore

Semaphore is self-hosted team chat, meant to run on your own servers. There is no cloud version. It's a small SvelteKit 3 app backed by SQLite (Node's built-in `node:sqlite`, so there's no native addon to build). It's meant for a single server, not for scale.

- Users register and log in with **email + password**. Passwords are hashed with scrypt, and sessions use httpOnly cookies.
- Everyone picks a unique **@handle**, which they can change under Settings. Handles are how people find each other: invites and new DMs work by handle only.
- **Emails are private.** Only the account owner ever sees their own email. Functions that describe other users return `PublicUser` (`id`, `handle`, `displayName`), which has no email field. `src/lib/server/privacy.test.ts` checks this.
- Any user can create a **group**, which appears as a tab across the top. Each new group gets a `#general` channel. Channels run down the left, and an open channel shows a panel of its members.
- The group's creator can add and delete **channels** (a group always keeps at least one) and delete the whole group.
- Any group member can **invite** another user by handle. The invite arrives as a **direct message** that the invitee can accept or decline.
- Any member can create a shareable **invite link** (`/invite/<token>`). The creator picks an expiry (30 minutes to 30 days, or never) and a use limit (1 to 100, or unlimited). The defaults are 7 days and unlimited. A link can be revoked by its creator or the group creator. A visitor without an account is asked to sign up and lands in the group afterwards. A logged-in visitor is joined automatically.
- The group creator can **remove members**. This also revokes the invite links that person made for the group. It is not a ban, so they can be invited back.
- **@mentions** of group members are highlighted. The mentioned person gets a browser notification (Notification API) if they allowed it, either from the top-bar prompt or under Settings.
- New messages show up through polling (`refreshAll()` every 3s while the tab is visible).

## Commands

```sh
npm install
npm run dev        # dev server
npm test           # unit tests (vitest, in-memory SQLite)
npm run check      # svelte-check / TypeScript
npm run build && ORIGIN=http://localhost:3000 npm start
```

`DATABASE_PATH` (declared in `src/env.ts`) sets where the database lives. It defaults to `data/chat.db`.

## Layout

| Path | Purpose |
| --- | --- |
| `src/lib/server/db.ts` | Connection, tuning, and numbered schema `MIGRATIONS` (tracked in `PRAGMA user_version`). Add new migrations at the end; never edit an applied one. |
| `src/lib/server/auth.ts` | Accounts, handles, password hashing, sessions |
| `src/lib/components/Logo.svelte` | Semaphore logo (also `static/favicon.svg`) |
| `src/lib/server/chat.ts` | Groups, channels, messages, DMs, invites, plus permission checks |
| `src/lib/server/http.ts` | Maps `ChatError` to SvelteKit `error()`/`fail()` |
| `src/lib/server/invite-links.ts` | Invite links: create, preview, redeem, revoke |
| `src/lib/mentions.ts`, `src/lib/server/mentions.ts` | Parsing @mentions; recording them and listing them for notifications |
| `src/routes/api/mentions/+server.ts` | JSON endpoint the page polls for new mentions |
| `src/lib/server/routing.ts` | Access policy: which paths need login, and where to go after login |
| `src/hooks.server.ts` | Session lookup, then applies `routing.ts` |
| `src/routes/` | `login`, `register`, `groups/[groupId]/channels/[channelId]`, `dm/[userId]` |

SQLite tuning (WAL, `synchronous=NORMAL`, 64 MiB cache, 256 MiB mmap and others) is set in `PRAGMAS` in `src/lib/server/db.ts`.

Logged-out visitors see a public landing page at `/`. Its text lives in `src/lib/about.ts` and must stay true of the code. `src/lib/no-third-parties.test.ts` fails if app code ever references an external host.

Domain logic lives in plain functions that take a `db`. Routes stay thin, and the rules can be unit-tested without a server.

## SvelteKit 3 notes

- Config is passed to `sveltekit({...})` in `vite.config.ts`. There is no `svelte.config.js`.
- `$lib` became `#lib`, mapped through `imports` in `package.json`. Imports need explicit `.ts` extensions.
- Env vars are declared in `src/env.ts` and read from `$app/env/private`. `$app/environment` is now `$app/env`.
