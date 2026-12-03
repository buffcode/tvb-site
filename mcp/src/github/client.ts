import { BackendUnavailableError } from '../backend.ts';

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

/** The response says the rate limit is used up (primary or secondary limit). */
const rateLimited = (response: Response): boolean =>
  (response.status === 403 || response.status === 429) &&
  (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after'));

/**
 * Maps a failed response to the error to throw: rate limit, 401/403/5xx → BackendUnavailableError.
 * Returns undefined for any other status.
 */
export function outageFor(response: Response): BackendUnavailableError | undefined {
  if (rateLimited(response)) return new BackendUnavailableError(GITHUB_RATE_LIMITED);
  if (response.status === 401 || response.status === 403 || response.status >= 500) {
    return new BackendUnavailableError(GITHUB_OUTAGE);
  }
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
  async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T | undefined> {
    const token = await this.#token();
    const headers = githubHeaders(token);
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    const { owner, repo } = this.#repo;
    const url = `${this.#baseUrl}/repos/${owner}/${repo}${path}`;
    const init: RequestInit = { method, headers };
    if (body !== undefined) init.body = JSON.stringify(body);
    const request = new Request(url, init);

    this.#requests += 1;
    let response: Response;
    try {
      response = await this.#fetch(request);
    } catch {
      // The cause is dropped on purpose: a runtime may quote the request, token included.
      throw new BackendUnavailableError(GITHUB_OUTAGE);
    }

    if (response.ok) {
      const text = await response.text();
      return text ? (JSON.parse(text) as T) : undefined;
    }
    if (response.status === 404) return undefined;
    const outage = outageFor(response);
    if (outage) throw outage;
    const message = redact(await errorMessage(response), token);
    if (response.status === 409 || response.status === 422) {
      throw new GitHubConflict(response.status, message || `GitHub ${response.status}`);
    }
    throw new Error(
      `GitHub answered ${response.status} to ${method} ${path}${message ? `: ${message}` : ''}`,
    );
  }
}
