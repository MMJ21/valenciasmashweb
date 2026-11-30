CREATE TABLE "tournament_import_events" (
	"import_id" uuid NOT NULL,
	"startgg_id" varchar(64) NOT NULL,
	"name" varchar(255) NOT NULL,
	"videogame_id" varchar(64) NOT NULL,
	"num_entrants" integer,
	CONSTRAINT "tournament_import_events_import_id_startgg_id_pk" PRIMARY KEY("import_id","startgg_id")
);
--> statement-breakpoint
CREATE TABLE "tournament_import_sets" (
	"import_id" uuid NOT NULL,
	"startgg_id" varchar(64) NOT NULL,
	"event_startgg_id" varchar(64) NOT NULL,
	"round_text" varchar(255),
	"player1_id" uuid,
	"player2_id" uuid,
	"winner_id" uuid,
	"score1" integer,
	"score2" integer,
	"is_dq" boolean DEFAULT false NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "tournament_import_sets_import_id_startgg_id_pk" PRIMARY KEY("import_id","startgg_id")
);
--> statement-breakpoint
CREATE TABLE "tournament_import_standings" (
	"import_id" uuid NOT NULL,
	"event_startgg_id" varchar(64) NOT NULL,
	"player_id" uuid NOT NULL,
	"placement" integer NOT NULL,
	CONSTRAINT "tournament_import_standings_import_id_event_startgg_id_player_id_pk" PRIMARY KEY("import_id","event_startgg_id","player_id")
);
--> statement-breakpoint
ALTER TABLE "tournament_import_events" ADD CONSTRAINT "tournament_import_events_import_id_import_log_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."import_log"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_import_sets" ADD CONSTRAINT "tournament_import_sets_import_id_import_log_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."import_log"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_import_sets" ADD CONSTRAINT "tournament_import_sets_player1_id_players_id_fk" FOREIGN KEY ("player1_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_import_sets" ADD CONSTRAINT "tournament_import_sets_player2_id_players_id_fk" FOREIGN KEY ("player2_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_import_sets" ADD CONSTRAINT "tournament_import_sets_winner_id_players_id_fk" FOREIGN KEY ("winner_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_import_standings" ADD CONSTRAINT "tournament_import_standings_import_id_import_log_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."import_log"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_import_standings" ADD CONSTRAINT "tournament_import_standings_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;