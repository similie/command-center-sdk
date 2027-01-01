import { setTimeout as wait } from "node:timers/promises";
import { HyphenError } from "./error.ts";
import { VERSION } from "./version.ts";

export type Settings = {
  /** Where Command Center is, such as "https://hyphen.example.org". */
  url: string | undefined;
  /** The key of this app, from Command Center under Apps. Keep it out of your code. */
  key: string | undefined;
  /** How long one question may take, in milliseconds. Usually 30 seconds. */
  timeout?: number;
  /** How often it tries again when Hyphen can't be reached for a moment. Usually 4 times. */
  retries?: number;
};
export type Query = Record<string, string | number | boolean | Date | undefined>;
type How = {
  query?: Query;
  body?: object;
  /** How much longer than usual the answer may take, in milliseconds. */
  longer?: number;
  retries?: number;
  /** @internal So that the types need neither Node.js nor a browser. */
  signal?: AbortSignal;
};
export type Outcome<T> =
  | { answer: T; error?: undefined; refused?: undefined; again?: undefined }
  | {
      answer?: undefined;
      error: HyphenError;
      /** Hyphen itself said no, and it will say the same the next time. */
      refused: boolean;
      /** It can be over in a while, such as when an admin lets a paused app in again. */
      again: boolean;
    };

const PATH = "/api/apps/v1";
/** While Hyphen starts again, or something between here and there does. */
const FOR_A_MOMENT = [502, 503, 504];
/** Hyphen never asks for more than a minute. */
const MOST_SECONDS = 120;
/** A wrong question, a key that ended, something that isn't there, too many of something, or taken over. */
const REFUSED = [400, 401, 404, 409, 410];

const baseOf = (url: unknown): URL => {
  if (!url || typeof url !== "string") throw new HyphenError('"url" is missing. It is the address of Command Center');
  const base = URL.canParse(url) ? new URL(url) : undefined;
  if (!base || !["http:", "https:"].includes(base.protocol)) {
    throw new HyphenError('"url" is an address such as https://hyphen.example.org');
  }
  if (base.username || base.password) throw new HyphenError('"url" is only the address, without a name or a password');
  base.pathname = base.pathname.replace(/\/+$/, "") + PATH;
  base.search = base.hash = "";
  return base;
};
/** What fetch says about a bad header has the key in it, so it never gets that far. */
const keyOf = (key: unknown): string => {
  const clean = typeof key === "string" ? key.trim() : "";
  if (!clean) throw new HyphenError('"key" is missing. An admin makes one in Command Center, under Apps');
  if (!/^[\x21-\x7e]+$/.test(clean)) throw new HyphenError('"key" has a character in it that no key has');
  return clean;
};
const numberOf = (name: string, value: unknown, usual: number, least: number): number => {
  if (value === undefined) return usual;
  if (typeof value === "number" && Number.isInteger(value) && value >= least && value < 2 ** 31) return value;
  throw new HyphenError(`"${name}" is a whole number from ${least}`);
};

/** Asks Hyphen, and asks again when it was only away for a moment. */
export class Http {
  readonly #base: URL;
  readonly #key: string;
  readonly #timeout: number;
  readonly #retries: number;

  constructor({ url, key, timeout, retries }: Settings) {
    if ("document" in globalThis) {
      throw new HyphenError("This is for programs on a server. Everybody who opens a web page could read the key");
    }
    this.#base = baseOf(url);
    this.#key = keyOf(key);
    this.#timeout = numberOf("timeout", timeout, 30_000, 1);
    this.#retries = numberOf("retries", retries, 4, 0);
  }

