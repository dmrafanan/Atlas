CREATE TABLE `staff_auth_limits` (
	`id` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `staff_auth_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`refresh_lock` text,
	`refresh_lock_until` integer
);
--> statement-breakpoint
ALTER TABLE `staff_members` ADD `provider` text DEFAULT 'legacy' NOT NULL;