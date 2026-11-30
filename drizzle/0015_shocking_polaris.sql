ALTER TABLE "tournament_import_sets" DROP CONSTRAINT "tournament_import_sets_import_id_startgg_id_pk";--> statement-breakpoint
ALTER TABLE "tournament_import_sets" ALTER COLUMN "page_number" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "tournament_import_standings" ALTER COLUMN "page_number" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "tournament_import_sets" ADD CONSTRAINT "tournament_import_sets_import_id_event_startgg_id_page_number_startgg_id_pk" PRIMARY KEY("import_id","event_startgg_id","page_number","startgg_id");
--> statement-breakpoint
-- Old writers cannot identify page ownership; invalidate their active snapshots before enabling page-specific retries.
UPDATE "tournaments"
SET "active_import_id" = NULL
WHERE "active_import_id" IN (
  SELECT "id" FROM "import_log" WHERE "status" IN ('initializing', 'in_progress')
);
--> statement-breakpoint
DELETE FROM "tournament_import_standings"
WHERE "import_id" IN (
  SELECT "id" FROM "import_log" WHERE "status" IN ('initializing', 'in_progress')
);
--> statement-breakpoint
DELETE FROM "tournament_import_sets"
WHERE "import_id" IN (
  SELECT "id" FROM "import_log" WHERE "status" IN ('initializing', 'in_progress')
);
--> statement-breakpoint
DELETE FROM "tournament_import_events"
WHERE "import_id" IN (
  SELECT "id" FROM "import_log" WHERE "status" IN ('initializing', 'in_progress')
);
--> statement-breakpoint
UPDATE "import_log"
SET "status" = 'superseded'
WHERE "status" IN ('initializing', 'in_progress');
