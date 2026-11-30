import { z } from "zod";

const envSchema = z
  .object({
    DATABASE_URL: z.string().url().optional(),
    BETTER_AUTH_SECRET: z.string().min(32).optional(),
    BETTER_AUTH_URL: z.string().url().optional(),
    STARTGG_API_TOKEN: z.string().optional(),
    STARTGG_CLIENT_ID: z.string().min(1).optional(),
    STARTGG_CLIENT_SECRET: z.string().min(1).optional(),
    STARTGG_OAUTH_CLIENTID: z.string().min(1).optional(),
    STARTGG_OAUTH_CLIENTSECRET: z.string().min(1).optional(),
    STARTGG_REDIRECT_URI: z.string().url().optional(),
    RESEND_API_KEY: z.string().min(1).optional(),
    EMAIL_FROM: z.string().min(1).optional(),
  })
  .superRefine((values, context) => {
    const clientId = values.STARTGG_CLIENT_ID ?? values.STARTGG_OAUTH_CLIENTID;
    const clientSecret = values.STARTGG_CLIENT_SECRET ?? values.STARTGG_OAUTH_CLIENTSECRET;
    if (
      values.STARTGG_CLIENT_ID &&
      values.STARTGG_OAUTH_CLIENTID &&
      values.STARTGG_CLIENT_ID !== values.STARTGG_OAUTH_CLIENTID
    ) {
      context.addIssue({
        code: "custom",
        message: "Las variables de client ID de start.gg no coinciden.",
      });
    }
    if (
      values.STARTGG_CLIENT_SECRET &&
      values.STARTGG_OAUTH_CLIENTSECRET &&
      values.STARTGG_CLIENT_SECRET !== values.STARTGG_OAUTH_CLIENTSECRET
    ) {
      context.addIssue({
        code: "custom",
        message: "Las variables de client secret de start.gg no coinciden.",
      });
    }
    const oauthValues = [clientId, clientSecret, values.STARTGG_REDIRECT_URI];
    if (oauthValues.some(Boolean) && !oauthValues.every(Boolean)) {
      context.addIssue({
        code: "custom",
        message:
          "Configura juntos STARTGG_CLIENT_ID, STARTGG_CLIENT_SECRET y STARTGG_REDIRECT_URI.",
      });
    }
  })
  .transform((values) => ({
    ...values,
    STARTGG_CLIENT_ID: values.STARTGG_CLIENT_ID ?? values.STARTGG_OAUTH_CLIENTID,
    STARTGG_CLIENT_SECRET: values.STARTGG_CLIENT_SECRET ?? values.STARTGG_OAUTH_CLIENTSECRET,
  }));

export const env = envSchema.parse(process.env);
