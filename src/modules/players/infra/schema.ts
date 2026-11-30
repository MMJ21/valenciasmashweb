import { sql } from "drizzle-orm";
import {
  boolean,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { user } from "../../../lib/db/auth-schema";

export const players = pgTable("players", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .unique()
    .references(() => user.id, { onDelete: "set null" }),
  startggPlayerId: varchar("startgg_player_id", { length: 64 }).unique(),
  startggSlug: text("startgg_slug"),
  gamertag: text("gamertag"),
  firstName: varchar("first_name", { length: 80 }),
  lastName: varchar("last_name", { length: 80 }),
  twitter: varchar("twitter", { length: 64 }),
  twitch: varchar("twitch", { length: 64 }),
  avatarUrl: text("avatar_url"),
  bio: varchar("bio", { length: 500 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const startggLinks = pgTable(
  "startgg_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    startggUserId: varchar("startgg_user_id", { length: 64 }),
    startggSlug: text("startgg_slug"),
    startggGamertag: text("startgg_gamertag"),
    status: varchar("status", { length: 16 }).notNull(),
    verifiedVia: varchar("verified_via", { length: 16 }),
    reviewedBy: uuid("reviewed_by").references(() => user.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("startgg_links_user_external_unique").on(table.userId, table.startggUserId),
    uniqueIndex("startgg_links_owner_external_unique")
      .on(table.startggUserId)
      .where(sql`${table.status} = 'verified' AND ${table.startggUserId} IS NOT NULL`),
    uniqueIndex("startgg_links_pending_slug_unique")
      .on(table.startggSlug)
      .where(sql`${table.status} = 'pending' AND ${table.startggSlug} IS NOT NULL`),
  ],
);

export const startggPlayerHistory = pgTable("startgg_player_history", {
  startggPlayerId: varchar("startgg_player_id", { length: 64 }).primaryKey(),
  playerId: uuid("player_id")
    .notNull()
    .references(() => players.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const playerCharacters = pgTable(
  "player_characters",
  {
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id),
    characterId: varchar("character_id", { length: 64 }).notNull(),
    isMain: boolean("is_main").notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.playerId, table.characterId] })],
);

export const avatarUploads = pgTable("avatar_uploads", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  leaseId: uuid("lease_id").defaultRandom().notNull(),
  state: varchar("state", { length: 16 }).notNull().default("writing"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
