// Route protection: unauthenticated requests to the app views redirect to
// /auth?next={path}. Skipped entirely when Supabase is not configured (demo
// mode) so the app stays fully browsable without a backend.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { cleanEnv, supabaseUrl } from "@/lib/env";

const PROTECTED_PREFIXES = ["/scan", "/journal", "/analytics", "/alerts", "/settings"];

export async function middleware(request: NextRequest) {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

  // Demo mode — no Supabase project wired up, nothing to enforce.
  if (!cleanEnv(rawUrl) || !anonKey) return NextResponse.next();

  // Same normalization as the browser client. A value that still can't be
  // parsed fails closed: protected routes must not open up on bad config.
  const url = supabaseUrl(rawUrl);
  if (!url) return new NextResponse("Auth is misconfigured.", { status: 500 });

  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookies) => {
        cookies.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookies.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  // Also refreshes an expired session cookie as a side effect.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;
  const isProtected = PROTECTED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(p + "/")
  );

  if (!user && isProtected) {
    const redirect = new URL("/auth", request.url);
    redirect.searchParams.set("next", pathname);
    return NextResponse.redirect(redirect);
  }

  return response;
}

export const config = {
  matcher: [
    "/scan/:path*",
    "/journal/:path*",
    "/analytics/:path*",
    "/alerts/:path*",
    "/settings/:path*",
  ],
};
