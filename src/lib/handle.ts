/** HTML `pattern` for handle inputs (server-side validation in auth.ts is authoritative). */
export const HANDLE_INPUT_PATTERN = '@?[A-Za-z0-9_]{3,20}';

/**
 * A deleted account keeps its row (its messages stay, as "Deleted user") under a handle no real
 * handle can be: real ones are only [a-z0-9_], so nobody can register, find or mention it.
 */
export const DELETED_HANDLE_PREFIX = '~deleted-';
export const deletedHandle = (userId: number) => `${DELETED_HANDLE_PREFIX}${userId}`;
export const isDeletedHandle = (handle: string) => handle.startsWith(DELETED_HANDLE_PREFIX);
export const DELETED_DISPLAY_NAME = 'Deleted user';
