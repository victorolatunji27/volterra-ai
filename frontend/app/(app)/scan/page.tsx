"use client";
// Daily scan (dashboard) — greeting, stat cards, ranked setups, scanning skeleton.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTheme, WIN } from "@/components/theme";
import { Spark } from "@/components/charts";
import EmptyState, { ClockIcon } from "@/components/EmptyState";
import SetupCard from "@/components/SetupCard";
import { InlineError, Sk } from "@/components/Skeleton";
import { fetchMe, fetchSetups } from "@/lib/api";
import { DEMO_SETUPS, Setup } from "@/lib/demo";

function greetingFor(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}


const mono = "var(--mono)";

function StatCards({ topTicker, topScore, bullish, total }: { topTicker: string; topScore: number; bullish: number; total: number }) {
  const { ac } = useTheme();
  const cards = [
    { label: "Top setup", big: topTicker, sub: `unusual score ${topScore}`, spark: [20, 24, 27, 31, 34, 38, 42, 46], col: ac.a1 },
    { label: "Bullish setups", big: String(bullish), sub: `of ${total} scanned`, spark: [3, 4, 4, 5, 6, 6, 7, 7], col: WIN },
  ];
  return (
    <>
      {cards.map((c, i) => (
        <div key={i} style={{ position: "relative", padding: "18px 18px 16px", borderRadius: 9, border: "1px solid var(--border)", background: "var(--surface)", backdropFilter: "var(--glass-blur)", WebkitBackdropFilter: "var(--glass-blur)", boxShadow: "var(--shadow)", overflow: "hidden" }}>
          <div style={{ fontSize: 12.5, color: "var(--text-3)", marginBottom: 8, letterSpacing: "0.01em" }}>{c.label}</div>
          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 10 }}>
            <div>
              <div style={{ fontFamily: mono, fontSize: c.big.length > 4 ? 21 : 26, fontWeight: 600, letterSpacing: "-0.02em", lineHeight: 1, whiteSpace: "nowrap" }}>{c.big}</div>
              <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 7 }}>{c.sub}</div>
            </div>
            <div style={{ marginBottom: 2 }}>
              <Spark data={c.spark} color={c.col} w={72} h={30} />
            </div>
          </div>
        </div>
      ))}
    </>
  );
}

function ScanningCards({ label }: { label: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {[0, 1, 2].map((i) => (
        <div key={i} style={{ borderRadius: 9, border: "1px solid var(--border)", background: "var(--surface)", padding: 24, position: "relative", overflow: "hidden" }}>
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(90deg,transparent,var(--surface-2),transparent)", backgroundSize: "460px 100%", animation: "shimmer 1.4s linear infinite" }} />
          {i === 0 ? (
            <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 12, color: "var(--text-2)", fontSize: 14 }}>
              <span style={{ width: 18, height: 18, borderRadius: "50%", border: "2px solid var(--border-2)", borderTopColor: "var(--a1)", display: "inline-block", animation: "spin .8s linear infinite" }} />
              {label}
            </div>
          ) : (
            <div style={{ height: 54 }} />
          )}
          <div style={{ position: "relative", marginTop: i === 0 ? 18 : 0, display: "flex", gap: 10 }}>
            {[0, 1, 2, 3].map((j) => (
              <div key={j} style={{ height: 38, flex: 1, borderRadius: 10, background: "var(--surface-2)" }} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Shape-matched skeleton for the stat card row. */
function StatCardSkeletons() {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: 16, marginBottom: 14 }}>
      {[0, 1].map((i) => (
        <div key={i} style={{ padding: "18px 18px 16px", borderRadius: 9, border: "1px solid var(--border)", background: "var(--surface)", boxShadow: "var(--shadow)" }}>
          <Sk h={12} w="45%" style={{ marginBottom: 12 }} />
          <Sk h={26} w="60%" style={{ marginBottom: 9 }} />
          <Sk h={11} w="70%" />
        </div>
      ))}
    </div>
  );
}

export default function ScanPage() {
  const [setups, setSetups] = useState<Setup[]>(DEMO_SETUPS);
  const [empty, setEmpty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const alive = useRef(true);
  const [greeting, setGreeting] = useState("Good morning");
  const [firstName, setFirstName] = useState<string | null>(null);

  useEffect(() => {
    setGreeting(greetingFor(new Date().getHours()));
    fetchMe().then((me) => {
      const name = me?.full_name?.trim();
      if (name) setFirstName(name.split(" ")[0]);
    });
  }, []);

  const load = useCallback(() => {
    setLoadError(null);
    fetchSetups()
      .then((r) => {
        if (!alive.current) return;
        setSetups(r.setups);
        setEmpty(r.empty);
      })
      .catch((err) => {
        // PaywallError, or a real API failure when Supabase is configured —
        // plain network failure resolves to demo data only in demo mode.
        if (alive.current) setLoadError(err instanceof Error ? err.message : "Failed to load setups.");
      })
      .finally(() => {
        if (alive.current) setLoading(false);
      });
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    return () => { alive.current = false; };
  }, [load]);

  const bullish = setups.filter((s) => s.bull).length;
  const dateStr = new Date().toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }).replace(/,/g, " ·") + " · every weekday morning";

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 14, marginBottom: 28 }}>
        <div style={{ flexShrink: 0 }}>
          <h1 style={{ fontSize: 30, fontWeight: 600, lineHeight: 1.12, letterSpacing: "-0.03em", margin: "0 0 6px", whiteSpace: "nowrap" }}>{greeting}{firstName ? `, ${firstName}` : ""}.</h1>
          <p style={{ fontSize: 15.5, color: "var(--text-2)", margin: 0 }}>Here are today&apos;s top flow setups.</p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div style={{ fontFamily: mono, fontSize: 13, color: "var(--text-3)" }}>{dateStr}</div>
        </div>
      </div>

      {loading ? (
        /* Initial fetch in flight — shape-matched skeleton, never blank. */
        <>
          <StatCardSkeletons />
          <div style={{ margin: "30px 0 16px" }}>
            <Sk h={16} w={180} />
          </div>
          <ScanningCards label="Loading today's setups…" />
        </>
      ) : loadError ? (
        <div style={{ marginTop: 24 }}>
          <InlineError message={loadError} onRetry={() => { setLoading(true); load(); }} />
        </div>
      ) : empty ? (
        /* Weekend / market closed / scan not yet run. */
        <div style={{ marginTop: 24 }}>
          <EmptyState
            icon={<ClockIcon />}
            heading="No scan today"
            body="The scan runs every weekday morning. Check back then."
            actionLabel="Reload"
            onAction={() => { setLoading(true); load(); }}
          />
        </div>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: 16, marginBottom: 14 }}>
            <StatCards topTicker={setups[0]?.t ?? "—"} topScore={setups[0]?.score ?? 0} bullish={bullish} total={setups.length} />
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "30px 0 16px" }}>
            <h2 style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.2, letterSpacing: "-0.01em", margin: 0, whiteSpace: "nowrap" }}>Today&apos;s ranked setups</h2>
            <span style={{ fontSize: 13, color: "var(--text-3)" }}>Sorted by unusual activity score</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {setups.map((s) => (
              <SetupCard key={s.t} s={s} />
            ))}
          </div>
        </>
      )}
    </>
  );
}
