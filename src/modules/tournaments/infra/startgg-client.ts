import { z } from "zod";

const GRAPHQL_ENDPOINT = "https://api.start.gg/gql/alpha";
const RATE_LIMIT = 80;
const RATE_WINDOW_MS = 60_000;
const MAX_RETRIES = 3;

const graphqlResponseSchema = z.object({
  data: z.unknown().optional(),
  errors: z.array(z.object({ message: z.string() })).optional(),
});

export interface StartggClientOptions {
  readonly token: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly sleep?: (milliseconds: number) => Promise<void>;
}

export function getRateLimitWait(
  requestTimes: readonly number[],
  now: number,
  limit = RATE_LIMIT,
  windowMs = RATE_WINDOW_MS,
): number {
  const activeRequests = requestTimes.filter((time) => now - time < windowMs);
  if (activeRequests.length < limit) return 0;
  const oldest = Math.min(...activeRequests);
  return Math.max(0, oldest + windowMs - now);
}

function parseRetryAfter(value: string | null, now: number): number {
  if (value === null) return 1_000;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? 1_000 : Math.max(0, date - now);
}

export class StartggClient {
  private readonly token: string;
  private readonly fetchImplementation: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private requestTimes: number[] = [];

  public constructor(options: StartggClientOptions) {
    this.token = options.token;
    this.fetchImplementation = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.sleep =
      options.sleep ??
      ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  public async query<T>(
    query: string,
    responseSchema: z.ZodType<T>,
    variables: Record<string, unknown> = {},
  ): Promise<T> {
    let retries = 0;
    while (true) {
      const currentTime = this.now();
      this.requestTimes = this.requestTimes.filter((time) => currentTime - time < RATE_WINDOW_MS);
      const waitMs = getRateLimitWait(this.requestTimes, currentTime);
      if (waitMs > 0) {
        await this.sleep(waitMs);
        continue;
      }

      this.requestTimes.push(this.now());
      const response = await this.fetchImplementation(GRAPHQL_ENDPOINT, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ query, variables }),
      });

      if (response.status === 429 && retries < MAX_RETRIES) {
        retries += 1;
        await this.sleep(parseRetryAfter(response.headers.get("retry-after"), this.now()));
        continue;
      }
      if (!response.ok) throw new Error(`start.gg respondió con HTTP ${response.status}.`);

      const parsed = graphqlResponseSchema.safeParse(await response.json());
      if (!parsed.success)
        throw new Error("La respuesta de start.gg no tiene el formato esperado.");
      if (parsed.data.errors?.length) {
        throw new Error(
          `Error GraphQL de start.gg: ${parsed.data.errors.map(({ message }) => message).join("; ")}`,
        );
      }
      if (parsed.data.data === undefined)
        throw new Error("start.gg devolvió una respuesta sin datos.");
      return responseSchema.parse(parsed.data.data);
    }
  }
}

let sharedToken: string | undefined;
let sharedClient: StartggClient | undefined;

export function getStartggClient(token: string): StartggClient {
  if (sharedClient === undefined || sharedToken !== token) {
    sharedToken = token;
    sharedClient = new StartggClient({ token });
  }
  return sharedClient;
}
