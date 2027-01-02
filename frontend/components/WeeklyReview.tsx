"use client";
import React, { useEffect, useState } from "react";
import { InlineError, SkCard } from "@/components/Skeleton";
import { useTheme } from "@/components/theme";
import { fetchWeeklyReview, WeeklyReview as Review } from "@/lib/api";

export default function WeeklyReview() {
  const { ac } = useTheme();
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setError(null);
    fetchWeeklyReview()
      .then((r) => { if (alive) setReview(r); })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : "Failed to load the review."); });
    return () => { alive = false; };
  }, [reloadKey]);

  if (error) return <InlineError message={error} onRetry={() => setReloadKey((k) => k + 1)} />;
  if (!review) return <SkCard h={260} lines={4} />;

  const written = review.generated_at
    ? new Date(review.generated_at + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : null;

  return (
    <div style={{ borderRadius: 9, border: "1px solid var(--border-2)", background: "linear-gradient(160deg,var(--a1-soft),var(--surface))", padding: 24, boxShadow: "var(--shadow)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
        <div style={{ width: 28, height: 28, borderRadius: 8, background: "linear-gradient(135deg,var(--a1),var(--a2))", display: "grid", placeItems: "center" }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: "#faf6ee" }}>AI</span>
        </div>
        <div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Weekly AI review</div>
          {written ? <div style={{ fontSize: 11.5, color: "var(--text-3)" }}>Written {written} by Claude</div> : null}
        </div>
      </div>
      {review.headline ? (
        <>
          <p style={{ margin: "0 0 18px", fontSize: 17, lineHeight: 1.45, fontWeight: 500, textWrap: "pretty" }}>{review.headline}</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
            {review.bullets.map((b, i) => (
              <div key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                <span style={{ color: ac.a3, fontSize: 13, marginTop: 1 }}>▸</span>
                <span style={{ fontSize: 13.5, lineHeight: 1.5, color: "var(--text-2)" }}>{b}</span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: "var(--text-2)" }}>
          No review yet. Close at least 3 trades within 7 days and Claude will look for patterns in them.
        </p>
      )}
    </div>
  );
}