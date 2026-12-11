"use client";
import { useState } from "react";
import { staffAuthRequest } from "./client";
export function SignOutButton() {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  return <span className="hs-signout"><button disabled={busy} onClick={async () => {
    setBusy(true); setError("");
    try { await staffAuthRequest("logout"); window.location.assign("/staff"); }
    catch { setError("Sign out failed. Please retry."); setBusy(false); }
  }}>{busy ? "Signing out…" : "Sign out"}</button>{error && <span role="alert">{error}</span>}</span>;
}
