import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { HyphenError } from "./error.ts";
import type { Http } from "./http.ts";
import type { EventData, EventKind, Gap, HyphenEvent } from "./types.ts";

/** What to hear of. Every one that is given has to fit. */
export type ListenFilter = {
  /** The name or the id of a site. */
  site?: string;
  /** The name or the id of a device profile. */
  profile?: string;
  /** The identity, the id or the name of a device. */
  device?: string;
  /** The name or the id of a highlight. Then only readings with a value of it come, and nothing of devices that can't measure it. */
  highlight?: string;
};
export type AboutError = {
  /** The one that your program didn't finish. It comes again after a while. */
  event?: HyphenEvent;
  /** True when it doesn't try again: somebody has to change something first. */
  stopped: boolean;
};
export type Handlers = {
  [Kind in EventKind]: (data: EventData[Kind], event: HyphenEvent<Kind>) => unknown;
} & {
  /** It was away for more than 30 days, so events are gone. Readings of that time can still be read. */
  gap: (gap: Gap) => unknown;
  error: (error: unknown, about: AboutError) => unknown;
};
type Handler = (...given: any[]) => unknown;
type News = { events: HyphenEvent[]; place: string; gap: Gap | null };

const KINDS: EventKind[] = ["reading", "heartbeat", "online", "offline", "problem", "answer"];
/** Hyphen answers earlier when something happens. */
const WAIT = 25;
const AT_ONCE = 100;
/** When a program takes long, Hyphen still hears now and then how far it is. */
const SAY_EVERY = 10_000;
const LONGEST_PAUSE = 60_000;

/** From `hyphen.listen(…)`. It starts with the first `on`, and keeps the program running until `stop`. */
export class Listener {
  readonly name: string;
  readonly #http: Http;
  readonly #filter: ListenFilter;
  readonly #handlers = new Map<string, Handler[]>();
  readonly #stop = new AbortController();
  /** So that Hyphen notices when two programs use the same name. */
  readonly #by = randomUUID();
  #running: Promise<void> | undefined;
  /** The last one that is finished. */
  #done: string | undefined;
  #said = 0;

  constructor(name: string, filter: ListenFilter, http: Http) {
    this.name = name;
    this.#filter = { ...filter };
    this.#http = http;
  }

  /**
   * What to do when this happens. Events come one after another, and the next
   * one waits until yours returns. When it fails, the same event comes again.
   */
  on<What extends keyof Handlers>(what: What, handler: Handlers[What]): this {
    const isEvent = KINDS.includes(what as EventKind);
    if (!isEvent && what !== "gap" && what !== "error") {
      throw new HyphenError(`Nothing is called "${what}". There is ${KINDS.join(", ")}, gap and error`);
    }
    if (typeof handler !== "function") throw new HyphenError(`What should happen on "${what}"? Give a function`);
    if (this.#stop.signal.aborted) throw new HyphenError("This listener is stopped. Start another one");
    this.#handlers.set(what, [...(this.#handlers.get(what) ?? []), handler]);
    // Not before the others behind this one are there too.
    if (isEvent) this.#running ??= Promise.resolve().then(() => this.#run());
    return this;
  }

  /** Lets your program finish the event that it is at, tells Hyphen, and ends. */
  async stop(): Promise<void> {
    this.#stop.abort();
    // Somebody heard of an error already.
    await this.#running?.catch(() => {});
  }

  get #stopped() {
    return this.#stop.signal.aborted;
  }

  async #run(): Promise<void> {
    let [works, told, tries] = [false, false, 0];
    while (!this.#stopped) {
      const { answer, error, refused, again } = await this.#ask(WAIT, AT_ONCE, { signal: this.#stop.signal });
      if (answer) {
        [works, told, tries] = [true, false, 0];
        await this.#take(answer);
        continue;
      }
      if (this.#stopped) break;
      // What Hyphen itself refuses stays so. Anything else can be a moment in which it starts again.
      const stopped = refused || (!works && !again);
      if (stopped) this.#stop.abort();
      if (!told) await this.#tell(error, { stopped });
      if (stopped) return;
      told = true;
      await this.#pause(8000 * 2 ** tries++);
    }
    // Without this, the last ones would only come again.
    if (this.#done !== undefined) await this.#ask(0, 0, { retries: 0 });
  }

  #ask(seconds: number, limit: number, how: { signal?: AbortSignal; retries?: number }) {
    this.#said = Date.now();
    const kinds = KINDS.filter((kind) => this.#handlers.has(kind));
    const body = { by: this.#by, done: this.#done, kinds, ...this.#filter, limit, wait: seconds };
    return this.#http.attempt<News>("POST", ["listeners", this.name], { body, longer: seconds * 1000, ...how });
  }

  async #take({ events, place, gap }: News): Promise<void> {
    if (gap && !(await this.#finish("gap", [gap]))) return;
    for (const event of events) {
      if (this.#stopped || !(await this.#finish(event.kind, [event.data, event], event))) return;
      this.#done = event.id;
      // Whatever goes wrong here, the next question says it again.
      if (Date.now() - this.#said > SAY_EVERY) await this.#ask(0, 0, { retries: 0 });
    }
    this.#done = place;
  }

  /** True once it is done, and false when it was stopped before that. */
  async #finish(what: string, given: unknown[], event?: HyphenEvent): Promise<boolean> {
    const handlers = this.#handlers.get(what) ?? [];
    if (what === "gap" && !handlers.length) {
      const { from, to } = given[0] as Gap;
      const message = `It was away for so long that what happened from ${from} to ${to} is gone. Readings of that time can still be read`;
      await this.#tell(new HyphenError(message), { stopped: false });
    }
    for (let tries = 0; ; tries++) {
      try {
        for (const handler of handlers) await handler(...given);
        return true;
      } catch (error) {
        await this.#tell(error, { ...(event && { event }), stopped: false });
      }
      await this.#pause(1000 * 2 ** tries);
      if (this.#stopped) return false;
    }
  }

  /** Nobody should have to find out later that nothing came any more. */
  async #tell(error: unknown, about: AboutError): Promise<void> {
    const handlers = this.#handlers.get("error");
    if (handlers) for (const handler of handlers) await handler(error, about);
    else if (about.stopped) throw error;
    else console.error(`Listening as "${this.name}":`, error);
  }

  async #pause(ms: number): Promise<void> {
    const signal = this.#stop.signal;
    await wait(Math.min(ms, LONGEST_PAUSE) * (0.75 + Math.random() / 4), undefined, { signal }).catch(() => {});
  }
}
