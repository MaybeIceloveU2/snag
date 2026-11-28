# Snag

**Same product. Six prices.** A live multiplayer price quiz and a price dashboard built on the [idealo MCP](https://mcp.idealo.com/mcp).

Snag started as our team's entry for the idealo challenge at the AI Agents Berlin hackathon (27 November 2026): turn price comparison into a party game, so that in five minutes people learn that the same product can cost very different amounts across Europe, and that data can answer "buy now or wait?". This version rebuilds it as a website and adds:

- **idealo categories.** Every product is sorted into one of 13 departments modelled on idealo.de's main categories (Phones & smartwatches, Computers & tablets, TV, audio & cameras, Gaming, Home appliances, Kitchen, DIY & garden, Sports & outdoor, Beauty & health, Fashion, Baby & toys, Car & motorbike, Everything else). The host can pick which categories a game is about.
- **A price dashboard.** Browse products by category. For each product: today's price in Germany, Austria, France, Italy, Spain and the UK, a price history chart for 30 days, 3 months, 1 year or 2 years, the lowest/highest/average price, and a "good time to buy?" verdict.

## Pages

| Page | What it is |
| --- | --- |
| `/` | Home, with a live "where is it cheapest?" example |
| `/dashboard` | Price dashboard by category |
| `/host` | Big screen: pick categories, show the join code and QR, run the game |
| `/play` | Phones: join with the code, pick a character and colour, answer |

## Run it

Node 20+. No dependencies.

```bash
npm start          # http://localhost:3000
```

Without an idealo sign-in, Snag runs on a **sample catalogue**: 43 real products with generated example prices. Every page that shows them says "Sample prices".

For live idealo prices:

```bash
npm run login      # once: sign in to the idealo MCP (OAuth); saves .idealo-token.json
npm run tools      # optional: print idealo's tools and arguments
npm run bank       # fetch the products in data/products.txt from idealo (7 calls each)
npm start
```

The trial tier allows 500 idealo calls a day, so about 70 products a day. While signed in, the host and the dashboard can also look up any product live ("Nintendo Switch 2"); `LIVE_LIMIT` caps live lookups per server run (default 25).

Live lookups spend your idealo quota, so only you can trigger them: from a browser on the server machine itself, or, through a tunnel, with an admin key. Start the server with `SNAG_ADMIN_KEY=<something long and random> npm start` and open `/host?key=<that key>` on the big screen. The key is kept for that tab only and removed from the address bar. Players and other visitors can still play and browse, but cannot add products.

```bash
npm test           # unit tests + an end-to-end game + HTTP API tests
```

## About the 2-year history

idealo's MCP returns the **last 30 days** of price history. To build a 2-year view, Snag combines three layers per country and tags every point with its source:

1. **Snapshots**: each `npm run bank` / `npm run snapshot` records today's price for every product in `data/snapshots.json`.
2. **idealo**: the 30-day history idealo returns.
3. **Sample**: generated example prices that only fill dates *before* the first real price, so the chart is usable on day one. The dashboard draws these dashed and says what share of the range is sample data.

Run the snapshot once a day and the real history grows toward two years. Each run costs 7 idealo calls per product (about 170 for 24 products), out of 500 a day on the trial tier.

On a Mac, a launch agent runs it daily and catches up after sleep. Save this as `~/Library/LaunchAgents/com.snag.snapshot.plist` (replace both paths):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.snag.snapshot</string>
  <key>ProgramArguments</key>
  <array><string>/usr/local/bin/node</string><string>scripts/bank.mjs</string><string>--snapshot-only</string></array>
  <key>WorkingDirectory</key><string>/path/to/snag</string>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>7</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>/path/to/snag/snapshot.log</string>
  <key>StandardErrorPath</key><string>/path/to/snag/snapshot.log</string>
</dict>
</plist>
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.snag.snapshot.plist   # turn on
launchctl bootout gui/$(id -u)/com.snag.snapshot                                  # turn off
```

On Linux, use cron instead: `0 7 * * * cd /path/to/snag && npm run snapshot >> snapshot.log 2>&1`.

If `snapshot.log` says the idealo session expired, run `npm run login` again.

## The game

One big screen hosts; everyone joins on their phone with a code or QR. After the host starts, the game runs by itself: 3.5 s to read, 20 s to answer, 10 s of answer and standings, then the next question, and a podium at the end. Scoring: 500 for a correct answer plus up to 500 for speed.

| Question | idealo data behind it |
| --- | --- |
| Cheaper where? Which country is cheapest? | `search_products` in all six marketplaces, matched on idealo's shared product id |
| Guess the price | lowest current offer on idealo.de |
| Buy now or wait? How did the price move in 30 days? | `get_product_price_history` |
| Count the shops | total offer count on idealo.de |
| Most expensive? Four products, pick the priciest | prices across the bank |

Every question shows its category. Questions refuse ties and products found in fewer than three countries.

Phase lengths can be changed with `INTRO_MS`, `QUESTION_MS` and `REVEAL_MS` (milliseconds).

## Put it online (Vercel)

Snag runs on Vercel as static pages from `public/` plus one serverless function: `server.mjs` itself (its default export). Games are stored in **Upstash Redis** or **Supabase** (both have free tiers), because serverless functions keep nothing in memory between requests; each page checks for game updates about once a second.

1. Publish your live idealo data (the token never leaves your machine):
   ```bash
   npm run publish-data
   git add data/published && git commit -m "Update prices" && git push
   ```
2. On [vercel.com](https://vercel.com), **Add New → Project** and import this GitHub repo. No build settings are needed (`vercel.json` has them).
3. Give games somewhere to live. Either:
   - **Upstash Redis:** in the project, open **Storage → Create Database → Upstash for Redis** and connect it to the project (sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`), or
   - **Supabase:** create a project at [supabase.com](https://supabase.com), paste [`supabase/schema.sql`](supabase/schema.sql) into **SQL Editor** and run it, then add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API) to the Vercel project's **Environment Variables**. The table has Row Level Security on with no policies, so only the server key can read it.
4. Redeploy. Every later `git push` redeploys automatically.

The public site shows the published prices. Visitors can browse, host and play; adding products from idealo only works on your own machine, so your idealo quota stays yours. To refresh public prices: `npm run bank` (or `npm run snapshot`), then step 1 again.

## Hosting it for a room from your laptop

Phones must reach the server. On the same Wi-Fi, use the laptop's LAN IP. Anywhere else, run a Cloudflare quick tunnel next to the server (no account needed; get [cloudflared](https://github.com/cloudflare/cloudflared/releases)):

```bash
npm start
npm run tunnel     # prints https://<random>.trycloudflare.com
```

Open `https://<random>.trycloudflare.com/host` on the big screen so the QR code points at the public address. Clients check for game updates about once a second (`POLL_MS`), which works through tunnels and on serverless hosts.

## How it works

| File | Role |
| --- | --- |
| `server.mjs` | Request handler: static pages, dashboard API, game API; also the Vercel function |
| `src/kv.mjs` | Game storage: memory locally, Upstash Redis or Supabase online |
| `src/idealo.mjs` | Streamable HTTP MCP client with OAuth token refresh; calls are serialised under the rate limit |
| `src/lookup.mjs` | Turns idealo results into products across six countries |
| `src/categories.mjs` | The category list and the classifier (idealo's own category name first, then the product title) |
| `src/history.mjs` | Snapshots, sample backfill, merged history and price summaries |
| `src/store.mjs` | Product bank, catalogue queries, country comparison |
| `src/questions.mjs` | Builds quiz questions from products |
| `src/game.mjs` | Rooms, phases (worked out from timestamps), scoring (from stored answers) |
| `scripts/` | `login`, `tools`, `bank` |

UK prices are converted to euros at a fixed rate (`GBP_TO_EUR`, default 1.17). Your idealo token, `data/bank.json` and `data/snapshots.json` stay on your machine (they are git-ignored).