  get<T>(path: string[], query?: Query): Promise<T> {
    return this.#must("GET", path, query && { query });
  }
  delete<T>(path: string[]): Promise<T> {
    return this.#must("DELETE", path);
  }
  async #must<T>(method: string, path: string[], how?: How): Promise<T> {
    const { answer, error } = await this.attempt<T>(method, path, how);
    if (error) throw error;
    return answer as T;
  }

  /** `path` is made of names that can have any character. */
  async attempt<T>(method: string, path: string[], how: How = {}): Promise<Outcome<T>> {
    const { query = {}, body, longer = 0, retries = this.#retries, signal } = how;
    // An address drops these, and then it would be another question.
    const odd = path.find((part) => typeof part !== "string" || /^\.{0,2}$/.test(part));
    if (odd !== undefined) throw new HyphenError(`Nothing is called "${odd}"`);
    const url = new URL(this.#base);
    url.pathname += path.map((part) => `/${encodeURIComponent(part)}`).join("");
    for (const [name, value] of Object.entries(query)) {
      if (value === undefined) continue;
      if (value instanceof Date && Number.isNaN(+value)) throw new HyphenError(`"${name}" isn't a date`);
      url.searchParams.set(name, value instanceof Date ? value.toISOString() : String(value));
    }
    const init: RequestInit = { method, ...(body && { body: JSON.stringify(body) }) };
    for (let tries = 0; ; tries++) {
      const { answer, error, refused = false, after } = await this.#ask<T>(url, init, this.#timeout + longer, signal);
      if (!error) return { answer: answer as T };
      const { status = 0 } = error;
      const again = after !== undefined || status >= 500 || status === 403;
      if (after === undefined || tries >= retries || signal?.aborted) return { error, refused, again };
      // A little different each time, so that many programs don't come back in one moment.
      const pause = after ?? 500 * 2 ** Math.min(tries, 5) * (0.75 + Math.random() / 2);
      await wait(pause, undefined, signal && { signal }).catch(() => {});
      if (signal?.aborted) return { error, refused, again };
    }
  }

  /** `after` is in milliseconds, null when Hyphen didn't say, and undefined when it is no use to ask again. */
  async #ask<T>(
    url: URL,
    init: RequestInit,
    timeout: number,
    signal?: AbortSignal,
  ): Promise<{ answer?: T; error?: HyphenError; refused?: boolean; after?: number | null }> {
    const where = this.#base.host;
    let response: Response;
    let text: string;
    try {
      const late = AbortSignal.timeout(timeout);
      response = await fetch(url, {
        ...init,
        headers: {
          accept: "application/json",
          ...(init.body && { "content-type": "application/json" }),
          authorization: `Bearer ${this.#key}`,
          "user-agent": `command-center-sdk/${VERSION}`,
        },
        // It would take the key to another address.
        redirect: "manual",
        signal: signal ? AbortSignal.any([late, signal]) : late,
      });
      text = await response.text();
    } catch (cause) {
      const { name, cause: inner } = cause as Error & { cause?: { code?: string } };
      const message =
        name === "TimeoutError"
          ? `Hyphen at ${where} didn't answer within ${timeout / 1000} seconds`
          : `Hyphen at ${where} can't be reached${inner?.code ? ` (${inner.code})` : ""}`;
      return { error: new HyphenError(message, { cause }), after: null };
    }

    const { status, headers } = response;
    if (status >= 300 && status < 400) {
      const to = URL.parse(headers.get("location") ?? "", url.href)?.origin;
      return { error: new HyphenError(`${where} sends on to ${to ?? "another address"}. Use that as "url"`, { status }) };
    }
    let body: any;
    try {
      body = JSON.parse(text);
    } catch {}
    if (response.ok && body !== undefined) return { answer: body };

    if (status === 429) {
      const seconds = Number(headers.get("retry-after") ?? NaN);
      const error = new HyphenError(body?.message ?? "Hyphen got too many questions", { status });
      return { error, after: seconds > MOST_SECONDS ? undefined : seconds >= 0 ? seconds * 1000 : null };
    }
    const said = typeof body?.message === "string" ? body.message : undefined;
    if (FOR_A_MOMENT.includes(status)) {
      return { error: new HyphenError(said ?? `Hyphen at ${where} isn't there right now (${status})`, { status }), after: null };
    }
    // Its own answers say what is missing. This one comes from a version without apps, or from something else.
    if (response.ok || (status === 404 && (!said || said === "Not Found"))) {
      return { error: new HyphenError(`There is no Command Center with apps at ${where}. They came with version 2.3.0`, { status }) };
    }
    const error = new HyphenError(said ?? `Hyphen at ${where} answered with ${status}`, { status });
    return { error, refused: !!said && REFUSED.includes(status) };
  }
}
