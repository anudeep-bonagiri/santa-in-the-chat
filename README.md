# Santa in the Chat

Secret Santa run over iMessage. Text a number and Santa draws names, keeps them secret, passes wishlists along and carries anonymous questions between you and your giftee.

- Live site: https://santa-in-the-chat.vercel.app
- Text START to +1 (415) 294-7150

Built for Merry Shipmas 2026, Linq challenge "One Text Away". No app, no signup.

## What it does

One person texts NEW and answers a few questions: a name for the exchange, a budget, a swap date. Santa sends back an invite to forward, with a join code like ELF-4821 and a `/j/` link. Friends text JOIN and the code, give a first name and add a wishlist. Once three or more are in, the organizer texts DRAW and everyone gets their giftee in a private text under invisible ink.

### Commands

Commands work in any case. The organizer is whoever texted NEW.

| Command | Who | What it does |
|---|---|---|
| START | anyone | Intro, or your status if you're already in an exchange. Hi, hey and hello work too. |
| NEW | anyone | Starts an exchange: asks for a name, a budget (or NONE), a swap date (or SKIP) and your name if Santa doesn't have it. `NEW Office Elves` skips the first question. |
| JOIN ELF-4821 | anyone | Joins an exchange. The bare code works too. Asks for your first name the first time. |
| WISH ideas | member | Saves your wishlist. After the draw it goes straight to your Santa. WISH alone shows what you saved. |
| WHO | member | Who's in, the budget and date, and after the draw how many gifts are bought. |
| DRAW | organizer | Draws names once 3 or more are in, honoring exclusions. Each person gets their giftee privately. |
| GIFTEE | member | Who you're buying for, with their wishlist, the budget and the date, under invisible ink. "Who do I have" works too. |
| ASK question | member | Sends your question to your giftee without your name. |
| ANSWER text | member | Sends your reply back to the Santa who asked. |
| BOUGHT | member | Marks your gift as bought. |
| REMIND | organizer | Nudges everyone who hasn't bought yet, without saying who asked. |
| EXCLUDE Sam and Alex | organizer | Those two won't draw each other. Before the draw only. |
| BUDGET 30 | organizer | Sets the budget per gift. BUDGET NONE removes it. |
| DATE Dec 24 | organizer | Sets the swap date. Dec 24, 12/24 and Christmas Eve all work. |
| FEEDBACK note | anyone | Sends a note to the team. FEEDBACK alone asks for the note. |
| HELP | anyone | Lists the commands. |
| STOP | anyone | Opts out. Santa sends you nothing until you text again. During a setup it works like CANCEL. |
| CANCEL | anyone | Drops a half-finished setup or feedback note. |

### Group chats

Add Santa's number to a group chat and say "start a secret santa". Santa posts the join code and link in the group. Anything secret stays in private texts.

- "In", "I'm in" or "count me in": Santa says how to join by private text.
- "Who's in": the count and first names, never who has whom.
- DRAW in the group is refused. The organizer draws in a private chat, and then Santa tells the group the names are drawn.
- REMIND from the organizer posts one nudge in the group that names nobody, plus private nudges to anyone who hasn't bought.
- GIFTEE, WISH, ASK and other secret commands get pointed to a private chat.
- Ordinary chatter gets no reply. Santa answers when addressed ("Santa, who's in" or an @mention) or when a message reads as a command.
- STOP in the group mutes Santa in that group only. "Start a secret santa" brings it back.

## How Linq is used

All messaging goes through the Linq Partner API v3 (`https://api.linqapp.com/api/partner/v3`).

