// What is out there, and what did it measure last?
//
//   HYPHEN_URL=https://hyphen.example.org HYPHEN_KEY=hyphen_app_… node examples/look.mjs ["Name of a site"]
import { Hyphen } from "@similie/command-center-sdk";

const hyphen = new Hyphen({ url: process.env.HYPHEN_URL, key: process.env.HYPHEN_KEY });
const [site] = process.argv.slice(2);

const { app, hyphen: server } = await hyphen.about();
console.log(`"${app.name}" on Hyphen ${server.version}. It may see ${app.sites ? `${app.sites.length} sites` : "the whole fleet"}.\n`);

for (const { name, devices, online } of await hyphen.sites.list()) console.log(`${name}: ${online} of ${devices} devices online`);

for await (const { device, values, reading } of hyphen.latest({ site })) {
  console.log(`\n${device.name} (${device.identity}), ${device.online ? "online" : "offline"}`);
  for (const { name, value, unit } of values) console.log(`  ${name}: ${value ?? "no reading"} ${value === null ? "" : unit}`);
  if (reading) console.log(`  measured ${reading.measuredAt ?? "at a time it didn't say"}, received ${reading.receivedAt}`);
}

const problems = await hyphen.problems.list({ site });
console.log(`\n${problems.length} open problems`);
for (const { device, kind, startedAt } of problems) console.log(`  ${device.name}: ${kind}, since ${startedAt}`);
