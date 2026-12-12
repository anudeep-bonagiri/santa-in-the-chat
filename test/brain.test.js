import { test } from "node:test";
import assert from "node:assert/strict";
import { handle, drawNames, parseDate, parseBudget, normalizeCode } from "../lib/brain.js";
import { memoryStore } from "../lib/store.js";

const NOW = new Date("2026-12-12T22:00:00Z");
function seeded(seed = 7) { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }
const ctx = { now: NOW, rand: seeded(), siteUrl: "https://santa.example", number: "+15550001111" };
const send = (store, from, text, extra = {}) => handle(store, { from, text, chatId: "c-" + from, isGroup: false, ...extra }, ctx);
const textOf = (out) => out.map((o) => o.text).join("\n---\n");

test("parsers", () => {
  assert.equal(parseBudget("$30"), 30);
  assert.equal(parseBudget("about 25 bucks"), 25);
  assert.equal(parseBudget("none"), null);
  assert.equal(parseDate("Dec 24", NOW).iso, "2026-12-24");
  assert.equal(parseDate("12/20", NOW).iso, "2026-12-20");
  assert.equal(parseDate("christmas eve", NOW).iso, "2026-12-24");
  assert.equal(parseDate("Jan 2", NOW).iso, "2027-01-02");
  assert.equal(parseDate("blah", NOW), null);
  assert.equal(normalizeCode("join elf 4821"), "ELF-4821");
  assert.equal(normalizeCode("ELF-4821"), "ELF-4821");
});

test("draw is a derangement that respects exclusions", () => {
  const hs = ["a", "b", "c", "d", "e"];
  for (let i = 0; i < 200; i++) {
    const m = drawNames(hs, [["a", "b"], ["c", "d"]], seeded(i + 1));
    assert.ok(m);
    assert.deepEqual(Object.keys(m).sort(), hs);
    assert.deepEqual(Object.values(m).sort(), hs);
    for (const g of hs) assert.notEqual(m[g], g);
    assert.ok(m.a !== "b" && m.b !== "a" && m.c !== "d" && m.d !== "c");
  }
  assert.equal(drawNames(["a", "b"]), null);
  assert.equal(drawNames(["a", "b", "c"], [["a", "b"], ["b", "c"], ["a", "c"]]), null);
});

