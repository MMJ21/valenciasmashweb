import { headers } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ProfileForm } from "@/app/components/players/profile-form";
import { DeleteAccountForm } from "@/app/components/auth/delete-account-form";
import { StartggLinkCard } from "@/app/components/players/startgg-link-card";
import { getAuth } from "@/modules/auth";
import { getOwnPlayerProfile, isAccountDeletionPending } from "@/modules/players";

export const dynamic = "force-dynamic";

export default async function AccountPage(): Promise<React.JSX.Element> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: await headers() });
  if (session === null) {
    redirect("/auth/sign-in");
  }

  const profile = await getOwnPlayerProfile(session.user.id);
  if (profile === null) {
    const deletionPending = await isAccountDeletionPending(session.user.id);
    return (
      <main className="page-container auth-page">
        <section className="auth-card">
          {deletionPending ? (
            <>
              <h1>Baja pendiente</h1>
              <p className="auth-description">
                La eliminación de tu cuenta no se completó. Confirma tu contraseña para
                reintentarlo.
              </p>
              <DeleteAccountForm />
            </>
          ) : (
            <>
              <h1>No se encontró tu ficha</h1>
              <p className="auth-description">Contacta con el equipo para revisar tu cuenta.</p>
            </>
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="page-container profile-page">
      <span className="section-kicker">Tu cuenta</span>
      <h1>Tu ficha de jugador</h1>
      <p className="auth-description">Elige cómo quieres aparecer en la comunidad.</p>
      <ProfileForm initialProfile={profile} />
      <StartggLinkCard />
      <a className="button button-secondary" href="/api/account/export">
        Descargar mis datos (JSON)
      </a>
      {session.user.role === "admin" ? (
        <p className="admin-account-shortcut">
          <Link href="/admin/startgg-links">Revisar solicitudes de vinculación start.gg</Link>
        </p>
      ) : null}
      <section aria-labelledby="delete-account-title" className="account-danger-zone">
        <h2 id="delete-account-title">Eliminar cuenta</h2>
        <p>Tu ficha se anonimizará y el historial competitivo se conservará.</p>
        <DeleteAccountForm />
      </section>
    </main>
  );
}
