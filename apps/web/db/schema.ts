import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Public mock accounts use only these isolated, expiring browser workspaces.
export const demoWorkspaces = sqliteTable("demo_workspaces", {
  id:text("id").primaryKey(), payload:text("payload").notNull(),
  version:integer("version").notNull().default(0), expiresAt:integer("expires_at").notNull(),
});
export const demoLogins = sqliteTable("demo_logins", {
  id:text("id").primaryKey(), workspaceId:text("workspace_id").notNull(),
  userId:text("user_id").notNull(), expiresAt:integer("expires_at").notNull(),
});

export const shopSessions = sqliteTable("shop_sessions", {
  id: text("id").primaryKey(),
  mode: text("mode").notNull().default("auto"),
  assignedTo: text("assigned_to"),
  priority: text("priority").notNull().default("normal"),
  tags: text("tags").notNull().default("[]"),
  waitingSince: integer("waiting_since"),
  resolvedAt: integer("resolved_at"),
  revision: integer("revision").notNull().default(0),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
export const shopMessages = sqliteTable("shop_messages", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull().references(() => shopSessions.id),
  role: text("role").notNull(),
  text: text("text").notNull(),
  sources: text("sources").notNull().default("[]"),
  staffId: text("staff_id"),
  method: text("method"),
  latencyMs: integer("latency_ms"),
  createdAt: integer("created_at").notNull(),
});
export const shopOrders = sqliteTable("shop_orders", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull().references(() => shopSessions.id),
  requestId: text("request_id").notNull().unique(),
  items: text("items").notNull(),
  status: text("status").notNull().default("placed"),
  deliveredAt: integer("delivered_at"),
  subtotal: integer("subtotal").notNull(),
  shipping: integer("shipping").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const staffMembers = sqliteTable("staff_members", {
  userId: text("user_id").primaryKey(),
  email: text("email").notNull().unique(),
  role: text("role").notNull(),
  status: text("status").notNull().default("active"),
  provider: text("provider").notNull().default("legacy"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const staffAuthSessions = sqliteTable("staff_auth_sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  payload: text("payload").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  refreshLock: text("refresh_lock"),
  refreshLockUntil: integer("refresh_lock_until"),
});

export const staffAuthLimits = sqliteTable("staff_auth_limits", {
  id: text("id").primaryKey(),
  count: integer("count").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const staffInvites = sqliteTable("staff_invites", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  role: text("role").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  invitedBy: text("invited_by").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  acceptedAt: integer("accepted_at"),
  acceptedBy: text("accepted_by"),
  acceptClaim: text("accept_claim").unique(),
  revokedAt: integer("revoked_at"),
  delivery: text("delivery").notNull().default("link"),
});

export const shopEvents=sqliteTable("shop_events",{id:text("id").primaryKey(),sessionId:text("session_id").notNull().references(()=>shopSessions.id),actorId:text("actor_id"),action:text("action").notNull(),detail:text("detail").notNull().default("{}"),createdAt:integer("created_at").notNull()});
export const shopNotes=sqliteTable("shop_notes",{id:text("id").primaryKey(),sessionId:text("session_id").notNull().references(()=>shopSessions.id),staffId:text("staff_id").notNull(),text:text("text").notNull(),createdAt:integer("created_at").notNull()});
export const shopTickets=sqliteTable("shop_tickets",{id:text("id").primaryKey(),sessionId:text("session_id").notNull().references(()=>shopSessions.id),orderId:text("order_id").references(()=>shopOrders.id),kind:text("kind").notNull(),status:text("status").notNull(),reason:text("reason").notNull(),sources:text("sources").notNull().default("[]"),createdBy:text("created_by"),reviewedBy:text("reviewed_by"),createdAt:integer("created_at").notNull(),updatedAt:integer("updated_at").notNull()});
export const shopFeedback=sqliteTable("shop_feedback",{id:text("id").primaryKey(),sessionId:text("session_id").notNull().references(()=>shopSessions.id),messageId:text("message_id").references(()=>shopMessages.id),rating:integer("rating").notNull(),comment:text("comment").notNull().default(""),createdAt:integer("created_at").notNull()});
export const shopRecovery=sqliteTable("shop_recovery",{tokenHash:text("token_hash").primaryKey(),sessionId:text("session_id").notNull().unique().references(()=>shopSessions.id),expiresAt:integer("expires_at").notNull()});
export const shopAccess=sqliteTable("shop_access",{tokenHash:text("token_hash").primaryKey(),sessionId:text("session_id").notNull().references(()=>shopSessions.id),expiresAt:integer("expires_at").notNull()});

export const returnExecutions = sqliteTable("return_executions", {
  ticketId: text("ticket_id").primaryKey().notNull().references(() => shopTickets.id),
  traceId: text("trace_id").notNull().unique(),
  status: text("status").notNull(),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: integer("next_attempt_at").notNull(),
  leaseId: text("lease_id"),
  leaseUntil: integer("lease_until"),
  lastError: text("last_error"),
  providerReference: text("provider_reference"),
});

export const sandboxReturns = sqliteTable("sandbox_returns", {
  ticketId: text("ticket_id").primaryKey().notNull().references(() => returnExecutions.ticketId),
  reference: text("reference").notNull().unique(),
  createdAt: integer("created_at").notNull(),
});
