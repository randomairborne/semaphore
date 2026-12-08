/**
 * Copy for the landing page. Every claim here must stay true of the code: if a feature
 * changes, update this file (no-third-parties.test.ts guards the "never phones home" claim).
 */
export interface Point {
	title: string;
	body: string;
}

export const TAGLINE = 'Team chat that stays inside your company.';

// Wording that changes when config.toml's [organization] name is set.

/** Small heading above the landing page title. */
export const eyebrow = (organization: string | null) =>
	organization ? `${organization} · Self-hosted team chat` : 'Self-hosted team chat';

/** Who runs this instance, for the landing page and sign-in pages; null if not configured. */
export const runBy = (organization: string | null) =>
	organization ? `This Semaphore server is run by ${organization}.` : null;

/** The landing page footer. */
export const footer = (organization: string | null) =>
	organization
		? `This Semaphore server is run by ${organization}. Semaphore is self-hosted only; there is no cloud version.`
		: "Semaphore is self-hosted only. There is no cloud version, so if you're using Semaphore, someone in your organization runs it.";

export const INTRO =
	'Semaphore is a chat server you run yourself, on your own hardware and behind your own firewall. ' +
	"There is no Semaphore cloud and no hosted version: your conversations and your people's accounts " +
	'never pass through anyone else’s servers.';

export const PRIVACY: Point[] = [
	{
		title: 'Runs on your premises',
		body: 'One Node.js process and one SQLite database file. No external services, no third-party scripts and no telemetry. It never phones home.'
	},
	{
		title: 'Your data, in folders you choose',
		body: 'Accounts, groups and messages live in one database file, and uploaded files in one folder, both on your server. Back them up, move them or delete them with ordinary tools.'
	},
	{
		title: 'Emails stay private',
		body: 'People find each other by @handle. An email address is used only to log in and is never shown to anyone else.'
	},
	{
		title: 'Careful with credentials',
		body: 'Passwords are hashed with Argon2id, and session tokens are stored only as hashes, so a copied database can’t be used to log in as anyone. Repeated failed logins are locked out.'
	},
	{
		title: 'No push service in the middle',
		body: 'Mention notifications use the browser’s own Notification API. No outside push provider ever sees who said what.'
	}
];

export const FEATURES: Point[] = [
	{
		title: 'Groups and channels',
		body: 'Anyone can start a group. Its creator organizes it into channels and manages who belongs.'
	},
	{ title: 'Direct messages', body: 'Direct message anyone on your server by their @handle.' },
	{
		title: 'Invites you control',
		body: 'Invite by @handle, or share a link that expires when you choose and stops after a set number of uses. Revoke a link at any time.'
	},
	{
		title: '@mentions',
		body: 'Mention a teammate and their name is highlighted. They get a desktop notification if they’ve turned them on.'
	},
	{
		title: 'Images and files',
		body: 'Attach images and files to channel messages and direct messages, up to a size you set. PDFs open in a built-in viewer. Only the people in that group or conversation can open them, and group creators can turn uploads off per channel.'
	},
	{
		title: 'Membership control',
		body: 'Group creators can remove members, which also revokes any invite links those members created.'
	}
];

/** Honest operating notes: what Semaphore leaves to your infrastructure. */
export const DEPLOYMENT: Point[] = [
	{
		title: 'Put it behind HTTPS',
		body: 'Semaphore doesn’t terminate TLS itself. Run it behind your existing reverse proxy (nginx, Caddy, IIS…) with your certificate, set to pass WebSocket connections through (that’s how messages arrive live). Browsers also require HTTPS for notifications.'
	},
	{
		title: 'Encrypt the disk',
		body: 'The database file isn’t encrypted by Semaphore. Store it on an encrypted volume, as you would any internal system’s data.'
	},
	{
		title: 'Sized for one organization',
		body: 'Semaphore is built for a single server and a single company, not internet scale. There is no separate database server to run.'
	},
	{
		title: 'Backups built in',
		body: 'Semaphore takes consistent online backups of its database with SQLite’s own backup API, on a schedule you set in config.toml, into a folder you choose. Point it at separate storage, and back up the uploads folder alongside it.'
	}
];

export interface RunRecipe {
	caption: string;
	code: string;
}

export const RUN_RECIPES: RunRecipe[] = [
	{
		caption: 'With Docker (images for x86-64 and ARM64)',
		code: `cp docker/config.example.toml config.toml   # set origin, etc.
docker run -d --name semaphore -p 3000:3000 \\
  -v ./config.toml:/etc/semaphore/config.toml:ro \\
  -v semaphore-data:/data \\
  -v /mnt/backups/semaphore:/backups \\
  ghcr.io/randomairborne/semaphore:latest`
	},
	{
		caption: 'Or from source, with Node.js',
		code: `npm ci && npm run build
cp config.example.toml config.toml   # set origin, paths, backups
node server.ts`
	}
];
