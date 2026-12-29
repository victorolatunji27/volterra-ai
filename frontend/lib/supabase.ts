"use client";
// Browser Supabase client (cookie-based session via @supabase/ssr so the
// middleware can also see it). Returns null when Supabase env vars are not
// set — the app then runs in demo mode: auth flows simulate success and the
// middleware does not gate any route.
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import { cleanEnv, supabaseUrl } from "@/lib/env";

// Keep the literal process.env.NEXT_PUBLIC_* reads: Next inlines them at build.
const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const rawKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
// Quotes, whitespace, a trailing slash or a /rest/v1 path pasted into Vercel
// would otherwise point the browser at a URL that never answers.
const url = supabaseUrl(rawUrl);
const anonKey = cleanEnv(rawKey);

export const isSupabaseConfigured = Boolean(cleanEnv(rawUrl) && anonKey);

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!url) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL is not a valid URL. Fix it in Vercel and redeploy.",
    );
  }
  if (!client) client = createBrowserClient(url, anonKey);
  return client;
}
