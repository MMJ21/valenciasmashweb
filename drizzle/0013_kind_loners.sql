ALTER TABLE "tournament_import_sets" ADD COLUMN "page_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "tournament_import_standings" ADD COLUMN "page_number" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
DELETE FROM "tournament_import_standings"
WHERE "import_id" IN (
  SELECT "id" FROM "import_log" WHERE "status" = 'in_progress'
);
--> statement-breakpoint
DELETE FROM "tournament_import_sets"
WHERE "import_id" IN (
  SELECT "id" FROM "import_log" WHERE "status" = 'in_progress'
);
--> statement-breakpoint
UPDATE "import_log"
SET "details" = jsonb_set(
  "details",
  '{pages}',
  jsonb_build_object('standings', '{}'::jsonb, 'sets', '{}'::jsonb),
  true
)
WHERE "status" = 'in_progress';
