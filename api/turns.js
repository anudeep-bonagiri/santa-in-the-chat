import { getStore, json } from "../lib/runtime.js";
import { mirrorIn, mirrorOut } from "../lib/privacy.js";

// The last five turns on the real iMessage line. Falls back to web-tester turns before the line has traffic.
// The mirror is an allowlist, applied again on read so rows stored under older rules never leak:
// inbound shows only a known command word plus a placeholder, outbound is rebuilt from Santa's fixed wording.
export async function GET() {
  const store = await getStore();
  let turns = await store.recentTurns(5, "linq");
  let source = "linq";
  if (!turns.length) { turns = await store.recentTurns(5, "web"); source = "web"; }
  return json({ source, redacted: true, turns: turns.map((t) => ({ at: t.at, dir: t.dir, kind: t.kind, text: t.dir === "in" ? mirrorIn(t.text) : mirrorOut(t.text) })) });
}
