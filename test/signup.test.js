// GROUP sign-up for "Santa in your group chat, 99 cents per group", through the signed webhook.
import { test } from "node:test";
import assert from "node:assert/strict";
import { postInbound } from "./linq-fake.js";
import { mirrorIn, mirrorOut } from "../lib/privacy.js";

delete process.env.DATABASE_URL;
const { getStore } = await import("../lib/runtime.js");
const { GET: signupsGET } = await import("../api/signups.js");
const { GET: turnsGET } = await import("../api/turns.js");
const { POST: brainPOST } = await import("../api/brain.js");

const SIGNED_UP = `You're signed up for Santa in your group chat, 99 cents per group. Nothing is charged now, and I'll text you before anything costs money. Group chats are free while we test: add me to a group and say "start a secret santa".`;
const dm = async (from, text) => (await postInbound({ text, from, chatId: "dm-" + from })).sent;
const count = async () => {
  const r = await signupsGET();
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Cache-Control"), "no-store");
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
  const body = await r.json();
  assert.deepEqual(Object.keys(body).sort(), ["count", "ok"], "count only, no other data");
  return body.count;
};

test("GROUP signs a person up once; the second time says so; /api/signups counts", async () => {
  const A = "+12105550301", B = "+12105550302", C = "+12105550303";
  assert.equal(await count(), 0);
  let sent = await dm(A, "GROUP");
  assert.deepEqual(sent.map((s) => [s.chatId, s.text]), [["dm-" + A, SIGNED_UP]]);
  assert.doesNotMatch(SIGNED_UP, /[—–]/);
  assert.equal(await count(), 1);
  sent = await dm(A, "group signup");
  assert.deepEqual(sent.map((s) => s.text), ["You're already signed up."]);
  assert.equal(await count(), 1);
  for (const [h, t] of [[B, "Sign up"], [C, "SIGNUP!"]]) assert.equal((await dm(h, t))[0].text, SIGNED_UP, t);
  assert.equal(await count(), 3);

  // The raw number stays only in the person's own user record, marked as signed up.
  const store = await getStore();
  assert.ok((await store.getUser(A)).signup);

  // STOP removes the sign-up. A later GROUP signs them up fresh.
  await dm(A, "STOP");
  assert.equal(await count(), 2);
  assert.equal((await store.getUser(A)).signup, undefined);
  assert.equal((await dm(A, "GROUP"))[0].text, SIGNED_UP);
  assert.equal(await count(), 3);
});

test("GROUP in a group chat points to a private text and signs nobody up", async () => {
  const before = await count();
  const { sent } = await postInbound({ text: "GROUP", from: "+12105550304", chatId: "grp-signup", isGroup: true });
  assert.deepEqual(sent.map((s) => [s.chatId, s.to, s.text]), [["grp-signup", null, "🎅 Text me GROUP in a private chat and I'll sign you up for Santa in your group chat."]]);
  assert.equal(await count(), before);
  // Ordinary chatter that mentions groups stays quiet.
  assert.deepEqual((await postInbound({ text: "did you sign up for the group trip", from: "+12105550304", chatId: "grp-signup", isGroup: true })).sent, []);
});

test("mid-setup, GROUP signs up and the setup carries on", async () => {
  const D = "+12105550305";
  await dm(D, "new");
  const sent = await dm(D, "group");
  assert.equal(sent[0].text, SIGNED_UP + "\n(You're partway through a setup. Answer my last question, or CANCEL.)");
  assert.match((await dm(D, "Roommates"))[0].text, /budget/i);
});

test("the live mirror shows a sign-up as the command word GROUP only", async () => {
  await dm("+12105550306", "group sign up");
  const turns = (await (await turnsGET()).json()).turns;
  const last = turns.slice(-2);
  assert.deepEqual(last.map((t) => [t.dir, t.text]), [["in", "GROUP"], ["out", SIGNED_UP]]);
  for (const t of ["GROUP", "group signup", "SIGN UP", "signup", "Group."]) assert.equal(mirrorIn(t), "GROUP", t);
  assert.equal(mirrorOut("You're already signed up.\n(You're partway through a setup. Answer my last question, or CANCEL.)"), "You're already signed up.");
});

test("web tester sign-ups are not counted", async () => {
  const before = await count();
  const r = await brainPOST(new Request("https://x/api/brain", { method: "POST", body: JSON.stringify({ session: "su1", as: "you", text: "GROUP" }) }));
  assert.equal((await r.json()).replies[0].text, SIGNED_UP);
  assert.equal(await count(), before);
});
