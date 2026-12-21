# Santa in the Chat

Secret Santa run over iMessage. Text a number and Santa draws names, keeps them secret, passes wishlists along and carries anonymous questions between you and your giftee.

- Live site: https://santa-in-the-chat.vercel.app
- Text START to +1 (415) 294-7150

Built for Merry Shipmas 2026, Linq challenge "One Text Away". No app, no account.

## What it does

One person texts NEW and answers a few questions: a name for the exchange, a budget, a swap date. Santa sends back an invite to forward, with a join code like ELF-4821 and a `/j/` link. Friends text JOIN and the code, give a first name and add a wishlist. Once three or more are in, the organizer texts DRAW and everyone gets their giftee in a private text under invisible ink.

### Commands

Commands work in any case, and punctuation after the first word is ignored, so "draw!" works. The organizer is whoever texted NEW.

| Command | Who | What it does |
|---|---|---|
| START | anyone | Intro, or your status if you're already in an exchange. Hi, hey and hello work too. |
| NEW | anyone | Starts an exchange: asks for a name, a budget (or NONE), a swap date (or SKIP) and your name if Santa doesn't have it. The budget and date take the same forms as BUDGET and DATE. `NEW Office Elves` skips the first question. |
| JOIN ELF-4821 | anyone | Joins an exchange. The bare code works too. Asks for your first name the first time. Names keep accents as typed. |
| WISH ideas | member | Replaces your wishlist. After the draw it goes straight to your Santa. WISH alone shows what you saved. |
| WHO | member | Who's in, the budget and date, and after the draw how many gifts are bought. |
| DRAW | organizer | Draws names once 3 or more are in, honoring exclusions. Each person gets their giftee privately. Anyone who texted STOP is left out, and the organizer is told who by first name. If the exclusions leave no fair draw, Santa says why and how to fix it. |
| GIFTEE | member | Who you're buying for, with their wishlist, the budget and the date, under invisible ink. "Who do I have" and "who am I buying for" work too. |
| ASK question | member | Sends your question to your giftee without your name. |
| ANSWER text | member | Sends your reply back to the Santa who asked. REPLY works too. |
| YES / NO | member | Answers Santa's offer to pass a question to your giftee. See below. |
| BOUGHT | member | Marks your gift as bought. DONE works too. |
| NOT BOUGHT | member | Undoes BOUGHT. |
| REMIND | organizer | Nudges everyone who hasn't bought yet, without saying who asked. People who texted STOP are skipped. |
| EXCLUDE Sam and Alex | organizer | Those two won't draw each other. Before the draw only. Santa test-runs a draw first and refuses a rule that would make DRAW impossible. EXCLUDE alone shows the current rules. |
| EXCLUDE NONE | organizer | Clears every exclusion. |
| UNEXCLUDE Sam | organizer | Sam can draw anyone again. `UNEXCLUDE Sam and Alex` removes only that pair. |
| BUDGET 30 | organizer | Sets the budget per gift. Words work too, like "thirty" or "25 bucks". BUDGET NONE removes it. |
| DATE Dec 24 | organizer | Sets the swap date. Dec 24, 12/24, Christmas Eve, tomorrow and next friday all work. A day that already passed is refused and Santa asks again. |
| GROUP | anyone | Signs you up for Santa in your group chat. See below. |
| FEEDBACK note | anyone | Sends a note to the team. FEEDBACK alone asks for the note. |
| HELP | anyone | Lists the commands. |
| STOP | anyone | Opts out right away, even partway through a setup or a feedback note, which it drops. Santa texts you nothing until you text again, and your group sign-up is removed. While you're out, a DRAW leaves you out, REMIND skips you, and an ASK or ANSWER meant for you is not passed on; the sender is told you left. |
| CANCEL | anyone | Drops a half-finished setup or feedback note. |

### Plain English and typos

`lib/intent.js` reads common phrases and command typos with fixed rules. There is no AI model and nothing random.

