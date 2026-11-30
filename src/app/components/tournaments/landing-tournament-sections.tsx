"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { LandingTournamentData } from "@/modules/tournaments";

type TournamentFilter = "all" | "local" | "online";

interface LandingTournamentSectionsProps {
  readonly data: LandingTournamentData;
}

function formatStartDate(value: string): string {
  return new Intl.DateTimeFormat("es-ES", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Madrid",
  }).format(new Date(value));
}

function formatCompletedDate(value: string | null): string {
  if (value === null) return "Fecha por confirmar";
  return new Intl.DateTimeFormat("es-ES", {
    dateStyle: "long",
    timeZone: "Europe/Madrid",
  }).format(new Date(value));
}

export function LandingTournamentSections({
  data,
}: LandingTournamentSectionsProps): React.JSX.Element {
  const [filter, setFilter] = useState<TournamentFilter>("all");
  const tournaments = useMemo(
    () =>
      data.upcomingTournaments.filter((tournament) => {
        if (filter === "online") return tournament.isOnline;
        if (filter === "local") return !tournament.isOnline;
        return true;
      }),
    [data.upcomingTournaments, filter],
  );

  return (
    <>
      <section aria-labelledby="torneos-title" className="landing-tournament-section" id="torneos">
        <div className="section-heading landing-tournament-heading">
          <div>
            <span className="section-kicker">En Valencia y online</span>
            <h2 id="torneos-title">Próximos torneos</h2>
            <p>La próxima oportunidad para entrar en escena.</p>
          </div>
          <div aria-label="Filtrar torneos" className="tournament-filters" role="group">
            {(
              [
                ["all", "Todos"],
                ["local", "Presenciales"],
                ["online", "Online"],
              ] as const
            ).map(([value, label]) => (
              <button
                aria-pressed={filter === value}
                className={
                  filter === value
                    ? "tournament-filter tournament-filter-active"
                    : "tournament-filter"
                }
                key={value}
                onClick={() => setFilter(value)}
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {tournaments.length === 0 ? (
          <div className="empty-card">
            <p>
              {data.upcomingTournaments.length === 0
                ? "Todavía no hay próximos torneos importados."
                : "No hay torneos para este filtro."}
            </p>
          </div>
        ) : (
          <ul aria-label="Próximos torneos" className="upcoming-tournament-grid">
            {tournaments.map((tournament) => (
              <li className="upcoming-tournament-card" key={tournament.id}>
                <span
                  className={
                    tournament.isOnline
                      ? "tournament-mode tournament-mode-online"
                      : "tournament-mode"
                  }
                >
                  {tournament.isOnline ? "Online" : "Presencial"}
                </span>
                <h3>{tournament.name}</h3>
                <p className="upcoming-tournament-date">{formatStartDate(tournament.startAt)}</p>
                <p className="upcoming-tournament-meta">
                  {tournament.isOnline ? "Desde cualquier lugar" : (tournament.city ?? "Valencia")}
                  {tournament.numAttendees === null
                    ? ""
                    : ` · ${tournament.numAttendees} participantes`}
                </p>
                <a
                  className="tournament-card-link"
                  href={tournament.url}
                  rel="noreferrer"
                  target="_blank"
                >
                  Detalles en start.gg <span aria-hidden="true">↗</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        aria-labelledby="last-tournament-title"
        className="latest-tournament-section"
        id="resultados"
      >
        <div className="section-heading">
          <div>
            <span className="section-kicker">Último torneo completado</span>
            <h2 id="last-tournament-title">Resultados recientes</h2>
          </div>
          {data.latestTournament ? (
            <a
              className="preview-external-link"
              href={data.latestTournament.url}
              rel="noreferrer"
              target="_blank"
            >
              Ver torneo <span aria-hidden="true">↗</span>
            </a>
          ) : null}
        </div>

        {!data.latestTournament ? (
          <div className="empty-card">
            <p>Cuando se importe un torneo completado, sus resultados aparecerán aquí.</p>
          </div>
        ) : (
          <article className="latest-tournament-card">
            <div className="latest-tournament-summary">
              <div>
                <h3>{data.latestTournament.name}</h3>
                <p>
                  {formatCompletedDate(data.latestTournament.startAt)}
                  {data.latestTournament.city ? ` · ${data.latestTournament.city}` : ""}
                  {data.latestTournament.isOnline ? " · Online" : ""}
                </p>
              </div>
              <a
                className="button button-secondary"
                href={data.latestTournament.url}
                rel="noreferrer"
                target="_blank"
              >
                Ver en start.gg <span aria-hidden="true">↗</span>
              </a>
            </div>

            {data.latestTournament.events.length === 0 ? (
              <p className="admin-empty-state">Este torneo todavía no tiene eventos importados.</p>
            ) : (
              <div className="latest-event-grid">
                {data.latestTournament.events.map((event) => (
                  <section
                    aria-labelledby={`event-${event.id}`}
                    className="latest-event-card"
                    key={event.id}
                  >
                    <h4 id={`event-${event.id}`}>{event.name}</h4>
                    {event.topEight.length === 0 ? (
                      <p className="latest-event-empty">No hay clasificaciones disponibles.</p>
                    ) : (
                      <ol className="top-eight-list">
                        {event.topEight.map((entry, index) => (
                          <li
                            key={`${event.id}-${entry.placement}-${entry.username ?? entry.playerName}-${index}`}
                          >
                            <span className="top-eight-placement">{entry.placement}.</span>
                            {entry.username ? (
                              <Link href={`/players/${entry.username}`}>{entry.playerName}</Link>
                            ) : (
                              <span>{entry.playerName}</span>
                            )}
                          </li>
                        ))}
                      </ol>
                    )}
                  </section>
                ))}
              </div>
            )}
          </article>
        )}
      </section>
    </>
  );
}
