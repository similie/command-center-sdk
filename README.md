# Command Center SDK

Work with a [Hyphen Command Center](https://github.com/similie/hyphen-command-center) fleet
from your own programs, in TypeScript or JavaScript: its sites, its devices, what they
measured, and what is wrong with them.

It needs Node.js 22 or later and Command Center 2.3.0 or later, and it brings no other
packages with it.

```sh
npm install @similie/command-center-sdk
```

```ts
import { Hyphen } from "@similie/command-center-sdk";

const hyphen = new Hyphen({ url: "https://hyphen.example.org", key: process.env.HYPHEN_KEY });

for (const device of await hyphen.devices.list({ site: "River North" })) {
  console.log(device.name, device.online ? "is online" : "was last heard at " + device.heardAt);
}
```

## The key

An admin makes one in Command Center, under Agents → Apps. They choose which sites the
program may see and how long the key works, and can pause or end it at any moment.

Whoever has the key can read those devices, so treat it as a password: give it to the
program in its environment, never in its code, and only use an address with `https`. This is
for programs on a server. In a web page everybody could read the key, so there it refuses to
start.

Give every program a key of its own. Then you can stop one without the others.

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

## When something goes wrong

Everything that fails is a `HyphenError`. Its `message` says what to do, and its `status` is
the one of HTTP, or undefined when there was no answer.

```ts
import { HyphenError } from "@similie/command-center-sdk";

try {
  await hyphen.device("Upper gauge").get();
} catch (error) {
  if (error instanceof HyphenError && error.status === 404) console.log("Not there (any more)");
  else throw error;
}
```

When Hyphen can't be reached for a moment, such as during an update, it tries again by itself:
4 times, and each time after a longer wait. `new Hyphen({ …, retries: 0, timeout: 5000 })`
changes that. An app can ask 600 times a minute. After that it waits as long as Hyphen says.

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

## Examples

In [`examples`](examples). To try one from a copy of this repository:

```sh
pnpm install && pnpm build
HYPHEN_URL=https://hyphen.example.org HYPHEN_KEY=… node examples/look.mjs
```

## Working on it

`pnpm test` compiles it, checks all types and runs the tests against a stand-in for Command
Center. No test reaches a real one.

## License

[MIT](LICENSE)
