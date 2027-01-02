"use client";
// API-first data layer with demo fallback.
//
// Each fetcher tries the FastAPI backend (NEXT_PUBLIC_API_URL). Without
// Supabase configured (demo mode), a network error, non-2xx, or empty
// payload returns the design's illustrative demo data with { demo: true }
// so callers can tell. With Supabase configured (a real deployment), the
// same failures throw instead, so callers surface a real error state.
import * as Sentry from "@sentry/nextjs";

import { notifyApiError } from "@/components/toast";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import { apiBaseUrl } from "@/lib/env";
import { apiTimeoutMessage, apiUnreachableMessage, isNetworkError, isTimeoutError } from "@/lib/netErrors";
import {
  DEMO_SETUPS, DEMO_JOURNAL, DEMO_TICKER_SERIES, DEMO_EQUITY,
  DEMO_STRATEGY_PERF, DEMO_TICKER_PERF, DEMO_ANALYTICS_OVERVIEW,
  DEMO_AI_BLOCKS, DEMO_WEEKLY_REVIEW,
  Setup, JournalRow, StrategyPerf,
} from "./demo";
import { WIN, LOSS, WARN } from "@/components/theme";

// Normalized so a pasted trailing slash or missing https:// can't break requests.
export const API_URL = apiBaseUrl(process.env.NEXT_PUBLIC_API_URL);

const TIMEOUT_MS = 12000;

/** Readable message for a failed fetch to the backend. */
function unreachable(err?: unknown): Error {
  if (isTimeoutError(err)) return new Error(apiTimeoutMessage(API_URL));
  const host = typeof window !== "undefined" ? window.location.hostname : undefined;
  return new Error(apiUnreachableMessage(API_URL, host));
}

/** Thrown when an authenticated API call returns HTTP 402 (Pro-only). */
export class PaywallError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaywallError";
  }
}

async function throwPaywall(res: Response): Promise<never> {
  let message = "This feature requires the Pro plan.";
  try {
    const body = await res.json();
    message = body.message ?? body.detail ?? message;
  } catch {
    /* non-JSON body — keep the default message */
  }
  throw new PaywallError(message);
}

async function apiGet<T>(path: string): Promise<T | null> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: await authHeaders(),
    });
  } catch (err) {
    // Captured (no-op without a DSN). When Supabase isn't configured this is
    // a demo deployment — callers fall back to demo data on a null return.
    // When it IS configured, this is a real deployment with real users, so
    // rethrow and let callers surface an error state instead of masking it.
    Sentry.captureException(err);
    if (isSupabaseConfigured) throw isNetworkError(err) ? unreachable(err) : err;
    return null;
  }
  if (res.status === 402) await throwPaywall(res);
  if (!res.ok) {
    if (isSupabaseConfigured) throw new Error(`Request failed (${res.status}).`);
    return null;
  }
  try {
    return (await res.json()) as T;
  } catch (err) {
    Sentry.captureException(err);
    if (isSupabaseConfigured) throw err;
    return null;
  }
}

export async function apiSend(path: string, method: string, body?: unknown): Promise<boolean> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "Content-Type": "application/json", ...(await authHeaders()) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    // Unreachable backend: silent in demo mode (callers fall back), but a real
    // deployment has real users who need to know the save did not happen.
    Sentry.captureException(err);
    if (isSupabaseConfigured) {
      notifyApiError(isNetworkError(err) ? unreachable(err).message : "Request failed. Please try again.");
    }
    return false;
  }
  if (res.status === 402) await throwPaywall(res);
  if (!res.ok) {
    // The backend answered with an error — that's a real failure the user
    // should see (unlike unreachable-network demo mode above).
    notifyApiError(`Request failed (${res.status}). Please try again.`);
  }
  return res.ok;
}

/**
 * Bearer header for the backend, from the live Supabase session.
 *
 * The session lives in cookies (via @supabase/ssr, so middleware can read it
 * too) — getSession() reads it from storage and transparently refreshes an
 * expired access token. Returns {} in demo mode / when signed out, which the
 * backend answers with 401 and callers turn into the demo fallback.
 *
 * The localStorage escape hatch stays for exercising a live backend before
 * Supabase is wired up: localStorage.setItem('volterra-token', '<jwt>').
 */
async function authHeaders(): Promise<Record<string, string>> {
  if (typeof window === "undefined") return {};

  const supabase = getSupabase();
  if (supabase) {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) return { Authorization: `Bearer ${token}` };
    } catch (err) {
      // Never let an auth-storage failure break the request path.
      Sentry.captureException(err);
    }
  }

  const manual = localStorage.getItem("volterra-token");
  return manual ? { Authorization: `Bearer ${manual}` } : {};
}

