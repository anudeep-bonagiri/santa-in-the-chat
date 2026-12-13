import { getStore, json } from "../lib/runtime.js";

// How many people signed up for Santa in their group chat by texting GROUP. A count, nothing else.
// public/group.html reads it. Web tester sign-ups are not counted.
export async function GET() {
  try {
    const store = await getStore();
    return json({ ok: true, count: await store.countSignups() });
  } catch (e) {
    console.error("signups count failed", String((e && e.message) || e).slice(0, 200));
    return json({ ok: false, count: null }, 500);
  }
}
