# Command Center SDK

[![npm](https://img.shields.io/npm/v/@similie/command-center-sdk)](https://www.npmjs.com/package/@similie/command-center-sdk)
[![Tests](https://github.com/similie/command-center-sdk/actions/workflows/publish.yml/badge.svg?branch=main)](https://github.com/similie/command-center-sdk/actions/workflows/publish.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Work with a [Hyphen Command Center](https://github.com/similie/hyphen-command-center) fleet from your own programs,
in TypeScript or JavaScript. Hyphen looks after sensors and controllers in the field. With this SDK, your program can:

- **Read** sites, devices, problems, and everything that the devices measured
- **Listen** to what happens, a moment after it does, without missing anything while it was away
- **Tell devices what to do**, such as opening a gate, and wait for the answer

It needs Node.js 22 or later and Command Center 2.3.0 or later. It brings no other packages with it.

**Contents:** [Start](#start) · [The key](#the-key) · [Read](#what-you-can-read) · [Listen](#listen) ·
[Tell a device what to do](#tell-a-device-what-to-do) · [Errors](#when-something-goes-wrong) ·
[Settings and limits](#settings-and-limits) · [Without the SDK](#without-the-sdk) · [Examples](#examples) ·
[Versions](#versions) · [Working on it](#working-on-it)

## Start

1. In Command Center, an admin opens **Agents > Apps**, presses **Add an app** and copies the key.

2. Install the SDK:

   ```sh
   npm install @similie/command-center-sdk
   ```

3. Put this in a file called `fleet.mjs`, with the address of your own Command Center:

   ```js
   import { Hyphen } from "@similie/command-center-sdk";

   const hyphen = new Hyphen({ url: "https://hyphen.example.org", key: process.env.HYPHEN_KEY });

   for (const { name, online } of await hyphen.devices.list()) {
     console.log(name, online ? "is online" : "is offline");
   }

   hyphen.listen("my-first-program").on("reading", ({ device, values }) => {
     console.log(device.name, values.map(({ name, value, unit }) => `${name}: ${value ?? "–"} ${unit}`).join(", "));
   });
   ```

4. Start it. It shows your devices, and then every reading that comes in, until you press Ctrl+C:

   ```sh
   HYPHEN_KEY=<the key> node fleet.mjs
   ```

## The key

An admin decides what each key may do: which sites it sees, whether it only reads or also runs functions, and how
long it works. They can pause or end it at any moment.

**Treat it as a password.** Whoever has it can read those devices, and switch them if the key allows that.

- Give it to the program in its environment, never in its code.
- Only use an address with `https`.
- Use it in programs on a server. In a web page everybody could read the key, so the SDK refuses to start there.
- Give every program a key of its own. Then you can stop one without the others.

## What you can read

```ts
await hyphen.about(); // which app this is, and what it may do. Good to ask once at the start

await hyphen.sites.list();
await hyphen.profiles.list(); // the kinds of devices
await hyphen.highlights.list(); // values that have a name and a unit, such as "Soil moisture" in "%"

await hyphen.devices.list({ site: "River North", online: false });
await hyphen.problems.list({ profile: "Rain gauge" }); // the open ones. With open: false all of them
await hyphen.latest({ highlight: "Soil moisture" }); // what each device measured last
```

A site, a profile or a highlight goes by its name or its `id`. A name can be changed in
Command Center, an `id` can't.

One device goes by its identity, its `id` or its name:

```ts
const gauge = hyphen.device("Upper gauge");

await gauge.get(); // with its sensors, functions, variables and open problems
await gauge.latest();
await gauge.problems();
await gauge.readings({ from: "2026-01-31T00:00:00Z", to: new Date() });
await gauge.readings({ limit: 10 }); // the newest ten
```

### A reading

```ts
{
  id: "0b0c…",
  device: { id: "8a55…", identity: "73e3…", name: "Upper gauge", site: "5f1d…" },
  measuredAt: "2026-01-31T04:10:00.000Z",
  receivedAt: "2026-01-31T04:10:02.114Z",
  late: false,
  maintenance: false,
  topic: "Hy/Post/Reading",
  values: [{ highlight: "c81e…", name: "Water level", unit: "m", value: 1.234 }],
  content: { … }
}
```

- `values` are the highlights in it, with the units that people chose in Command Center.
  `value` is `null` when the sensor gave no reading.
- `content` is always there too: all that the device sent, as it was.
- `late` is true when the device couldn't send it at the time and did so later. Such a reading
  has an older `measuredAt` than the ones before it.
- `measuredAt` is `null` when the device didn't say when it measured, or when its clock wasn't
  set. `receivedAt` is always there.
- `maintenance` is true while somebody works on the device. Better don't act on it.

### Long lists

`await` gives a list whole. For one that is too long for that, go through it. It only fetches
as much as you get to:

```ts
for await (const reading of gauge.readings({ from: "2025-01-01T00:00:00Z", order: "oldest" })) {
  await save(reading);
}
```

Or take it in parts, and keep the place yourself:

```ts
const { items, next } = await gauge.readings({ order: "oldest" }).page(cursor);
```

## Listen

Your program hears of what happens, a moment after it does:

```ts
const listener = hyphen
  .listen("river-alerts", { site: "River North" })
  .on("reading", async (reading) => {
    await save(reading);
  })
  .on("offline", async (device) => {
    await tell(`${device.name} was last heard at ${device.heardAt}`);
  });

process.once("SIGTERM", () => listener.stop());
```

| Event | What your function gets |
| --- | --- |
| `reading` | a reading, as above. Also the ones that came in late |
| `heartbeat` | the same, with what the device says about itself in `content`, such as its battery |
| `offline` | a device that was silent for longer than its profile allows, usually 15 minutes |
| `online` | a device that speaks again. Hyphen looks for these two once a minute |
| `problem` | a problem that started, or that ended when `endedAt` is there |
| `answer` | what came of an order that this app gave, see [Tell a device what to do](#tell-a-device-what-to-do) |

The filter takes a `site`, a `profile`, a `device` or a `highlight`, by name or `id`. Without one
it is everything that the key may see. With a highlight, only readings with a value of it come.

**Hyphen remembers the place.** The name, here `river-alerts`, is yours to choose. The first
time, it starts from now on. After that, Hyphen knows how far your program got under this name.
When the program or the connection stops for a while, it goes on right there and first gets what
it missed. So give every program a name of its own. When two use the same one, the older one stops
with an error.

**One after another.** Events come in the order in which they happened, and the next one waits
until your function returns. Give back a promise (or use `async`), or your program counts as done
too early. When your function fails, the same event comes again after a while, until it works, and
those behind it wait. If you would rather leave one out, catch the error yourself.

**It can come twice, but it is never left out.** When a program stops in the middle, the last few
events come again. Each has an `id` that stays the same, and so does a reading:

```ts
.on("reading", async (reading, event) => {
  await db.query("insert into readings (id, …) values ($1, …) on conflict do nothing", [reading.id]);
});
```

**Kept for 30 days.** After a longer break, what is older is gone. Then your program hears of a
gap, and can read the readings of that time:

```ts
.on("gap", async ({ from, to }) => {
  for await (const reading of hyphen.device("Upper gauge").readings({ from, to, order: "oldest" })) await save(reading);
})
```

**When there is trouble.** It tries again by itself for as long as it takes, whether Hyphen can't
be reached or your own function fails. To know about it, add `error`. Without that it writes them
to the console.

```ts
.on("error", (error, { event, stopped }) => log(error, event?.id, stopped))
```

`stopped` is true when trying again is no use, such as with a key that ended or a site that isn't
there. If nothing handles that, the program ends with this error, because nobody would notice a
program that doesn't hear anything any more.

`await listener.stop()` lets your function finish the event that it is at, and tells Hyphen.
`hyphen.listeners.list()` says which names this key listens with and which one is behind, and
`hyphen.listeners.end(name)` forgets one. A name that isn't used for a year is forgotten too.

## Tell a device what to do

A real device in the field does it: a pump starts, a gate opens. For this, the key needs "Also run functions".
Nobody is asked first, so your program has to be sure.

```ts
const gate = hyphen.device("Upper gate");

const { functions, variables } = await gate.get(); // what it has, and what each one takes

const { answer } = await gate.run("openGate", 40); // waits until the device answers
```

Any key can ask a device for one of its variables. For what it measures use `latest()`, which is quicker
and doesn't wake anybody:

```ts
const { answer, unit } = await gate.ask("battery"); // "87", "%"
```

An answer is always a text, and what it means is up to the firmware of the device. Under Functions in Command
Center, people can describe what a function takes and which answers mean that the device didn't do it. Then Hyphen
checks the value before it goes out, and knows a refusal when it sees one. Without that, look at `answer` yourself.
Functions that are "not for agents" there are closed for programs too. They have `forApps: false`.

**When it doesn't work,** `run` and `ask` fail with an error that says why. When the order got out of Hyphen or
waited there, it is in `error.order`, with a `state`:

| `state` | |
| --- | --- |
| `refused` | the device didn't do it. `reason` says why, when somebody described that |
| `unanswered` | it went out, but no answer came within a minute. Nobody knows whether it worked, so look at the device before you give it again |
| `canceled` | an admin paused the app, or a newer order took its place |
| `expired` | the device wasn't heard in time, so it never went out |

**A device that is offline gets nothing,** and you hear so at once. If the order still makes sense later, say for how
many minutes, up to a day. It then goes out after the next message of the device:

```ts
const order = await gate.run("openGate", 40, { later: 60 });
if (order.state === "waiting") console.log(`It goes out until ${order.until}, or not at all`);

await hyphen.orders.get(order.id); // how far it is
await hyphen.orders.cancel(order.id); // takes it back, as long as it still waits
```

What comes of it is an event too, also when your program started again in the meantime:

```ts
hyphen.listen("gates").on("answer", async ({ device, name, state, answer }) => {
  await log(`${device.name}, ${name}: ${state}`, answer);
});
```

A device counts as online until it was silent for a while, 15 minutes unless its profile says otherwise. So an order
can also go out while the device restarts and isn't listening. Then it ends as `unanswered`. With `later`, it goes out again after
the next message of the device if its function is described as "Safe to repeat" in Command Center.

**When your program asks again, it is still one order.** When the connection breaks in the middle, the SDK asks again with the same `id`, and Hyphen
knows it. Give it an `id` of your own to be safe over a restart of your program as well. Then it is easy to act on what
happens, although an event can come twice:

```ts
.on("reading", async (reading) => {
  const minutes = (Date.now() - Date.parse(reading.receivedAt)) / 60_000;
  // After a break the old ones come first. Nobody wants to open a gate for the rain of yesterday.
  if (reading.late || reading.maintenance || minutes > 10 || !tooHigh(reading)) return;
  try {
    await gate.run("openGate", 40, { id: reading.id });
  } catch (error) {
    if (!error.order) throw error; // it never went out, so this reading comes again in a while
    await tell(error.message);
  }
})
```

In Command Center, the history of a device shows which app gave an order.

## When something goes wrong

Everything that fails is a `HyphenError`. Its `message` says what to do, and its `status` is
the one of HTTP, or undefined when there was no answer. An order that didn't work is in `order`.

```ts
import { HyphenError } from "@similie/command-center-sdk";

try {
  await hyphen.device("Upper gauge").get();
} catch (error) {
  if (error instanceof HyphenError && error.status === 404) console.log("Not there (any more)");
  else throw error;
}
```

When Hyphen can't be reached for a moment, such as during an update, the SDK tries again by itself, and each time
after a longer wait. When there are too many questions, it waits as long as Hyphen says. You only get an error once
that didn't help.

## Settings and limits

```ts
new Hyphen({ url, key, timeout: 30_000, retries: 4 });
```

| Setting | |
| --- | --- |
| `url` | the address of Command Center, such as `https://hyphen.example.org` |
| `key` | the key of the app |
| `timeout` | how long one question may take, in milliseconds. Usually 30,000 |
| `retries` | how often it tries again when Hyphen can't be reached. Usually 4, and 0 is never. A listener goes on for as long as it takes |

| Each app has | |
| --- | --- |
| questions | 600 a minute |
| listening | 600 a minute, on a count of its own |
| orders to devices | 60 a minute |
| orders that wait for one device that is offline | 10, each for up to a day |
| events that it can still get after a break | 30 days |

**Types** for all of it come along, such as `Device`, `Reading`, `Order` and `HyphenEvent`. They are in
[`src/types.ts`](src/types.ts).

**CommonJS:** the SDK is an ES module. `require("@similie/command-center-sdk")` works too, from Node.js 22.12 on.

## Without the SDK

It is plain HTTP, so any language will do:

```sh
curl -H "Authorization: Bearer $HYPHEN_KEY" "https://hyphen.example.org/api/apps/v1/devices?limit=10"
```

| Address after `/api/apps/v1` | What it takes |
| --- | --- |
| (nothing) | |
| `/sites`, `/profiles`, `/highlights` | |
| `/devices` | `device`, `site`, `profile`, `online`, `text`, `limit`, `cursor` |
| `/devices/<device>` | |
| `/devices/<device>/readings` | `from`, `to`, `order`, `limit`, `cursor` |
| `/latest` | the same as `/devices`, and `highlight` |
| `/problems` | `device`, `site`, `profile`, `open`, `limit`, `cursor` |

The ones with a `limit` answer with `{ "items": […], "next": "…" }`. Send `next` as `cursor` for the
part after it. It is `null` at the end. What is in the answers is in [`src/types.ts`](src/types.ts).

To listen, ask again and again with `POST /listeners/<name>`. Hyphen answers as soon as something
happens, or after `wait` seconds with nothing:

```json
{ "by": "a text that this run made up", "kinds": ["reading", "offline"], "site": "River North", "wait": 25 }
```

The answer is `{ "events": […], "place": "…", "gap": null }`. Once your program is done with all of them,
send the `place` as `done` with the next question. Until then the same ones come again. The `id` of an
event is a place too. `GET /listeners` has all names, and `DELETE /listeners/<name>` forgets one.

To give an order, use `POST /devices/<device>/orders`:

```json
{ "id": "a UUID that your program made up", "function": "openGate", "value": "40", "wait": 25 }
```

It takes `"variable"` instead of `"function"`, and `"later"` in minutes. Hyphen answers with the order as soon as something came of
it, or after `wait` seconds with how far it is. While its `state` is `sent`, ask `GET /orders/<id>?wait=25`. When you didn't hear
anything, ask again with the same `id`, or the device can get it twice. `DELETE /orders/<id>` takes back one that still waits.

## Examples

| In [`examples`](examples) | |
| --- | --- |
| [`look.mjs`](examples/look.mjs) | shows sites, devices, their last values and open problems |
| [`export.mjs`](examples/export.mjs) | writes all readings of a device to a file |
| [`listen.mjs`](examples/listen.mjs) | prints what happens, and goes on where it was when you start it again |
| [`order.mjs`](examples/order.mjs) | runs a function of a device, or asks it for a variable |

To try one from a copy of this repository:

```sh
pnpm install && pnpm build
HYPHEN_URL=https://hyphen.example.org HYPHEN_KEY=<the key> node examples/look.mjs
```

## Versions

What changed is in the [changelog](CHANGELOG.md). While the version starts with 0, a change that can break your program
raises the second number, such as from 0.1 to 0.2. Hyphen only ever adds to the addresses under `/api/apps/v1`, so an
update of Command Center doesn't break the SDK that you have.

## Working on it

You need Node.js 22 or later and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm test
```

`pnpm test` compiles it, checks all types and runs the tests against a stand-in for Command Center. No test reaches a
real one. Problems and ideas are welcome as an [issue](https://github.com/similie/command-center-sdk/issues), and so are
pull requests.

**To publish a version,** raise it in `package.json` and `src/version.ts`, say in `CHANGELOG.md` what changed, and push
to `main`. When the tests pass and npm doesn't have that version yet, GitHub publishes it and makes a release of it.
No npm token is kept anywhere: npm trusts the workflow [`publish.yml`](.github/workflows/publish.yml) of this repository.

## License

[MIT](LICENSE)
