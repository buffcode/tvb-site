import { BackendUnavailableError, type BackendDiagnostics } from '../backend.ts';

/** `fetch` taking a prepared request; injectable for tests and for the Worker runtime. */
export type FetchLike = (input: Request) => Promise<Response>;

export interface GitHubRepo {
  owner: string;
  repo: string;
}

export const GITHUB_API = 'https://api.github.com';

/** German, safe to show: GitHub could not be reached or refused our credentials. */
export const GITHUB_OUTAGE =
  'GitHub ist gerade nicht erreichbar. Bitte in einer Minute erneut versuchen.';

/** German, safe to show: GitHub's rate limit is used up for now. */
export const GITHUB_RATE_LIMITED =
  'GitHub hat gerade zu viele Anfragen erhalten. Bitte in einer Minute erneut versuchen.';

/** Headers every GitHub API request carries; `User-Agent` holds no personal data. */
export function githubHeaders(bearer: string): Headers {
  return new Headers({
    Authorization: `Bearer ${bearer}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'tvb-mcp',
  });
}

/** `fetch` of the runtime, called unbound so it also works in Workers. */
export const runtimeFetch: FetchLike = (request) => fetch(request);

/** `baseUrl` without a trailing slash. */
export const trimBase = (baseUrl: string): string => baseUrl.replace(/\/+$/, '');

type Endpoint = NonNullable<BackendDiagnostics['endpoint']>;

/** The response says the rate limit is used up: every 429, or a 403 with rate-limit headers. */
const rateLimited = (response: Response): boolean =>
  response.status === 429 ||
  (response.status === 403 &&
    (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')));

/** An outage with diagnostics; the message is the German one for its reason. */
export const outage = (diagnostics: BackendDiagnostics): BackendUnavailableError =>
  new BackendUnavailableError(
    diagnostics.reason === 'rate-limit' ? GITHUB_RATE_LIMITED : GITHUB_OUTAGE,
    diagnostics,
  );

/** The outage for a fetch that threw; keeps only the error's name, its message may quote the request. */
export const networkOutage = (error: unknown, endpoint: Endpoint): BackendUnavailableError =>
  outage({
    reason: 'network',
    endpoint,
    ...(error instanceof Error ? { errorName: error.name } : {}),
  });

/**
 * The outage for a failed response: rate limit, 401 (auth), 403 (forbidden), 5xx (server).
 * Returns undefined for any other status.
 */
export function outageFor(
  response: Response,
  endpoint: Endpoint,
): BackendUnavailableError | undefined {
  const { status } = response;
  if (rateLimited(response)) return outage({ reason: 'rate-limit', status, endpoint });
  if (status === 401) return outage({ reason: 'auth', status, endpoint });
  if (status === 403) return outage({ reason: 'forbidden', status, endpoint });
  if (status >= 500) return outage({ reason: 'server', status, endpoint });
  return undefined;
}

/** GitHub refused a write because of the repository's state (409 or 422). */
export class GitHubConflict extends Error {
  readonly status: 409 | 422;
  constructor(status: 409 | 422, message: string) {
    super(message);
    this.name = 'GitHubConflict';
    this.status = status;
  }
}

/** Text with every occurrence of `secret` blanked out. */
const redact = (text: string, secret: string): string =>
  secret ? text.split(secret).join('***') : text;

/** The `message` field of a GitHub error body, or an empty string. */
async function errorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === 'object' && 'message' in body && typeof body.message === 'string') {
      return body.message;
    }
  } catch {
    // Not JSON: no message.
  }
  return '';
}

/** The answer of a GraphQL request: `errors` set when GitHub refused (part of) it. */
export interface GraphQLResult<T> {
  data?: T | null;
  errors?: { type?: string; message?: string }[];
}

/** A minimal GitHub REST client for one repository; uses nothing but `fetch`. */
export class GitHubClient {
  readonly #repo: GitHubRepo;
  readonly #token: () => Promise<string>;
  readonly #fetch: FetchLike;
  readonly #baseUrl: string;
  #requests = 0;

  constructor(options: {
    repo: GitHubRepo;
    token: () => Promise<string>;
    fetch?: FetchLike;
    baseUrl?: string;
  }) {
    this.#repo = options.repo;
    this.#token = options.token;
    this.#fetch = options.fetch ?? runtimeFetch;
    this.#baseUrl = trimBase(options.baseUrl ?? GITHUB_API);
  }

  /** Number of requests sent (for the request budget tests). */
  get requests(): number {
    return this.#requests;
  }

  /** JSON request to `/repos/{owner}/{repo}{path}`; 404 → undefined; 409/422 → GitHubConflict; outage → BackendUnavailableError. */
  request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T | undefined> {
    return this.#send<T>(method, this.#repoUrl(path), body, false);
  }

  /**
   * Like `request`, but a 404 is an outage (reason `server`), never a success: a write that hits
   * nothing did not happen. An empty success (204) still answers undefined.
   */
  write<T>(
    method: 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T | undefined> {
    return this.#send<T>(method, this.#repoUrl(path), body, true);
  }

  /**
   * A GraphQL request (`POST /graphql`); answers `data` and `errors` as GitHub sends them (a
   * refused mutation is a 200 with `errors`). A 404 or an empty answer is an outage.
   */
  async graphql<T>(query: string, variables: Record<string, unknown>): Promise<GraphQLResult<T>> {
    const result = await this.#send<GraphQLResult<T>>(
      'POST',
      `${this.#baseUrl}/graphql`,
      { query, variables },
      true,
    );
    if (result === undefined) throw outage({ reason: 'server', endpoint: 'repo' });
    return result;
  }

  #repoUrl(path: string): string {
    const { owner, repo } = this.#repo;
    return `${this.#baseUrl}/repos/${owner}/${repo}${path}`;
  }

  async #send<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    body: unknown,
    notFoundFails: boolean,
  ): Promise<T | undefined> {
    const token = await this.#token();
    const headers = githubHeaders(token);
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    const init: RequestInit = { method, headers };
    if (body !== undefined) init.body = JSON.stringify(body);
    const request = new Request(url, init);

    this.#requests += 1;
    let response: Response;
    try {
      response = await this.#fetch(request);
    } catch (error) {
      // The cause is dropped on purpose: a runtime may quote the request, token included.
      throw networkOutage(error, 'repo');
    }

    const { status } = response;
    if (response.ok) {
      try {
        const text = await response.text();
        return text ? (JSON.parse(text) as T) : undefined;
      } catch {
        throw outage({ reason: 'server', status, endpoint: 'repo' });
      }
    }
    if (status === 404) {
      if (notFoundFails) throw outage({ reason: 'server', status, endpoint: 'repo' });
      return undefined;
    }
    const unavailable = outageFor(response, 'repo');
    if (unavailable) throw unavailable;
    if (status === 409 || status === 422) {
      const message = redact(await errorMessage(response), token);
      throw new GitHubConflict(status, message || `GitHub ${status}`);
    }
    // Neither the path (draft branches carry editor names) nor GitHub's message.
    throw new Error(`GitHub answered ${status} to ${method}`);
  }
}
