import { acceptInvite, createInvite, memberFor, requireMember, revokeAccess, StaffError } from "../../staff/access";
import { staffDatabase, staffEnv, staffIdentity } from "../../staff/runtime";
import { authConfigured } from "../../staff/supabase";
export const dynamic = "force-dynamic";
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
const unavailable = () => json({ error: "Agent access is unavailable. Please retry or contact your administrator." }, 503);

export async function GET(request: Request) {
  try {
    const identity = await staffIdentity(request);
    const view = new URL(request.url).searchParams.get("view");
    if (!identity) return view === "team" ? json({ error: "Administrator sign-in is required." }, 403) : json({ identity: null, member: null, authReady: authConfigured(staffEnv()) });
    const db = staffDatabase(), config = staffEnv();
    if (view !== "team") {
      return json({ identity: { email: identity.email }, member: await memberFor(db, identity, config), development: identity.provider === "local", authReady: authConfigured(config) });
    }
    const member = await requireMember(db, identity, config, true);
    const [members, invites] = await Promise.all([
      db.prepare("SELECT user_id,email,role,status,created_at FROM staff_members ORDER BY created_at DESC").all(),
      db.prepare("SELECT id,email,role,created_at,expires_at,accepted_at,revoked_at,delivery FROM staff_invites ORDER BY created_at DESC LIMIT 100").all(),
    ]);
    return json({ member, members: members.results, invites: invites.results, development: identity.userId.startsWith("local:"), emailEnabled: !!(config.RESEND_API_KEY && config.STAFF_EMAIL_FROM && config.STAFF_SITE_ORIGIN) });
  } catch (e) { return e instanceof StaffError ? json({ error: e.message }, e.status) : unavailable(); }
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({ error: "Use this website to manage agent access." }, 403);
  if (Number(request.headers.get("content-length") || 0) > 4096) return json({ error: "Request is too large." }, 413);
  let data: Record<string, unknown>;
  try {
    const body = await request.text();
    if (body.length > 4096) return json({ error: "Request is too large." }, 413);
    data = JSON.parse(body);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
  } catch { return json({ error: "Invalid request." }, 400); }
  try {
    const db = staffDatabase(), identity = await staffIdentity(request), config = staffEnv();
    if (data.action === "accept") {
      await acceptInvite(db, identity, data.token);
      return json({ accepted: true });
    }
    const admin = await requireMember(db, identity, config, true);
    if (data.action === "invite") {
      // The fragment keeps the token out of server request URLs and referrers.
      let origin = new URL(request.url).origin;
      if (config.STAFF_SITE_ORIGIN) {
        const configured = new URL(config.STAFF_SITE_ORIGIN);
        if (configured.protocol !== "https:" || configured.origin !== origin) throw new StaffError("The invitation website address is not configured correctly.", 503);
        origin = configured.origin;
      }
      const invite = await createInvite(db, admin, data.email, data.role);
      const url = `${origin}/staff/accept#invite=${invite.token}`;
      let delivery = "link";
      if (config.RESEND_API_KEY && config.STAFF_EMAIL_FROM && config.STAFF_SITE_ORIGIN) {
        try {
          const response = await fetch("https://api.resend.com/emails", {
            method: "POST", signal: AbortSignal.timeout(12000),
            headers: { Authorization: `Bearer ${config.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `staff-invite-${invite.id}` },
            body: JSON.stringify({ from: config.STAFF_EMAIL_FROM, to: [invite.email], subject: "Your Harbor support team invitation", text: `You have been invited to Harbor Electronics as an ${invite.role === "admin" ? "administrator" : "agent"}.\n\nOpen this link to confirm your email and set a password for ${invite.email}:\n${url}\n\nThis invitation expires in 48 hours and can be used once. If you were not expecting it, you can ignore this email.` }),
          });
          delivery = response.ok ? "sent" : "failed";
        } catch { delivery = "failed"; }
        await db.prepare("UPDATE staff_invites SET delivery=? WHERE id=?").bind(delivery, invite.id).run();
      }
      return json({ id: invite.id, url, delivery, expiresAt: invite.expiresAt }, 201);
    }
    if (data.action === "cancel") {
      if (typeof data.id !== "string" || data.id.length > 80) throw new StaffError("Invalid invitation.");
      await db.prepare("UPDATE staff_invites SET revoked_at=? WHERE id=? AND accepted_at IS NULL AND revoked_at IS NULL").bind(Date.now(), data.id).run();
      return json({ cancelled: true });
    }
    if (data.action === "revoke") {
      await revokeAccess(db, admin, data.userId);
      return json({ revoked: true });
    }
    throw new StaffError("Unknown agent access action.");
  } catch (e) { return e instanceof StaffError ? json({ error: e.message }, e.status) : unavailable(); }
}
