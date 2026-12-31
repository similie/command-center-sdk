// Prints what happens, until you press Ctrl+C. Stop it for a while and start it again: it goes on where it was.
//
//   HYPHEN_URL=… HYPHEN_KEY=… node examples/listen.mjs ["Name of a site"]
import { Hyphen } from "@similie/command-center-sdk";

const hyphen = new Hyphen({ url: process.env.HYPHEN_URL, key: process.env.HYPHEN_KEY });
const [site] = process.argv.slice(2);
const print = (at, name, ...rest) => console.log(at, name.padEnd(24), ...rest);

const listener = hyphen
  .listen("example", { site })
  .on("reading", ({ device, receivedAt, late, values }) =>
    print(receivedAt, device.name, values.map(({ name, value, unit }) => `${name} ${value ?? "–"} ${unit}`).join(", ") || "a reading", late ? "(late)" : ""),
  )
  .on("offline", (device, { at }) => print(at, device.name, `is offline, last heard at ${device.heardAt}`))
  .on("online", (device, { at }) => print(at, device.name, "is back"))
  .on("problem", ({ device, kind, endedAt }, { at }) => print(at, device.name, endedAt ? "is over:" : "problem:", kind))
  .on("gap", ({ from, to }) => console.log(`What happened from ${from} to ${to} is gone`))
  .on("error", (error, { stopped }) => {
    console.error(error.message);
    if (stopped) process.exitCode = 1;
  });

for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => listener.stop());
