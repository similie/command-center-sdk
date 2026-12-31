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

const PATH = "/api/apps/v1";
/** While Hyphen starts again, or something between here and there does. */
const FOR_A_MOMENT = [502, 503, 504];
/** Hyphen never asks for more than a minute. */
const MOST_SECONDS = 120;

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

  /** `path` is made of names that can have any character. */
  async get<T>(path: string[], query: Query = {}): Promise<T> {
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
    for (let tries = 0; ; tries++) {
      const { answer, error, after } = await this.#ask<T>(url);
      if (!error) return answer as T;
      if (after === undefined || tries >= this.#retries) throw error;
      // A little different each time, so that many programs don't come back in one moment.
      await wait(after ?? 500 * 2 ** Math.min(tries, 5) * (0.75 + Math.random() / 2));
    }
  }

  /** `after` is in milliseconds, null when Hyphen didn't say, and undefined when it is no use to ask again. */
  async #ask<T>(url: URL): Promise<{ answer?: T; error?: HyphenError; after?: number | null }> {
    const where = this.#base.host;
    let response: Response;
    let text: string;
    try {
      response = await fetch(url, {
        headers: {
          accept: "application/json",
          authorization: `Bearer ${this.#key}`,
          "user-agent": `command-center-sdk/${VERSION}`,
        },
        // It would take the key to another address.
        redirect: "manual",
        signal: AbortSignal.timeout(this.#timeout),
      });
      text = await response.text();
    } catch (cause) {
      const { name, cause: inner } = cause as Error & { cause?: { code?: string } };
      const message =
        name === "TimeoutError"
          ? `Hyphen at ${where} didn't answer within ${this.#timeout / 1000} seconds`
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
    if (FOR_A_MOMENT.includes(status)) {
      return { error: new HyphenError(`Hyphen at ${where} isn't there right now (${status})`, { status }), after: null };
    }
    const said = typeof body?.message === "string" ? body.message : undefined;
    // Its own answers say what is missing. This one comes from a version without apps, or from something else.
    if (response.ok || (status === 404 && (!said || said === "Not Found"))) {
      return { error: new HyphenError(`There is no Command Center with apps at ${where}. They came with version 2.3.0`, { status }) };
    }
    return { error: new HyphenError(said ?? `Hyphen at ${where} answered with ${status}`, { status }) };
  }
}
