import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import type { IncomingMessage } from "node:http";
import { describe, test } from "node:test";
import { type AboutError, type Gap, type HyphenEvent, Hyphen, HyphenError } from "@similie/command-center-sdk";
import { KEY, pretend, say } from "./support.ts";

type Body = { by: string; done?: string; kinds: string[]; limit: number; wait: number; site?: string };
const bodyOf = async (req: IncomingMessage): Promise<Body> => {
  let text = "";
  for await (const part of req) text += part;
  return JSON.parse(text);
};
const until = async (check: () => unknown) => {
  for (let i = 0; !check(); i++) {
    if (i > 1500) throw new Error(`Still waiting: ${check}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
/** Remembers a place, as Hyphen does. `trouble` comes first, and true from it means that it answered. */
const fleet = async (trouble: (req: IncomingMessage, res: any, body: Body) => unknown = () => false) => {
  const events: { id: string; kind: string; at: string; data: { n: number } }[] = [];
  const bodies: Body[] = [];
  let place = 0;
  const gaps: Gap[] = [];
  let told = false;
  const made = await pretend(async (req, res) => {
    const body = await bodyOf(req);
    bodies.push(body);
    if (body.done) place = Math.max(place, parseInt(body.done));
    if (body.done && told) gaps.shift(), (told = false);
    if (await trouble(req, res, body)) return undefined;
    const from = place;
    const fits = () => events.slice(from).filter(({ kind }) => body.kinds.includes(kind)).slice(0, body.limit);
    for (const end = Date.now() + body.wait * 1000; !fits().length && !gaps.length && Date.now() < end && !res.destroyed; ) await new Promise((resolve) => setTimeout(resolve, 5));
    if (body.limit && gaps.length) return (told = true), { events: [], place: String(place), gap: gaps[0] };
    const found = fits();
    return { events: found, place: found.length === body.limit && found.length ? found.at(-1)!.id : String(events.length), gap: null };
  });
  const happen = (...numbers: number[]) => numbers.forEach((n) => events.push({ id: `${events.length + 1}-aaaaaaaa`, kind: n < 0 ? "offline" : "reading", at: "2026-01-31T12:00:00.000Z", data: { n } }));
  return { ...made, happen, bodies, gaps, place: () => place };
};
const n = (data: unknown) => (data as { n: number }).n;

describe("listening", { concurrency: true }, () => {
  test("events come one after another, and Hyphen hears when they are done", async () => {
    const { hyphen, happen, asked, bodies, place } = await fleet();
    const heard: number[] = [], offline: number[] = [];
    let at = 0;
    const listener = hyphen
      .listen("river alerts", { site: "River" })
      .on("reading", async (reading, { id, kind }) => {
        assert.equal(++at, 1, "one at a time");
        await new Promise((resolve) => setTimeout(resolve, 5));
        at--;
        assert.deepEqual([parseInt(id), kind], [heard.length + offline.length + 1, "reading"]);
        heard.push(n(reading));
      })
      .on("offline", (device) => void offline.push(n(device)));
    await until(() => bodies.length);
    happen(1, 2, -1, 3);
    await until(() => heard.length === 3);
    happen(4);
    await until(() => heard.length === 4);
    await listener.stop();
    assert.deepEqual([heard, offline, place()], [[1, 2, 3, 4], [-1], 5]);
    assert.equal(asked[0]!.url, "/api/apps/v1/listeners/river%20alerts");
    assert.equal(asked[0]!.headers["content-type"], "application/json");
    assert.deepEqual(bodies[0], { by: bodies[0]!.by, kinds: ["reading", "offline"], site: "River", limit: 100, wait: 25 });
    assert.equal(new Set(bodies.map(({ by }) => by)).size, 1);
    const count = bodies.length;
    happen(5);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual([bodies.length, heard.length], [count, 4], "nothing after it stopped");
  });

  test("a program that stops finishes the event that it is at, and the next run goes on behind it", async () => {
    const { hyphen, happen, place } = await fleet();
    const heard: number[] = [];
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    const first = hyphen.listen("a").on("reading", async (reading) => {
      heard.push(n(reading));
      if (n(reading) === 2) await held;
    });
    happen(1, 2, 3, 4);
    await until(() => heard.length === 2);
    const stopped = first.stop();
    go();
    await stopped;
    assert.deepEqual([heard, place()], [[1, 2], 2]);
    assert.throws(() => first.on("online", () => {}), /stopped/);
    const second = hyphen.listen("a").on("reading", (reading) => void heard.push(n(reading)));
    await until(() => heard.length === 4);
    await second.stop();
    assert.deepEqual(heard, [1, 2, 3, 4]);
  });

  test("an event that fails comes again, and nothing overtakes it", async () => {
    const { hyphen, happen, place } = await fleet();
    const heard: number[] = [];
    const errors: [unknown, AboutError][] = [];
    const listener = hyphen
      .listen("a")
      .on("error", (error, about) => void errors.push([error, about]))
      .on("reading", async (reading) => {
        heard.push(n(reading));
        if (n(reading) === 2 && heard.length === 2) throw new Error("the disk is full");
      });
    happen(1, 2, 3);
    await until(() => heard.length === 4);
    await listener.stop();
    assert.deepEqual([heard, place()], [[1, 2, 2, 3], 3]);
    assert.deepEqual(errors.map(([error, { event, stopped }]) => [(error as Error).message, event!.id, stopped]), [["the disk is full", "2-aaaaaaaa", false]]);
  });

  test("while one fails, it can be stopped, and isn't done with it", async () => {
    const { hyphen, happen, place } = await fleet();
    let times = 0;
    const listener = hyphen.listen("a").on("error", () => {}).on("reading", (reading) => {
      if (n(reading) === 2 && ++times) throw new Error("no");
    });
    happen(1, 2);
    await until(() => times);
    await listener.stop();
    assert.equal(place(), 1);
  });

  test("whatever breaks on the way, nothing is left out", async () => {
    let asks = 0;
    const { hyphen, happen, bodies } = await fleet((req, res) => {
      const what = ++asks % 6;
      if (what === 1) return req.socket.destroy(), true; // before the answer
      if (what === 3) return res.writeHead(200, { "content-type": "application/json", "content-length": "500" }).write('{"events": ['), setTimeout(() => res.destroy(), 5), true; // in the middle of it
      if (what === 4) return say(502, "<html>")(req, res), true;
      return false;
    });
    const heard: number[] = [];
    const listener = hyphen.listen("a").on("reading", (reading) => void heard.push(n(reading)));
    for (let i = 1; i <= 60; i++) {
      happen(i);
      if (i % 10 === 0) await until(() => heard.includes(i));
    }
    await listener.stop();
    assert.deepEqual([...new Set(heard)], Array.from({ length: 60 }, (_, i) => i + 1));
    assert.ok(bodies.length > 8);
  });

  test("it tells once that Hyphen is away, and goes on when it is back", async () => {
    let away = true;
    const { hyphen, happen, asked, url } = await fleet((req, res) => away && (say(503, "<html>")(req, res), true));
    const heard: number[] = [], errors: [string, boolean][] = [];
    const quick = new Hyphen({ url, key: KEY, retries: 0 });
    const listener = quick.listen("a").on("reading", (reading) => void heard.push(n(reading))).on("error", (error, { stopped }) => void errors.push([(error as Error).message, stopped]));
    happen(1);
    await until(() => errors.length);
    assert.match(errors[0]![0], /isn't there right now \(503\)/);
    assert.equal(errors[0]![1], false);
    const before = Date.now();
    await listener.stop();
    assert.ok(Date.now() - before < 500, "it doesn't wait for the next try");
    away = false;
    const again = hyphen.listen("a").on("reading", (reading) => void heard.push(n(reading)));
    await until(() => heard.length);
    await again.stop();
    assert.ok(asked.length >= 2);
  });

  test("it stops when only somebody can help, and says why", async () => {
    for (const [status, message] of [[401, "This key doesn't work"], [404, 'There is no site "River"'], [410, "Another program listens"], [400, "The name"], [409, "20 listeners"]] as const) {
      const { hyphen, asked } = await pretend(say(status, { message }));
      const errors: [unknown, AboutError][] = [];
      hyphen.listen("a").on("reading", () => {}).on("error", (error, about) => void errors.push([error, about]));
      await until(() => errors.length);
      await new Promise((resolve) => setTimeout(resolve, 50));
      const [[error, { stopped }]] = errors as [[HyphenError, AboutError]];
      assert.deepEqual([error.status, error.message.startsWith(message), stopped, asked.length, errors.length], [status, true, true, 1, 1]);
    }
    const { hyphen } = await pretend(say(404, "<html>"));
    const errors: AboutError[] = [];
    hyphen.listen("a").on("reading", () => {}).on("error", (_error, about) => void errors.push(about));
    await until(() => errors.length);
    assert.equal(errors[0]!.stopped, true, "an address without Command Center");
  });

  test("a paused app waits until it is let in again", async () => {
    const { hyphen, asked } = await pretend(say(403, { message: "This app is paused" }));
    const errors: AboutError[] = [];
    const listener = hyphen.listen("a").on("reading", () => {}).on("error", (_error, about) => void errors.push(about));
    await until(() => errors.length);
    assert.deepEqual([errors, asked.length], [[{ stopped: false }], 1]);
    await listener.stop();
  });

  test("the program ends when it can't hear any more and nobody handles that", async () => {
    const { url } = await pretend(say(401, { message: "This key doesn't work" }));
    const program = `import { Hyphen } from "@similie/command-center-sdk"; setInterval(() => {}, 1000); new Hyphen({ url: "${url}", key: "${KEY}" }).listen("a").on("reading", () => {});`;
    const { code, stderr } = await new Promise<{ code: unknown; stderr: string }>((resolve) =>
      execFile(process.execPath, ["--input-type=module", "-e", program], { cwd: import.meta.dirname, timeout: 10_000 }, (error, _out, stderr) => resolve({ code: error?.code, stderr })),
    );
    assert.equal(code, 1);
    assert.match(stderr, /HyphenError: This key doesn't work/);
    assert.ok(!stderr.includes(KEY));
  });

  test("it hears that there is a gap", async () => {
    const { hyphen, happen, gaps } = await fleet();
    const found: unknown[] = [], heard: unknown[] = [], errors: unknown[] = [];
    const gap = { from: "2026-01-01T00:00:00.000Z", to: "2026-01-05T00:00:00.000Z" };
    gaps.push(gap);
    const listener = hyphen.listen("a").on("gap", (one) => void found.push(one)).on("reading", (reading) => void heard.push(n(reading)));
    happen(1);
    await until(() => heard.length);
    await listener.stop();
    assert.deepEqual([found, heard], [[gap], [1]]);
    gaps.push(gap);
    const without = hyphen.listen("a").on("reading", () => {}).on("error", (error) => void errors.push(error));
    await until(() => errors.length);
    await without.stop();
    assert.match((errors[0] as Error).message, /from 2026-01-01T00:00:00.000Z to 2026-01-05T00:00:00.000Z is gone/);
  });

  test("a mistake shows at once, and its listeners can be seen and ended", async () => {
    const { hyphen, asked } = await pretend((req) => (req.method === "GET" ? [{ name: "a", heardAt: "x", behindSince: null }] : { name: "a" }));
    const listener = hyphen.listen("a");
    assert.throws(() => listener.on("readings" as "reading", () => {}), /There is reading, heartbeat, online, offline, problem, answer, gap and error/);
    assert.throws(() => listener.on("reading", undefined as never), /Give a function/);
    await listener.stop();
    assert.equal(asked.length, 0, "without an event it asks nothing");
    assert.equal((await hyphen.listeners.list())[0]!.name, "a");
    assert.equal(await hyphen.listeners.end("a b"), undefined);
    assert.deepEqual(asked.map(({ url }) => url), ["/api/apps/v1/listeners", "/api/apps/v1/listeners/a%20b"]);
  });

  test("the types know what each event is about", () => {
    const { listen } = Hyphen.prototype;
    void ((hyphen: Hyphen, event: HyphenEvent) => {
      hyphen.listen("a").on("problem", ({ endedAt, kind }, event) => [endedAt?.length, kind, event.data.detail]).on("online", ({ heardAt }) => heardAt).on("heartbeat", ({ content }) => content);
      if (event.kind === "reading") return event.data.values[0]?.highlight;
      // @ts-expect-error a problem has no values
      return event.kind === "problem" && event.data.values;
    });
    assert.equal(typeof listen, "function");
  });
});