- "I bought it", "got the gift" and "gift is wrapped" mean BOUGHT. "Got it" alone marks a gift only when you have one that isn't marked yet; otherwise it reads as "okay". "Haven't bought it yet" means NOT BOUGHT.
- "Who am I buying for" and "who's my person" mean GIFTEE. "Who's my Secret Santa" gets "That's the one secret I keep."
- "My wishlist is socks", "I want socks" and "I'd love socks" mean WISH. "Add matcha to my wishlist" adds to the list instead of replacing it.
- "What's the budget" and "when's the swap" get the budget or the date. "How does this work" and "what can you do" get HELP.
- "Can I add Grandma?" gets a reply that people join from their own phone, plus the invite to forward. Santa never asks for anyone else's number.
- A greeting in front, like "Hi Santa, who am I buying for?", is dropped when the rest reads as a command or a question.
- A first word of 4 or more letters that is one edit from a command (two edits for commands of 6 or more letters, and swapping two neighbouring letters counts as one) is read as that command. Real words near a command, like "with", "john" or "drew", are never read as typos, and a tie between two commands is not guessed. DRAW, BOUGHT, REMIND, GIFTEE, HELP and START are guessed only when the text is that one word, since a DRAW can't be undone, and JOIN only when the text has a join code.
- When a phrase or a typo is read as WISH, the reply shows the saved wishlist. When it is read as BOUGHT, the reply says to text NOT BOUGHT if that was wrong.

### Questions Santa can't answer

After the draw, a question Santa doesn't recognize, from someone who has a giftee, gets "Want me to ask your giftee that, without your name? Reply YES." YES within an hour sends it the same way ASK does. NO drops it. Any other reply moves on, and the question is never sent.

### Group sign-up

The `/group` page and the GROUP text are for Santa in your group chat, priced at 99 cents per group. Texting GROUP (or SIGN UP) in a private chat records the sign-up once, and Santa replies that nothing is charged now and that it will text before anything costs money. This repo has no payment code, and group chats work today without signing up. GROUP partway through a setup signs you up and the setup carries on. GROUP in a group chat points to a private text and signs nobody up.

### Group chats

Add Santa's number to a group chat and say "start a secret santa". Santa posts the join code and link in the group. Whoever started it is the organizer and joins by private text like everyone else. Anything secret stays in private texts.

- "In", "I'm in" or "count me in": Santa says how to join by private text.
- "Who's in": the count and first names, never who has whom.
- DRAW in the group is refused. The organizer draws in a private chat, and then Santa tells the group the names are drawn.
- REMIND from the organizer posts one nudge in the group that names nobody, plus private nudges to anyone who hasn't bought.
- GIFTEE, WISH, ASK and other secret commands get pointed to a private chat. So do FEEDBACK and GROUP.
- Ordinary chatter gets no reply. Santa answers when addressed ("Santa, who's in" or an @mention) or when a message reads as a command.
- STOP in the group mutes Santa in that group only. START or "start a secret santa" brings it back.

## How Linq is used

All messaging goes through the Linq Partner API v3 (`https://api.linqapp.com/api/partner/v3`).

