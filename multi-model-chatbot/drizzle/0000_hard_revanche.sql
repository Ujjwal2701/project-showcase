CREATE TABLE `profiles` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`config` text NOT NULL,
	`secret` text,
	`revision` integer NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE TABLE `chat_runs` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`state` text NOT NULL,
	`started` integer NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
