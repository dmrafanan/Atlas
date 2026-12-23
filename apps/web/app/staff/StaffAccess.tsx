"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, LockKeyhole, Mail, ShieldCheck, Waves } from "lucide-react";
import { staffAuthRequest, staffRequest, type StaffStatus } from "./client";
import { SignOutButton } from "./SignOutButton";
import "../store/storefront.css";
import "./staff.css";
import { DemoLogins } from "../demo/DemoBanner";

export function StaffAccess({ accepting = false, mode = "login" }: { accepting?: boolean; mode?: "login" | "recover" | "reset" }) {
  const [status, setStatus] = useState<StaffStatus | null>(null);
  const [token, setToken] = useState(""), [recoveryToken, setRecoveryToken] = useState("");
  const [email, setEmail] = useState(""), [password, setPassword] = useState(""), [confirm, setConfirm] = useState("");
  const [error, setError] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => {
    if (accepting || mode === "reset") {
      const params = new URLSearchParams(window.location.hash.slice(1));
      const storageKey = accepting ? "harbor-staff-invite" : "harbor-staff-recovery";
      const incoming = params.get(accepting ? "invite" : "token_hash");
      let value = incoming || "";
      if (incoming) {
        const valid = accepting ? /^[a-f0-9]{64}$/.test(incoming) : /^[a-zA-Z0-9_-]{32,512}$/.test(incoming);
        value = valid ? incoming : "";
        try { if (valid) sessionStorage.setItem(storageKey, value); else sessionStorage.removeItem(storageKey); } catch { /* This tab can still use the link. */ }
      } else { try { value = sessionStorage.getItem(storageKey) || ""; } catch { /* Storage may be disabled. */ } }
      queueMicrotask(() => { if (active) { if (accepting) setToken(value); else setRecoveryToken(value); } });
      // Scrub tokens from the address bar, including unsupported implicit tokens.
      if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
    }
    let active = true;
    staffRequest<StaffStatus>().then(value => { if (active) setStatus(value); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [accepting, mode]);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return; setBusy(true); setError(""); setMessage("");
    try {
      if (mode === "recover") {
        const result = await staffAuthRequest<{ message: string }>("recover", { email });
        setMessage(result.message); setBusy(false); return;
      }
      if ((accepting || mode === "reset") && password !== confirm) throw new Error("The passwords do not match.");
      if (mode === "reset") await staffAuthRequest("reset", { tokenHash: recoveryToken, password });
      else if (accepting) {
        if (status?.development) await staffRequest("accept", { token });
        else await staffAuthRequest("accept", { token, email, password });
      } else await staffAuthRequest("login", { email, password });
      setPassword(""); setConfirm("");
      try { sessionStorage.removeItem("harbor-staff-invite"); sessionStorage.removeItem("harbor-staff-recovery"); } catch { /* Nothing persisted. */ }
      window.location.assign("/inbox");
    } catch (e) { setError(e instanceof Error ? e.message : "Your account could not be updated."); setBusy(false); }
  }
  const title = accepting ? "A place on the team." : mode === "recover" ? "Let’s get you back in." : mode === "reset" ? "A fresh start." : "Welcome back, team.";
  const description = accepting ? "Confirm your invited email and choose a password to join the Harbor support team. Already have an account? Use your current password." : mode === "recover" ? "Enter your work email and we’ll send a link to reset your password." : mode === "reset" ? "Choose a new password. Your other signed-in sessions will be closed." : "Sign in with your work email and password. Agent accounts are available by invitation only.";
  const missingLink = accepting && !token || mode === "reset" && !recoveryToken;
  const showForm = status && (!status.member || accepting || mode !== "login") && !missingLink;
  return <main className="hb-store hs-access"><Link prefetch={false} className="hb-brand" href="/"><Waves /><span>harbor.</span></Link><section className="hs-access-card">
    <span className="hs-symbol"><LockKeyhole size={26} /></span><span className="hb-eyebrow">THE SUPPORT WORKSPACE</span><h1>{title}</h1><p>{description}</p>
    {error && <div className="hs-error" role="alert">{error}{!status && <button onClick={() => window.location.reload()}>Retry</button>}</div>}
    {message && <div className="hs-verified" role="status"><CheckCircle2 size={17} />{message}</div>}
    {!status && !error && <p role="status">Checking your account…</p>}
    {status && <>
      {status.development && <p className="hs-notice">Local preview account. Production uses verified email-and-password login.</p>}
      {!status.authReady && !status.development && <p className="hs-notice" role="status">Agent sign-in is being configured. You can browse the store; please contact your administrator for agent access.</p>}
      {status.identity && <div className="hs-identity"><Mail size={17} /><span>{status.development ? "Previewing as" : "Signed in as"}<strong>{status.identity.email}</strong></span>{!status.development && <SignOutButton />}</div>}
      {missingLink && <p className="hs-notice">Open the complete {accepting ? "invitation" : "password reset"} link from your email. If it has expired, {accepting ? "ask your administrator for a new invitation" : "request a new reset link"}.</p>}
      {showForm && <form className="hs-auth-form" onSubmit={submit}>
        {mode !== "reset" && <label htmlFor="agent-email">Work email<input id="agent-email" name="email" required type="email" autoComplete="username" maxLength={254} value={email} onChange={e => setEmail(e.target.value)} disabled={busy} /></label>}
        {mode !== "recover" && <><label htmlFor="agent-password">{mode === "reset" ? "New password" : "Password"}<input id="agent-password" name="password" required type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "reset" ? 15 : 1} maxLength={mode === "reset" ? 128 : 1024} value={password} onChange={e => setPassword(e.target.value)} disabled={busy} /></label>
          {(accepting || mode === "reset") && <><label htmlFor="agent-confirm">Confirm password<input id="agent-confirm" required type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} disabled={busy} /></label><p className="hs-hint">New passwords: 15–128 characters. Spaces and passphrases are welcome.</p></>}
        </>}
        <button className="hb-button hb-button-dark hs-wide" disabled={busy || (!status.authReady && !status.development)}>{busy ? "Please wait…" : accepting ? "Accept invitation & sign in" : mode === "recover" ? "Send reset link" : mode === "reset" ? "Save password & sign in" : "Sign in"}<ArrowRight size={16} /></button>
      </form>}
      {status.member && !accepting && mode === "login" && <><div className="hs-verified"><CheckCircle2 size={17} />Your {status.member.role === "admin" ? "administrator" : "agent"} access is active.</div><a className="hb-button hb-button-dark hs-wide" href="/inbox">Open the inbox<ArrowRight size={16} /></a>{status.member.role === "admin" && <a className="hs-secondary" href="/staff/team">Manage the support team</a>}</>}
      {mode === "login" && <a className="hs-secondary" href="/staff/recover">Forgot password?</a>}
      {(mode !== "login" || accepting) && <a className="hs-secondary" href="/staff">Back to sign-in</a>}
    </>}
    {!accepting && mode === "login" && !status?.member && <DemoLogins />}
    <div className="hs-access-footer"><ShieldCheck size={15} /><span>Only invited agents can access customer conversations.</span></div>
  </section><Link prefetch={false} className="hs-secondary" href="/">Back to the store</Link></main>;
}
