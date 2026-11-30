CREATE TABLE "startgg_player_history" (
	"startgg_player_id" varchar(64) PRIMARY KEY NOT NULL,
	"player_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "startgg_player_history" ADD CONSTRAINT "startgg_player_history_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
INSERT INTO "startgg_player_history" ("startgg_player_id", "player_id")
SELECT player."startgg_player_id", player."id"
FROM "players" AS player
WHERE player."startgg_player_id" IS NOT NULL
  AND player."user_id" IS NOT NULL
ON CONFLICT ("startgg_player_id") DO NOTHING;
