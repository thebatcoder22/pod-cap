ALTER TABLE "pods" ADD COLUMN "pm_name" text;--> statement-breakpoint
ALTER TABLE "pods" ADD COLUMN "pm_email" text;--> statement-breakpoint
ALTER TABLE "pods" ADD COLUMN "archived" boolean DEFAULT false NOT NULL;