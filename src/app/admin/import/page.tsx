import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ImportPanel } from "@/app/components/admin/import-panel";
import { getAuth } from "@/modules/auth";

export const dynamic = "force-dynamic";

export default async function AdminImportPage(): Promise<React.JSX.Element> {
  const auth = await getAuth();
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/auth/sign-in");

  if (session.user.role !== "importer" && session.user.role !== "admin") {
    return (
      <main className="page-container admin-import-page">
        <section className="admin-panel-card" role="alert">
          <span className="section-kicker">Acceso restringido</span>
          <h1>Panel de importación</h1>
          <p>Necesitas el rol importer o admin para gestionar torneos.</p>
        </section>
      </main>
    );
  }

  return (
    <main className="page-container admin-import-page">
      <span className="section-kicker">Herramientas de comunidad</span>
      <h1>Importar torneo</h1>
      <p className="admin-import-intro">
        Previsualiza un torneo de start.gg y después impórtalo en lotes. Puedes reanudar una
        importación interrumpida desde el historial.
      </p>
      <ImportPanel />
    </main>
  );
}
