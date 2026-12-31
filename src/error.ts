/** Something that Hyphen refused, or that never got there. The message says what to do about it. */
export class HyphenError extends Error {
  override readonly name = "HyphenError";
  /** The HTTP status, such as 404. Undefined when there was no answer. */
  readonly status: number | undefined;
  constructor(message: string, { status, cause }: { status?: number; cause?: unknown } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.status = status;
  }
}
