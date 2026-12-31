// Stands in for Command Center. It keeps what it was asked, and answers as a test wants.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after } from "node:test";
import { Hyphen, type Settings } from "@similie/command-center-sdk";

export const KEY = `hyphen_app_${"k".repeat(43)}`;
export type Answer = (req: IncomingMessage, res: ServerResponse) => unknown;

/** What `answer` returns is the answer, unless it wrote one itself. */
export const pretend = async (answer: Answer, settings: Partial<Settings> = {}) => {
  const asked: { url: string; headers: IncomingMessage["headers"]; at: number }[] = [];
  const server = createServer(async (req, res) => {
    asked.push({ url: req.url!, headers: req.headers, at: Date.now() });
    const body = await answer(req, res);
    if (body !== undefined && !res.headersSent) res.setHeader("content-type", "application/json").end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  after(() => void (server.closeAllConnections(), server.close()));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { asked, url, hyphen: new Hyphen({ url, key: KEY, ...settings }) };
};

export const say = (status: number, body: unknown, headers: Record<string, string> = {}): Answer => (_req, res) =>
  void res.writeHead(status, { "content-type": "application/json", ...headers }).end(typeof body === "string" ? body : JSON.stringify(body));

/** Numbers, in parts as Hyphen gives them. */
export const numbers = (count: number): Answer => (req) => {
  const { searchParams } = new URL(req.url!, "http://x");
  const from = Number(searchParams.get("cursor") ?? 0);
  const to = Math.min(count, from + Number(searchParams.get("limit")));
  return { items: Array.from({ length: to - from }, (_, i) => from + i), next: to < count ? String(to) : null };
};
