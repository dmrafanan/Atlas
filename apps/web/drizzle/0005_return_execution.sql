CREATE TABLE `return_executions` (
	`ticket_id` text PRIMARY KEY NOT NULL,
	`trace_id` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`lease_id` text,
	`lease_until` integer,
	`last_error` text,
	`provider_reference` text,
	FOREIGN KEY (`ticket_id`) REFERENCES `shop_tickets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `return_executions_trace_id_unique` ON `return_executions` (`trace_id`);--> statement-breakpoint
CREATE TABLE `sandbox_returns` (
	`ticket_id` text PRIMARY KEY NOT NULL,
	`reference` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `return_executions`(`ticket_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sandbox_returns_reference_unique` ON `sandbox_returns` (`reference`);