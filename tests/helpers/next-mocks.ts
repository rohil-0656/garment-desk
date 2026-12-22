import { vi } from "vitest";

/**
 * The mocked browser: `token` is the session cookie (set by tests with signInAs),
 * `cookies` holds every other cookie (two-step challenge, theme), `ip`/`ua` describe the request.
 */
export const jar: { token: string | null; ip: string; ua: string; cookies: Record<string, string> } = { token: null, ip: "203.0.113.7", ua: "vitest", cookies: {} };

const SESSION = "desk_session";

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string = SESSION) => {
      const value = name === SESSION ? jar.token : (jar.cookies[name] ?? null);
      return value ? { value } : undefined;
    },
    set: (name: string, value: string) => {
      if (name === SESSION) jar.token = value;
      else jar.cookies[name] = value;
    },
    delete: (name: string = SESSION) => {
      if (name === SESSION) jar.token = null;
      else delete jar.cookies[name];
    },
  }),
  headers: async () => new Headers({ "x-forwarded-for": jar.ip, "user-agent": jar.ua }),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
