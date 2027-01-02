"use client";
// Settings — account card + appearance (theme and accent direction).
// The account card reads live tier/email/member-since from /api/users/me,
// keeping the design's illustrative values in demo mode.
import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ACCENTS, AccentKey, useTheme } from "@/components/theme";
import Avatar from "@/components/Avatar";
import AvatarUpload from "@/components/AvatarUpload";
import { Sk } from "@/components/Skeleton";
import { useToast } from "@/components/toast";
import { displayName, notifyProfileUpdated, planLabel } from "@/lib/account";
import { apiSend, fetchMe, invalidateMe, Me, saveProfileName } from "@/lib/api";
import { PAYWALL_ENABLED } from "@/lib/flags";
import { resetAnalytics } from "@/lib/posthog";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import { useWidth } from "@/lib/useWidth";

const mono = "var(--mono)";
const card: React.CSSProperties = { borderRadius: 9, border: "1px solid var(--border)", background: "var(--surface)", padding: 24, boxShadow: "var(--shadow)" };

// Illustrative account (design values), used only in demo mode (no Supabase
// project configured). A real deployment never falls back to it.
const DEMO_ACCOUNT = {
  name: "Alex Rivera",
  subtitle: "Pro plan · active",
  rows: [
    ["Email", "alex.rivera@gmail.com"],
    ["Subscription tier", "Pro · $29/mo"],
    ["Member since", "March 2025"],
    ["Next billing", "Jul 1, 2026"],
  ] as [string, string][],
};

function accountFromMe(me: Me) {
  const isPro = me.tier === "pro";
  const created = Date.parse(me.created_at);
  const memberSince = Number.isFinite(created)
    ? new Date(created).toLocaleDateString("en-US", { month: "long", year: "numeric" })
    : "—";
  return {
    // Shared with the sidebar so the two can't drift (lib/account.ts).
    name: displayName(me),
    subtitle: isPro ? `${planLabel(me.tier)} · active` : planLabel(me.tier),
    rows: [
      ["Email", me.email],
      // No billing fields on the backend yet — the price is display copy.
      ["Subscription tier", isPro ? "Pro · $29/mo" : "Free"],
      ["Member since", memberSince],
      // No billing integration yet, so there is no real date to show.
      ["Next billing", "—"],
    ] as [string, string][],
  };
}

const ACCENT_LABELS: [AccentKey, string][] = [["aurora", "Ember"], ["oceanic", "Pine"], ["cosmic", "Aubergine"]];