test("full exchange: setup, join, draw, ask, answer, wish, bought, remind", async () => {
  const st = memoryStore();
  let out = await send(st, "+1A", "START");
  assert.match(textOf(out), /Santa in the Chat/);
  out = await send(st, "+1A", "new");
  assert.match(textOf(out), /What should we call it/);
  out = await send(st, "+1A", "Bonagiri Family");
  assert.match(textOf(out), /budget/i);
  out = await send(st, "+1A", "seven");
  assert.match(textOf(out), /number/);
  out = await send(st, "+1A", "$30");
  out = await send(st, "+1A", "dec 24");
  assert.match(textOf(out), /your name/);
  out = await send(st, "+1A", "anu");
  const code = textOf(out).match(/JOIN ([A-Z]+-\d{4})/)[1];
  assert.match(out[0].text, /"Bonagiri Family" is ready \(\$30, Thu Dec 24\)/);
  assert.match(out[1].text, /santa\.example\/j\//);

  // Not enough people yet.
  out = await send(st, "+1A", "draw");
  assert.match(textOf(out), /at least 3/);

  out = await send(st, "+1B", `join ${code.toLowerCase().replace("-", " ")}`);
  assert.match(textOf(out), /What name/);
  out = await send(st, "+1B", "priya");
  assert.match(out[0].text, /You're in "Bonagiri Family"/);
  assert.equal(out[1].to, "+1A");
  assert.match(out[1].text, /Priya joined/);

  out = await send(st, "+1C", code);
  out = await send(st, "+1C", "Raj");
  out = await send(st, "+1D", "JOIN " + code);
  out = await send(st, "+1D", "Mom");
  out = await send(st, "+1D", "join " + code);
  assert.match(textOf(out), /already in/);

  out = await send(st, "+1B", "draw");
  assert.match(textOf(out), /Only the organizer/);
  out = await send(st, "+1B", "wish fuzzy socks, a mystery novel");
  assert.match(textOf(out), /Saved/);

  out = await send(st, "+1A", "exclude Priya and Raj");
  assert.match(textOf(out), /won't draw each other/);
  out = await send(st, "+1A", "who");
  assert.match(textOf(out), /4 in \(Anu, Priya, Raj, Mom\)/);

  out = await send(st, "+1A", "DRAW");
  const reveals = out.filter((o) => o.effect && o.effect.name === "invisible");
  assert.equal(reveals.length, 4);
  const assigned = {};
  for (const r of reveals) assigned[r.to] = r.text.match(/Secret Santa for (\w+)/)[1];
  assert.notEqual(assigned["+1B"], "Raj");
  assert.notEqual(assigned["+1C"], "Priya");
  for (const [h, n] of Object.entries(assigned)) assert.notEqual(n, { "+1A": "Anu", "+1B": "Priya", "+1C": "Raj", "+1D": "Mom" }[h]);
  const ex = await st.getExchange(code);
  // Priya's Santa sees her wishlist in the reveal.
  const priyaSanta = Object.keys(ex.assign).find((g) => ex.assign[g] === "+1B");
  assert.match(reveals.find((r) => r.to === priyaSanta).text, /fuzzy socks/);

  // Late joiner is turned away.
  out = await send(st, "+1E", "join " + code);
  out = await send(st, "+1E", "Zed");
  assert.match(textOf(out), /already drawn/);

  // Anonymous question and answer.
  const giver = "+1C";
  const giftee = ex.assign[giver];
  out = await send(st, giver, "ask what's your shoe size?");
  const toGiftee = out.find((o) => o.to === giftee);
  assert.match(toGiftee.text, /Your Secret Santa in "Bonagiri Family" asks/);
  assert.doesNotMatch(toGiftee.text, /Raj/);
  out = await send(st, giftee, "answer size 9!");
  const back = out.find((o) => o.to === giver);
  assert.match(back.text, /size 9/);

  // Wishlist update after the draw goes to that person's Santa.
  const momSanta = Object.keys(ex.assign).find((g) => ex.assign[g] === "+1D");
  out = await send(st, "+1D", "wish a good olive oil");
  assert.ok(out.find((o) => o.to === momSanta && /olive oil/.test(o.text)));

  out = await send(st, "+1B", "bought");
  assert.match(textOf(out), /1 of 4/);
  out = await send(st, "+1A", "remind");
  assert.equal(out.filter((o) => /Friendly nudge/.test(o.text)).length, 2);
  out = await send(st, "+1A", "giftee");
  assert.match(textOf(out), /you're Secret Santa for/);
});

test("group chat: start posts a code, stays quiet on chatter, never draws in public", async () => {
  const st = memoryStore();
  const g = { isGroup: true, chatId: "group-1" };
  let out = await send(st, "+1A", "Santa, start a secret santa for us", g);
  assert.match(textOf(out), /code is ([A-Z]+-\d{4})/);
  const code = textOf(out).match(/code is ([A-Z]+-\d{4})/)[1];
  out = await send(st, "+1B", "lol what is this", g);
  assert.equal(out.length, 0);
  out = await send(st, "+1B", "in", g);
  assert.match(textOf(out), new RegExp(`JOIN ${code}`));
  out = await send(st, "+1A", "draw", g);
  assert.match(textOf(out), /private/);
  // Organizer joins privately, others join, organizer draws, group gets the announcement.
  await send(st, "+1A", "join " + code); await send(st, "+1A", "Anu");
  await send(st, "+1B", "join " + code); await send(st, "+1B", "Priya");
  await send(st, "+1C", "join " + code); await send(st, "+1C", "Raj");
  out = await send(st, "+1A", "draw");
  assert.ok(out.find((o) => o.chatId === "group-1" && !o.to && /Names are drawn/.test(o.text)));
});

test("unknown text and setup guards", async () => {
  const st = memoryStore();
  let out = await send(st, "+1X", "asdf");
  assert.match(textOf(out), /NEW to start/);
  out = await send(st, "+1X", "join ELF-0000");
  assert.match(textOf(out), /couldn't find/);
  out = await send(st, "+1X", "new");
  out = await send(st, "+1X", "help");
  assert.match(textOf(out), /partway through/);
  out = await send(st, "+1X", "cancel");
  assert.match(textOf(out), /cancelled/);
});
