import { getStore, json } from "../lib/runtime.js";

// The last five turns on the real iMessage line, redacted. Falls back to web-tester turns before the line has traffic.
export async function GET() {
  const store = await getStore();
  let turns = await store.recentTurns(5, "linq");
  let source = "linq";
  if (!turns.length) { turns = await store.recentTurns(5, "web"); source = "web"; }
  return json({ source, redacted: true, turns: turns.map((t) => ({ at: t.at, dir: t.dir, kind: t.kind, text: t.text })) });
}
