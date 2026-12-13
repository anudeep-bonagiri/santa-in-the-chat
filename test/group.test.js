// Group chat behaviour, end to end through api/webhook.js with signed fake Linq payloads.
// Linq sends are stubbed and recorded by postInbound, so no real message is ever sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { postInbound } from "./linq-fake.js";

delete process.env.DATABASE_URL;
process.env.SITE_URL = "https://santa.example";
process.env.LINQ_NUMBER = "+14155550000";
const { getStore } = await import("../lib/runtime.js");

const A = "+12105550101", B = "+12105550102", C = "+12105550103", D = "+12105550104";
const SANTA = "+14155550000";
const SANTA_TEXT = "+1 (415) 555-0000";

// Every text Santa sends anywhere in these tests: short, and never an em or en dash.
async function post(opts) {
  const { res, sent } = await postInbound(opts);
  assert.equal(res.status, 200);
  for (const s of sent) assert.doesNotMatch(s.text, /[—–]/, `dash in: ${s.text}`);
  return sent;
}
const group = (gid, from, text, extra = {}) => post({ text, from, chatId: gid, isGroup: true, ...extra });
const dm = (from, text) => post({ text, from, chatId: "dm-" + from });
const joinLine = (code) => `text JOIN ${code} to ${SANTA_TEXT} or tap https://santa.example/j/${code}`;
const toGroup = (sent, gid) => sent.filter((s) => s.chatId === gid);

async function start(gid, from = A) {
  const sent = await group(gid, from, "start a secret santa");
  return sent[0].text.match(/JOIN ([A-Z]+-\d{4})/)[1];
}
// Returns every send from both texts. Someone Santa already knows joins on the first one.
async function joinPrivately(from, code, name) {
  return [...(await dm(from, "JOIN " + code)), ...(await dm(from, name))];
}
async function drawnGroup(gid) {
  const code = await start(gid);
  await joinPrivately(A, code, "Anu Bonagiri");
  await joinPrivately(B, code, "Priya");
  await joinPrivately(C, code, "Raj");
  return code;
}

test("group start: the reply goes to the group chat id, not a 1:1, with the code, join link and number", async () => {
  const sent = await group("grp-start", A, "Santa, start a secret santa for us");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, "/chats/grp-start/messages");
  assert.equal(sent[0].to, null);
  const code = sent[0].text.match(/JOIN ([A-Z]+-\d{4})/)[1];
  assert.equal(sent[0].text, `🎅 Secret Santa is on! Join in a private text so nobody sees who you get: ${joinLine(code)}\nWhoever started this is the organizer: join too, then text me DRAW once everyone's in.`);
  assert.deepEqual(sent[0].effect, { type: "screen", name: "sparkles" });

  // Asking again posts the same code, still in the group.
  const again = await group("grp-start", B, "can you start a secret santa?");
  assert.equal(again[0].chatId, "grp-start");
  assert.equal(again[0].text, `🎅 Secret Santa is already on here. Join in a private text so nobody sees who you get: ${joinLine(code)}`);

  // A starter Santa already knows is greeted by first name.
  await joinPrivately(A, code, "Anu Bonagiri");
  const other = await group("grp-start-2", A, "START");
  assert.match(other[0].text, /\nAnu, you're the organizer: join too, then text me DRAW once everyone's in\.$/);
});

test("group chatter gets no reply and never reaches the live mirror", async () => {
  await start("grp-chatter");
  const chatter = [
    "lol what is this", "hey everyone", "hi", "new phone who dis", "in 5 min", "join us for dinner sunday?",
    "did you buy your secret santa gift yet", "make sure you buy your secret santa gift", "Santa is coming to town",
    "who?", "me", "done", "ask mom", "draw me a picture", "stop it 😂",
  ];
  for (const t of chatter) assert.deepEqual(await group("grp-chatter", B, t), [], t);
  const mirrored = (await (await getStore()).recentTurns(500, "linq")).filter((x) => x.dir === "in").map((x) => x.text);
  for (const t of chatter) assert.ok(!mirrored.includes(t), `mirrored: ${t}`);
});

test("group in / join / me too: a short private-join line with the /j/ link and the number", async () => {
  const code = await start("grp-in");
  for (const t of ["in", "IN!", "join", "me too", "I’m in 🎄", "count me in", "JOIN " + code]) {
    const sent = await group("grp-in", B, t);
    assert.equal(sent.length, 1, t);
    assert.equal(sent[0].chatId, "grp-in");
    assert.equal(sent[0].text, `🎁 Join in a private text so nobody sees who you get: ${joinLine(code)}`, t);
  }
  // Joining happens in B's own thread with Santa.
  const joined = await joinPrivately(B, code, "Priya");
  assert.ok(joined.every((s) => s.chatId === "dm-" + B));
  assert.equal((await group("grp-in", B, "in"))[0].text, "You're already in! 🎄 Watch your private texts for the draw.");
});

