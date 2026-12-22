// Edge-safe session constants (used by middleware and server code).
// Sessions themselves live in the database (see auth.ts); the cookie only carries a random token.

/** `__Host-` prefix in production: cookie is Secure, host-only and path=/ (cannot be set by subdomains). */
export const SESSION_COOKIE = process.env.NODE_ENV === "production" ? "__Host-desk_session" : "desk_session";

export const SESSION_ABSOLUTE_SECONDS = 60 * 60 * 24 * 30; // 30 days maximum
export const SESSION_IDLE_SECONDS = 60 * 60 * 72; // signed out after 72 hours without activity

export const sessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_ABSOLUTE_SECONDS,
};
