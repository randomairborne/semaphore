import { isInviteToken } from './invite-links';

const GUEST_ONLY = ['/login', '/register'];
const OPEN = ['/invite'];
/** JSON endpoints check auth themselves and answer 401 rather than redirecting to a page. */
const API = ['/api'];

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

/** Where to send someone right after logging in or signing up. */
export function afterAuthPath(invite: string | null | undefined): string {
	return isInviteToken(invite) ? `/invite/${invite}` : '/';
}

/**
 * Access policy for every request. Returns a path to redirect to, or null to continue.
 * - / is open to everyone: guests see the public landing page, members their welcome page.
 * - /invite/* is open to everyone (logged-out visitors are prompted to sign up there).
 * - /api/* is never redirected; each endpoint returns 401 itself.
 * - /login and /register are for guests; logged-in users carrying an invite go to it.
 * - Everything else requires login.
 */
export function accessRedirect(pathname: string, loggedIn: boolean, invite: string | null): string | null {
	if (pathname === '/') return null;
	if (OPEN.some((p) => under(pathname, p)) || API.some((p) => under(pathname, p))) return null;
	const guestOnly = GUEST_ONLY.some((p) => under(pathname, p));
	if (guestOnly) return loggedIn ? afterAuthPath(invite) : null;
	return loggedIn ? null : '/login';
}