test("group who's in: only the count and first names, never who has whom", async () => {
  const code = await drawnGroup("grp-who");
  await dm(B, "WISH fuzzy socks");
  const sent = await group("grp-who", D, "who’s in?");
  assert.equal(sent[0].chatId, "grp-who");
  assert.equal(sent[0].text, "🎄 3 in so far: Anu, Priya, Raj.");
  assert.equal((await group("grp-who", D, "WHO"))[0].text, "🎄 3 in so far: Anu, Priya, Raj.");

  // The mirror shows the reply with names hidden.
  const turns = JSON.stringify(await (await getStore()).recentTurns(200, "linq"));
  assert.match(turns, /3 in so far: \[name\], \[name\], \[name\]\./);

  await dm(A, "DRAW");
  const after = await group("grp-who", D, "who's in");
  assert.equal(after[0].text, "🎄 Names are drawn for 3: Anu, Priya, Raj.");
  assert.ok(code);
});

test("group DRAW: a friendly refusal that points to the organizer's private chat, nothing drawn", async () => {
  const code = await start("grp-draw");
  let sent = await group("grp-draw", B, "draw");
  assert.equal(sent[0].text, `🤫 I only draw names in private so nothing leaks. The organizer can text me DRAW in a private chat after joining with JOIN ${code}.`);
  await joinPrivately(A, code, "Anu Bonagiri");
  await joinPrivately(B, code, "Priya");
  await joinPrivately(C, code, "Raj");
  sent = await group("grp-draw", B, "DRAW NAMES");
  assert.deepEqual(sent.map((s) => [s.chatId, s.text]), [["grp-draw", "🤫 I only draw names in private so nothing leaks. Anu can text me DRAW in a private chat."]]);
  sent = await group("grp-draw", A, "draw");
  assert.equal(sent[0].text, "🤫 I only draw names in private so nothing leaks. Text me DRAW in a private chat.");
  assert.equal((await (await getStore()).getExchange(code)).status, "open");
});

test("private DRAW: the group gets 'names are drawn' with an effect, pairings go only to private threads", async () => {
  const code = await drawnGroup("grp-reveal");
  const sent = await dm(A, "DRAW");
  const posts = toGroup(sent, "grp-reveal");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].text, "🎄 Names are drawn! Check your private texts from me. Swipe to reveal who you got 🤫");
  assert.deepEqual(posts[0].effect, { type: "screen", name: "celebration" });
  // Each person's pairing goes to their own thread: A's in A's chat, B and C by handle.
  const reveals = sent.filter((s) => s.effect && s.effect.name === "invisible");
  assert.deepEqual(reveals.map((s) => s.chatId || s.to).sort(), ["dm-" + A, B, C].sort());
  assert.ok(!sent.some((s) => s.chatId === "grp-reveal" && /Secret Santa for|Anu|Priya|Raj/.test(s.text)));
  assert.match(sent.find((s) => s.chatId === "dm-" + A && /Names drawn for 3/.test(s.text)).text, /I told the group chat too\./);
  assert.ok(code);
});

test("REMIND: a gentle nudge in the group that names nobody, private nudges to who hasn't bought", async () => {
  await drawnGroup("grp-remind");
  await dm(A, "DRAW");
  await dm(B, "BOUGHT");
  let sent = await dm(A, "REMIND");
  const nudge = "🔔 Gentle nudge from the North Pole: \"Group Secret Santa\" is coming up. Bought your gift? Text me BOUGHT. Forgot who you have? Text me GIFTEE.";
  assert.deepEqual(toGroup(sent, "grp-remind").map((s) => [s.text, s.effect]), [[nudge, { type: "bubble", name: "gentle" }]]);
  assert.deepEqual(sent.filter((s) => s.to).map((s) => s.to), [C]);
  assert.equal(sent.find((s) => s.chatId === "dm-" + A).text, "Nudged 1 person who hasn't bought yet, plus a gentle nudge in the group chat that names nobody. I didn't say who reminded them.\nHow did that go? Text FEEDBACK and a note anytime.");

  // The organizer can also nudge from the group. Others can't.
  sent = await group("grp-remind", A, "REMIND");
  assert.deepEqual(toGroup(sent, "grp-remind").map((s) => s.text), [nudge]);
  assert.deepEqual(sent.filter((s) => s.to).map((s) => s.to), [C]);
  sent = await group("grp-remind", B, "remind");
  assert.deepEqual(sent.map((s) => [s.chatId, s.text]), [["grp-remind", "Only the organizer (Anu) can send nudges."]]);
});

