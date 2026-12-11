"use client";
import { SignOutButton } from "../SignOutButton";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Check, Copy, Mail, ShieldCheck, UserPlus, Waves } from "lucide-react";
import { staffRequest, StaffRequestError, type StaffMember } from "../client";
import "../../store/storefront.css";
import "../staff.css";

type Invitation = { id: string; email: string; role: string; created_at: number; expires_at: number; accepted_at: number | null; revoked_at: number | null; delivery: string };
type Team = { member: StaffMember; members: StaffMember[]; invites: Invitation[]; emailEnabled: boolean; demo?:boolean; development?: boolean };
type Created = { id: string; url: string; delivery: string; expiresAt: number };
const inviteStatus = (invite: Invitation) => invite.accepted_at ? "Accepted" : invite.revoked_at ? "Cancelled" : invite.expires_at <= Date.now() ? "Expired" : "Pending";
export function TeamApp() {
  const [team, setTeam] = useState<Team | null>(null), [error, setError] = useState("");
  const [email, setEmail] = useState(""), [role, setRole] = useState("agent"), [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null), [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try { setTeam(await staffRequest<Team>(undefined, {}, "team")); }
    catch (e) { if (e instanceof StaffRequestError && e.status === 403) { setTeam(null); setCreated(null); } setError(e instanceof Error ? e.message : "The team could not be loaded."); }
  }, []);
  useEffect(() => { void refresh(); const timer = setInterval(refresh, 15000); return () => clearInterval(timer); }, [refresh]);
  async function invite(event: FormEvent) {
    event.preventDefault(); if (busy) return; setBusy(true); setError(""); setCreated(null); setCopied(false);
    try { setCreated(await staffRequest<Created>("invite", { email, role })); setEmail(""); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "The invitation could not be created."); }
    finally { setBusy(false); }
  }
  async function change(action: "cancel" | "revoke", value: string) {
    if (busy) return; setBusy(true); setError("");
    try { await staffRequest(action, action === "cancel" ? { id: value } : { userId: value }); setCreated(null); setRevoking(null); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "Access could not be updated."); }
    finally { setBusy(false); }
  }
  return <main className="hb-store hs-team"><header className="hs-team-header"><a className="hb-brand" href="/"><Waves /><span>harbor.</span></a><nav aria-label="Team navigation"><a href="/inbox"><ArrowLeft size={15} />Inbox</a><a href="/staff">My account</a>{!team?.development&&<SignOutButton />}</nav></header>
    <div className="hs-team-content"><span className="hb-eyebrow">GOOD SUPPORT STARTS WITH GOOD PEOPLE.</span><h1>Your support team.</h1><p className="hs-intro">Invite the right people. Keep customer conversations in trusted hands.</p>
      {error && <div className="hs-error" role="alert">{error}<button onClick={() => { setError(""); void refresh(); }}>Retry</button>{!team && <a href="/staff">Agent sign-in</a>}</div>}
      {!team && !error && <p role="status">Checking administrator access…</p>}
      {team && <>{team.development && <p className="hs-notice">Local preview account. Hosted sign-in is required on the published website.</p>}<section className="hs-panel"><div className="hs-panel-heading"><UserPlus size={21} /><div><h2>Invite someone to the team</h2><p>Invitations expire after 48 hours. Creating another invitation cancels earlier pending links for that email.</p></div></div>
        <form className="hs-invite-form" onSubmit={invite}><label>Email address<input required type="email" autoComplete="off" maxLength={254} placeholder="colleague@company.com" value={email} onChange={e => setEmail(e.target.value)} /></label><label>Access level<select value={role} onChange={e => setRole(e.target.value)}><option value="agent">Support agent</option><option value="admin">Administrator</option></select></label><button className="hb-button hb-button-dark" disabled={busy}>{busy ? "Saving…" : team.emailEnabled ? "Send invitation" : "Create invite link"}<Mail size={15} /></button></form>
        <p className="hs-hint">Agents handle conversations. Administrators can also invite and remove team members.</p>
        {!team.emailEnabled && <p className="hs-notice">{team.demo?"Demo invitations stay in this browser. Use an @example.com address, then open the link here to simulate joining. No email is sent.":"Email delivery is not configured. Create a link and share it privately with the invited person."}</p>}
        {created && <div className="hs-created" role="status"><strong>{created.delivery === "sent" ? "Invitation sent." : created.delivery === "failed" ? "Email delivery failed. You can copy the invitation link below." : "Invitation link ready."}</strong><p>Only the invited email can accept. Expires {new Date(created.expiresAt).toLocaleString("en-PH")}.</p><label>Private invitation link<input readOnly value={created.url} onFocus={e => e.target.select()} /></label><button className="hs-button" onClick={async () => { try { await navigator.clipboard.writeText(created.url); setCopied(true); } catch { setError("Select the invitation link above and copy it manually."); } }}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? "Copied" : "Copy link"}</button><p className="hs-hint">The link is shown once. Create a new invitation if you lose it.</p></div>}
      </section>
      <section className="hs-panel"><h2>Team members <span>{team.members.filter(m => m.status === "active").length} active</span></h2><div className="hs-table-wrap"><table><thead><tr><th>Email</th><th>Role</th><th>Status</th><th>Access</th></tr></thead><tbody>{team.members.map(member => <tr key={member.user_id}><td>{member.email}{member.user_id === team.member.user_id && <small> You</small>}</td><td>{member.role === "admin" ? "Administrator" : "Agent"}</td><td><span className={`hs-badge ${member.status === "active" ? "hs-active" : ""}`}>{member.status}</span></td><td>{member.status === "active" && member.user_id !== team.member.user_id && (revoking === member.user_id ? <div className="hs-confirm"><span>Remove inbox access?</span><button disabled={busy} className="hs-danger" onClick={() => void change("revoke", member.user_id)}>Revoke access</button><button disabled={busy} onClick={() => setRevoking(null)}>Keep access</button></div> : <button className="hs-danger" disabled={busy} onClick={() => setRevoking(member.user_id)}>Remove</button>)}</td></tr>)}</tbody></table></div></section>
      <section className="hs-panel"><h2>Invitations</h2>{!team.invites.length ? <p className="hs-hint">No invitations yet. Your next teammate starts above.</p> : <div className="hs-table-wrap"><table><thead><tr><th>Email</th><th>Role</th><th>Status</th><th>Expires</th><th>Action</th></tr></thead><tbody>{team.invites.map(invitation => <tr key={invitation.id}><td>{invitation.email}</td><td>{invitation.role === "admin" ? "Administrator" : "Agent"}</td><td><span className="hs-badge">{inviteStatus(invitation)}</span>{inviteStatus(invitation) === "Pending" && <small className="hs-delivery">{invitation.delivery === "sent" ? "Email sent" : invitation.delivery === "failed" ? "Email failed" : "Link created"}</small>}</td><td>{new Date(invitation.expires_at).toLocaleDateString("en-PH")}</td><td>{inviteStatus(invitation) === "Pending" && <button disabled={busy} onClick={() => void change("cancel", invitation.id)}>Cancel invitation</button>}</td></tr>)}</tbody></table></div>}</section>
      <p className="hs-footnote"><ShieldCheck size={16} />Access is checked on every inbox request. Revoked accounts lose access immediately.</p></>}
    </div></main>;
}
