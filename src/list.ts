import { HyphenError } from "./error.ts";
import type { Page } from "./types.ts";

type Load<T> = (part: { limit: number; cursor: string | undefined }) => Promise<Page<T>>;

/**
 * A list that comes in parts. `await` it to have everything at once, or go
 * through it with `for await`, which only fetches as much as you get to.
 */
export class List<T> implements AsyncIterable<T>, PromiseLike<T[]> {
  readonly #load: Load<T>;
  readonly #limit: number;
  readonly #most: number;
  readonly #endless: string | undefined;

  /** `most` is how many fit in one part. `endless` is why it can't be awaited without a limit. */
  constructor(load: Load<T>, { limit, most, endless }: { limit: number | undefined; most: number; endless?: string | undefined }) {
    if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) {
      throw new HyphenError('"limit" is how many you want, a whole number from 1');
    }
    this.#load = load;
    this.#limit = limit ?? Infinity;
    this.#most = most;
    this.#endless = endless;
  }

  /** One part, for when you keep the place yourself: `next` is the cursor of the part after it. */
  page(cursor?: string | null): Promise<Page<T>> {
    return this.#load({ limit: Math.min(this.#limit, this.#most), cursor: cursor ?? undefined });
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T, void, undefined> {
    let cursor: string | undefined;
    for (let left = this.#limit; left > 0; ) {
      const { items, next } = await this.#load({ limit: Math.min(left, this.#most), cursor });
      yield* items;
      if (!next) return;
      left -= items.length;
      cursor = next;
    }
  }

  then<Yes = T[], No = never>(
    done?: ((all: T[]) => Yes | PromiseLike<Yes>) | null,
    failed?: ((reason: unknown) => No | PromiseLike<No>) | null,
  ): Promise<Yes | No> {
    return this.#all().then(done, failed);
  }

  async #all(): Promise<T[]> {
    if (this.#endless && this.#limit === Infinity) throw new HyphenError(this.#endless);
    const all: T[] = [];
    for await (const one of this) all.push(one);
    return all;
  }
}
