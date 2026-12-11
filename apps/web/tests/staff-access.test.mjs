import assert from "node:assert/strict";
import test from "node:test";
import { memberFor, requireMember, createInvite, acceptInvite, revokeAccess, tokenHash } from "../app/staff/access.ts";
import { staffDb } from "./helpers/staff-db.mjs";

const owner = { userId: "owner-1", email: "owner@example.com" };
const agent = { userId: "agent-1", email: "agent@example.com" };
const config = { STAFF_ADMIN_EMAIL: owner.email };
async function fixture() {
  const { db, sqlite } = staffDb();
  return { db, sqlite, admin: await memberFor(db, owner, config) };
}

test("bootstrap binds one stable identity; anonymous and uninvited accounts have no access", async () => {
  const { db, sqlite } = await fixture();
  assert.equal(await memberFor(db, null, config), null);
  assert.equal(await memberFor(db, agent, config), null);
  assert.equal(await memberFor(db, { userId: "impersonator", email: owner.email }, config), null);
  assert.equal((await requireMember(db, owner, config, true)).role, "admin");
  sqlite.exec("UPDATE staff_members SET status='revoked'");
  assert.equal(await memberFor(db, owner, config), null);
  sqlite.close();
});

test("invitation requires matching sign-in, stores only a hash, activates once, and grants no admin permission", async () => {
  const { db, sqlite, admin } = await fixture();
  const invitation = await createInvite(db, admin, "  Agent@Example.com ", "agent");
  const stored = sqlite.prepare("SELECT * FROM staff_invites").get();
  assert.equal(stored.token_hash, await tokenHash(invitation.token));
  assert.ok(!JSON.stringify(stored).includes(invitation.token));
  await assert.rejects(acceptInvite(db, null, invitation.token), { status: 401 });
  await assert.rejects(acceptInvite(db, { userId: "wrong", email: "wrong@example.com" }, invitation.token), { status: 410 });
  assert.equal(await memberFor(db, agent, config), null);
  await acceptInvite(db, agent, invitation.token);
  assert.equal((await requireMember(db, agent, config)).role, "agent");
  await assert.rejects(requireMember(db, agent, config, true), { status: 403 });
  await assert.rejects(createInvite(db, await memberFor(db, agent, config), "other@example.com", "admin"), { status: 403 });
  await assert.rejects(acceptInvite(db, agent, invitation.token), { status: 410 });
  sqlite.close();
});

test("expired, cancelled, malformed and superseded invitations cannot activate an account", async () => {
  const { db, sqlite, admin } = await fixture();
  const old = await createInvite(db, admin, agent.email, "agent", 1000);
  await assert.rejects(acceptInvite(db, agent, old.token, old.expiresAt), { status: 410 });
  const superseded = await createInvite(db, admin, agent.email, "agent");
  const latest = await createInvite(db, admin, agent.email, "agent");
  await assert.rejects(acceptInvite(db, agent, superseded.token), { status: 410 });
  sqlite.prepare("UPDATE staff_invites SET revoked_at=? WHERE id=?").run(Date.now(), latest.id);
  await assert.rejects(acceptInvite(db, agent, latest.token), { status: 410 });
  await assert.rejects(acceptInvite(db, agent, "not-a-token"), { status: 410 });
  assert.equal(await memberFor(db, agent, config), null);
  sqlite.close();
});

test("concurrent invitation acceptance has one winner", async () => {
  const { db, sqlite, admin } = await fixture();
  const invitation = await createInvite(db, admin, agent.email, "agent");
  const results = await Promise.allSettled([acceptInvite(db, agent, invitation.token), acceptInvite(db, agent, invitation.token)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM staff_members WHERE user_id=?").get(agent.userId).n, 1);
  sqlite.close();
});

test("revocation takes effect on the next authorization check; only a fresh invitation restores access", async () => {
  const { db, sqlite, admin } = await fixture();
  const invitation = await createInvite(db, admin, agent.email, "agent");
  await acceptInvite(db, agent, invitation.token);
  await assert.rejects(revokeAccess(db, admin, admin.user_id), /own access/);
  await revokeAccess(db, admin, agent.userId);
  await assert.rejects(requireMember(db, agent, config), { status: 403 });
  await assert.rejects(acceptInvite(db, agent, invitation.token), { status: 410 });
  const fresh = await createInvite(db, admin, agent.email, "admin");
  await acceptInvite(db, agent, fresh.token);
  assert.equal((await requireMember(db, agent, config, true)).role, "admin");
  sqlite.close();
});

test("an email invitation cannot rebind an existing membership to a different provider account", async () => {
  const { db, sqlite, admin } = await fixture();
  const invitation = await createInvite(db, admin, agent.email, "agent");
  await acceptInvite(db, agent, invitation.token);
  await revokeAccess(db, admin, agent.userId);
  const next = await createInvite(db, admin, agent.email, "admin");
  await assert.rejects(acceptInvite(db, { ...agent, userId: "different-account" }, next.token), { status: 410 });
  assert.equal(sqlite.prepare("SELECT accepted_at FROM staff_invites WHERE id=?").get(next.id).accepted_at, null);
  assert.equal(await memberFor(db, { ...agent, userId: "different-account" }, config), null);
  sqlite.close();
});

test("validation and transactional invitation quotas limit abuse", async () => {
  const { db, sqlite, admin } = await fixture();
  await assert.rejects(createInvite(db, admin, "bad\r\nemail", "agent"), { status: 400 });
  await assert.rejects(createInvite(db, admin, agent.email, "owner"), { status: 400 });
  for (let i = 0; i < 20; i++) await createInvite(db, admin, `agent${i}@example.com`, "agent");
  await assert.rejects(createInvite(db, admin, "extra@example.com", "agent"), { status: 409 });
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM staff_invites").get().n, 20);
  sqlite.close();
});
