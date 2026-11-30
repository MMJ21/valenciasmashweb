ALTER TABLE "startgg_links" ALTER COLUMN "startgg_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "startgg_links" ADD COLUMN "startgg_slug" text;--> statement-breakpoint
ALTER TABLE "startgg_links" ADD COLUMN "reviewed_by" uuid;--> statement-breakpoint
ALTER TABLE "startgg_links" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "startgg_links" ADD CONSTRAINT "startgg_links_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "startgg_links_verified_external_unique" ON "startgg_links" USING btree ("startgg_user_id") WHERE "startgg_links"."status" = 'verified' AND "startgg_links"."startgg_user_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "startgg_links_pending_slug_unique" ON "startgg_links" USING btree ("startgg_slug") WHERE "startgg_links"."status" = 'pending' AND "startgg_links"."startgg_slug" IS NOT NULL;