// Runs a function of a device, or asks it for a variable. A real device in the field does it.
//
//   HYPHEN_URL=… HYPHEN_KEY=… node examples/order.mjs "Name or identity"                    what it has
//   HYPHEN_URL=… HYPHEN_KEY=… node examples/order.mjs "Name or identity" ask battery
//   HYPHEN_URL=… HYPHEN_KEY=… node examples/order.mjs "Name or identity" run openGate 40
import { Hyphen } from "@similie/command-center-sdk";

const hyphen = new Hyphen({ url: process.env.HYPHEN_URL, key: process.env.HYPHEN_KEY });
const [name, what, which, value] = process.argv.slice(2);
if (!name) throw new Error("Say which device");
const device = hyphen.device(name);

if (!what) {
  const { functions, variables, online } = await device.get();
  console.log(online ? "It is online." : "It is offline.");
  for (const { name, description, forApps } of functions) console.log(`run ${name}${forApps ? "" : " (only for people)"}  ${description ?? ""}`);
  for (const { name, description } of variables) console.log(`ask ${name}  ${description ?? ""}`);
} else {
  try {
    const { answer, unit } = what === "ask" ? await device.ask(which) : await device.run(which, value);
    console.log(`It answered ${answer}${unit ? ` ${unit}` : ""}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