// ---------------------------------------------------------------------------
// Scans
// ---------------------------------------------------------------------------

interface ApiScan {
  id: number;
  ticker: string;
  call_volume: number | null;
  put_volume: number | null;
  oi_ratio: number | null;
  call_put_ratio: number | null;
  avg_strike: number | null;
  avg_expiry: string | null;
  iv_rank: number | null;
  price_at_scan: number | null;
  summary: {
    id: number;
    setup_summary: string | null;
    risk_note: string | null;
    flow_interpretation: string | null;
    strategy_tags: string[] | null;
  } | null;
}

function fmtExpiry(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00");
  return isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function scanToSetup(s: ApiScan, i: number): Setup {
  const price = s.price_at_scan ?? 0;
  return {
    rank: i + 1,
    t: s.ticker,
    name: s.ticker,
    tag: s.summary?.strategy_tags?.[0] ?? "neutral",
    price,
    chg: null, // day-change % has no backend field yet
    cp: s.call_put_ratio ?? 0,
    oi: s.oi_ratio ?? 0,
    iv: Math.round(s.iv_rank ?? 0),
    avg: Math.round(s.avg_strike ?? 0),
    exp: fmtExpiry(s.avg_expiry),
    score: Math.min(99, Math.round((s.oi_ratio ?? 0) * 20)),
    bull: (s.call_put_ratio ?? 1) >= 1,
    spark: [],
    sum: s.summary?.setup_summary ?? "AI summary pending for this scan.",
    risk: s.summary?.risk_note ?? "No risk note generated yet.",
    summaryId: s.summary?.id,
  };
}

export async function fetchSetups(): Promise<{ setups: Setup[]; demo: boolean; empty: boolean }> {
  const data = await apiGet<ApiScan[]>("/api/scans/today");
  // Unreachable API → illustrative demo data. A reachable API returning []
  // (weekend, scan not yet run) → genuine empty state.
  if (data === null) return { setups: DEMO_SETUPS, demo: true, empty: false };
  if (data.length === 0) return { setups: [], demo: false, empty: true };
  return { setups: data.map(scanToSetup), demo: false, empty: false };
}

// ---------------------------------------------------------------------------
// Ticker detail
// ---------------------------------------------------------------------------

export interface TickerDetail {
  demo: boolean;
  setup: Setup;
  series: number[];
  aiBlocks: { t: string; b: string; warn?: boolean }[] | null;
  history: { scan_date: string; oi_ratio: number | null; call_put_ratio: number | null; iv_rank: number | null; price_at_scan: number | null }[] | null;
}

interface ApiTickerDetail {
  symbol: string;
  latest: ApiScan;
  news: unknown;
  history: TickerDetail["history"];
  price_series: { date: string; close: number }[] | null;
}

export async function fetchTicker(symbol: string): Promise<TickerDetail> {
  const data = await apiGet<ApiTickerDetail>(`/api/ticker/${symbol}`);
  if (data) {
    const setup = scanToSetup(data.latest, 0);
    const series = data.price_series?.map((p) => p.close) ?? DEMO_TICKER_SERIES;
    const aiBlocks = data.latest.summary
      ? [
          { t: "Flow interpretation", b: data.latest.summary.flow_interpretation ?? "" },
          { t: "Setup summary", b: data.latest.summary.setup_summary ?? "" },
          { t: "Risk factors", warn: true, b: data.latest.summary.risk_note ?? "" },
        ]
      : null;
    return { demo: false, setup, series, aiBlocks, history: data.history };
  }
  const fallback = DEMO_SETUPS.find((s) => s.t === symbol.toUpperCase()) ?? DEMO_SETUPS[0];
  return { demo: true, setup: fallback, series: DEMO_TICKER_SERIES, aiBlocks: null, history: null };
}

// ---------------------------------------------------------------------------
// Demo setup (landing page "View demo setup")
// ---------------------------------------------------------------------------

export interface DemoSetupDetail {
  setup: Setup;
  aiBlocks: { t: string; b: string; warn?: boolean }[];
}

interface ApiDemoSetup {
  is_demo: boolean;
  ticker: string;
  company_name: string;
  strategy_tag: string;
  call_put_ratio: number;
  oi_ratio: number;
  iv_rank: number;
  price_at_scan: number;
  price_change_pct: number;
  avg_strike: number;
  expiry: string;
  setup_summary: string;
  flow_interpretation: string;
  risk_note: string;
}

/** Fetch the server's illustrative setup; fall back to the local demo data. */
export async function fetchDemoSetup(): Promise<DemoSetupDetail> {
  const d = await apiGet<ApiDemoSetup>("/api/demo/setup");
  if (d) {
    return {
      setup: {
        rank: 1,
        t: d.ticker,
        name: d.company_name,
        tag: d.strategy_tag,
        price: d.price_at_scan,
        chg: d.price_change_pct,
        cp: d.call_put_ratio,
        oi: d.oi_ratio,
        iv: Math.round(d.iv_rank),
        avg: Math.round(d.avg_strike),
        exp: fmtExpiry(d.expiry),
        score: Math.min(99, Math.round(d.oi_ratio * 20)),
        bull: d.call_put_ratio >= 1,
        spark: DEMO_SETUPS[0].spark,
        sum: d.setup_summary,
        risk: d.risk_note,
      },
      aiBlocks: [
        { t: "Flow interpretation", b: d.flow_interpretation },
        { t: "Setup summary", b: d.setup_summary },
        { t: "Risk factors", warn: true, b: d.risk_note },
      ],
    };
  }
  return { setup: DEMO_SETUPS[0], aiBlocks: DEMO_AI_BLOCKS };
}

// ---------------------------------------------------------------------------
// Journal
// ---------------------------------------------------------------------------

interface ApiJournalEntry {
  id: number;
  ticker: string;
  entry_price: number | null;
  strategy_type: string | null;
  expiry_date: string | null;
  outcome: string | null;
  outcome_pnl_pct: number | null;
  user_notes: string | null;
}

const STRAT_LABEL: Record<string, string> = {
  momentum: "Momentum", earnings_play: "Earnings Play", breakout: "Breakout",
  hedge: "Hedge", iv_crush: "IV Crush", contrarian: "Contrarian", neutral: "Neutral",
};

export async function fetchJournal(): Promise<{ rows: JournalRow[]; demo: boolean; empty: boolean }> {
  const data = await apiGet<ApiJournalEntry[]>("/api/journal?limit=100");
  // Unreachable/unauthenticated → demo rows; reachable-but-empty → empty state.
  if (data === null) return { rows: DEMO_JOURNAL, demo: true, empty: false };
  if (data.length === 0) return { rows: [], demo: false, empty: true };
  const rows = data.map((e): JournalRow => ({
    id: e.id,
    t: e.ticker,
    strat: STRAT_LABEL[e.strategy_type ?? ""] ?? "Momentum",
    entry: e.entry_price ?? 0,
    exp: fmtExpiry(e.expiry_date),
    status: e.outcome === "win" ? "Win" : e.outcome === "loss" ? "Loss" : e.outcome === "scratch" ? "Scratch" : "Pending",
    pnl: e.outcome_pnl_pct ?? 0,
    note: e.user_notes ?? "",
  }));
  return { rows, demo: false, empty: false };
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

export interface AnalyticsData {
  demo: boolean;
  empty: boolean; // true when this user has no closed trades yet
  overview: typeof DEMO_ANALYTICS_OVERVIEW;
  equity: number[];
  equityDates: [string, string];
  strategyPerf: StrategyPerf[];
  tickerPerf: [string, number][];
}

export const EMPTY_ANALYTICS: AnalyticsData = {
  demo: false,
  empty: true,
  overview: {
    totalTrades: "0", totalSub: "", totalSpark: [],
    winRate: "—", winSub: "", winSpark: [],
    avgPnl: "—", avgSub: "", avgSpark: [],
    bestSetup: "—", bestSub: "", bestSpark: [],
    overallWin: "—", equityPct: "—", equityBalance: "",
  },
  equity: [0, 0], equityDates: ["", ""], strategyPerf: [], tickerPerf: [],
};

const signed = (n: number) => `${n > 0 ? "+" : ""}${n}%`;

const STRAT_COLOR: Record<string, string> = {
  Momentum: WIN, "Earnings Play": "#8b7bff", Breakout: "#33d6ea",
  "IV Crush": WARN, Hedge: "#8b93a8", Contrarian: "#ff6bd6", Neutral: "#8b93a8",
};

export async function fetchAnalytics(): Promise<AnalyticsData> {
  const [summary, byStrategy, byTicker, curve] = await Promise.all([
    apiGet<{ total_trades: number; resolved_trades: number; win_rate: number; avg_pnl_pct: number; best_setup: { ticker: string; pnl_pct: number } | null }>("/api/analytics/summary"),
    apiGet<{ strategy_type: string; trade_count: number; win_rate: number }[]>("/api/analytics/by-strategy"),
    apiGet<{ ticker: string; trade_count: number; avg_pnl_pct: number }[]>("/api/analytics/by-ticker"),
    apiGet<{ date: string; cumulative_pnl_pct: number }[]>("/api/analytics/equity-curve"),
  ]);

  // apiGet only returns null in demo mode. A real deployment throws instead.
  if (!summary || !byStrategy || !byTicker || !curve) {
    return {
      demo: true, empty: false,
      overview: DEMO_ANALYTICS_OVERVIEW, equity: DEMO_EQUITY, equityDates: ["Mar", "Jun"],
      strategyPerf: DEMO_STRATEGY_PERF, tickerPerf: DEMO_TICKER_PERF,
    };
  }

  if (summary.resolved_trades === 0) return EMPTY_ANALYTICS;

  const closed = summary.resolved_trades;
  const last = curve.length ? curve[curve.length - 1].cumulative_pnl_pct : 0;
  return {
    demo: false, empty: false,
    overview: {
      totalTrades: String(summary.total_trades), totalSub: `${closed} closed`, totalSpark: [],
      winRate: `${summary.win_rate}%`, winSub: "of closed trades", winSpark: [],
      avgPnl: signed(summary.avg_pnl_pct), avgSub: "per closed trade", avgSpark: [],
      bestSetup: summary.best_setup ? signed(summary.best_setup.pnl_pct) : "—",
      bestSub: summary.best_setup?.ticker ?? "", bestSpark: [],
      overallWin: `${summary.win_rate}%`,
      equityPct: signed(last),
      equityBalance: `${closed} closed trade${closed === 1 ? "" : "s"}`,
    },
    // Start from 0 so that a single closed trade still draws a line.
    equity: [0, ...curve.map((p) => p.cumulative_pnl_pct)],
    equityDates: curve.length ? [fmtExpiry(curve[0].date), fmtExpiry(curve[curve.length - 1].date)] : ["", ""],
    strategyPerf: byStrategy.map((s) => {
      const n = STRAT_LABEL[s.strategy_type] ?? "Untagged";
      return { n, t: s.trade_count, w: Math.round(s.win_rate), c: STRAT_COLOR[n] ?? "#8b93a8" };
    }),
    tickerPerf: byTicker.slice(0, 5).map((t): [string, number] => [t.ticker, t.avg_pnl_pct]),
  };
}

/** headline is null when there is no review this week. */
export interface WeeklyReview {
  headline: string | null;
  bullets: string[];
  generated_at: string | null;
}

export async function fetchWeeklyReview(): Promise<WeeklyReview> {
  return (await apiGet<WeeklyReview>("/api/analytics/weekly-review")) ?? DEMO_WEEKLY_REVIEW;
}

// ---------------------------------------------------------------------------
// Current user
// ---------------------------------------------------------------------------

export interface Me {
  id: string;
  email: string;
  full_name: string | null;
  avatar_path: string | null;
  tier: string;
  created_at: string;
  strategy_tags: string[] | null;
}

let mePromise: Promise<Me | null> | null = null;

/**
 * GET /api/users/me, memoized per page load so multiple PaywallGates share
 * one request. Null in demo mode / when unauthenticated.
 */
export function fetchMe(): Promise<Me | null> {
  if (!mePromise) {
    mePromise = apiGet<Me>("/api/users/me")
      .catch(() => null)
      .then((me) => {
        // On a real deployment null means the request failed. Don't cache
        // that, or Retry and later page loads would keep returning the failure.
        if (me === null && isSupabaseConfigured) mePromise = null;
        return me;
      });
  }
  return mePromise;
}

/** Drop the memoized /me — call after anything that mutates the profile. */
export function invalidateMe(): void {
  mePromise = null;
}

/** PATCH /api/users/me — set the display name. False on failure (already toasted). */
export async function saveProfileName(fullName: string): Promise<boolean> {
  const ok = await apiSend("/api/users/me", "PATCH", { full_name: fullName });
  if (ok) invalidateMe();
  return ok;
}

/** Point the profile at a picture, or null to remove it. */
export async function saveAvatarPath(path: string | null): Promise<boolean> {
  const ok = await apiSend("/api/users/me", "PATCH", { avatar_path: path });
  if (ok) invalidateMe();
  return ok;
}

// ---------------------------------------------------------------------------
// Strategy preferences
// ---------------------------------------------------------------------------

const CHIP_TO_API: Record<string, string> = {
  Momentum: "momentum", "Earnings Play": "earnings_play", Breakout: "breakout",
  "IV Crush": "iv_crush", Hedge: "hedge", Contrarian: "contrarian", Neutral: "neutral",
};

export async function saveStrategyPrefs(chips: string[]): Promise<boolean> {
  const strategy_tags = chips.map((c) => CHIP_TO_API[c]).filter(Boolean);
  const ok = await apiSend("/api/users/me/strategies", "PATCH", { strategy_tags });
  // The memoized /me now has stale strategy_tags — drop it so the alerts
  // first-run check re-reads the truth next time.
  if (ok) invalidateMe();
  return ok;
}

export { LOSS, WIN, WARN };
