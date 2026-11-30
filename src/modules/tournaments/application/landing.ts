import { and, asc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { user } from "@/lib/db/auth-schema";
import { players } from "@/modules/players/infra/schema";
import { createTournamentDatabase } from "../infra/database";
import { startggEvents, startggStandings, startggTournaments } from "../infra/schema";

const VALENCIA_AREA_CITIES = [
  "Valencia",
  "València",
  "Xirivella",
  "Paterna",
  "Mislata",
  "Burjassot",
  "Torrent",
  "Quart de Poblet",
  "Manises",
  "Aldaia",
  "Alaquàs",
  "Paiporta",
  "Picanya",
  "Catarroja",
  "Sedaví",
  "Alfafar",
  "Godella",
  "Rocafort",
  "Moncada",
  "Tavernes Blanques",
] as const;
const VALENCIA_AREA_CITY_KEYS = VALENCIA_AREA_CITIES.map((city) => city.toLocaleLowerCase("es-ES"));

export interface LandingTournament {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly startAt: string;
  readonly city: string | null;
  readonly isOnline: boolean;
  readonly numAttendees: number | null;
}

export interface LandingEventResult {
  readonly id: string;
  readonly name: string;
  readonly topEight: readonly {
    readonly placement: number;
    readonly playerName: string;
    readonly username: string | null;
  }[];
}

export interface LandingTournamentData {
  readonly upcomingTournaments: readonly LandingTournament[];
  readonly latestTournament: {
    readonly id: string;
    readonly name: string;
    readonly url: string;
    readonly startAt: string | null;
    readonly city: string | null;
    readonly isOnline: boolean;
    readonly events: readonly LandingEventResult[];
  } | null;
}

export async function getLandingTournamentData(
  now: Date = new Date(),
): Promise<LandingTournamentData> {
  const database = await createTournamentDatabase();
  return loadLandingTournamentData(database, now);
}

export async function loadLandingTournamentData(
  database: Awaited<ReturnType<typeof createTournamentDatabase>>,
  now: Date,
): Promise<LandingTournamentData> {
  const upcoming = await database
    .select({
      id: startggTournaments.id,
      name: startggTournaments.name,
      url: startggTournaments.url,
      startAt: startggTournaments.startAt,
      city: startggTournaments.city,
      isOnline: startggTournaments.isOnline,
      numAttendees: startggTournaments.numAttendees,
    })
    .from(startggTournaments)
    .where(
      and(
        eq(startggTournaments.state, "upcoming"),
        gt(startggTournaments.startAt, now),
        or(
          eq(startggTournaments.isOnline, true),
          inArray(sql`lower(btrim(${startggTournaments.city}))`, VALENCIA_AREA_CITY_KEYS),
        ),
      ),
    )
    .orderBy(sql`${startggTournaments.startAt} ASC NULLS LAST`)
    .limit(12);

  const [latest] = await database
    .select({
      id: startggTournaments.id,
      name: startggTournaments.name,
      url: startggTournaments.url,
      startAt: startggTournaments.startAt,
      city: startggTournaments.city,
      isOnline: startggTournaments.isOnline,
    })
    .from(startggTournaments)
    .where(eq(startggTournaments.state, "completed"))
    .orderBy(sql`${startggTournaments.startAt} DESC NULLS LAST`)
    .limit(1);

  if (!latest) {
    return {
      upcomingTournaments: upcoming.flatMap((tournament) =>
        tournament.startAt === null
          ? []
          : [{ ...tournament, startAt: tournament.startAt.toISOString() }],
      ),
      latestTournament: null,
    };
  }

  const events = await database
    .select({ id: startggEvents.id, name: startggEvents.name })
    .from(startggEvents)
    .where(eq(startggEvents.tournamentId, latest.id))
    .orderBy(asc(startggEvents.name));

  const standings =
    events.length === 0
      ? []
      : await database
          .select({
            eventId: startggStandings.eventId,
            placement: startggStandings.placement,
            gamertag: players.gamertag,
            username: user.username,
          })
          .from(startggStandings)
          .innerJoin(players, eq(startggStandings.playerId, players.id))
          .leftJoin(user, eq(players.userId, user.id))
          .where(
            inArray(
              startggStandings.eventId,
              events.map((event) => event.id),
            ),
          )
          .orderBy(asc(startggStandings.eventId), asc(startggStandings.placement));

  const standingsByEvent = new Map<string, typeof standings>();
  for (const standing of standings) {
    if (standing.placement > 8) continue;
    const eventStandings = standingsByEvent.get(standing.eventId) ?? [];
    eventStandings.push(standing);
    standingsByEvent.set(standing.eventId, eventStandings);
  }

  return {
    upcomingTournaments: upcoming.flatMap((tournament) =>
      tournament.startAt === null
        ? []
        : [{ ...tournament, startAt: tournament.startAt.toISOString() }],
    ),
    latestTournament: {
      id: latest.id,
      name: latest.name,
      url: latest.url,
      startAt: latest.startAt?.toISOString() ?? null,
      city: latest.city,
      isOnline: latest.isOnline,
      events: events.map((event) => ({
        id: event.id,
        name: event.name,
        topEight: (standingsByEvent.get(event.id) ?? []).map((standing) => ({
          placement: standing.placement,
          playerName: standing.gamertag ?? standing.username ?? "Jugador",
          username: standing.username,
        })),
      })),
    },
  };
}