- **Receive.** A webhook subscription for `message.received` points at `POST /api/webhook` (webhook version 2026-02-03).
- **Verify.** Every request is checked the Standard Webhooks way: HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{body}`, `v1` signatures compared in constant time. A timestamp more than 300 seconds off is rejected with a 401.
- **Filter and dedupe.** Other event types, outbound messages and Santa's own echoes are ignored. Each event id is stored with an insert that does nothing on conflict, so a redelivered event is answered once.
- **Read.** Text parts are joined, and an @mention of Santa's line is cut out by its range, so "@Santa who's in" reads as "who's in".
- **Send.** A reply goes back to the chat it came from with `POST /chats/{chat_id}/messages`, so a reply to a group lands in the group. A text to someone else (a giftee, a Santa, the organizer) goes to their 1:1 with `POST /messages`.
- **Ordered delivery.** Outgoing texts are queued per recipient. Each recipient's texts go out in order, for example the giftee's name before the ASK tip, and different recipients are sent in parallel. Each call has a 12 second timeout.
- **Effects.** Invisible ink on the giftee text at the draw and on GIFTEE. Fireworks on the organizer's draw confirmation. Sparkles when an exchange is created, confetti on BOUGHT, a celebration in the group when names are drawn, and a gentle bubble on a group nudge. If a send with an effect fails, the same text goes out once more without the effect.
- **First contact.** Santa never texts a group member privately before they have texted Santa, because the Linq sandbox rejects that (Error 2008). Group members join by texting in, which opens the 1:1.

## Privacy

- **Nobody sees the pairings.** The draw runs on the server and each person gets only their own giftee, in their own thread. The organizer's confirmation says names are drawn, not who has whom. The assignments are stored in the database, so whoever runs the server could query them, but no message or page shows them.
- **ASK, ANSWER and REMIND carry no names.** Your giftee never learns who asked, and a nudge never says who sent it.
- **The public mirror is redacted.** `/api/turns` shows the last five turns on the iMessage line (or from the web tester before the line has traffic). Text is redacted when stored and again when read: phone numbers, emails, member names (full and first), join codes and `/j/` links, and exchange names become `[phone]`, `[email]`, `[name]`, `[code]` and `[group]`. Santa's own public number stays visible. Group chatter Santa didn't answer is never stored.
- **Feedback is private.** Notes are redacted the same way before saving, and the sender is stored only as a one-way hash (HMAC-SHA256 keyed with `MS_INGEST_KEY`, or SHA-256 without it, cut to 16 hex characters). The mirror shows `FEEDBACK [note]` in place of the text. Notes can only be read at `GET /api/feedback` with the key. Santa asks for feedback at most twice per person.
- **STOP opts out.** After STOP, Santa drops any text addressed to that person until they text again. STOP in a group mutes only that group.
- **The event count gets a hash.** The Merry Shipmas user count receives an HMAC hash of the sender, never the number.
- Every response carries `X-Robots-Tag: noindex`.

## Endpoints

| Route | What it is |
|---|---|
| `GET /` | The site: how it works, a browser tester with three phones (You, Mom, Sam) and a "Play a full exchange" button, and the live mirror. |
| `GET /j/CODE` | Join page. On a phone the button opens Messages with `JOIN CODE` addressed to Santa. On a laptop it shows a QR code. |
| `GET /api/health` | Santa's number, whether Linq is configured, and database status. |
| `GET /api/turns` | The last five redacted turns. |
| `POST /api/brain` | Web tester. Body: `{"session": "abc123", "as": "you", "text": "NEW"}`. Runs the same brain in a `web:` namespace that a texted code can never reach, and texts nobody. |
| `POST /api/webhook` | Linq `message.received` events. |
| `GET /api/feedback?key=...` | Feedback notes for the team. Returns 401 without the right `FEEDBACK_KEY`. |

## Code layout

- `lib/brain.js` takes one inbound text and returns the texts to send, with no network calls. The Linq webhook, the web tester and the tests all run it.
- The draw tries up to 400 shuffles for a single loop through everyone that respects exclusions both ways. If none fits, a backtracking search finds any valid assignment or tells the organizer none exists.
- `lib/linq.js` verifies webhooks, routes each text to a chat or a handle, and delivers.
- `lib/privacy.js` holds redaction, feedback hashing and the event user count.
- `lib/store.js` has an in-memory store for tests and a Postgres store for the live line. Exchanges are JSON rows with a version number, and an update only lands if the version still matches (retried up to 6 times), so two people joining at once both count.
- `api/` holds the Vercel functions and `public/` the static site.

## Run it yourself

You need Node 24, a Linq Partner API key with a number, a Postgres database (the driver is `@neondatabase/serverless`), and the Vercel CLI.

```sh
npm install
npm test
```

Tests need no environment variables and make no network calls.

Environment variables:

| Name | Used for |
|---|---|
| `LINQ_API_KEY` | Linq Partner API calls |
| `LINQ_NUMBER` | Santa's number, shown in invites and on the join page |
| `LINQ_WEBHOOK_SECRET` | Signing secret of the webhook subscription |
| `DATABASE_URL` | Postgres connection string. Without it the API uses an in-memory store that resets on restart. |
| `SITE_URL` | Public base URL, used for `/j/` links in invites |
| `MS_PROJECT_ID` | Merry Shipmas user count (optional) |
| `MS_INGEST_KEY` | Merry Shipmas user count, and the key for the feedback hash (optional) |
| `FEEDBACK_KEY` | Access key for `GET /api/feedback` |

Deploy:

1. `vercel link`, then `vercel env add` for `DATABASE_URL`, `SITE_URL`, `FEEDBACK_KEY` and the optional `MS_` variables. Tables are created on the first request.
2. Put `LINQ_API_KEY` in `.env.local`, plus `LINQ_NUMBER` if the account has more than one number. `.env*` is gitignored.
3. Run `SITE_URL=https://your-app.vercel.app scripts/connect-linq.sh`. It lists the account's numbers, subscribes `message.received` to `/api/webhook`, saves `LINQ_API_KEY`, `LINQ_NUMBER` and `LINQ_WEBHOOK_SECRET` to Vercel production, redeploys and prints `/api/health`. It never prints secrets. It needs `curl` and `python3`, and its `sed -i ''` line is the macOS form.
4. Check that `/api/health` shows `"linq": true` and `"db": "ok"`, then text START to your number.

