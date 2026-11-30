"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";

const previewSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  startAt: z.number().nullable(),
  city: z.string().nullable(),
  isOnline: z.boolean(),
  state: z.number(),
  numAttendees: z.number().nullable(),
  events: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      videogameId: z.string().nullable(),
      numEntrants: z.number().nullable(),
    }),
  ),
  ignoredEvents: z.number(),
  url: z.string().url(),
});

const historySchema = z.object({
  history: z.array(
    z.object({
      id: z.string().uuid(),
      action: z.string(),
      status: z.string(),
      slug: z.string().nullable(),
      eventCount: z.number().nullable(),
      createdAt: z.string(),
      userName: z.string(),
    }),
  ),
});

const startSchema = z.object({
  importId: z.string().uuid(),
  eventCount: z.number(),
  status: z.string(),
});

const eventsResultSchema = z.object({
  events: z.array(
    z.object({
      eventId: z.string(),
      name: z.string(),
      numEntrants: z.number().nullable(),
    }),
  ),
});

const pageResultSchema = z.object({
  totalPages: z.number(),
  hasMore: z.boolean(),
  rowsImported: z.number(),
  importCompleted: z.boolean().optional(),
  warnings: z.array(z.string()),
});
const completionSchema = z.object({ status: z.literal("completed") });

const progressSchema = z.object({
  progress: z.object({
    id: z.string().uuid(),
    status: z.string(),
    slug: z.string(),
    eventsImported: z.number().nullable(),
    events: z.array(
      z.object({
        eventId: z.string(),
        name: z.string(),
        numEntrants: z.number().nullable(),
        standings: z.object({
          completedPages: z.array(z.number()),
          totalPages: z.number().nullable(),
        }),
        sets: z.object({ completedPages: z.array(z.number()), totalPages: z.number().nullable() }),
      }),
    ),
  }),
});

type TournamentPreview = z.infer<typeof previewSchema>;
type ImportHistoryItem = z.infer<typeof historySchema>["history"][number];
type TournamentEvent = z.infer<typeof eventsResultSchema>["events"][number];
type EventProgress = z.infer<typeof progressSchema>["progress"]["events"][number];
type ImportStep = "standings" | "sets";
const MAX_PAGE_TOTAL_RESETS_PER_STEP = 3;

interface RunProgress {
  readonly message: string;
  readonly completed: number;
  readonly total: number;
}

async function postJson<T>(url: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload: unknown = await response.json();
  if (!response.ok) {
    const message = z.object({ message: z.string().optional() }).safeParse(payload);
    throw new Error(
      message.success
        ? (message.data.message ?? `Error HTTP ${response.status}`)
        : `Error HTTP ${response.status}`,
    );
  }
  return schema.parse(payload);
}

async function getJson<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  const payload: unknown = await response.json();
  if (!response.ok) {
    const message = z.object({ message: z.string().optional() }).safeParse(payload);
    throw new Error(
      message.success
        ? (message.data.message ?? `Error HTTP ${response.status}`)
        : `Error HTTP ${response.status}`,
    );
  }
  return schema.parse(payload);
}

function formatStartDate(timestamp: number | null): string {
  if (timestamp === null) return "Fecha por confirmar";
  return new Intl.DateTimeFormat("es-ES", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Europe/Madrid",
  }).format(new Date(timestamp * 1_000));
}

function formatAction(action: string): string {
  if (action === "preview") return "Previsualización";
  if (action === "reimport") return "Reimportación";
  return "Importación";
}

function formatStatus(status: string): string {
  if (status === "in_progress") return "En curso";
  if (status === "completed" || status === "success") return "Completada";
  if (status === "failed") return "Fallida";
  if (status === "superseded") return "Sustituida";
  if (status === "not_found") return "No encontrada";
  return status;
}

