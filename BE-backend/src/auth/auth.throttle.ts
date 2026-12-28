/**
 * Stricter than the global limit, for the routes attackers guess against (sign-in, register,
 * refresh, invite acceptance). Per client IP.
 */
export const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };
