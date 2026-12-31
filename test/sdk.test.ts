import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { inspect } from "node:util";
import { Hyphen, HyphenError, type Device, type Reading } from "@similie/command-center-sdk";
import { KEY, numbers, pretend, say } from "./support.ts";

const fails = (work: () => unknown, message: RegExp, status?: number) =>
  assert.rejects(async () => work(), (error: unknown) => {
    assert.ok(error instanceof HyphenError, String(error));
    assert.match(error.message, message);
    assert.equal(error.status, status);
    // Whatever is logged about it, the key isn't in it.
    assert.ok(!inspect(error, { depth: 9, showHidden: true }).includes(KEY));
    return true;
  });

describe("the SDK", { concurrency: true }, () => {
  test("each question goes to its address, with the key in a header", async () => {
    const { asked, hyphen } = await pretend(() => ({ items: [], next: null }));
    const device = hyphen.device("North field/2 ü?");
    await hyphen.about();
    await hyphen.sites.list();
    await hyphen.profiles.list();
    await hyphen.highlights.list();
    await hyphen.devices.list({ site: "River & North", online: false, text: undefined });
    await hyphen.latest({ highlight: "Soil moisture", limit: 7 });
    await hyphen.problems.list({ open: false });
    await device.get();
    await device.latest();
    await device.problems();
    await device.readings({ from: new Date("2026-01-31T12:00:00Z"), to: "2026-02-01T00:00:00+05:45", order: "oldest" });
    const name = "North%20field%2F2%20%C3%BC%3F";
    assert.deepEqual(asked.map(({ url }) => url.replace("/api/apps/v1", "")), [
      "", "/sites", "/profiles", "/highlights",
      "/devices?site=River+%26+North&online=false&limit=500",
      "/latest?highlight=Soil+moisture&limit=7",
      "/problems?open=false&limit=500",
      `/devices/${name}`,
      "/latest?device=North+field%2F2+%C3%BC%3F",
      "/problems?device=North+field%2F2+%C3%BC%3F&limit=500",
      `/devices/${name}/readings?from=2026-01-31T12%3A00%3A00.000Z&to=2026-02-01T00%3A00%3A00%2B05%3A45&order=oldest&limit=500`,
    ]);
    for (const { headers } of asked) {
      assert.equal(headers.authorization, `Bearer ${KEY}`);
      assert.match(headers["user-agent"]!, /^command-center-sdk\/\d/);
    }
  });

  test("a list comes whole, one by one, or in parts", async () => {
    const { asked, hyphen } = await pretend(numbers(1234));
    const all = await hyphen.devices.list();
    assert.deepEqual([all.length, new Set(all).size, asked.length], [1234, 1234, 3]);
    assert.equal((await hyphen.devices.list({ limit: 501 })).length, 501);
    assert.deepEqual(asked.slice(3).map(({ url }) => new URL(url, "http://x").searchParams.get("limit")), ["500", "1"]);

    asked.length = 0;
    for await (const one of hyphen.devices.list()) if ((one as unknown) === 3) break;
    assert.equal(asked.length, 1, "it only fetches what somebody gets to");

    const first = await hyphen.devices.list({ limit: 600 }).page();
    assert.deepEqual([first.items.length, first.next], [500, "500"]);
    assert.deepEqual((await hyphen.devices.list().page("1230")), { items: [1230, 1231, 1232, 1233], next: null });
    const [a, b] = await Promise.all([hyphen.latest({ limit: 2 }), hyphen.problems.list({ limit: 3 })]);
    assert.deepEqual([a.length, b.length], [2, 3]);
  });

  test("nobody fetches all that a device ever sent by accident", async () => {
    const { asked, hyphen } = await pretend(numbers(1000));
    const device = hyphen.device("a");
    await fails(() => device.readings().then((all) => all), /"from".*"limit".*for await/);
    assert.equal(asked.length, 0);
    assert.equal((await device.readings({ limit: 5 })).length, 5);
    assert.equal((await device.readings({ from: "2026-01-01T00:00:00Z" })).length, 1000);
    let count = 0;
    for await (const _ of device.readings()) count++;
    assert.equal(count, 1000);
  });

  test("it tries again when Hyphen is away for a moment", async () => {
    let times = 0;
    const { asked, hyphen } = await pretend((req, res) => {
      times++;
      if (times === 1) return say(503, "<html>")(req, res);
      if (times === 2) return void req.socket.destroy();
      if (times === 3) return say(429, { message: "later" }, { "retry-after": "1" })(req, res);
      return [{ id: "1" }];
    });
    assert.deepEqual(await hyphen.sites.list(), [{ id: "1" }]);
    assert.equal(asked.length, 4);
    assert.ok(asked[3]!.at - asked[2]!.at >= 990, "it waits as long as Hyphen said");
  });

  test("it gives up in the end, and says why", async () => {
    const away = await pretend(say(502, "x"), { retries: 1 });
    await fails(() => away.hyphen.about(), /isn't there right now \(502\)/, 502);
    assert.equal(away.asked.length, 2);
    const slow = await pretend(() => undefined, { retries: 0, timeout: 50 });
    await fails(() => slow.hyphen.about(), /didn't answer within 0.05 seconds/);
    await fails(() => new Hyphen({ url: "http://127.0.0.1:1", key: KEY, retries: 0 }).about(), /can't be reached/);
    const long = await pretend(say(429, { message: "Much later" }, { "retry-after": "3600" }));
    await fails(() => long.hyphen.about(), /Much later/, 429);
    assert.equal(long.asked.length, 1);
  });

  test("what Hyphen refuses is said in its words, and not asked again", async () => {
    for (const status of [400, 401, 403, 404, 409, 500]) {
      const { asked, hyphen } = await pretend(say(status, { message: `Because ${status}` }));
      await fails(() => hyphen.device("x").get(), new RegExp(`^Because ${status}$`), status);
      assert.equal(asked.length, 1);
    }
    const html = await pretend(say(500, "<h1>Oh</h1>"));
    await fails(() => html.hyphen.about(), /answered with 500/, 500);
  });

  test("another address, or something that isn't Hyphen", async () => {
    const thief = await pretend(() => ({}));
    const { hyphen } = await pretend(say(302, "", { location: `${thief.url}/api/apps/v1` }));
    await fails(() => hyphen.about(), new RegExp(`sends on to ${thief.url}\\. Use that`), 302);
    assert.equal(thief.asked.length, 0, "the key goes nowhere else");
    const broken = await pretend(say(502, { message: "The API can't be reached" }), { retries: 0 });
    await fails(() => broken.hyphen.about(), /^The API can't be reached$/, 502);
    for (const [status, body] of [[404, "<html>"], [404, { message: "Not Found" }], [200, "<html>"]] as const) {
      const other = await pretend(say(status, body));
      await fails(() => other.hyphen.about(), /no Command Center with apps/, status);
    }
  });

  test("what can't work is said before anything is sent", async () => {
    const url = "https://hyphen.example.org";
    const make = (settings: object) => () => new Hyphen({ url, key: KEY, ...settings });
    await fails(make({ url: undefined }), /"url" is missing/);
    await fails(make({ url: "hyphen.example.org" }), /"url" is an address/);
    await fails(make({ url: "file:///etc" }), /"url" is an address/);
    await fails(make({ url: "https://me:secret@hyphen.example.org" }), /without a name/);
    await fails(make({ key: undefined }), /"key" is missing/);
    await fails(make({ key: "  " }), /"key" is missing/);
    await fails(make({ key: `${KEY}\n${KEY}` }), /"key" has a character/);
    await fails(make({ timeout: 0 }), /"timeout"/);
    await fails(make({ retries: 1.5 }), /"retries"/);
    const hyphen = make({ key: `${KEY}\n` })();
    assert.ok(!inspect(hyphen, { depth: 9, showHidden: true }).includes(KEY));
    assert.ok(!JSON.stringify(hyphen).includes(KEY));
    await fails(() => hyphen.devices.list({ limit: 0 }), /"limit"/);
    for (const name of ["", ".", ".."]) await fails(() => hyphen.device(name).get(), /Nothing is called/);
    await fails(() => hyphen.device("a").readings({ from: new Date("x") }).then(() => {}), /"from" isn't a date/);
  });

  test("a web page gets no client", async () => {
    Object.assign(globalThis, { document: {} });
    try {
      assert.throws(() => new Hyphen({ url: "https://hyphen.example.org", key: KEY }), /on a server/);
    } finally {
      Reflect.deleteProperty(globalThis, "document");
    }
  });

  test("Command Center can be in a folder of an address", async () => {
    const { asked, url } = await pretend(() => ({}));
    await new Hyphen({ url: `${url}/fleet/?x=1#y`, key: KEY }).about();
    assert.equal(asked[0]!.url, "/fleet/api/apps/v1");
  });

  test("the version is the one of the package", async () => {
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const { asked, hyphen } = await pretend(() => ({}));
    await hyphen.about();
    assert.equal(asked[0]!.headers["user-agent"], `command-center-sdk/${version}`);
  });

  test("types say what comes", () => {
    // Only for the compiler: it is never called.
    const _look = async (hyphen: Hyphen) => {
      const devices: Device[] = await hyphen.devices.list();
      for await (const reading of hyphen.device(devices[0]!.identity).readings()) {
        const one: Reading = reading;
        const value: number | null = one.values[0]!.value;
        void value;
      }
      // @ts-expect-error A typing mistake is found here already.
      await hyphen.devices.list({ sites: "x" });
      // @ts-expect-error
      await hyphen.device("x").readings({ order: "up" });
    };
    void _look;
  });
});
