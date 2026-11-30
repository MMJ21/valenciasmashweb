import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { StartggLinkReviewPanel } from "@/app/components/admin/startgg-link-review-panel";
import { getAuth } from "@/modules/auth";

export const dynamic = "force-dynamic";

export default async function AdminStartggLinksPage(): Promise<React.JSX.Element> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/auth/sign-in");
  if (session.user.role !== "admin") {
    return (
      <main className="page-container admin-import-page">
        <section className="admin-panel-card" role="alert">
          <span className="section-kicker">Acceso restringido</span>
          <h1>Vinculaciones start.gg</h1>
          <p>Solo admin puede revisar solicitudes manuales.</p>
        </section>
      </main>
    );
  }

  return (
    <main className="page-container admin-import-page">
      <span className="section-kicker">Moderación</span>
      <h1>Vinculaciones start.gg</h1>
      <p className="admin-import-intro">
        Revisa las solicitudes manuales de propiedad de perfiles.
      </p>
      <StartggLinkReviewPanel />
    </main>
  );
}
