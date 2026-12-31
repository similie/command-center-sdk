// Every reading of one device since a moment, as lines of JSON. It doesn't matter how many there are.
//
//   HYPHEN_URL=… HYPHEN_KEY=… node examples/export.mjs "Name or identity" 2026-01-01T00:00:00Z > readings.jsonl
import { once } from "node:events";
import { Hyphen } from "@similie/command-center-sdk";

const hyphen = new Hyphen({ url: process.env.HYPHEN_URL, key: process.env.HYPHEN_KEY });
const [device, from] = process.argv.slice(2);
if (!device) throw new Error("Say which device");

let count = 0;
for await (const { measuredAt, receivedAt, late, values, content } of hyphen.device(device).readings({ from, order: "oldest" })) {
  if (!process.stdout.write(`${JSON.stringify({ measuredAt, receivedAt, late, values, content })}\n`)) await once(process.stdout, "drain");
  count++;
}
console.error(`${count} readings`);
