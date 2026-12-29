// Account display helpers, shared by the sidebar and the settings page so the
// two can't drift. The name is the user's own full_name; the email's local
// part stands in until they set one.
import type { Me } from "@/lib/api";

/**
 * Illustrative identity for demo mode only (no Supabase project configured).
 * A real deployment never shows it: when the API is unreachable the sidebar
 * falls back to the signed-in session instead.
 */
export const DEMO_IDENTITY = { name: "Alex Rivera", plan: "Pro plan" };

/** Fired after the profile changes so the sidebar refetches /me. */
export const PROFILE_UPDATED_EVENT = "volterra:profile-updated";

export function notifyProfileUpdated(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PROFILE_UPDATED_EVENT));
}

export function displayName(p: { email: string; full_name?: string | null }): string {
  const name = (p.full_name ?? "").trim();
  return name || p.email.split("@")[0] || "Account";
}

export function planLabel(tier: string): string {
  return tier === "pro" ? "Pro plan" : "Free plan";
}

export function identityFromMe(me: Me): { name: string; plan: string } {
  return { name: displayName(me), plan: planLabel(me.tier) };
}

/** Identity from the Supabase session, used when /me can't be loaded. The plan is unknown, so it stays empty. */
export function identityFromSessionUser(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): { name: string; plan: string } {
  const meta = user.user_metadata?.full_name;
  return {
    name: displayName({ email: user.email ?? "", full_name: typeof meta === "string" ? meta : null }),
    plan: "",
  };
}
