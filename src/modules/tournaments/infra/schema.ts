import {
  boolean,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { user } from "../../../lib/db/auth-schema";
import { players } from "../../players/infra/schema";

export const startggTournaments = pgTable(
  "tournaments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    startggId: varchar("startgg_id", { length: 64 }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 255 }).notNull(),
    startAt: timestamp("start_at", { withTimezone: true }),
    city: varchar("city", { length: 128 }),
    isOnline: boolean("is_online").notNull().default(false),
    state: varchar("state", { length: 16 }).notNull(),
    numAttendees: integer("num_attendees"),
    url: varchar("url", { length: 2048 }).notNull(),
    activeImportId: uuid("active_import_id"),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("tournaments_startgg_id_unique").on(table.startggId)],
);

export const startggEvents = pgTable(
  "events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    startggId: varchar("startgg_id", { length: 64 }).notNull(),
    tournamentId: uuid("tournament_id")
      .notNull()
      .references(() => startggTournaments.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 255 }).notNull(),
    videogameId: varchar("videogame_id", { length: 64 }).notNull(),
    numEntrants: integer("num_entrants"),
  },
  (table) => [uniqueIndex("events_startgg_id_unique").on(table.startggId)],
);

export const startggStandings = pgTable(
  "standings",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => startggEvents.id, { onDelete: "cascade" }),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id),
    placement: integer("placement").notNull(),
  },
  (table) => [uniqueIndex("standings_event_player_unique").on(table.eventId, table.playerId)],
);

export const startggSets = pgTable(
  "sets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    startggId: varchar("startgg_id", { length: 64 }).notNull(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => startggEvents.id, { onDelete: "cascade" }),
    roundText: varchar("round_text", { length: 255 }),
    player1Id: uuid("player1_id").references(() => players.id),
    player2Id: uuid("player2_id").references(() => players.id),
    winnerId: uuid("winner_id").references(() => players.id),
    score1: integer("score1"),
    score2: integer("score2"),
    isDq: boolean("is_dq").notNull().default(false),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("sets_startgg_id_unique").on(table.startggId)],
);

export const startggImportLog = pgTable("import_log", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => user.id),
  tournamentId: uuid("tournament_id").references(() => startggTournaments.id, {
    onDelete: "set null",
  }),
  action: varchar("action", { length: 16 }).notNull(),
  status: varchar("status", { length: 32 }).notNull(),
  details: jsonb("details").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const tournamentImportEvents = pgTable(
  "tournament_import_events",
  {
    importId: uuid("import_id")
      .notNull()
      .references(() => startggImportLog.id, { onDelete: "cascade" }),
    startggId: varchar("startgg_id", { length: 64 }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    videogameId: varchar("videogame_id", { length: 64 }).notNull(),
    numEntrants: integer("num_entrants"),
  },
  (table) => [primaryKey({ columns: [table.importId, table.startggId] })],
);

export const tournamentImportStandings = pgTable(
  "tournament_import_standings",
  {
    importId: uuid("import_id")
      .notNull()
      .references(() => startggImportLog.id, { onDelete: "cascade" }),
    eventStartggId: varchar("event_startgg_id", { length: 64 }).notNull(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id),
    placement: integer("placement").notNull(),
    pageNumber: integer("page_number").notNull(),
  },
  (table) => [primaryKey({ columns: [table.importId, table.eventStartggId, table.playerId] })],
);

export const tournamentImportSets = pgTable(
  "tournament_import_sets",
  {
    importId: uuid("import_id")
      .notNull()
      .references(() => startggImportLog.id, { onDelete: "cascade" }),
    startggId: varchar("startgg_id", { length: 64 }).notNull(),
    eventStartggId: varchar("event_startgg_id", { length: 64 }).notNull(),
    pageNumber: integer("page_number").notNull(),
    roundText: varchar("round_text", { length: 255 }),
    player1Id: uuid("player1_id").references(() => players.id),
    player2Id: uuid("player2_id").references(() => players.id),
    winnerId: uuid("winner_id").references(() => players.id),
    score1: integer("score1"),
    score2: integer("score2"),
    isDq: boolean("is_dq").notNull().default(false),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({
      columns: [table.importId, table.eventStartggId, table.pageNumber, table.startggId],
    }),
  ],
);