export default function SettingsPage() {
  const router = useRouter();
  const { theme, accent, setTheme, setAccent } = useTheme();
  const { flash } = useToast();
  const w = useWidth();
  const narrow = w < 900;
  const [account, setAccount] = useState<typeof DEMO_ACCOUNT | null>(isSupabaseConfigured ? null : DEMO_ACCOUNT);
  const [accountLoading, setAccountLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const [savedName, setSavedName] = useState("");
  const [savingName, setSavingName] = useState(false);

  const cleanDraft = nameDraft.trim().replace(/\s+/g, " ");
  const canSaveName = Boolean(cleanDraft) && cleanDraft !== savedName && !savingName;

  const saveName = async () => {
    if (!canSaveName) return;
    setSavingName(true);
    const ok = await saveProfileName(cleanDraft);
    setSavingName(false);
    if (!ok) return; // apiSend already showed the error toast
    setSavedName(cleanDraft);
    setNameDraft(cleanDraft);
    setAccount((a) => (a ? { ...a, name: cleanDraft } : a));
    flash("Name updated");
    notifyProfileUpdated();
  };

  const [testing, setTesting] = useState(false);

  const sendTestEmail = async() => {
    setTesting(true);
    const ok = await apiSend("/api/users/me/test-alert", "POST");
    setTesting(false);
    if (ok) flash("Test email sent. Check your inbox and spam");
  };

  const signOut = async () => {
    const supabase = getSupabase();
    if (supabase) await supabase.auth.signOut();
    // Drop cached identity so the next user doesn't inherit this one's
    // profile or analytics attribution.
    invalidateMe();
    resetAnalytics();
    flash("Signed out");
    router.push("/");
  };

  

  useEffect(() => {
    let alive = true;
    fetchMe()
      .then((me) => {
        if (!alive) return;
        if (me) {
          setAccount(accountFromMe(me));
          setNameDraft(me.full_name ?? "");
          setSavedName(me.full_name ?? "");
          setAvatarPath(me.avatar_path ?? null);
        } else if (isSupabaseConfigured) {
          setLoadFailed(true);
        }
      })
      .finally(() => {
        if (alive) setAccountLoading(false);
      });
    return () => { alive = false; };
  }, []);

  return (
    <>
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ fontSize: 30, fontWeight: 600, lineHeight: 1.12, letterSpacing: "-0.03em", margin: "0 0 6px", whiteSpace: "nowrap" }}>Settings</h1>
        <p style={{ fontSize: 15.5, color: "var(--text-2)", margin: 0 }}>Manage your account, billing, and how VolterraAI looks.</p>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "1fr 1fr", gap: 18, alignItems: "start" }}>
        {/* Account — #billing is the PaywallGate "Upgrade to Pro" target */}
        <div id="billing" style={card}>
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 18 }}>Account</div>
          {accountLoading ? (
            /* Shape-matched skeleton: avatar row + four detail rows. */
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 14, paddingBottom: 20, marginBottom: 6, borderBottom: "1px solid var(--border)" }}>
                <Sk h={48} w={48} r={24} />
                <div style={{ flex: 1 }}>
                  <Sk h={15} w="45%" style={{ marginBottom: 8 }} />
                  <Sk h={12} w="35%" />
                </div>
              </div>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "13px 0", borderTop: i > 0 ? "1px solid var(--border)" : "none" }}>
                  <Sk h={13} w="30%" />
                  <Sk h={13} w="40%" />
                </div>
              ))}
            </>
          ) : loadFailed || !account ? (
            /* Real deployment and /me failed: say so instead of showing demo data. */
            <div style={{ fontSize: 13.5, color: "var(--text-2)", lineHeight: 1.5, padding: "4px 0 6px" }}>
              Couldn't load your account details. Check your connection and refresh the page.
            </div>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 14, paddingBottom: 20, marginBottom: 6, borderBottom: "1px solid var(--border)" }}>
                <Avatar name={account.name} path={avatarPath} size={48} />
                <div>
                  <div style={{ fontSize: 15, fontWeight: 600 }}>{account.name}</div>
                  <div style={{ fontSize: 13, color: "var(--text-3)" }}>{account.subtitle}</div>
                </div>
                {isSupabaseConfigured ? <AvatarUpload path={avatarPath} onChange={setAvatarPath} /> : null}
              </div>
              {isSupabaseConfigured ? (
                <div style={{ padding: "14px 0 16px", borderBottom: "1px solid var(--border)", marginBottom: 6 }}>
                  <label htmlFor="settings-name" style={{ display: "block", fontSize: 13, color: "var(--text-3)", marginBottom: 8 }}>Display name</label>
                  <div style={{ display: "flex", gap: 10 }}>
                    <input
                      id="settings-name"
                      type="text"
                      autoComplete="name"
                      maxLength={80}
                      placeholder="Your name"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") saveName(); }}
                      style={{ flex: 1, minWidth: 0, fontFamily: "inherit", fontSize: 14, color: "var(--text)", background: "var(--surface-solid)", border: "1px solid var(--border-2)", borderRadius: 7, padding: "10px 12px" }}
                    />
                    <button
                      onClick={saveName}
                      disabled={!canSaveName}
                      style={{ cursor: canSaveName ? "pointer" : "default", opacity: canSaveName ? 1 : 0.5, fontFamily: "inherit", fontSize: 13.5, fontWeight: 600, color: "#faf6ee", background: "linear-gradient(135deg,var(--a1),var(--a2))", border: "none", padding: "10px 18px", borderRadius: 7 }}
                    >
                      {savingName ? "Saving…" : "Save"}
                    </button>
                  </div>
                </div>
              ) : null}
              <div style={{ display: "flex", flexDirection: "column" }}>
                {account.rows.map((r, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "13px 0", borderTop: i > 0 ? "1px solid var(--border)" : "none" }}>
                    <span style={{ fontSize: 13.5, color: "var(--text-3)" }}>{r[0]}</span>
                    <span style={{ fontSize: 13.5, fontWeight: 500, fontFamily: r[1].indexOf("@") > 0 || /\d/.test(r[1]) ? mono : "inherit" }}>{r[1]}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
            {/* No billing integration on the free-tier launch — showing a
                "Manage subscription" button would promise a portal that
                doesn't exist. Returns when PAYWALL_ENABLED flips on. */}
            {PAYWALL_ENABLED ? (
              <button onClick={() => flash("Billing portal opened")} style={{ cursor: "pointer", fontFamily: "inherit", fontSize: 13.5, fontWeight: 600, color: "#faf6ee", background: "linear-gradient(135deg,var(--a1),var(--a2))", border: "none", padding: "10px 18px", borderRadius: 7 }}>
                Manage subscription
              </button>
            ) : null}
            {isSupabaseConfigured ? (
            <button
              onClick={sendTestEmail}
              disabled={testing}
              style={{ cursor: "pointer", fontFamily: "inherit", fontSize: 13.5, fontWeight: 500, color: "var(--text-2)", background: "var(--surface-2)", border: "1px solid var(--border-2)", padding: "10px 18px", borderRadius: 7 }}
            >
              {testing ? "Sending…" : "Send test email"}
            </button>
          ) : null}
            <button onClick={signOut} style={{ cursor: "pointer", fontFamily: "inherit", fontSize: 13.5, fontWeight: 500, color: "var(--text-2)", background: "var(--surface-2)", border: "1px solid var(--border-2)", padding: "10px 18px", borderRadius: 7 }}>
              Sign out
            </button>
          </div>
        </div>

        {/* Appearance */}
        <div style={card}>
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 18 }}>Appearance</div>
          <div style={{ fontSize: 13, color: "var(--text-3)", marginBottom: 10 }}>Theme</div>
          <div style={{ display: "flex", gap: 8, marginBottom: 22 }}>
            {([["dark", "Dark"], ["light", "Light"]] as const).map(([k, l]) => {
              const on = theme === k;
              return (
                <button key={k} onClick={() => setTheme(k)} style={{ cursor: "pointer", flex: 1, fontFamily: "inherit", fontSize: 13.5, fontWeight: on ? 600 : 500, color: on ? "var(--text)" : "var(--text-3)", background: on ? "var(--surface-2)" : "transparent", border: "1px solid " + (on ? "var(--border-2)" : "var(--border)"), padding: 11, borderRadius: 7 }}>
                  {l}
                </button>
              );
            })}
          </div>
          <div style={{ fontSize: 13, color: "var(--text-3)", marginBottom: 10 }}>Accent direction</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
            {ACCENT_LABELS.map(([k, l]) => {
              const on = accent === k;
              const a = ACCENTS[k];
              return (
                <button key={k} onClick={() => setAccent(k)} style={{ cursor: "pointer", display: "flex", alignItems: "center", gap: 12, fontFamily: "inherit", fontSize: 14, fontWeight: 500, color: "var(--text)", textAlign: "left", background: on ? "var(--a1-soft)" : "var(--surface-2)", border: "1px solid " + (on ? "var(--border-2)" : "var(--border)"), padding: "11px 14px", borderRadius: 7 }}>
                  <span style={{ width: 34, height: 18, borderRadius: 6, background: `linear-gradient(135deg,${a.a1},${a.a2},${a.a3})` }} />
                  {l}
                  {on ? <span style={{ marginLeft: "auto", color: "var(--a1)", fontSize: 14 }}>✓</span> : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}
