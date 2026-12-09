ALTER TABLE "epics" ADD COLUMN "sprint_ids" integer[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "epics" ADD COLUMN "dev_owners" jsonb DEFAULT '[]'::jsonb NOT NULL;