import { createDatabase } from "@/lib/db";
import type { AppDatabase } from "@/lib/db";
import * as authSchema from "../../../lib/db/auth-schema";
import * as playerSchema from "../../players/infra/schema";
import * as schema from "./schema";

const databaseSchema = { ...authSchema, ...playerSchema, ...schema };

export function createTournamentDatabase(): Promise<AppDatabase<typeof databaseSchema>> {
  return createDatabase(databaseSchema);
}
