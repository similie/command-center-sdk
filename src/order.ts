import { randomUUID } from "node:crypto";
import { HyphenError } from "./error.ts";
import type { Http } from "./http.ts";
import type { Order } from "./types.ts";

export type OrderOptions = {
  /**
   * For a device that is offline: up to so many minutes later it may still go
   * out, 1440 at most. Without this, nothing is sent to one that is offline.
   */
  later?: number;
  /**
   * A UUID for this order. When you give the same one again, the device still
   * gets it once, also when your program started again in between.
   */
  id?: string;
  /** False gives you the order as soon as it is out, without the answer. */
  wait?: boolean;
};

/** One question may take so long, in seconds. A device can take longer, and then it asks again. */
const WAIT = 25;

const whatHappened = ({ device, name, state, reason, sentAt }: Order): string | undefined => {
  switch (state) {
    case "refused":
      return `${device.name} refused ${name}${reason ? `: ${reason}` : ""}`;
    case "unanswered":
      return `${name} went out, but ${device.name} didn't answer. Nobody knows whether it worked, so look at the device before you give it again`;
    case "expired":
      return `${device.name} wasn't heard in time, so ${name} never went out`;
    case "canceled":
      return `${name} was canceled ${sentAt ? "after" : "before"} it went out to ${device.name}`;
  }
  return undefined;
};

type What = { function: string; value?: string } | { variable: string };
/** Gives it, and waits for the answer. With an id of its own it is safe to ask Hyphen again when a connection breaks. */
export const giveOrder = async (http: Http, device: string, what: What, options: OrderOptions = {}): Promise<Order> => {
  const { later, id = randomUUID(), wait = true } = options;
  const seconds = wait ? WAIT : 0;
  const body = { ...what, id, later, wait: seconds };
  const how = { longer: seconds * 1000 };
  let { answer: order, error } = await http.attempt<Order>("POST", ["devices", device, "orders"], { body, ...how });
  const isOpen = ({ state }: Order) => state === "sent" || (state === "waiting" && later === undefined);
  while (order && wait && isOpen(order)) {
    ({ answer: order, error } = await http.attempt<Order>("GET", ["orders", order.id], { query: { wait: WAIT }, ...how }));
  }
  if (!order) {
    const { status = 0, message } = error!;
    if (status && status < 500) throw error;
    // It can have got there, and only the answer got lost.
    throw new HyphenError(`${message}. Whether ${"function" in what ? what.function : what.variable} went out is in hyphen.orders.get("${id}")`, { status: error!.status, cause: error });
  }
  const problem = whatHappened(order);
  if (problem) throw new HyphenError(problem, { order });
  return order;
};

/** Devices take texts. Whether true is "1", "on" or "true" is up to the function, so nobody guesses that here. */
export const valueOf = (value: unknown): string | undefined => {
  if (value === undefined || typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  throw new HyphenError("The value of a function is a text or a number, such as 5 or \"on\"");
};
