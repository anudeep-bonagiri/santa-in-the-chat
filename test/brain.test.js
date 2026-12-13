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
  const code = textOf(out).match(/JOIN ([A-Z]+-\d{4}) to \+15550001111 or tap https:\/\/santa\.example\/j\/\1/)[1];
  // Group posts carry the chat id and no handle, so they land in the group.
  assert.deepEqual(out.map((o) => [o.chatId, o.to]), [["group-1", undefined]]);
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

test("FEEDBACK: note, bare then note, cancel, group refusal, phone redaction", async () => {
  const st = memoryStore();
  let out = await send(st, "+1A", "FEEDBACK the draw felt slow");
  assert.equal(out.length, 1);
  assert.equal(out[0].text, "Thanks! Your note went straight to the team.");
  let fb = await st.listFeedback(50);
  assert.equal(fb.length, 1);
  assert.equal(fb[0].text, "the draw felt slow");
  assert.match(fb[0].handle, /^[0-9a-f]{16}$/);

  // Bare FEEDBACK asks, then the next message is the note.
  out = await send(st, "+1A", "feedback");
  assert.equal(out[0].text, "What should Santa do better? Reply with your note.");
  out = await send(st, "+1A", "Let me pick the swap date later");
  assert.equal(out[0].text, "Thanks! Your note went straight to the team.");
  fb = await st.listFeedback(50);
  assert.equal(fb.length, 2);
  assert.equal(fb[0].text, "Let me pick the swap date later");
  out = await send(st, "+1A", "asdf");
  assert.match(textOf(out), /NEW to start/);

  // CANCEL leaves the step and saves nothing.
  await send(st, "+1A", "FEEDBACK");
  out = await send(st, "+1A", "cancel");
  assert.equal(out[0].text, "Okay, no note sent. Text FEEDBACK anytime.");
  out = await send(st, "+1A", "never mind");
  assert.doesNotMatch(textOf(out), /team/);
  assert.equal((await st.listFeedback(50)).length, 2);

  // Group chats get pointed to a private text.
  out = await send(st, "+1B", "feedback this is great", { isGroup: true, chatId: "group-9" });
  assert.equal(out[0].text, "Thanks! Text me FEEDBACK in a private chat, not the group, and I'll pass your note to the team.");
  assert.equal((await st.listFeedback(50)).length, 2);

  // Mid-setup, a note saves and the setup carries on.
  await send(st, "+1D", "new");
  out = await send(st, "+1D", "FEEDBACK naming is hard");
  assert.match(out[0].text, /went straight to the team\.\n\(You're partway through a setup/);
  out = await send(st, "+1D", "Office Elves");
  assert.match(textOf(out), /budget/i);

  // Phone numbers and emails inside a note are redacted before saving; raw handles never stored.
  await send(st, "+1C", "FEEDBACK call me at (210) 555-0134 or me@x.com");
  fb = await st.listFeedback(1);
  assert.match(fb[0].text, /^call me at \(?\[phone\] or \[email\]$/);
  assert.doesNotMatch(JSON.stringify(await st.listFeedback(50)), /\+1[A-D]|210|0134|me@x/);
  await send(st, "+1C", "FEEDBACK JOIN star-6182 failed from https://santa.example/j/STAR-6182");
  assert.equal((await st.listFeedback(1))[0].text, "JOIN [code] failed from https://santa.example/j/[code]");
});

test("feedback ask: once after DRAW, after BOUGHT only if never asked, at most twice per person", async () => {
  const st = memoryStore();
  const NUDGE = "How did that go? Text FEEDBACK and a note anytime.";
  const nudges = (out) => out.filter((o) => o.text.includes(NUDGE));
  const newExchange = async (org, name) => {
    await send(st, org, "new"); await send(st, org, "Fam"); await send(st, org, "20");
    let out = await send(st, org, "dec 24");
    if (/your name/.test(textOf(out))) out = await send(st, org, name);
    return textOf(out).match(/JOIN ([A-Z]+-\d{4})/)[1];
  };
  const join = async (h, code, name) => {
    const out = await send(st, h, "join " + code);
    if (/What name/.test(textOf(out))) await send(st, h, name);
  };

  const c1 = await newExchange("+1A", "Anu");
  await join("+1B", c1, "Bo"); await join("+1C", c1, "Cy"); await join("+1D", c1, "Di");
  let out = await send(st, "+1A", "draw");
  assert.equal(nudges(out).length, 1);
  assert.equal(nudges(out)[0].to, "+1A");
  assert.match(nudges(out)[0].text, /Names drawn for 4 people![^\n]*\nHow did that go\?/);

  out = await send(st, "+1A", "bought");
  assert.equal(nudges(out).length, 0, "organizer was already asked at the draw");
  out = await send(st, "+1B", "bought");
  assert.equal(out[0].text, `Nice 🎁 Marked as bought. 2 of 4 gifts are ready.\n${NUDGE}`);
  out = await send(st, "+1B", "bought");
  assert.equal(nudges(out).length, 0, "never asked twice for BOUGHT");

  // Bo organizes his own exchange: asked after that draw (second and last time).
  const c2 = await newExchange("+1B", "Bo");
  await join("+1C", c2, "Cy"); await join("+1D", c2, "Di");
  out = await send(st, "+1B", "draw");
  assert.equal(nudges(out).length, 1);
  const c3 = await newExchange("+1B", "Bo");
  await join("+1C", c3, "Cy"); await join("+1D", c3, "Di");
  out = await send(st, "+1B", "draw");
  assert.match(textOf(out), /Names drawn/);
  assert.equal(nudges(out).length, 0, "at most twice per person");
  assert.deepEqual((await st.getUser("+1B")).asked, ["bought", "draw"]);
});
