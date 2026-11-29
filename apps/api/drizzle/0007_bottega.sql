ALTER TABLE "concierge_sessions" ADD COLUMN "maison_id" uuid;--> statement-breakpoint
ALTER TABLE "maisons" ADD COLUMN "assistant_name" text;--> statement-breakpoint
ALTER TABLE "concierge_sessions" ADD CONSTRAINT "concierge_sessions_maison_id_maisons_id_fk" FOREIGN KEY ("maison_id") REFERENCES "public"."maisons"("id") ON DELETE cascade ON UPDATE no action;