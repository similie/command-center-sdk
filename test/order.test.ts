import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, test } from "node:test";
import { HyphenError, type Order, type OrderState } from "@similie/command-center-sdk";
import { pretend, say } from "./support.ts";

const device = { id: "1", identity: "73e3", name: "Upper gate", site: null };
const orderOf = (values: Partial<Order> = {}): Order => ({
  id: randomUUID(), device, kind: "function", name: "openGate", value: "", state: "answered", answer: "1", unit: null, reason: null,
  givenAt: "2026-01-31T12:00:00.000Z", sentAt: "2026-01-31T12:00:00.100Z", until: null, ...values,
});
/** Answers with these states, one after another, and remembers what it was asked. The last one stays. */
const gate = async (states: OrderState[], values: Partial<Order> = {}, trouble: (req: IncomingMessage, res: ServerResponse, times: number) => unknown = () => false) => {
  const bodies: any[] = [];
  const kept = new Map<string, number>();
  let times = 0;
  const made = await pretend(async (req, res) => {
    let text = "";
    for await (const part of req) text += part;
    if (text) bodies.push(JSON.parse(text));
    const id = text ? bodies.at(-1).id : new URL(req.url!, "http://x").pathname.split("/").pop();
    // It is kept before anything goes wrong, as when only the answer gets lost.
    const at = kept.get(id) ?? 0;
    if (text && !kept.has(id)) kept.set(id, 0);
    if (await trouble(req, res, ++times)) return undefined;
    kept.set(id, at + 1);
    return orderOf({ ...values, id, state: states[Math.min(at, states.length - 1)]! });
  });
  return { ...made, bodies, kept, gate: made.hyphen.device("Upper gate") };
};
const fails = async (work: Promise<unknown>, message: RegExp, state?: OrderState, status?: number): Promise<HyphenError> => {
  const error = await work.then(() => assert.fail("it worked"), (error: unknown) => error);
  assert.ok(error instanceof HyphenError, String(error));
  assert.match(error.message, message);
  assert.deepEqual([error.order?.state, error.status], [state, status]);
  return error;
};
const short = ({ url }: { url: string }) => url.replace("/api/apps/v1", "");

