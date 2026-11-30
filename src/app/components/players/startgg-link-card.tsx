"use client";

import { useEffect, useState } from "react";
import { z } from "zod";

const connectionSchema = z.object({
  status: z.enum(["none", "pending", "verified"]),
  slug: z.string().nullable(),
  gamertag: z.string().nullable(),
  verifiedVia: z.string().nullable(),
});

const connectionResponseSchema = z.object({ connection: connectionSchema });
const authorizationResponseSchema = z.object({ authorizationUrl: z.string().url() });
const statusResponseSchema = z.object({ status: z.string() });

type Connection = z.infer<typeof connectionSchema>;

async function fetchConnection(): Promise<Connection> {
  const response = await fetch("/api/players/me/startgg", { cache: "no-store" });
  return (await readResponse(response, connectionResponseSchema)).connection;
}

async function readResponse<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  const body: unknown = await response.json();
  if (!response.ok) {
    const error = z.object({ message: z.string().optional() }).safeParse(body);
    throw new Error(
      error.success
        ? (error.data.message ?? `Error HTTP ${response.status}`)
        : `Error HTTP ${response.status}`,
    );
  }
  return schema.parse(body);
}

export function StartggLinkCard(): React.JSX.Element {
  const [connection, setConnection] = useState<Connection>({
    status: "none",
    slug: null,
    gamertag: null,
    verifiedVia: null,
  });
  const [manualSlug, setManualSlug] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("startgg");
    if (result !== null) {
      url.searchParams.delete("startgg");
      window.history.replaceState({}, "", url);
    }
    if (result === "linked") setMessage("Tu cuenta de start.gg se vinculó correctamente.");
    if (result === "cancelled") setMessage("Se canceló la autorización de start.gg.");
    if (result === "error")
      setErrorMessage("No se pudo completar la vinculación. Inténtalo de nuevo.");

    void fetchConnection()
      .then((current) => setConnection(current))
      .catch((error: unknown) =>
        setErrorMessage(
          error instanceof Error ? error.message : "No se pudo consultar la vinculación.",
        ),
      )
      .finally(() => setIsLoading(false));
  }, []);

  async function handleOAuthConnect(): Promise<void> {
    setErrorMessage(null);
    setMessage(null);
    setIsSubmitting(true);
    try {
      const response = await fetch("/api/startgg/authorize", { method: "POST" });
      const result = await readResponse(response, authorizationResponseSchema);
      window.location.assign(result.authorizationUrl);
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : "No se pudo iniciar OAuth.");
      setIsSubmitting(false);
    }
  }

  async function handleManualRequest(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setErrorMessage(null);
    setMessage(null);
    setIsSubmitting(true);
    try {
      const response = await fetch("/api/players/me/startgg", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: manualSlug }),
      });
      await readResponse(response, statusResponseSchema);
      setConnection(await fetchConnection());
      setMessage("Solicitud enviada. Un administrador revisará el perfil de start.gg.");
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : "No se pudo enviar la solicitud.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleUnlink(): Promise<void> {
    setErrorMessage(null);
    setMessage(null);
    setIsSubmitting(true);
    try {
      const response = await fetch("/api/players/me/startgg", { method: "DELETE" });
      await readResponse(response, statusResponseSchema);
      setConnection({ status: "none", slug: null, gamertag: null, verifiedVia: null });
      setConfirmUnlink(false);
      setMessage("La cuenta de start.gg se ha desvinculado. El historial de torneos se conserva.");
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : "No se pudo desvincular la cuenta.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section aria-labelledby="startgg-link-title" className="startgg-link-card">
      <div className="startgg-link-heading">
        <h2 id="startgg-link-title">Cuenta de start.gg</h2>
        <span className={`startgg-link-status startgg-link-status-${connection.status}`}>
          {isLoading
            ? "Consultando…"
            : connection.status === "verified"
              ? "Verificada"
              : connection.status === "pending"
                ? "Pendiente"
                : "Sin vincular"}
        </span>
      </div>

      {connection.status === "verified" && connection.slug ? (
        <p className="startgg-link-copy">
          Vinculada a{" "}
          <a href={`https://www.start.gg/${connection.slug}`} rel="noreferrer" target="_blank">
            {connection.gamertag ?? connection.slug}
          </a>
        </p>
      ) : connection.status === "pending" ? (
        <p className="startgg-link-copy">
          Solicitud pendiente para {connection.slug ?? "tu perfil"}. El historial no se fusionará
          hasta que se apruebe.
        </p>
      ) : (
        <p className="startgg-link-copy">
          Vincula tu perfil para reclamar el historial de torneos importado como jugador fantasma.
        </p>
      )}

      {message ? (
        <div aria-live="polite" className="startgg-toast" role="status">
          <span aria-hidden="true" className="startgg-toast-icon">
            ✓
          </span>
          <p>{message}</p>
          <button aria-label="Cerrar notificación" onClick={() => setMessage(null)} type="button">
            ×
          </button>
        </div>
      ) : null}
      {errorMessage ? (
        <p className="admin-feedback admin-feedback-error" role="alert">
          {errorMessage}
        </p>
      ) : null}

      {isLoading ? null : connection.status === "verified" ? (
        <div className="startgg-link-actions">
          {confirmUnlink ? (
            <div
              className="startgg-unlink-confirm"
              role="group"
              aria-label="Confirmar desvinculación"
            >
              <span>El historial competitivo se conservará.</span>
              <button
                className="button button-danger"
                disabled={isSubmitting}
                onClick={() => void handleUnlink()}
                type="button"
              >
                Sí, desvincular
              </button>
              <button
                className="button button-secondary"
                disabled={isSubmitting}
                onClick={() => setConfirmUnlink(false)}
                type="button"
              >
                Cancelar
              </button>
            </div>
          ) : (
            <button
              className="button button-secondary"
              disabled={isSubmitting}
              onClick={() => setConfirmUnlink(true)}
              type="button"
            >
              Desvincular cuenta
            </button>
          )}
        </div>
      ) : connection.status === "pending" ? (
        <button
          className="button button-secondary"
          disabled={isSubmitting}
          onClick={() => void handleUnlink()}
          type="button"
        >
          Cancelar solicitud
        </button>
      ) : (
        <div className="startgg-link-methods">
          <button
            className="button button-primary"
            disabled={isSubmitting}
            onClick={() => void handleOAuthConnect()}
            type="button"
          >
            {isSubmitting ? "Conectando…" : "Vincular con start.gg"}
          </button>
          <details className="startgg-manual-details">
            <summary>Solicitar vinculación manual</summary>
            <form
              className="startgg-manual-form"
              onSubmit={(event) => void handleManualRequest(event)}
            >
              <label className="form-field" htmlFor="startgg-user-slug">
                URL o slug del perfil
                <input
                  id="startgg-user-slug"
                  onChange={(event) => setManualSlug(event.target.value)}
                  placeholder="user/tu-slug"
                  required
                  value={manualSlug}
                />
              </label>
              <button className="button button-secondary" disabled={isSubmitting} type="submit">
                Enviar solicitud
              </button>
            </form>
          </details>
        </div>
      )}
    </section>
  );
}