## Tests

`npm test` runs 26 tests in 3 files with Node's built-in test runner, and all 26 pass. Linq sends are stubbed and recorded, and webhooks are signed with a test secret, so nothing leaves the machine.

- `test/brain.test.js` (7): budget, date and code parsing; the draw gives nobody themselves and respects exclusions; a full exchange through NEW, JOIN, WISH, DRAW, ASK, ANSWER, BOUGHT and REMIND; group basics; setup guards; FEEDBACK and how often Santa asks for it.
- `test/group.test.js` (10): signed group webhooks through `api/webhook.js`. Replies land in the group chat, chatter gets no reply and never reaches the mirror, "who's in" shows only a count and first names, group DRAW is refused, a private DRAW tells the group only that names are drawn, REMIND names nobody, STOP mutes one group, @mentions read as commands, and the Error 2008 rule holds.
- `test/server.test.js` (9): webhook signatures (valid, tampered, stale); redaction of phones, emails, names, codes, links and exchange names while Santa's number stays; the `web:` namespace can't reach a texted exchange; feedback hashing and the gated `/api/feedback`; the mirror during a NEW setup over Linq; and re-redaction of older rows in `/api/turns`.

## What we learned from testers

We timed the first reply a new texter gets. Our server took the webhook and sent Santa's reply in under a second. Apple's delivery of that first message through Linq took 58.7 seconds once, and the next reply arrived in 0.32 seconds. The slow part is iMessage connecting a new contact.

A minute of silence after your first text looks like a dead number. So the site now says it under the number: "The first reply can take up to a minute while iMessage connects. After that, Santa answers in about a second." The browser tester is one link away for anyone who doesn't want to wait.

License: not yet chosen.
