import { z } from "zod";

const STARTGG_HOSTS = new Set(["start.gg", "www.start.gg"]);

export const tournamentInputSchema = z.object({
  tournament: z
    .string()
    .trim()
    .min(1, "Introduce la URL o el slug del torneo.")
    .max(2048, "La URL o el slug del torneo es demasiado largo.")
    .transform((value, context) => {
      let candidate = value;

      if (value.startsWith("https://") || value.startsWith("http://")) {
        let url: URL;
        try {
          url = new URL(value);
        } catch {
          context.addIssue({ code: "custom", message: "La URL del torneo no es válida." });
          return z.NEVER;
        }
        if (!STARTGG_HOSTS.has(url.hostname.toLowerCase())) {
          context.addIssue({ code: "custom", message: "La URL debe pertenecer a start.gg." });
          return z.NEVER;
        }
        const segments = url.pathname.split("/").filter(Boolean);
        const tournamentIndex = segments.indexOf("tournament");
        const tournamentSlug = segments[tournamentIndex + 1];
        if (tournamentIndex < 0 || !tournamentSlug) {
          context.addIssue({
            code: "custom",
            message: "La URL no contiene un torneo de start.gg.",
          });
          return z.NEVER;
        }
        candidate = tournamentSlug;
      } else {
        const normalized = value.replace(/^\/+|\/+$/g, "");
        candidate = normalized.startsWith("tournament/")
          ? normalized.slice("tournament/".length)
          : normalized;
      }

      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(candidate)) {
        context.addIssue({
          code: "custom",
          message: "El slug del torneo tiene un formato no válido.",
        });
        return z.NEVER;
      }
      return `tournament/${candidate}`;
    }),
});

export type TournamentInput = z.infer<typeof tournamentInputSchema>;
