"use client";
import React, { useEffect, useState } from "react";
import { avatarUrl } from "@/lib/avatar";

export default function Avatar({ name, path, size }: { name: string; path?: string | null; size: number }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [path]);
  const url = avatarUrl(path);

  return (
    <div style={{ width: size, height: size, borderRadius: "50%", overflow: "hidden", flexShrink: 0, background: "linear-gradient(135deg,var(--a1),var(--a3))", display: "grid", placeItems: "center", fontSize: size * 0.4, fontWeight: 600, color: "#faf6ee" }}>
      {url && !broken ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={url} alt="" width={size} height={size} onError={() => setBroken(true)} style={{ display: "block", objectFit: "cover" }} />
      ) : (
        name.charAt(0).toUpperCase()
      )}
    </div>
  );
}