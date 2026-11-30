"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";

const requestSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  username: z.string(),
  slug: z.string(),
  createdAt: z.string(),
});
const listSchema = z.object({ requests: z.array(requestSchema) });

type PendingRequest = z.infer<typeof requestSchema>;

export function StartggLinkReviewPanel(): React.JSX.Element {
  const [requests, setRequests] = useState<readonly PendingRequest[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busyLinkId, setBusyLinkId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refresh = useCallback(async (): Promise<void> => {
    setErrorMessage(null);
    try {
      const response = await fetch("/api/admin/startgg-links", { cache: "no-store" });
      const body: unknown = await response.json();
      if (!response.ok) {
        const parsed = z.object({ message: z.string().optional() }).safeParse(body);
        throw new Error(
          parsed.success
            ? (parsed.data.message ?? "No se pudo cargar la lista.")
            : "No se pudo cargar la lista.",
        );
      }
      setRequests(listSchema.parse(body).requests);
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : "No se pudo cargar la lista.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function review(linkId: string, decision: "approve" | "reject"): Promise<void> {
    setBusyLinkId(linkId);
    setMessage(null);
    setErrorMessage(null);
    try {
      const response = await fetch("/api/admin/startgg-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          linkId,
          decision,
          ...(decision === "approve"
            ? { reviewedSlug: requests.find((request) => request.id === linkId)?.slug }
            : {}),
        }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        const parsed = z.object({ message: z.string().optional() }).safeParse(body);
        throw new Error(
          parsed.success
            ? (parsed.data.message ?? "No se pudo revisar la solicitud.")
            : "No se pudo revisar la solicitud.",
        );
      }
      setMessage(decision === "approve" ? "Vinculación verificada." : "Solicitud rechazada.");
      await refresh();
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : "No se pudo revisar la solicitud.");
    } finally {
      setBusyLinkId(null);
    }
  }

  return (
    <section
      aria-labelledby="pending-startgg-title"
      className="admin-panel-card startgg-review-card"
    >
      <div className="admin-panel-heading">
        <div>
          <span className="section-kicker">Cola de revisión</span>
          <h2 id="pending-startgg-title">Solicitudes pendientes</h2>
        </div>
        <button
          className="button button-secondary button-compact"
          disabled={busyLinkId !== null}
          onClick={() => void refresh()}
          type="button"
        >
          Actualizar
        </button>
      </div>
      {message ? (
        <p className="admin-feedback form-message-success" role="status">
          {message}
        </p>
      ) : null}
      {errorMessage ? (
        <p className="admin-feedback admin-feedback-error" role="alert">
          {errorMessage}
        </p>
      ) : null}
      {isLoading ? (
        <p className="admin-empty-state">Cargando solicitudes…</p>
      ) : requests.length === 0 ? (
        <p className="admin-empty-state">No hay solicitudes pendientes.</p>
      ) : (
        <ul className="startgg-review-list">
          {requests.map((request) => (
            <li className="startgg-review-item" key={request.id}>
              <div className="startgg-review-identity">
                <strong>{request.username}</strong>
                <a href={`https://www.start.gg/${request.slug}`} rel="noreferrer" target="_blank">
                  {request.slug} <span aria-hidden="true">↗</span>
                </a>
                <time dateTime={request.createdAt}>
                  {new Intl.DateTimeFormat("es-ES", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(request.createdAt))}
                </time>
              </div>
              <div className="startgg-review-actions">
                <button
                  className="button button-primary"
                  disabled={busyLinkId !== null}
                  onClick={() => void review(request.id, "approve")}
                  type="button"
                >
                  {busyLinkId === request.id ? "Revisando…" : "Aprobar"}
                </button>
                <button
                  className="button button-secondary"
                  disabled={busyLinkId !== null}
                  onClick={() => void review(request.id, "reject")}
                  type="button"
                >
                  Rechazar
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
