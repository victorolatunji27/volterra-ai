// Helpers for reading NEXT_PUBLIC_* values. No imports on purpose: the same
// file runs in the browser, in middleware (edge) and in plain node tests.
//
// Values pasted into Vercel often carry wrapping quotes, trailing whitespace,
// a trailing slash, an API path, or no scheme. Any of those turns into a
// "Failed to fetch" in the browser, so normalize them once, here.

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

/** Trim whitespace and one pair of wrapping quotes. */
export function cleanEnv(raw: string | undefined | null): string {
  if (!raw) return "";
  let v = raw.trim();
  if (v.length >= 2) {
    const first = v[0];
    const last = v[v.length - 1];
    if ((first === '"' || first === "'") && first === last) v = v.slice(1, -1).trim();
  }
  return v;
}

function parseHttpUrl(raw: string | undefined | null): URL | null {
  const v = cleanEnv(raw);
  if (!v) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(v);
  const withScheme = hasScheme ? v : `${LOCAL_HOST.test(v) ? "http" : "https"}://${v}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

/** Supabase project URL, origin only. Drops paths such as /rest/v1/. */
export function supabaseUrl(raw: string | undefined | null): string | undefined {
  const u = parseHttpUrl(raw);
  return u ? u.origin : undefined;
}

/** Backend base URL with no trailing slash. Falls back when unset or invalid. */
export function apiBaseUrl(
  raw: string | undefined | null,
  fallback = "http://localhost:8000",
): string {
  const u = parseHttpUrl(raw);
  if (!u) return fallback;
  return (u.origin + u.pathname).replace(/\/+$/, "");
}
