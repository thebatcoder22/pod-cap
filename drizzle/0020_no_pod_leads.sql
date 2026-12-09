ALTER TABLE "pods" DROP CONSTRAINT "pods_lead_person_id_people_id_fk";
--> statement-breakpoint
ALTER TABLE "pods" ALTER COLUMN "jira_pod_option_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "pods" ALTER COLUMN "jira_pod_value" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "pods" DROP COLUMN "lead_person_id";