- **Receive.** A webhook subscription for `message.received` points at `POST /api/webhook` (webhook version 2026-02-03).
- **Verify.** Every request is checked the Standard Webhooks way: HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{body}`, `v1` signatures compared in constant time. A timestamp more than 300 seconds off is rejected with a 401.
- **Filter and dedupe.** Other event types, outbound messages and Santa's own echoes are ignored. Each event id is stored with an insert that does nothing on conflict, so a redelivered event is answered once.
- **Retry on failure.** Every database step (the dedupe mark, the brain and the mirror write) runs before any text goes out. If one fails, the event id is un-marked and the webhook returns 500, so Linq's retry is handled again instead of being dropped as a duplicate. Once sending has started the webhook returns 200, because some texts may already be out.
- **Read.** Text parts are joined, and an @mention of Santa's line is cut out by its range, so "@Santa who's in" reads as "who's in".
- **Send.** A reply goes back to the chat it came from with `POST /chats/{chat_id}/messages`, so a reply to a group lands in the group. A text to someone else (a giftee, a Santa, the organizer) goes to their 1:1 with `POST /messages`.
- **Ordered delivery.** Outgoing texts are queued per recipient. Each recipient's texts go out in order, for example the giftee's name before the ASK tip, and different recipients are sent in parallel. Each call gives up after 5 seconds. The worst case, a DRAW for 10 people, puts at most 5 calls in a row on one queue, about 25 seconds, under the function's 60 second limit.
- **Refused sends.** If Linq refuses a send (400 or 422) that carried an effect, or refuses a link with error code 1005, the text goes out once more as plain text. On 1005 each link follows in its own message. A timeout or a 5xx is not retried, since the text may already have been delivered.
- **Failure logs.** A failed send is logged with its HTTP status, Linq's error code, a one-way hash of the recipient (the same hash as feedback), whether it went to a chat or a handle, and a redacted error snippet. The raw number is never logged.
- **Effects.** Invisible ink on the giftee text at the draw and on GIFTEE. Fireworks on the organizer's draw confirmation. Sparkles when an exchange is created, confetti on BOUGHT, a celebration in the group when names are drawn, and a gentle bubble on a group nudge.
- **First contact.** Santa never texts a group member privately before they have texted Santa, because the Linq sandbox rejects that (Error 2008). Group members join by texting in, which opens the 1:1. Linq's first-message rule (no link, no effect) applies to `POST /chats`, which creates a chat. Santa never calls it, so the group start post keeps its link and its effect.

## Contact card (Santa name and photo)

Santa's line has an iMessage contact card: the name **Santa** and a 🎅 photo on a coral circle (`public/santa-contact.png`, drawn by `scripts/make-santa-contact-image.py`). This is Linq's Contact Card feature, built on iMessage Name and Photo Sharing, not a vCard attachment.

- **One-time setup.** Deploy first, so `https://<site>/santa-contact.png` is reachable: Linq fetches the photo from that URL. Then run `node scripts/setup-contact-card.mjs` with `LINQ_API_KEY` and `LINQ_NUMBER` set (or set the card in the Linq dashboard). The photo URL is `SANTA_CONTACT_IMAGE_URL`, or `SITE_URL` + `/santa-contact.png`, defaulting to `https://santa-in-the-chat.vercel.app/santa-contact.png`. The script reads the current card, creates it if there is none and updates the name and photo if there is one, and skips the write if it already matches (Linq allows 3 creates or updates per 10 minutes). `--dry-run` prints the requests without calling Linq. It never prints the API key. Contact cards work on iMessage lines only.
- **Sharing.** After Santa's replies to a 1:1 text have been delivered, the webhook calls `POST /chats/{chat_id}/share_contact_card` for that chat, at most once every 24 hours per chat, as Linq recommends. It never shares in a group chat, in a chat Santa sent nothing to in that turn, or right after STOP. The last share time is kept per chat id in `santa_users` under a `card:` key, so there is no new table and no phone number is stored. A failed share is logged with its status and Linq error code only and never affects the reply. Success, a 429 and other 4xx answers (such as 404, code 2012, when no card is set up yet) count as the day's attempt, so a missing card costs one call per chat per day. A timeout or 5xx is tried again on the next message.
- **What people see.** iMessage shows its own prompt to share or save the name "Santa" with the photo. iOS decides whether and when to show it, Linq does not report whether it was accepted, and it can't rename a contact the person already saved under another name.
- **Kill switch.** Set `SANTA_CONTACT_CARD=off` to stop sharing. It is on by default.

## Privacy

- **Nobody sees the pairings.** The draw runs on the server and each person gets only their own giftee, in their own thread. The organizer's confirmation says names are drawn, not who has whom. The assignments are stored in the database, so whoever runs the server could query them, but no message or page shows them.
- **ASK, ANSWER and REMIND carry no names.** Your giftee never learns who asked, and a nudge never says who sent it. A question passed on with YES goes out the same way.
- **The public mirror shows commands only.** `/api/turns` shows the last five turns on the iMessage line (or from the web tester before the line has traffic). It is an allowlist. An incoming text shows only a known command word and a placeholder, like `ANSWER [reply]`, `WISH [wishlist]` or `JOIN [code]`, and anything else shows as `[reply]`. Santa's replies are matched to its own fixed wording and rebuilt with placeholders like `[name]`, `[group]`, `[code]` and `[wishlist]`; only counts, budgets and dates stay, and join links show as `/j/[code]`. A reply that matches no template shows as `[reply]`. Both rules run when a turn is saved and again when it is read, so rows saved under older rules follow the current ones. Feedback shows as `FEEDBACK [note]`. Group chatter Santa didn't answer is never stored.
- **Feedback is private.** Notes are redacted before saving: phone numbers, emails, member names (full and first), join codes and `/j/` links, and exchange names become `[phone]`, `[email]`, `[name]`, `[code]` and `[group]`, while Santa's own public number stays. The sender is stored only as a one-way hash (HMAC-SHA256 keyed with `MS_INGEST_KEY`, or SHA-256 without it, cut to 16 hex characters). Notes can only be read at `GET /api/feedback` with the key. Santa asks for feedback once per person, after their first BOUGHT or the organizer's first REMIND, and never in the draw text.
- **Group sign-ups keep only a hash.** A GROUP sign-up is stored with the same one-way hash as feedback. `/api/signups` returns only the count, without web tester sign-ups. STOP deletes the sign-up.
- **The invite page shows only what the invite says.** `/api/invite` returns the exchange name, budget, date and how many have joined, and only for an exchange that hasn't drawn yet. It never returns member names, numbers or wishlists.
- **QR codes are drawn in the browser.** The join and group pages build their QR codes with a vendored copy of qrcode-generator 2.0.4 (MIT license) in `public/vendor/qrcode.js`, so the join link is never sent to a QR service. Phones and iPads skip the QR code.
- **STOP opts out.** After STOP, Santa drops any text addressed to that person until they text again. STOP in a group mutes only that group.
- **The event count gets a hash.** The Merry Shipmas user count receives an HMAC hash of the sender, never the number, and only for people who text Santa directly or whose group message Santa answers. The home, join and group pages also load the event's visitor script (`u.js`).
- **Invite lookups are counted by hash.** The rate limit on `/api/invite` stores an HMAC-SHA256 of the client IP keyed with `MS_INGEST_KEY` (cut to 16 hex characters), never the IP. Without the key it uses a random key per server instance.
- Every response carries `X-Robots-Tag: noindex`.

