/**
 * Copy for the landing page. Every claim here must stay true of the code: if a feature
 * changes, update this file (no-third-parties.test.ts guards the "never phones home" claim).
 */
export interface Point {
	title: string;
	body: string;
}

export const TAGLINE = 'Team chat that stays inside your company.';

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
		title: 'Your data is one file',
		body: 'Every account, group and message lives in a single database file on your server. Back it up, move it or delete it with ordinary tools.'
	},
	{
		title: 'Emails stay private',
		body: 'People find each other by @handle. An email address is used only to log in and is never shown to anyone else.'
	},
	{
		title: 'Careful with credentials',
		body: 'Passwords are hashed with scrypt, and session tokens are stored only as hashes, so a copied database can’t be used to log in as anyone.'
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
	{ title: 'Direct messages', body: 'Message anyone on your server by their @handle.' },
	{
		title: 'Invites you control',
		body: 'Invite by @handle, or share a link that expires when you choose and stops after a set number of uses. Revoke a link at any time.'
	},
	{
		title: '@mentions',
		body: 'Mention a teammate and their name is highlighted. They get a desktop notification if they’ve turned them on.'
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
		body: 'Semaphore doesn’t terminate TLS itself. Run it behind your existing reverse proxy (nginx, Caddy, IIS…) with your certificate. Browsers also require HTTPS for notifications.'
	},
	{
		title: 'Encrypt the disk',
		body: 'The database file isn’t encrypted by Semaphore. Store it on an encrypted volume, as you would any internal system’s data.'
	},
	{
		title: 'Sized for one organization',
		body: 'Semaphore is built for a single server and a single company, not internet scale. Its only dependency is Node.js; there is no separate database server to run.'
	}
];

export const RUN_COMMANDS = `npm ci && npm run build
DATABASE_PATH=/srv/semaphore/chat.db \\
ORIGIN=https://chat.example.internal \\
node build`;