describe("orders", { concurrency: true }, () => {
  test("a function runs, and the answer of the device comes back", async () => {
    const { gate: one, asked, bodies } = await gate(["sent", "sent", "answered"], { answer: "40", unit: "%" });
    const order = await one.run("openGate", 40);
    assert.deepEqual([order.state, order.answer, order.unit], ["answered", "40", "%"]);
    const [{ id, ...body }] = bodies;
    assert.deepEqual(body, { function: "openGate", value: "40", wait: 25 });
    assert.equal(order.id, id);
    assert.deepEqual(asked.map(short), ["/devices/Upper%20gate/orders", `/orders/${id}?wait=25`, `/orders/${id}?wait=25`]);

    await one.run("restart");
    await one.ask("battery");
    assert.deepEqual(bodies.slice(1).map(({ id: _id, ...rest }) => rest), [{ function: "restart", wait: 25 }, { variable: "battery", wait: 25 }]);
    assert.equal(new Set(bodies.map(({ id }) => id)).size, 3, "each order has an id of its own");
  });

  test("when it doesn't work, the error says why and has the order", async () => {
    const run = async (state: OrderState, values: Partial<Order> = {}) => (await gate(["sent", state], values)).gate.run("openGate", "1");
    await fails(run("refused", { reason: "The gate is stuck" }), /^Upper gate refused openGate: The gate is stuck$/, "refused");
    await fails(run("refused"), /^Upper gate refused openGate$/, "refused");
    await fails(run("unanswered"), /Upper gate didn't answer\. Nobody knows/, "unanswered");
    await fails(run("expired", { sentAt: null }), /never went out/, "expired");
    await fails(run("canceled"), /canceled after it went out/, "canceled");
    await fails(run("canceled", { sentAt: null }), /canceled before it went out/, "canceled");
    const refuses = await pretend(say(409, { message: "Upper gate is offline" }));
    await fails(refuses.hyphen.device("Upper gate").run("openGate"), /^Upper gate is offline$/, undefined, 409);
    assert.equal(refuses.asked.length, 1);
  });

  test("it goes on with something else when the order can come later, or when it doesn't want to wait", async () => {
    const later = await gate(["waiting"], { until: "2026-01-31T13:00:00.000Z" });
    assert.equal((await later.gate.run("openGate", 1, { later: 60 })).state, "waiting");
    assert.deepEqual([later.bodies[0].later, later.asked.length], [60, 1]);
    // It was online after all.
    const online = await gate(["sent", "answered"]);
    assert.equal((await online.gate.run("openGate", 1, { later: 60 })).state, "answered");
    const once = await gate(["sent"]);
    assert.equal((await once.gate.run("openGate", 1, { wait: false })).state, "sent");
    assert.deepEqual([once.bodies[0].wait, once.asked.length], [0, 1]);
    // Without `later` it only waits for a moment, until Hyphen reaches the device.
    const short = await gate(["waiting", "sent", "answered"]);
    assert.equal((await short.gate.run("openGate")).state, "answered");
  });

  test("a connection that breaks doesn't make a second order", async () => {
    const { gate: one, bodies, kept } = await gate(["sent", "answered"], {}, (req, res, times) => {
      if (times === 1) return req.socket.destroy(), true;
      if (times === 2) return say(502, "x")(req, res), true;
      if (times === 4) return req.socket.destroy(), true;
      return false;
    });
    assert.equal((await one.run("openGate", 1)).state, "answered");
    assert.deepEqual([bodies.length, new Set(bodies.map(({ id }) => id)).size, kept.size], [3, 1, 1]);

    const id = randomUUID();
    const own = await gate(["answered"]);
    await own.gate.run("openGate", 1, { id });
    await own.gate.run("openGate", 1, { id });
    assert.deepEqual([...own.kept.keys()], [id]);
  });

  test("when nobody knows whether it got there, the error says where to look", async () => {
    const away = await pretend((req) => void req.socket.destroy(), { retries: 1 });
    const id = randomUUID();
    const error = await fails(away.hyphen.device("Upper gate").run("openGate", 1, { id }), new RegExp(`can't be reached.*openGate.*hyphen\\.orders\\.get\\("${id}"\\)`));
    assert.ok(error.cause instanceof HyphenError);
    assert.equal(away.asked.length, 2);
  });

  test("one can be looked at and taken back", async () => {
    const { hyphen, asked } = await gate(["canceled"], { sentAt: null });
    // These two only say how it is.
    assert.equal((await hyphen.orders.get("abc")).state, "canceled");
    assert.equal((await hyphen.orders.cancel("abc")).state, "canceled");
    assert.deepEqual(asked.map(short), ["/orders/abc", "/orders/abc"]);
  });

  test("a value is a text or a number", async () => {
    const { gate: one, asked } = await gate(["answered"]);
    for (const odd of [true, null, NaN, Infinity, {}, [5]]) await fails(one.run("openGate", odd as any), /a text or a number/);
    assert.equal(asked.length, 0);
  });

  test("what came of them is an event", async () => {
    const order = orderOf();
    let times = 0;
    const { hyphen } = await pretend(async (req) => {
      let text = "";
      for await (const part of req) text += part;
      assert.deepEqual(JSON.parse(text).kinds, ["answer"]);
      if (++times > 1) await new Promise((resolve) => setTimeout(resolve, 20));
      return times === 1 ? { events: [{ id: "1-aaaaaaaa", kind: "answer", at: order.givenAt, data: order }], place: "1", gap: null } : { events: [], place: "1", gap: null };
    });
    const heard = await new Promise<Order>((resolve) => {
      const listener = hyphen.listen("orders").on("answer", (data, { kind }) => (assert.equal(kind, "answer"), resolve(data), void listener.stop()));
    });
    assert.deepEqual(heard, order);
  });
});