export function ImportPanel(): React.JSX.Element {
  const [tournamentInput, setTournamentInput] = useState("");
  const [preview, setPreview] = useState<TournamentPreview | null>(null);
  const [history, setHistory] = useState<readonly ImportHistoryItem[]>([]);
  const [importId, setImportId] = useState<string | null>(null);
  const [runProgress, setRunProgress] = useState<RunProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const isReimport =
    preview !== null &&
    history.some(
      (item) =>
        item.slug === preview.slug &&
        (item.action === "import" || item.action === "reimport") &&
        item.status === "completed",
    );

  const refreshHistory = useCallback(async (): Promise<void> => {
    setHistoryError(null);
    try {
      const response = await getJson("/api/admin/import", historySchema);
      setHistory(response.history);
    } catch (error: unknown) {
      setHistoryError(error instanceof Error ? error.message : "No se pudo cargar el historial.");
    }
  }, []);

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  async function handlePreview(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await requestPreview(tournamentInput);
  }

  async function requestPreview(value: string): Promise<void> {
    setErrorMessage(null);
    setPreview(null);
    setIsPreviewing(true);
    try {
      const response = await postJson(
        "/api/admin/import/preview",
        z.object({ preview: previewSchema }),
        {
          tournament: value,
        },
      );
      setPreview(response.preview);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error ? error.message : "No se pudo previsualizar el torneo.",
      );
    } finally {
      setIsPreviewing(false);
    }
  }

  async function prepareReimport(slug: string): Promise<void> {
    setTournamentInput(slug);
    await requestPreview(slug);
  }

  async function loadEvents(id: string): Promise<readonly TournamentEvent[]> {
    const result = await postJson(`/api/admin/import/${id}/events`, eventsResultSchema);
    return result.events;
  }

  async function runPages(
    id: string,
    events: readonly TournamentEvent[],
    storedProgress: readonly EventProgress[],
    completed: number,
    total: number,
  ): Promise<void> {
    let completedRequests = completed;
    let expectedRequests = total;
    const warnings = new Set<string>();

    for (const event of events) {
      const prior = storedProgress.find((item) => item.eventId === event.eventId);
      for (const step of ["standings", "sets"] as const satisfies readonly ImportStep[]) {
        const priorStep = prior?.[step];
        let totalPages = priorStep?.totalPages ?? null;
        const donePages = new Set(priorStep?.completedPages ?? []);
        let pageTotalResets = 0;
        if (totalPages !== null) {
          expectedRequests += Math.max(0, totalPages - 1);
        }

        let page = 1;
        while (true) {
          if (donePages.has(page)) {
            page += 1;
            if (totalPages !== null && page > totalPages) break;
            continue;
          }

          setRunProgress({
            message: `${step === "standings" ? "Clasificaciones" : "Sets"}: ${event.name}, página ${page}${totalPages === null ? "" : ` de ${totalPages}`}`,
            completed: completedRequests,
            total: expectedRequests,
          });
          let result: z.infer<typeof pageResultSchema>;
          try {
            result = await postJson(`/api/admin/import/${id}/${step}`, pageResultSchema, {
              eventId: event.eventId,
              page,
            });
          } catch (error: unknown) {
            if (
              error instanceof Error &&
              error.message.includes("El número de página excede las páginas disponibles.")
            ) {
              pageTotalResets += 1;
              if (pageTotalResets > MAX_PAGE_TOTAL_RESETS_PER_STEP) {
                throw new Error(
                  `El total de páginas de ${event.name} sigue cambiando; se detuvo la importación automática. Puedes reanudarla manualmente.`,
                );
              }
              completedRequests = Math.max(1, completedRequests - donePages.size);
              if (totalPages !== null) {
                expectedRequests -= Math.max(0, totalPages - 1);
              }
              donePages.clear();
              totalPages = null;
              page = 1;
              continue;
            }
            throw error;
          }
          for (const warning of result.warnings) warnings.add(warning);
          if (totalPages === null) {
            completedRequests += 1;
            totalPages = result.totalPages;
            expectedRequests += Math.max(0, totalPages - 1);
            donePages.add(page);
          } else if (result.totalPages !== totalPages) {
            pageTotalResets += 1;
            if (pageTotalResets > MAX_PAGE_TOTAL_RESETS_PER_STEP) {
              throw new Error(
                `El total de páginas de ${event.name} sigue cambiando; se detuvo la importación automática. Puedes reanudarla manualmente.`,
              );
            }
            completedRequests = Math.max(1, completedRequests - donePages.size + 1);
            expectedRequests -= Math.max(0, totalPages - 1);
            totalPages = result.totalPages;
            expectedRequests += Math.max(0, totalPages - 1);
            donePages.clear();
            donePages.add(page);
            page = 1;
            continue;
          } else {
            completedRequests += 1;
            donePages.add(page);
          }
          setRunProgress({
            message: `${step === "standings" ? "Clasificaciones" : "Sets"}: ${event.name}, página ${page} de ${totalPages}`,
            completed: completedRequests,
            total: expectedRequests,
          });
          if (!result.hasMore) break;
          page += 1;
        }
      }
    }

    await postJson(`/api/admin/import/${id}`, completionSchema);

    if (warnings.size > 0) setErrorMessage([...warnings].join(" "));
    setRunProgress({
      message: "Importación completada.",
      completed: expectedRequests,
      total: expectedRequests,
    });
    setImportId(id);
    await refreshHistory();
  }

  async function handleStartImport(): Promise<void> {
    if (!preview) return;
    setErrorMessage(null);
    setIsRunning(true);
    setImportId(null);
    setRunProgress({ message: "Iniciando importación…", completed: 0, total: 1 });
    try {
      const started = await postJson("/api/admin/import", startSchema, {
        tournament: preview.slug,
      });
      setImportId(started.importId);
      setRunProgress({
        message: "Guardando eventos…",
        completed: 0,
        total: 1 + started.eventCount * 2,
      });
      const events = await loadEvents(started.importId);
      setRunProgress({ message: "Procesando lotes…", completed: 1, total: 1 + events.length * 2 });
      await runPages(started.importId, events, [], 1, 1 + events.length * 2);
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : "La importación se interrumpió.");
      await refreshHistory();
    } finally {
      setIsRunning(false);
    }
  }

  async function handleResume(id: string): Promise<void> {
    setErrorMessage(null);
    setIsRunning(true);
    setImportId(id);
    try {
      const response = await getJson(`/api/admin/import/${id}`, progressSchema);
      const stored = response.progress;
      if (stored.status !== "in_progress") {
        throw new Error("Esta importación ya no está en curso y no se puede reanudar.");
      }
      const events: readonly TournamentEvent[] =
        stored.eventsImported === null
          ? await loadEvents(id)
          : stored.events.map(({ eventId, name, numEntrants }) => ({
              eventId,
              name,
              numEntrants,
            }));
      const completed =
        1 +
        stored.events.reduce(
          (count, event) =>
            count + event.standings.completedPages.length + event.sets.completedPages.length,
          0,
        );
      const total = 1 + events.length * 2;
      setRunProgress({ message: "Reanudando lotes pendientes…", completed, total });
      await runPages(id, events, stored.events, completed, total);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error ? error.message : "No se pudo reanudar la importación.",
      );
      await refreshHistory();
    } finally {
      setIsRunning(false);
    }
  }

  return (
    <div className="admin-import-layout">
      <section aria-labelledby="import-form-title" className="admin-panel-card">
        <div className="admin-panel-heading">
          <div>
            <span className="section-kicker">Torneo de start.gg</span>
            <h2 id="import-form-title">Previsualizar e importar</h2>
          </div>
          <span aria-hidden="true" className="admin-step-badge">
            01
          </span>
        </div>

        <form className="admin-import-form" onSubmit={(event) => void handlePreview(event)}>
          <label className="form-field" htmlFor="tournament-input">
            URL o slug del torneo
            <input
              autoComplete="url"
              id="tournament-input"
              name="tournament"
              onChange={(event) => setTournamentInput(event.target.value)}
              placeholder="https://www.start.gg/tournament/…"
              required
              value={tournamentInput}
            />
            <span className="field-hint">
              Solo se importarán eventos de Super Smash Bros. Ultimate.
            </span>
          </label>
          <button
            className="button button-secondary"
            disabled={isPreviewing || isRunning}
            type="submit"
          >
            {isPreviewing ? "Consultando start.gg…" : "Previsualizar"}
          </button>
        </form>

        {errorMessage ? (
          <p className="admin-feedback admin-feedback-error" role="alert">
            {errorMessage}
          </p>
        ) : null}

        {preview ? (
          <section
            aria-labelledby="preview-title"
            className="tournament-preview"
            aria-live="polite"
          >
            <div className="preview-title-row">
              <div>
                <span className="section-kicker">Vista previa</span>
                <h3 id="preview-title">{preview.name}</h3>
              </div>
              <a
                className="preview-external-link"
                href={preview.url}
                rel="noreferrer"
                target="_blank"
              >
                Ver en start.gg <span aria-hidden="true">↗</span>
              </a>
            </div>
            <dl className="preview-facts">
              <div>
                <dt>Fecha</dt>
                <dd>{formatStartDate(preview.startAt)}</dd>
              </div>
              <div>
                <dt>Ubicación</dt>
                <dd>{preview.isOnline ? "Online" : (preview.city ?? "Por confirmar")}</dd>
              </div>
              <div>
                <dt>Participantes</dt>
                <dd>{preview.numAttendees ?? "Por confirmar"}</dd>
              </div>
              <div>
                <dt>Eventos Smash Ultimate</dt>
                <dd>{preview.events.length}</dd>
              </div>
            </dl>
            {preview.events.length > 0 ? (
              <ul className="preview-event-list">
                {preview.events.map((event) => (
                  <li key={event.id}>
                    <span>{event.name}</span>
                    <span>{event.numEntrants ?? "—"} participantes</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="admin-feedback">No hay eventos de Smash Ultimate en este torneo.</p>
            )}
            {preview.ignoredEvents > 0 ? (
              <p className="field-hint">
                Se ignorarán {preview.ignoredEvents} eventos de otros juegos o por equipos.
              </p>
            ) : null}
            <button
              className="button button-primary import-confirm-button"
              disabled={isRunning || preview.events.length === 0}
              onClick={() => void handleStartImport()}
              type="button"
            >
              {isRunning
                ? isReimport
                  ? "Actualizando…"
                  : "Importando…"
                : isReimport
                  ? "Confirmar actualización"
                  : "Confirmar e importar"}
            </button>
          </section>
        ) : null}

        {runProgress ? (
          <div aria-live="polite" className="import-progress-panel">
            <div className="import-progress-heading">
              <strong>{runProgress.message}</strong>
              <span>
                {runProgress.completed}/{runProgress.total}
              </span>
            </div>
            <progress
              aria-label="Progreso de importación"
              max={Math.max(runProgress.total, 1)}
              value={Math.min(runProgress.completed, runProgress.total)}
            />
            {importId ? <p className="field-hint">ID de importación: {importId}</p> : null}
          </div>
        ) : null}
      </section>

      <section aria-labelledby="history-title" className="admin-panel-card import-history-card">
        <div className="admin-panel-heading">
          <div>
            <span className="section-kicker">Trazabilidad</span>
            <h2 id="history-title">Historial reciente</h2>
          </div>
          <button
            className="button button-secondary button-compact"
            disabled={isRunning}
            onClick={() => void refreshHistory()}
            type="button"
          >
            Actualizar
          </button>
        </div>
        {historyError ? (
          <p className="admin-feedback admin-feedback-error" role="alert">
            {historyError}
          </p>
        ) : null}
        {history.length === 0 ? (
          <p className="admin-empty-state">Todavía no hay acciones de importación registradas.</p>
        ) : (
          <div className="import-history-table-wrap">
            <table className="import-history-table">
              <thead>
                <tr>
                  <th scope="col">Acción</th>
                  <th scope="col">Torneo</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Usuario</th>
                  <th scope="col">Fecha</th>
                  <th scope="col">Continuar</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => (
                  <tr key={item.id}>
                    <td>{formatAction(item.action)}</td>
                    <td className="history-slug">{item.slug ?? "—"}</td>
                    <td>
                      <span className={`import-status import-status-${item.status}`}>
                        {formatStatus(item.status)}
                      </span>
                    </td>
                    <td>{item.userName}</td>
                    <td>
                      {new Intl.DateTimeFormat("es-ES", {
                        dateStyle: "short",
                        timeStyle: "short",
                      }).format(new Date(item.createdAt))}
                    </td>
                    <td>
                      {(item.action === "import" || item.action === "reimport") &&
                      item.status === "in_progress" ? (
                        <button
                          className="history-resume-button"
                          disabled={isRunning}
                          onClick={() => void handleResume(item.id)}
                          type="button"
                        >
                          Reanudar
                        </button>
                      ) : (item.action === "import" || item.action === "reimport") &&
                        item.status === "completed" &&
                        item.slug ? (
                        <button
                          className="history-resume-button"
                          disabled={isRunning || isPreviewing}
                          onClick={() => void prepareReimport(item.slug ?? "")}
                          type="button"
                        >
                          Preparar actualización
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