## Endpoints

| Route | What it is |
|---|---|
| `GET /` | The site: how it works, a browser tester with three phones (You, Mom, Sam) and a "Play a full exchange" button, and the live mirror. |
| `GET /j/CODE` | Join page. Shows the exchange name, budget, date and how many are in, or says the invite isn't active. On a phone the button opens Messages with `JOIN CODE` addressed to Santa. On a laptop it also shows a QR code. |
| `GET /group` | Sign-up page for Santa in your group chat. The button opens Messages with `GROUP` addressed to Santa. Laptops get a QR code, and the sign-up count shows once 3 or more people have signed up. |
| `GET /api/health` | Santa's number, whether Linq is configured, and database status. |
| `GET /api/turns` | The last five turns, as command words and placeholders. |
| `GET /api/invite?code=ELF-4821` | Name, budget, date and member count of an exchange that hasn't drawn yet. `{"ok": false}` for an unknown, drawn or malformed code, and a 503 if the database lookup fails. Each client gets 30 lookups per 10 minutes, and 10 lookups of codes that don't exist. Past either limit it returns 429 with `Retry-After`. |
| `GET /api/signups` | How many people texted GROUP, web tester sign-ups left out. |
| `POST /api/brain` | Web tester. Body: `{"session": "abc123", "as": "you", "text": "NEW"}`. Runs the same brain in a `web:` namespace that a texted code can never reach, and texts nobody. |
| `OPTIONS /api/brain` | CORS preflight. Returns 204. Every JSON response allows any origin. |
| `POST /api/webhook` | Linq `message.received` events. Returns 500 when a database step fails, so Linq retries. |
| `GET /api/feedback?key=...` | Feedback notes for the team. Returns 401 without the right `FEEDBACK_KEY`. |

The home, join and group pages share a favicon (`favicon.ico` and `favicon.svg`), a 180 px Apple touch icon, and Open Graph and Twitter card tags with a 1200 by 630 preview image (`og.png`) for link previews.

## Code layout

- `lib/brain.js` takes one inbound text and returns the texts to send, with no network calls. The Linq webhook, the web tester and the tests all run it.
- `lib/intent.js` maps plain-English phrases and command typos to commands with fixed rules.
- The draw tries up to 400 shuffles for a single loop through everyone that respects exclusions both ways. If none fits, a matching search (augmenting paths) finds any valid assignment, or Santa tells the organizer why none exists.
- `lib/contact-card.js` decides when to share Santa's contact card and holds the setup script's logic.
- `lib/linq.js` verifies webhooks, routes each text to a chat or a handle, delivers, retries refused sends as plain text, and logs failures with a hashed recipient.
- `lib/privacy.js` holds redaction, the live mirror allowlist, handle hashing and the event user count.
- `lib/store.js` has an in-memory store for tests and a Postgres store for the live line. Exchanges are JSON rows with a version number, and an update only lands if the version still matches (retried up to 6 times), so two people joining at once both count.
- `lib/runtime.js` picks the store and sets the JSON and CORS headers.
- `api/` holds the Vercel functions and `public/` the static site, with the QR encoder in `public/vendor/`.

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
| `MS_INGEST_KEY` | Merry Shipmas user count, and the key for the feedback and sign-up hash (optional) |
| `FEEDBACK_KEY` | Access key for `GET /api/feedback` |
| `SANTA_CONTACT_CARD` | `off` stops sharing Santa's contact card (optional, on by default) |
| `SANTA_CONTACT_IMAGE_URL` | Contact card photo URL for the setup script (optional, defaults to `SITE_URL` + `/santa-contact.png`) |

