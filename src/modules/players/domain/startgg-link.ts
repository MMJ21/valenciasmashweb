import { z } from "zod";

const STARTGG_USER_HOSTS = new Set(["start.gg", "www.start.gg"]);

export const startggUserSlugSchema = z
  .string()
  .trim()
  .min(1, "Introduce el slug de tu perfil de start.gg.")
  .max(2048, "El slug es demasiado largo.")
  .transform((value, context) => {
    let slug = value;
    if (value.startsWith("https://") || value.startsWith("http://")) {
      let url: URL;
      try {
        url = new URL(value);
      } catch {
        context.addIssue({ code: "custom", message: "La URL de start.gg no es válida." });
        return z.NEVER;
      }
      if (!STARTGG_USER_HOSTS.has(url.hostname.toLowerCase())) {
        context.addIssue({ code: "custom", message: "La URL debe pertenecer a start.gg." });
        return z.NEVER;
      }
      const segments = url.pathname.split("/").filter(Boolean);
      if (segments[0] !== "user" || !segments[1]) {
        context.addIssue({ code: "custom", message: "La URL no apunta a un perfil de usuario." });
        return z.NEVER;
      }
      slug = `user/${segments[1]}`;
    } else {
      slug = value.replace(/^\/+|\/+$/g, "");
      if (!slug.startsWith("user/")) slug = `user/${slug}`;
    }

    if (!/^user\/[a-zA-Z0-9._-]+$/.test(slug)) {
      context.addIssue({
        code: "custom",
        message: "El slug del perfil tiene un formato no válido.",
      });
      return z.NEVER;
    }
    return slug;
  });

export type StartggUserSlug = z.infer<typeof startggUserSlugSchema>;

export interface StartggIdentity {
  readonly id: string;
  readonly slug: string;
  readonly player: {
    readonly id: string;
    readonly gamerTag: string | null;
  } | null;
}