test("STOP in a group mutes Santa in that group only", async () => {
  const code = await drawnGroup("grp-stop");
  let sent = await group("grp-stop", B, "STOP");
  assert.deepEqual(sent.map((s) => [s.chatId, s.text]), [["grp-stop", "Okay, I'll stay quiet in this group. Private texts with me still work. Say START here to bring me back."]]);
  for (const t of ["STOP", "in", "who's in", "draw", "@santa help"]) assert.deepEqual(await group("grp-stop", C, t), [], t);

  // Private texts still work, and nothing is posted to the muted group.
  sent = await dm(A, "DRAW");
  assert.equal(toGroup(sent, "grp-stop").length, 0);
  assert.equal(sent.filter((s) => s.effect && s.effect.name === "invisible").length, 3);
  assert.doesNotMatch(sent.map((s) => s.text).join("\n"), /group chat/);
  sent = await dm(B, "giftee");
  assert.equal(sent.length, 1);
  sent = await dm(A, "REMIND");
  assert.equal(toGroup(sent, "grp-stop").length, 0);
  assert.ok(sent.some((s) => s.to === B));

  // Other groups are unaffected, and START brings Santa back here.
  assert.equal((await group("grp-stop-other", B, "start a secret santa")).length, 1);
  sent = await group("grp-stop", C, "start");
  assert.deepEqual(sent.map((s) => [s.chatId, s.text]), [["grp-stop", "🎄 Names are already drawn. Check your private texts from me 🤫"]]);
  assert.ok(code);
});

test("@mentions of Santa read as commands; secret commands in the group are sent to a private chat", async () => {
  const code = await start("grp-mention");
  await joinPrivately(B, code, "Priya");
  // The contact name can be anything: the mention range is what gets cut out.
  let sent = await group("grp-mention", C, "North Pole Bot who's in", { mentions: [{ handle: SANTA, is_me: true, range: [0, 14] }] });
  assert.equal(sent[0].text, "🎄 1 in so far: Priya. Need 2 more to draw.");
  sent = await group("grp-mention", C, "Santa", { mentions: [{ handle: SANTA, is_me: true, range: [0, 5] }] });
  assert.equal(sent[0].text, `🎅 In here I keep it simple: say "start a secret santa", "in" or "who's in". Everything secret happens in a private text with me.`);
  // Mentioning someone else is not talking to Santa.
  assert.deepEqual(await group("grp-mention", C, "Priya thanks!", { mentions: [{ handle: B, is_me: false, range: [0, 5] }] }), []);

  for (const [t, word] of [["GIFTEE", "GIFTEE"], ["who do I have?", "GIFTEE"], ["WISH fuzzy socks", "WISH"], ["@santa bought", "BOUGHT"], ["ASK what size are you", "ASK"]]) {
    sent = await group("grp-mention", B, t);
    assert.deepEqual(sent.map((s) => [s.chatId, s.text]), [["grp-mention", `🤫 Let's keep that private. Text me ${word} in a private chat instead.`]], t);
  }
  assert.deepEqual(await group("grp-mention", B, "wish i was there"), []);
  const ex = await (await getStore()).getExchange(code);
  assert.equal(ex.members.find((m) => m.handle === B).wish, null);
});

test("sandbox Error 2008: Santa never texts a group member privately before they've texted Santa", async () => {
  const code = await start("grp-2008", A);
  // A started in the group but hasn't texted Santa privately, so B's and C's joins don't text A.
  for (const [h, n] of [[B, "Priya"], [C, "Raj"]]) {
    const sent = await joinPrivately(h, code, n);
    assert.ok(sent.every((s) => s.chatId === "dm-" + h), JSON.stringify(sent));
  }
  // Once A joins privately, A hears about later joins.
  const mine = await joinPrivately(A, code, "Anu");
  assert.match(mine.find((s) => /You're in/.test(s.text)).text, /\nYou're the organizer: set BUDGET 30 and DATE Dec 24 if you like, and text DRAW once 3 or more are in\.$/);
  const later = await joinPrivately(D, code, "Mom");
  assert.ok(later.find((s) => s.to === A && /Mom joined/.test(s.text)));
});
