"use client";
import React, { useRef, useState } from "react";
import { notifyApiError, useToast } from "@/components/toast";
import { notifyProfileUpdated } from "@/lib/account";
import { removeAvatar, uploadAvatar } from "@/lib/avatar";

const btn: React.CSSProperties = { cursor: "pointer", fontFamily: "inherit", fontSize: 12.5, fontWeight: 500, color: "var(--text-2)", background: "var(--surface-2)", border: "1px solid var(--border-2)", padding: "7px 12px", borderRadius: 7 };

export default function AvatarUpload({ path, onChange }: { path: string | null; onChange: (path: string | null) => void }) {
  const { flash } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<string | null>, done: string) => {
    setBusy(true);
    try {
      onChange(await work());
      notifyProfileUpdated(); // the sidebar listens for this
      flash(done);
    } catch (e) {
      notifyApiError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", gap: 8, marginLeft: "auto" }}>
      <input
        ref={input}
        id="settings-avatar"
        type="file"
        accept="image/*"
        aria-label="Profile picture"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // so picking the same file again still works
          if (file) run(() => uploadAvatar(file, path), "Picture updated");
        }}
      />
      <button style={btn} disabled={busy} onClick={() => input.current?.click()}>{busy ? "Saving…" : path ? "Change photo" : "Add photo"}</button>
      {path ? <button style={btn} disabled={busy} onClick={() => run(async () => { await removeAvatar(path); return null; }, "Picture removed")}>Remove</button> : null}
    </div>
  );
}