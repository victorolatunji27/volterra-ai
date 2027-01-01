"use client";
import React, { useState } from "react";
import { useToast } from "@/components/toast";
import { apiSend } from "@/lib/api";
import type { JournalRow } from "@/lib/demo";
import { track } from "@/lib/posthog";

export default function CloseTrade({ d, onSaved }: { d: JournalRow; onSaved: () => void }) {
  const { flash } = useToast();
  const [text, setText] = useState(d.status === "Pending" ? "" : String(d.pnl));
  const [saving, setSaving] = useState(false);

  const pnl = Number(text);
  const valid = text.trim() !== "" && Number.isFinite(pnl) && pnl >= -100 && pnl <= 10000;

  const save = async () => {
    if (!valid || saving) return;
    const outcome = pnl > 0 ? "win" : pnl < 0 ? "loss" : "scratch";
    setSaving(true);
    const ok = await apiSend(`/api/journal/${d.id}`, "PATCH", { outcome, outcome_pnl_pct: pnl });
    setSaving(false);
    if (!ok) return; // apiSend already showed the error
    track("outcome_marked", { ticker: d.t, outcome, pnl_pct: pnl });
    flash(`${d.t} closed at ${pnl > 0 ? "+" : ""}${pnl}%`);
    onSaved();
  };

  return (
    <div style={{ display: "flex", gap: 9, alignItems: "center", flexWrap: "wrap" }}>
      <label htmlFor={`pnl-${d.id}`} style={{ fontSize: 12.5, color: "var(--text-3)" }}>Return on this trade, %</label>
      <input
        id={`pnl-${d.id}`}
        placeholder="-12.5"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") save(); }}
        style={{ width: 92, fontFamily: "var(--mono)", fontSize: 13, color: "var(--text)", background: "var(--surface-solid)", border: "1px solid var(--border-2)", borderRadius: 7, padding: "8px 10px" }}
      />
      <button onClick={save} disabled={!valid || saving} style={{ cursor: "pointer", opacity: valid && !saving ? 1 : 0.5, fontFamily: "inherit", fontSize: 12.5, fontWeight: 600, color: "#faf6ee", background: "linear-gradient(135deg,var(--a1),var(--a2))", border: "none", padding: "9px 14px", borderRadius: 9 }}>
        {saving ? "Saving…" : d.status === "Pending" ? "Close trade" : "Update result"}
      </button>
    </div>
  );
}