#!/usr/bin/env node
// One-time setup of Santa's iMessage contact card (name "Santa" and the 🎅 photo) on Linq.
//
//   LINQ_API_KEY=... LINQ_NUMBER=+14152947150 node scripts/setup-contact-card.mjs [--dry-run]
//
// The photo URL is SANTA_CONTACT_IMAGE_URL, or SITE_URL + /santa-contact.png
// (default https://santa-in-the-chat.vercel.app/santa-contact.png). Deploy first so Linq can fetch it.
// Reads the current card, then creates it (POST) or updates it (PATCH). Linq allows 3 creates/updates
// per 10 minutes per number. --dry-run prints the requests and calls nothing. The API key is never printed.
import { linqRequest } from "../lib/linq.js";
import { runCardSetup } from "../lib/contact-card.js";

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log("usage: node scripts/setup-contact-card.mjs [--dry-run]\nenv: LINQ_API_KEY, LINQ_NUMBER, SANTA_CONTACT_IMAGE_URL or SITE_URL");
  process.exit(0);
}

const result = await runCardSetup({
  dryRun: args.includes("--dry-run"),
  request: (method, path, body) => linqRequest(method, path, body, 15000),
});
if (!result.ok) {
  console.error("contact card setup failed: " + result.error);
  process.exit(1);
}
