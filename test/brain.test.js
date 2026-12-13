import { test } from "node:test";
import assert from "node:assert/strict";
import { handle, drawNames, parseDate, parseBudget, normalizeCode, cleanName, formatNumber } from "../lib/brain.js";
import { mirrorOut } from "../lib/privacy.js";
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
  out = await send(st, "+1A", "Roommates");
  assert.match(textOf(out), /budget/i);
  out = await send(st, "+1A", "cheap");
  assert.match(textOf(out), /number/);
  out = await send(st, "+1A", "$30");
  out = await send(st, "+1A", "dec 24");
  assert.match(textOf(out), /your name/);
  out = await send(st, "+1A", "anu");
  const code = textOf(out).match(/JOIN ([A-Z]+-\d{4})/)[1];
  assert.match(out[0].text, /"Roommates" is ready \(\$30, Thu Dec 24\)/);
  assert.match(out[1].text, /santa\.example\/j\//);

  // Not enough people yet.
  out = await send(st, "+1A", "draw");
  assert.match(textOf(out), /at least 3/);

  out = await send(st, "+1B", `join ${code.toLowerCase().replace("-", " ")}`);
  assert.match(textOf(out), /What name/);
  out = await send(st, "+1B", "priya");
  assert.match(out[0].text, /You're in "Roommates"/);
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
  assert.match(toGiftee.text, /Your Secret Santa in "Roommates" asks/);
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
  const code = textOf(out).match(/JOIN ([A-Z]+-\d{4}) to \+1 \(555\) 000-1111 or tap https:\/\/santa\.example\/j\/\1/)[1];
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

test("feedback ask: never with the draw, once per person after BOUGHT or the organizer's first REMIND", async () => {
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
  assert.equal(nudges(out).length, 0, "the draw text is only about the draw");
  assert.match(out.find((o) => o.to === "+1A" && /Names drawn/.test(o.text)).text, /I never show anyone the full list\.( I told the group chat too\.)?$/);

  out = await send(st, "+1A", "remind");
  assert.equal(nudges(out).length, 1);
  assert.equal(nudges(out)[0].to, "+1A");
  assert.match(nudges(out)[0].text, /^Nudged 3 people who haven't bought yet\. I didn't say who reminded them\.\nHow did that go\?/);
  out = await send(st, "+1A", "remind");
  assert.equal(nudges(out).length, 0, "only the first REMIND");
  out = await send(st, "+1A", "bought");
  assert.equal(nudges(out).length, 0, "the organizer was already asked");

  out = await send(st, "+1B", "bought");
  assert.equal(out[0].text, `Nice 🎁 Marked as bought. 2 of 4 gifts are ready.\n${NUDGE}`);
  out = await send(st, "+1B", "bought");
  assert.equal(nudges(out).length, 0, "never asked twice");

  // Bo organizes his own exchange later: already asked, so not again.
  const c2 = await newExchange("+1B", "Bo");
  await join("+1C", c2, "Cy"); await join("+1D", c2, "Di");
  await send(st, "+1B", "draw");
  out = await send(st, "+1B", "remind");
  assert.equal(nudges(out).length, 0, "once per person, ever");
  assert.deepEqual((await st.getUser("+1B")).asked, ["bought"]);
});

// Sets up an exchange organized by `org` with the given members, by text. Returns the join code.
async function setUp(st, org, orgName, members) {
  await send(st, org, "new"); await send(st, org, "Fam"); await send(st, org, "20"); await send(st, org, "dec 24");
  const code = textOf(await send(st, org, orgName)).match(/JOIN ([A-Z]+-\d{4})/)[1];
  for (const [h, n] of members) { await send(st, h, "join " + code); await send(st, h, n); }
  return code;
}

test("STOP always opts out, even halfway through a setup or a feedback note", async () => {
  const st = memoryStore();
  await send(st, "+1S", "new");
  let out = await send(st, "+1S", "STOP");
  assert.equal(out[0].text, "Okay, I won't text you again. Text START anytime to come back.");
  let u = await st.getUser("+1S");
  assert.equal(u.stopped, true);
  assert.equal(u.step, null);

  await send(st, "+1T", "FEEDBACK");
  out = await send(st, "+1T", "stop");
  assert.match(out[0].text, /won't text you again/);
  assert.equal((await st.listFeedback(50)).length, 0, "STOP is never saved as a note");
  u = await st.getUser("+1T");
  assert.equal(u.stopped, true);
  // CANCEL still just cancels.
  await send(st, "+1U", "new");
  out = await send(st, "+1U", "cancel");
  assert.match(out[0].text, /cancelled/);
  assert.notEqual((await st.getUser("+1U")).stopped, true);
});

test("DRAW skips people who texted STOP and tells the organizer who, by first name", async () => {
  const st = memoryStore();
  const code = await setUp(st, "+1A", "Anu", [["+1B", "Bo"], ["+1C", "Cy"], ["+1D", "Dana Smith"]]);
  await send(st, "+1D", "STOP");
  const out = await send(st, "+1A", "draw");
  const reveals = out.filter((o) => o.effect && o.effect.name === "invisible");
  assert.deepEqual(reveals.map((o) => o.to).sort(), ["+1A", "+1B", "+1C"]);
  assert.ok(!out.some((o) => o.to === "+1D"));
  const confirm = out.find((o) => /Names drawn for 3 people!/.test(o.text));
  assert.match(confirm.text, /\nI left out Dana because they texted STOP\./);
  const ex = await st.getExchange(code);
  assert.ok(!("+1D" in ex.assign) && !Object.values(ex.assign).includes("+1D"));

  // Dana comes back after the draw: she's told plainly she's not in this one.
  const back = await send(st, "+1D", "giftee");
  assert.match(back[0].text, /^You'd texted STOP before names were drawn for "Fam", so you're not in this one\./);
});

test("DRAW with too few people left after STOP says so", async () => {
  const st = memoryStore();
  await setUp(st, "+1A", "Anu", [["+1B", "Bo"], ["+1C", "Cy"]]);
  await send(st, "+1C", "stop");
  const out = await send(st, "+1A", "draw");
  assert.match(out[0].text, /^I need at least 3 people to draw\. 3 joined, but Cy texted STOP, so only 2 can take part\. Forward this:/);
});

test("ASK to a giftee who stopped, and ANSWER to a Santa who stopped, say so honestly", async () => {
  const st = memoryStore();
  const code = await setUp(st, "+1A", "Anu", [["+1B", "Bo"], ["+1C", "Cy"]]);
  await send(st, "+1A", "draw");
  const ex = await st.getExchange(code);
  const giftee = ex.assign["+1B"];
  await send(st, "+1B", "ask what size are you?");
  await send(st, giftee, "STOP");
  let out = await send(st, "+1B", "ask any allergies?");
  assert.equal(out.length, 1);
  assert.equal(out[0].text, `Sorry, ${{ "+1A": "Anu", "+1C": "Cy" }[giftee]} has left this Secret Santa, so I can't pass your question along.`);

  // The giftee comes back and answers, but now their Santa has stopped.
  await send(st, "+1B", "STOP");
  out = await send(st, giftee, "answer size M");
  assert.deepEqual(out.map((o) => o.text), ["Sorry, your Santa has left this Secret Santa, so I can't pass that along."]);
});

test("REMIND counts only the people it actually texted", async () => {
  const st = memoryStore();
  await setUp(st, "+1A", "Anu", [["+1B", "Bo"], ["+1C", "Cy"], ["+1D", "Di"], ["+1E", "Ed"]]);
  await send(st, "+1E", "STOP"); // before the draw: not in it at all
  await send(st, "+1A", "draw");
  await send(st, "+1D", "STOP"); // after the draw: in it, but can't be texted
  let out = await send(st, "+1A", "remind");
  assert.deepEqual(out.filter((o) => /Friendly nudge/.test(o.text)).map((o) => o.to).sort(), ["+1B", "+1C"]);
  assert.equal(out.find((o) => o.to === "+1A").text, "Nudged 2 people who haven't bought yet. I didn't say who reminded them. 1 more hasn't bought but texted STOP, so I left them out.\nHow did that go? Text FEEDBACK and a note anytime.");
  await send(st, "+1B", "bought"); await send(st, "+1C", "bought");
  out = await send(st, "+1A", "remind");
  assert.deepEqual(out.map((o) => o.text), ["Nobody to nudge. 1 more hasn't bought but texted STOP, so I left them out."]);
  out = await send(st, "+1A", "who");
  assert.match(out[0].text, /Names are drawn\. 2 of 4 have bought their gift\./);
});

test("EXCLUDE test-runs a draw first and refuses a rule that would make DRAW impossible", async () => {
  const st = memoryStore();
  const code = await setUp(st, "+1A", "Anu", [["+1B", "Bo"], ["+1C", "Cy"]]);
  // With 3 people, any pair kept apart leaves no draw.
  let out = await send(st, "+1A", "exclude Bo and Cy");
  assert.equal(out[0].text, "I can't add that one: with only 3 people, keeping any two apart leaves no way to draw. Get more people to join, or text EXCLUDE NONE to clear the others.");
  assert.deepEqual((await st.getExchange(code)).exclusions, []);

  await send(st, "+1D", "join " + code); await send(st, "+1D", "Di");
  out = await send(st, "+1A", "exclude Bo and Cy");
  assert.equal(out[0].text, "Got it: Bo and Cy won't draw each other.");
  out = await send(st, "+1A", "exclude cy & bo");
  assert.equal(out[0].text, "Cy and Bo are already kept apart.");
  out = await send(st, "+1A", "exclude Bo and Di");
  assert.equal(out[0].text, "Got it: Bo and Di won't draw each other.");
  // Bo can now only draw Anu, and Anu can't be kept from Bo too.
  out = await send(st, "+1A", "exclude Bo and Anu");
  assert.equal(out[0].text, "I can't add that one: Bo would have nobody left to draw. Get more people to join, or text EXCLUDE NONE to clear the others.");
  assert.equal((await st.getExchange(code)).exclusions.length, 2);

  // Bare EXCLUDE lists the rules and the way out.
  out = await send(st, "+1A", "exclude");
  assert.equal(out[0].text, "Send EXCLUDE and two names, like EXCLUDE Sam and Alex. They won't draw each other.\nRight now: Bo and Cy; Bo and Di. EXCLUDE NONE clears them.");

  // UNEXCLUDE a pair, UNEXCLUDE a person, EXCLUDE NONE.
  out = await send(st, "+1A", "unexclude Bo and Cy");
  assert.equal(out[0].text, "Okay, Bo and Cy can draw each other again.");
  out = await send(st, "+1A", "unexclude Cy");
  assert.equal(out[0].text, "Cy wasn't kept apart from anyone.");
  await send(st, "+1A", "exclude Cy and Di");
  out = await send(st, "+1A", "unexclude Di");
  assert.equal(out[0].text, "Okay, Di can draw anyone again.");
  assert.deepEqual((await st.getExchange(code)).exclusions, []);
  await send(st, "+1A", "exclude Bo and Cy");
  out = await send(st, "+1A", "EXCLUDE NONE");
  assert.equal(out[0].text, "Cleared all exclusions. Anyone can draw anyone now.");
  out = await send(st, "+1A", "exclude none");
  assert.equal(out[0].text, "There are no exclusions to clear. Anyone can draw anyone.");
  out = await send(st, "+1B", "exclude none");
  assert.match(out[0].text, /^Only the organizer/);
});

test("DRAW with impossible exclusions after a STOP explains why and how to fix it", async () => {
  const st = memoryStore();
  await setUp(st, "+1A", "Anu", [["+1B", "Bo"], ["+1C", "Cy"], ["+1D", "Di"]]);
  await send(st, "+1A", "exclude Bo and Cy");
  await send(st, "+1D", "STOP");
  const out = await send(st, "+1A", "draw");
  assert.equal(out[0].text, "Those exclusions make a fair draw impossible right now: with only 3 people, keeping any two apart leaves no way to draw. Text EXCLUDE NONE to clear them, UNEXCLUDE and a name to free one person up, or get more people to join.");
  assert.equal(mirrorOut(out[0].text), "Those exclusions make a fair draw impossible right now. Text EXCLUDE NONE to clear them, UNEXCLUDE and a name to free one person up, or get more people to join.");
});

test("drawNames finds a valid draw when one exists, and says null fast when none does", () => {
  // Everyone is kept apart except neighbours on the ring a-b-c-d-e-a, so only the two ring directions are valid.
  const hs = ["a", "b", "c", "d", "e"];
  const allowed = new Set(["a>b", "b>c", "c>d", "d>e", "e>a"]);
  const ex = [];
  for (const g of hs) for (const r of hs) if (g < r && !allowed.has(`${g}>${r}`) && !allowed.has(`${r}>${g}`)) ex.push([g, r]);
  for (let i = 0; i < 20; i++) {
    const m = drawNames(hs, ex, seeded(i + 3));
    assert.ok(m);
    for (const g of hs) assert.ok(m[g] !== g && !ex.some(([x, y]) => (x === g && y === m[g]) || (y === g && x === m[g])));
  }
  // 30 people where one person is kept from everyone: no draw, and no exponential search.
  const big = Array.from({ length: 30 }, (_, i) => "p" + i);
  const t0 = Date.now();
  assert.equal(drawNames(big, big.slice(1).map((h) => ["p0", h]), seeded(1)), null);
  assert.ok(Date.now() - t0 < 500);
});

test("plain-English phrases and typos: Santa says what it did", async () => {
  const st = memoryStore();
  const code = await setUp(st, "+1A", "Anu", [["+1B", "Bo"]]);
  // A typo'd JOIN with a code joins.
  let out = await send(st, "+1C", `joni ${code}`);
  assert.match(out[0].text, /^Found "Fam"/);
  await send(st, "+1C", "Cy");

  // "got it" before the draw is just "okay".
  out = await send(st, "+1B", "got it");
  assert.equal(out[0].text, "🎄 Anytime! HELP shows everything I can do.");
  out = await send(st, "+1B", "my wishlist is fuzzy socks, a mystery novel");
  assert.equal(out[0].text, "Saved your wishlist 📝 Your Santa gets it the moment names are drawn.\nYour wishlist: fuzzy socks, a mystery novel");
  assert.equal((await st.getExchange(code)).members.find((m) => m.handle === "+1B").wish, "fuzzy socks, a mystery novel");
  out = await send(st, "+1B", "add matcha to my wishlist");
  assert.match(out[0].text, /\nYour wishlist: fuzzy socks, a mystery novel, matcha$/);
  out = await send(st, "+1A", "what's the budget?");
  assert.equal(out[0].text, "The budget is $20 a gift.");

  // "can I add grandma" explains how people join, with the invite to forward.
  out = await send(st, "+1A", "can I add grandma?");
  assert.equal(out[0].text, "I can't add people myself: Grandma joins by texting me from their own phone. Forward them the next message.");
  assert.match(out[1].text, new RegExp(`^Join our Secret Santa "Fam".*JOIN ${code}.*santa\\.example/j/${code}`));

  out = await send(st, "+1A", "draww");
  assert.ok(out.some((o) => /Names drawn for 3 people!/.test(o.text)));

  out = await send(st, "+1B", "hi santa, who am I buying for?");
  assert.match(out[0].text, /you're Secret Santa for/);
  assert.equal(out[0].effect.name, "invisible");
  out = await send(st, "+1B", "who's my secret santa?");
  assert.equal(out[0].text, "That's the one secret I keep 🤫 You'll find out at the swap.");

  out = await send(st, "+1B", "I bought it!");
  assert.match(out[0].text, /^Nice 🎁 Marked as bought\. 1 of 3 gifts are ready\.\nNot bought yet\? Text NOT BOUGHT\./);
  out = await send(st, "+1B", "not bought");
  assert.equal(out[0].text, "Okay, marked as not bought yet. Text BOUGHT once it is.");
  assert.equal(((await st.getExchange(code)).bought || {})["+1B"], undefined);
  out = await send(st, "+1B", "got it");
  assert.match(out[0].text, /^Nice 🎁 Marked as bought\./, "after the draw, got it marks the gift");
});

test("an unmatched question from someone with a giftee is offered to the giftee, sent only on YES", async () => {
  const st = memoryStore();
  const code = await setUp(st, "+1A", "Anu", [["+1B", "Bo"], ["+1C", "Cy"]]);
  // Before the draw a question gets the usual nudge, not an offer.
  let out = await send(st, "+1B", "what should I get?");
  assert.doesNotMatch(out[0].text, /Reply YES/);
  await send(st, "+1A", "draw");
  const giftee = (await st.getExchange(code)).assign["+1B"];

  out = await send(st, "+1B", "what should I get her? she likes gardening");
  assert.deepEqual(out.map((o) => [o.to, o.text]), [["+1B", "Want me to ask your giftee that, without your name? Reply YES."]]);
  out = await send(st, "+1B", "yes");
  const q = out.find((o) => o.to === giftee);
  assert.equal(q.text, `🎅 Your Secret Santa in "Fam" asks:\n"what should I get her? she likes gardening"\nText ANSWER and your reply. I'll pass it back without telling you who asked.`);
  assert.match(out.find((o) => o.to === "+1B").text, /anonymously/);

  // NO drops it, and anything else moves on without sending.
  await send(st, "+1B", "does she like tea?");
  out = await send(st, "+1B", "no");
  assert.deepEqual(out.map((o) => o.text), ["Okay, I won't send it. Text ASK and a question anytime."]);
  await send(st, "+1B", "is he tall?");
  out = await send(st, "+1B", "help");
  assert.match(out[0].text, /^Here's what I can do:/);
  out = await send(st, "+1B", "yes");
  assert.ok(!out.some((o) => o.to === giftee), "a later yes sends nothing");
  assert.equal((await st.getUser("+1B")).pendingAsk, undefined);
});

test("budgets in words and dates in plain English", () => {
  for (const [t, n] of [["thirty", 30], ["$30", 30], ["30 dollars", 30], ["twenty-five", 25], ["about twenty five bucks", 25], ["a hundred", 100], ["1,000", 1000], ["$30.50", 31]]) assert.equal(parseBudget(t), n, t);
  for (const t of ["cheap", "none", "", "$0", "20000"]) assert.equal(parseBudget(t), null, t);
  // NOW is Sat Dec 12 2026.
  const iso = (t) => { const d = parseDate(t, NOW); return d && !d.past ? d.iso : d; };
  assert.equal(iso("christmas eve"), "2026-12-24");
  assert.equal(iso("Christmas"), "2026-12-25");
  assert.equal(iso("new year’s eve"), "2026-12-31");
  assert.equal(iso("tomorrow"), "2026-12-13");
  assert.equal(iso("next friday"), "2026-12-18");
  assert.equal(iso("friday"), "2026-12-18");
  assert.equal(iso("next saturday"), "2026-12-19");
  assert.equal(iso("12/24"), "2026-12-24");
  assert.equal(iso("12/24/26"), "2026-12-24");
  assert.equal(iso("24th of December"), "2026-12-24");
  assert.equal(parseDate("tomorrow", NOW).label, "Sun Dec 13");
  // Late evening in the US is already the next day in UTC: "tomorrow" still means the US tomorrow.
  assert.equal(parseDate("tomorrow", new Date("2026-12-13T03:00:00Z")).iso, "2026-12-13");
  // Past dates are flagged, not rolled to next year. Early next year still counts as coming up.
  assert.deepEqual(parseDate("Dec 5", NOW), { iso: "2026-12-05", label: "Dec 5", past: true });
  assert.equal(parseDate("12/24/2025", NOW).past, true);
  assert.equal(iso("Jan 2"), "2027-01-02");
  assert.equal(parseDate("Feb 30", NOW), null);
});

test("a past swap date asks again, in setup and with DATE", async () => {
  const st = memoryStore();
  await send(st, "+1A", "new"); await send(st, "+1A", "Roommates");
  let out = await send(st, "+1A", "thirty");
  assert.match(out[0].text, /When do you swap gifts/);
  out = await send(st, "+1A", "dec 5");
  assert.equal(out[0].text, "Dec 5 has already passed. When do you swap gifts? (like Dec 24 or 12/24, or SKIP)");
  out = await send(st, "+1A", "next friday");
  assert.match(out[0].text, /your name/);
  out = await send(st, "+1A", "Anu");
  assert.match(out[0].text, /"Roommates" is ready \(\$30, Fri Dec 18\)/);
  out = await send(st, "+1A", "date 12/1");
  assert.equal(out[0].text, "Dec 1 has already passed. Send DATE and a day that's coming up, like DATE Dec 24.");
  out = await send(st, "+1A", "date christmas eve");
  assert.equal(out[0].text, "Gift swap set for Thu Dec 24.");
  out = await send(st, "+1A", "budget forty dollars");
  assert.equal(out[0].text, "Budget set to $40.");
  assert.equal(mirrorOut("Dec 1 has already passed. Send DATE and a day that's coming up, like DATE Dec 24."), "Dec 1 has already passed. Send DATE and a day that's coming up, like DATE Dec 24.");
});

test("cleanName keeps accents and only capitalizes first letters", async () => {
  assert.equal(cleanName("José Ñúñez"), "José Ñúñez");
  assert.equal(cleanName("josé ñúñez"), "José Ñúñez");
  assert.equal(cleanName("  émile   mcKenzie "), "Émile McKenzie");
  assert.equal(cleanName("mary-jane o'brien"), "Mary-Jane O'brien");
  assert.equal(cleanName("Jose\u0301"), "José", "a decomposed accent is kept");
  assert.equal(cleanName("🎅🎄"), null);
  const st = memoryStore();
  const code = await setUp(st, "+1A", "anu", [["+1B", "josé ñúñez"]]);
  assert.deepEqual((await st.getExchange(code)).members.map((m) => m.name), ["Anu", "José Ñúñez"]);
});

test("Santa's number is written +1 (415) 294-7150 in invites and join lines", async () => {
  assert.equal(formatNumber("+14152947150"), "+1 (415) 294-7150");
  assert.equal(formatNumber("4152947150"), "+1 (415) 294-7150");
  assert.equal(formatNumber("+1 (Santa)"), "+1 (Santa)");
  const st = memoryStore();
  const c = { ...ctx, number: "+14152947150" };
  await handle(st, { from: "+1A", text: "new Fam", chatId: "c", isGroup: false }, c);
  await handle(st, { from: "+1A", text: "20", chatId: "c", isGroup: false }, c);
  await handle(st, { from: "+1A", text: "dec 24", chatId: "c", isGroup: false }, c);
  const out = await handle(st, { from: "+1A", text: "Anu", chatId: "c", isGroup: false }, c);
  assert.match(out[1].text, /Text JOIN [A-Z]+-\d{4} to \+1 \(415\) 294-7150 or tap/);
});

test("example names carry no real surname", async () => {
  const st = memoryStore();
  let out = await send(st, "+1N", "new");
  assert.equal(out[0].text, 'Let\'s set it up. What should we call it? (like "Roommates" or "Office Elves")');
  out = await send(st, "+1N", "   ");
  assert.doesNotMatch(textOf(out), /Bonagiri/);
});

test("someone in two exchanges hears which one each change went to", async () => {
  const st = memoryStore();
  const c1 = await setUp(st, "+1A", "Anu", [["+1B", "Bo"], ["+1C", "Cy"]]);
  // One exchange: no name in the confirmations.
  assert.equal((await send(st, "+1B", "wish socks"))[0].text, "Saved your wishlist 📝 Your Santa gets it the moment names are drawn.");
  assert.equal((await send(st, "+1A", "budget 25"))[0].text, "Budget set to $25.");
  // Anu starts a second one called Roommates. Now confirmations name it.
  await send(st, "+1A", "new"); await send(st, "+1A", "Roommates"); await send(st, "+1A", "none");
  const c2 = textOf(await send(st, "+1A", "skip")).match(/JOIN ([A-Z]+-\d{4})/)[1];
  assert.notEqual(c1, c2);
  assert.equal((await send(st, "+1A", "wish a scarf"))[0].text, "Saved your wishlist to Roommates 📝 Your Santa gets it the moment names are drawn.");
  assert.equal((await send(st, "+1A", "budget 30"))[0].text, "Budget for Roommates set to $30.");
  assert.equal((await send(st, "+1A", "date dec 23"))[0].text, "Gift swap for Roommates set for Wed Dec 23.");
  for (const [h, n] of [["+1B", "Bo"], ["+1D", "Di"]]) { await send(st, h, "join " + c2); if (n === "Di") await send(st, h, n); }
  await send(st, "+1E", "join " + c2); await send(st, "+1E", "Ed");
  assert.equal((await send(st, "+1A", "exclude Bo and Di"))[0].text, "Got it: Bo and Di won't draw each other in Roommates.");
  const drawn = await send(st, "+1A", "draw");
  assert.match(drawn.find((o) => o.to === "+1A" && /Names drawn/.test(o.text)).text, /^🎄 Names drawn for 4 people in Roommates! /);
  assert.match((await send(st, "+1B", "bought"))[0].text, /^Nice 🎁 Marked as bought in Roommates\. 1 of 4 gifts are ready\./);
  // The mirror hides the exchange name.
  for (const t of ["Saved your wishlist to Roommates 📝 Your Santa just got it.", "Budget for Roommates set to $30.", "Gift swap for Roommates set for Wed Dec 23.", "Nice 🎁 Marked as bought in Roommates. 1 of 4 gifts are ready.", "🎄 Names drawn for 4 people in Roommates! Everyone just got their person."]) {
    const shown = mirrorOut(t);
    assert.doesNotMatch(shown, /Roommates/, shown);
    assert.notEqual(shown, "[reply]", t);
    assert.equal(mirrorOut(shown), shown);
  }
  assert.equal(mirrorOut("Saved your wishlist to Roommates 📝 Your Santa just got it."), "Saved your wishlist to [group] 📝 Your Santa just got it.");
});
