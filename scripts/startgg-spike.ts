import { createRequire } from "node:module";
import { z } from "zod";

const require = createRequire(import.meta.url);
const { loadEnvConfig } = require("@next/env") as typeof import("@next/env");
loadEnvConfig(process.cwd());

const [{ env }, { StartggClient }] = await Promise.all([
  import("../src/lib/config/env"),
  import("../src/modules/tournaments/infra/startgg-client"),
]);

const token = env.STARTGG_API_TOKEN;
if (!token)
  throw new Error("Configura STARTGG_API_TOKEN en .env.local antes de ejecutar el spike.");

const client = new StartggClient({ token });
const identitySchema = z.object({
  currentUser: z
    .object({
      id: z.union([z.string(), z.number()]),
      slug: z.string(),
      player: z
        .object({
          id: z.union([z.string(), z.number()]).nullable(),
          gamerTag: z.string().nullable(),
        })
        .nullable(),
    })
    .nullable(),
});

const result = await client.query(
  `
  query StartggIdentitySpike {
    currentUser {
      id
      slug
      player {
        id
        gamerTag
      }
    }
  }
`,
  identitySchema,
);

console.log(JSON.stringify(result, null, 2));