Deploy:

1. `vercel link`, then `vercel env add` for `DATABASE_URL`, `SITE_URL`, `FEEDBACK_KEY` and the optional `MS_` variables. Tables are created on the first request.
2. Put `LINQ_API_KEY` in `.env.local`, plus `LINQ_NUMBER` if the account has more than one number. `.env*` is gitignored.
3. Run `SITE_URL=https://your-app.vercel.app scripts/connect-linq.sh`. It lists the account's numbers, subscribes `message.received` to `/api/webhook`, saves `LINQ_API_KEY`, `LINQ_NUMBER` and `LINQ_WEBHOOK_SECRET` to Vercel production, redeploys and prints `/api/health`. It never prints secrets. It needs `curl` and `python3`, and its `sed -i ''` line is the macOS form.
4. Check that `/api/health` shows `"linq": true` and `"db": "ok"`, then text START to your number.
5. Once deployed, set up the contact card: `node scripts/setup-contact-card.mjs --dry-run`, then without `--dry-run` (see [Contact card](#contact-card-santa-name-and-photo)).

## Tests

`npm test` runs 75 tests in 8 files with Node's built-in test runner, and all 75 pass. Linq sends are stubbed and recorded, and webhooks are signed with a test secret, so nothing leaves the machine.

- `test/brain.test.js` (23): budgets in words, plain-English dates, past dates, names with accents and how Santa's number is written; the draw gives nobody themselves, respects exclusions and finds a valid draw whenever one exists; a full exchange through NEW, JOIN, WISH, DRAW, ASK, ANSWER, BOUGHT and REMIND; STOP during a setup, and how DRAW, REMIND, ASK and ANSWER treat people who stopped; EXCLUDE refusing a rule that would make DRAW impossible; plain-English phrases and typos; the YES offer for unmatched questions; FEEDBACK and when Santa asks for it; someone in two exchanges.
- `test/contact-card.test.js` (9): the contact card is shared once after a 1:1 reply and after the replies, not again within 24 hours, and again after; never in groups, when nothing reached the chat, or after STOP; a failing share (404/2012, 429, 5xx, a throw, a store error) never fails the webhook and logs no number; the `SANTA_CONTACT_CARD=off` kill switch; the per-chat claim; the setup script's dry run, create, update and skip.
- `test/group.test.js` (10): signed group webhooks through `api/webhook.js`. Replies land in the group chat, chatter gets no reply and never reaches the mirror, "who's in" shows only a count and first names, group DRAW is refused, a private DRAW tells the group only that names are drawn, REMIND names nobody, STOP mutes one group, @mentions read as commands, and the Error 2008 rule holds.
- `test/invite.test.js` (4): `/api/invite` answers 30 lookups per 10 minutes, then returns 429 with `Retry-After` until the next window; 10 lookups of codes that don't exist cut a client off, while real and drawn codes never count as misses; the rate counters hold only a keyed hash of the IP.
- `test/intent.test.js` (3): edit distance, phrases mapped to commands, and typos read only when it is safe.
- `test/server.test.js` (15): webhook signatures (valid, tampered, stale); redaction of phones, emails, names, codes, links and exchange names while Santa's number stays; the `web:` namespace can't reach a texted exchange; feedback hashing and the gated `/api/feedback`; the mirror showing only command words and placeholders, for new turns, for rows stored under older rules and for replies about people who stopped; the OPTIONS preflight on `/api/brain`.
- `test/signup.test.js` (5): GROUP signs a person up once and `/api/signups` counts it, GROUP in a group signs nobody up, a setup carries on after GROUP, the mirror shows only the word GROUP, and web tester sign-ups don't count.
- `test/webhook.test.js` (6): a database or mirror failure un-marks the event and returns 500 before anything is sent; failed sends log a hash, never the number; a DRAW for 10 with every Linq call hanging stays under 60 seconds and in order per recipient; refused sends go out again as plain text and a 1005 link goes on its own; the group start post keeps its link and effect.

## What we learned from testers

We timed the first reply a new texter gets. Our server took the webhook and sent Santa's reply in under a second. Apple's delivery of that first message through Linq took 58.7 seconds once, and the next reply arrived in 0.32 seconds. The slow part is iMessage connecting a new contact.

A minute of silence after your first text looks like a dead number. So the site now says it under the number: "The first reply can take up to a minute while iMessage connects. After that, Santa answers in about a second." The browser tester is one link away for anyone who doesn't want to wait.

License: not yet chosen.
