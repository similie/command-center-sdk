import type { Order } from "./types.ts";

/** Something that Hyphen refused, or that never got there. The message says what to do about it. */
export class HyphenError extends Error {
  override readonly name = "HyphenError";
  /** The HTTP status, such as 404. Undefined when there was no answer. */
  readonly status: number | undefined;
  /** The order that is over without an answer, such as one that the device refused. */
  readonly order: Order | undefined;
  constructor(message: string, { status, cause, order }: { status?: number; cause?: unknown; order?: Order } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.status = status;
    this.order = order;
  }
}
