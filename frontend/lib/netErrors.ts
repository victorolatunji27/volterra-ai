// Turn raw browser network errors into messages a person can act on.
// No imports on purpose, so node tests can load this file directly.

const NETWORK_RE =
  /failed to fetch|networkerror|network request failed|load failed|fetch failed|timed out|aborted/i;

const LOCAL_API = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i;
const LOCAL_PAGE = /^(localhost|127\.0\.0\.1|\[::1\])$/i;

export const SIGN_IN_UNREACHABLE =
  "Can't reach the sign-in service. Check your connection and try again. If it keeps happening, the site may be misconfigured.";

/** True for fetch failures: offline, DNS, CORS, blocked, or timed out. */
export function isNetworkError(e: unknown): boolean {
  const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e ?? "");
  return NETWORK_RE.test(msg);
}

/** True when the request was abandoned because it took too long. */
export function isTimeoutError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  return e.name === "TimeoutError" || /timed out/i.test(e.message);
}

/** The API accepted the connection but didn't answer in time. */
export function apiTimeoutMessage(apiUrl: string): string {
  return `The VolterraAI API took too long to respond. Open ${apiUrl}/health/ready to see which part is failing.`;
}

/** Message for a failed backend call. Names the fix when the API URL was never set. */
export function apiUnreachableMessage(apiUrl: string, pageHost?: string): string {
  const pageIsLocal = !pageHost || LOCAL_PAGE.test(pageHost);
  if (LOCAL_API.test(apiUrl) && !pageIsLocal) {
    return "This deployment has no API address. Set NEXT_PUBLIC_API_URL in Vercel to the Railway URL and redeploy.";
  }
  return "Can't reach the VolterraAI API. Check your connection and try again.";
}
