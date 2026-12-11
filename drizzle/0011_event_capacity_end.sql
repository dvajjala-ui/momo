ALTER TABLE `events` ADD `capacity` integer;--> statement-breakpoint
ALTER TABLE `events` ADD `end_date` text;--> statement-breakpoint
ALTER TABLE `profiles` ADD `last_upload` integer DEFAULT 0 NOT NULL;
