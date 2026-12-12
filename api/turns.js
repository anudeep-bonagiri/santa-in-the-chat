import { getStore, json } from "../lib/runtime.js";
import { redact } from "../lib/privacy.js";

// The last five turns on the real iMessage line, redacted. Falls back to web-tester turns before the line has traffic.
// Text is redacted again on read, so rows stored before a redaction rule existed (like join codes) never leak.
export async function GET() {
  const store = await getStore();
  let turns = await store.recentTurns(5, "linq");
  let source = "linq";
  if (!turns.length) { turns = await store.recentTurns(5, "web"); source = "web"; }
  return json({ source, redacted: true, turns: turns.map((t) => ({ at: t.at, dir: t.dir, kind: t.kind, text: redact(t.text, [], { quoted: t.dir === "out" }) })) });
}
