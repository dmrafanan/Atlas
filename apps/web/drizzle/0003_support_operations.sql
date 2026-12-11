ALTER TABLE shop_sessions ADD COLUMN assigned_to text;
--> statement-breakpoint
ALTER TABLE shop_sessions ADD COLUMN priority text NOT NULL DEFAULT 'normal';
--> statement-breakpoint
ALTER TABLE shop_sessions ADD COLUMN tags text NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE shop_sessions ADD COLUMN waiting_since integer;
--> statement-breakpoint
ALTER TABLE shop_sessions ADD COLUMN resolved_at integer;
--> statement-breakpoint
ALTER TABLE shop_messages ADD COLUMN staff_id text;
--> statement-breakpoint
ALTER TABLE shop_messages ADD COLUMN method text;
--> statement-breakpoint
ALTER TABLE shop_messages ADD COLUMN latency_ms integer;
--> statement-breakpoint
ALTER TABLE shop_orders ADD COLUMN status text NOT NULL DEFAULT 'placed';
--> statement-breakpoint
ALTER TABLE shop_orders ADD COLUMN delivered_at integer;
--> statement-breakpoint
CREATE TABLE shop_events (id text PRIMARY KEY NOT NULL, session_id text NOT NULL REFERENCES shop_sessions(id), actor_id text, action text NOT NULL, detail text NOT NULL DEFAULT '{}', created_at integer NOT NULL);
--> statement-breakpoint
CREATE TABLE shop_notes (id text PRIMARY KEY NOT NULL, session_id text NOT NULL REFERENCES shop_sessions(id), staff_id text NOT NULL, text text NOT NULL, created_at integer NOT NULL);
--> statement-breakpoint
CREATE TABLE shop_tickets (id text PRIMARY KEY NOT NULL, session_id text NOT NULL REFERENCES shop_sessions(id), order_id text REFERENCES shop_orders(id), kind text NOT NULL, status text NOT NULL, reason text NOT NULL, sources text NOT NULL DEFAULT '[]', created_by text, reviewed_by text, created_at integer NOT NULL, updated_at integer NOT NULL);
--> statement-breakpoint
CREATE UNIQUE INDEX shop_return_order ON shop_tickets(order_id) WHERE kind='return';
--> statement-breakpoint
CREATE UNIQUE INDEX shop_open_handoff ON shop_tickets(session_id) WHERE kind='handoff' AND status='pending';
--> statement-breakpoint
CREATE TABLE shop_feedback (id text PRIMARY KEY NOT NULL, session_id text NOT NULL REFERENCES shop_sessions(id), message_id text REFERENCES shop_messages(id), rating integer NOT NULL CHECK(rating BETWEEN 1 AND 5), comment text NOT NULL DEFAULT '', created_at integer NOT NULL, UNIQUE(session_id,message_id));
--> statement-breakpoint
CREATE TABLE shop_recovery (token_hash text PRIMARY KEY NOT NULL, session_id text NOT NULL UNIQUE REFERENCES shop_sessions(id), expires_at integer NOT NULL);
--> statement-breakpoint
CREATE TABLE shop_access (token_hash text PRIMARY KEY NOT NULL, session_id text NOT NULL REFERENCES shop_sessions(id), expires_at integer NOT NULL);
--> statement-breakpoint
CREATE INDEX shop_messages_session_time ON shop_messages(session_id,created_at);
--> statement-breakpoint
CREATE INDEX shop_sessions_queue ON shop_sessions(mode,assigned_to,updated_at);
--> statement-breakpoint
CREATE INDEX shop_events_session_time ON shop_events(session_id,created_at);
--> statement-breakpoint
CREATE INDEX shop_events_action_time ON shop_events(action,created_at);
--> statement-breakpoint
CREATE INDEX shop_tickets_session ON shop_tickets(session_id,updated_at);
