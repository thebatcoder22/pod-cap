CREATE TABLE "calendar_leave" (
	"person_id" integer NOT NULL,
	"day" date NOT NULL,
	"days" numeric(2, 1) NOT NULL,
	CONSTRAINT "calendar_leave_person_id_day_pk" PRIMARY KEY("person_id","day"),
	CONSTRAINT "calendar_leave_days" CHECK ("calendar_leave"."days" in (0.5, 1))
);
--> statement-breakpoint
ALTER TABLE "calendar_leave" ADD CONSTRAINT "calendar_leave_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;