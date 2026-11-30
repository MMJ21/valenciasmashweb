import Link from "next/link";
import { unstable_cache } from "next/cache";
import { LandingTournamentSections } from "@/app/components/tournaments/landing-tournament-sections";
import { getLandingTournamentData } from "@/modules/tournaments";

export const dynamic = "force-dynamic";

const getCachedLandingTournamentData = unstable_cache(
  async () => getLandingTournamentData(),
  ["landing-tournament-data-v1"],
  { revalidate: 3600, tags: ["landing-tournaments"] },
);

export default async function HomePage(): Promise<React.JSX.Element> {
  const tournamentData = await getCachedLandingTournamentData();
  const now = Date.now();
  const visibleTournamentData = {
    ...tournamentData,
    upcomingTournaments: tournamentData.upcomingTournaments.filter(
      (tournament) => Date.parse(tournament.startAt) > now,
    ),
  };

  return (
    <main className="page-container home-page">
      <section aria-labelledby="hero-title" className="hero">
        <div className="hero-content">
          <span className="eyebrow">La comunidad de Smash Ultimate en Valencia</span>
          <h1 id="hero-title">
            El escenario es <span>nuestro.</span>
          </h1>
          <p className="hero-copy">
            Torneos, jugadores y rivalidades. Todo lo que mueve a la comunidad de Super Smash Bros.
            Ultimate en Valencia, en un mismo lugar.
          </p>
          <div className="hero-actions">
            <Link className="button button-primary" href="/auth/sign-up">
              Únete a la comunidad <span aria-hidden="true">↗</span>
            </Link>
            <a className="button button-secondary" href="#torneos">
              Explorar ValenciaSmash
            </a>
          </div>
        </div>
      </section>

      <LandingTournamentSections data={visibleTournamentData} />

      <section aria-labelledby="ranking-title" className="ranking-section" id="ranking">
        <div className="ranking-heading">
          <div>
            <span className="section-kicker">Fase 3</span>
            <h2 id="ranking-title">Ranking semestral</h2>
            <p className="ranking-period">
              La clasificación basada en torneos importados llegará en la siguiente fase.
            </p>
          </div>
        </div>
        <div className="empty-card">
          <p>El top 5 se mostrará cuando esté disponible el cálculo del ranking.</p>
        </div>
      </section>

      <section aria-labelledby="comunidad-title" className="community-callout" id="comunidad">
        <div>
          <span className="section-kicker">Encuentra tu sitio</span>
          <h2 id="comunidad-title">Tu próxima partida empieza aquí.</h2>
          <p>Completa tu ficha, conoce a la comunidad y prepárate para el siguiente torneo.</p>
        </div>
        <Link className="button button-primary" href="/auth/sign-up">
          Únete a la comunidad <span aria-hidden="true">↗</span>
        </Link>
      </section>

      <div aria-hidden="true" className="brand-rule" />
    </main>
  );
}
