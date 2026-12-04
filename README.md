# Kusinaku Smart-PoS prototype

A working tablet prototype covering three flows: inventory setup, ordering and payment.
It is an offline web app (PWA). Data stays on the tablet in the browser (IndexedDB), and there is no server yet.

## What works

- **Inventory setup**: add and edit items (price, cost, unit, warm meal, stock tracking). Set starting counts, record stock in and waste. Every change is kept as history.
- **Ordering**: menu grid by category with search, dine-in or take-out. Shows stock left. Sales that would push stock below zero are blocked (on the register and again when the sale is saved).
- **Payment**: cash with quick amounts and change, GCash QR, GCash tap (reference number required), and iQOR meal stubs (color and serial). Senior and PWD discounts require a name, ID number and an ID photo from the tablet camera. VAT is a setting: 12%, zero-rated (Ecozone) or custom.
- **Receipt**: prints on 80 mm paper through the browser print dialog. It is marked as not an official receipt.
- **Split payment**: part cash, part GCash (or a stub for the rest). Payments must add up to the amount due.
- **Voids and refunds**: from Sales tonight, with a reason. Stock goes back and the sale drops out of totals.
- **Shift and cash drawer**: open a shift with the starting cash, close it with a cash count. Shows what should be in the drawer and whether it is over or short (a note is required).
- **End-of-night stock count**: type what is left for every item at once; differences are shown and saved as counts.
- **Daily menu**: each business day has its own menu. Add item brings over last night's dishes (one tap selects warm meals with leftovers) or picks from the catalog. The register only sells tonight's menu.
- **Sales tonight**: business day runs 7 PM to 1 PM. Totals are shown by payment method.

On first run the item catalog loads from Kusinaku's utak.io export (`src/data/utak-items.csv`, 500 items). Stock starts at zero because utak's morning counts are mostly negative: open a shift and enter real counts in Shift > End-of-night stock count (it doubles as the starting count). Settings > Reset prototype data reloads the catalog.

## Run it

```
npm ci
npm test         # 32 tests: utak import, VAT, Senior/PWD, business day, stock blocking, split payment, voids, shift close, counts, daily menu
npm run dev      # open the printed address on the tablet (same Wi-Fi)
npm run build    # static files in dist/
```

The tablet must open the app over HTTPS (or localhost) for the camera and offline mode to work.

## Not in this build yet

Multi-tablet sync, the GCash API, direct Bluetooth printing, and user logins.

## Versions and updates

Every build has a version, shown at the bottom of the sign-in screen and in Settings › About this app,
for example `v0.2.0 · built Nov 30, 2026, 1:05 PM · b664234` (package version, build time, commit).

To update Buddy's, run:

```
sh ~/smart-pos/scripts/update.sh
```

It pulls the latest code, rebuilds with the commit stamped in, and prints the version now being served.
Open tablets check for a new build every minute (and whenever the screen wakes up):
on the sign-in screen they update by themselves; while someone is working they show "New version ready · Update now".
Settings › About this app also has "Check for update".

Why this was needed: tablets kept running the old build until someone reloaded, and the address they open (`/`)
could be cached by the browser. Now `/`, `index.html`, `sw.js` and `version.json` are never cached,
and each build installs a fresh offline cache.

## Device preview (tablet and phone simulator)

Open `http://<Buddy's address>:8092/#preview` on any computer (or Settings › About this app › Preview on tablets and phones).
It shows the real app inside device frames at their true screen sizes: iPad Pro 11", iPad (10th gen),
10" and 8" Android tablets, iPhone and Android phones, in landscape or portrait, at Fit, 50%, 75% or 100%.
"Side by side with" shows two devices at once (for example the cashier tablet and a phone),
and "Start on" opens the sign-in screen or the attendance kiosk. The frames use the same data and sync as the tablets.

## Local AI (Ask page)

Typed questions on the Ask page are answered by AI models running on Buddy's itself, through Ollama
(the `smart-pos-ai` container). Nothing leaves the building and it works without internet.

- A small model (SLM, `qwen2.5:1.5b`, about 1 GB) answers quick lookups like "what sold best last night?" in a few seconds.
- A larger model (LLM, `qwen2.5:7b`, about 4.7 GB) takes planning and reasoning questions: how much to cook, comparisons, "why".
- Each question is routed automatically; if one model is not downloaded, the other answers.
- The four quick buttons still work on the tablet with no AI at all.

Set it up once on Buddy's:

```
sh ~/smart-pos/scripts/ai-setup.sh
```

The larger model needs about 8 GB of free memory. With less, put `LOCAL_LLM=qwen2.5:3b` in `.env` and run the script again.
With an NVIDIA graphics card, uncomment the `deploy` block under `ollama` in `docker-compose.yml` for much faster answers.
To use Claude in the cloud instead, set `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` in `.env`; `AI_PROVIDER=off` turns typed questions off.

## Run it in Docker

```
docker compose up -d --build     # builds, runs the tests, serves on port 8092
docker compose logs -f smart-pos
```

Open `http://<this computer's address>:8092` on the tablet. The build stops if any test fails.

The port defaults to 8092. To use another one: `SMART_POS_PORT=8090 docker compose up -d --build` (or put `SMART_POS_PORT=8090` in a `.env` file next to `docker-compose.yml`).

## HTTPS (camera and offline mode)

Tablets only allow the camera (Senior/PWD ID photos) and offline mode over HTTPS. A third container,
**smart-pos-https** (Caddy), serves the app over HTTPS with its own small certificate authority.

1. On Buddy's, put this computer's Wi-Fi address in a `.env` file next to `docker-compose.yml`, then start:
   ```
   echo "SMART_POS_HOST=192.168.1.93" >> .env
   docker compose up -d --build
   ```
2. On each tablet, open `http://192.168.1.93:8094` and follow the steps there: download the certificate,
   trust it in Settings (Android: install as CA certificate; iPad: install the profile, then switch it on
   in Settings > General > About > Certificate Trust Settings).
3. Open the app at `https://192.168.1.93:8093`.

Ports: `SMART_POS_HTTPS_PORT` (default 8093) and `SMART_POS_CERT_PORT` (default 8094) can be changed in `.env`.
Plain `http://…:8092` keeps working.

The certificate authority is kept in `./data/caddy`, so rebuilding does not make the tablets trust it again.
Deleting that folder creates a new one, and every tablet then has to download and trust the new certificate.
If Buddy's gets a different Wi-Fi address, update `SMART_POS_HOST` and run `docker compose up -d`.

Each address is its own app as far as the browser is concerned: switching a tablet from `http://…:8092` to
`https://…:8093` starts with empty data on that tablet. Sync brings it back (Settings > Backup and sync, same outlet code).

## Look

Settings > Look switches between **Aura Glass** (default) and the original **Smoked glass**, and picks one of nine accent colors. Aura Glass is ported from the [Aura Glass](https://github.com/DevWebeloper/aura-glass) GNOME theme (MIT): its radii, white hairlines, hover steps and accents, rebuilt as web CSS in `src/styles.css` and `src/theme.ts`. The choice is saved per tablet.

## Backup and sync

`docker compose up -d --build` now starts three containers:

- **smart-pos**: the app, on port 8092.
- **smart-pos-https**: the same app over HTTPS on port 8093 (see HTTPS above).
- **smart-pos-sync**: the sync service (`server/`). It is a small Node service that uses Node's built-in SQLite. Its only dependency is the Anthropic SDK, for the optional AI helper. The app reaches it through nginx at `/api`, so it needs no port of its own.

Each tablet keeps working offline. Every 20 seconds, and as soon as the Wi-Fi comes back, it sends its changes and receives the other tablets' changes for the same **outlet code** (Settings > Backup and sync). Records match across tablets by a shared id. When two tablets change the same record, the newer edit wins. Each tablet only sees its own open shift and cash drawer.

The data lives on Buddy's in `./data/sync/smart-pos.sqlite`. A backup copy goes to `./data/sync/backups/` when the service starts and then every 6 hours, and the newest 14 copies are kept. A reset or replaced tablet gets everything back on its next sync.

To require a key, put `SYNC_KEY=something` in a `.env` file next to `docker-compose.yml` and enter the same key on each tablet.

## AI helper (Ask page)

Supervisors get an **Ask** page. Four common questions are worked out on the tablet, even offline: how much to cook tonight, what sold best in the last 7 nights, when you're busiest, and this week compared with last week.

To ask anything else, put an Anthropic API key in the `.env` file next to `docker-compose.yml` on Buddy's, then run the update:

```
ANTHROPIC_API_KEY=sk-ant-...
# optional, defaults to claude-opus-5-5
AI_MODEL=claude-opus-5-5
```

The key stays on Buddy's. Typed questions go to Claude with a summary of the last 28 nights: totals per night, portions per dish, the hourly curve and tonight's menu. Staff names, PINs and ID photos are not sent. Each outlet can ask at most 60 questions an hour.

## Deliveries, kitchen availability and leftovers

- **Deliveries**: when food arrives from the kitchen, the cashier presses **Delivery arrived** on the register (or Kitchen › Deliveries), taps the dish and types the portions, the tray's weight, when it was cooked and who brought it. Deliveries can come at any time and add up per dish. If the weight doesn't match the dish's standard portion (Inventory › Serving size) by more than 10%, it says the portions look small or big.
- **Kitchen › Cook plan** shows per dish: delivered tonight (all batches), sold, left, and each tray's age. Sales use the oldest food first, so each tray shows "refresh by" 4 hours after cooking, orange in the last 45 minutes and red when due. When a dish will run out before the next batch could arrive (60 minutes by default, set under Deliveries), a red **Send the next batch** banner lists it.
- **Shift › Leftovers at end of day** (12 PM): per dish, the portions left, the weight and the state (Fresh, Spoiled, Too old, Damaged). Fresh food can be chilled and sold tonight, given as a staff meal, donated or thrown away; anything else is thrown away with a reason and an optional photo. Like the cash count, the cashier doesn't see what should be there (Settings › Blind count). Fewer portions than expected show in the Loss check.

## Help page and the helper on the tablet

Everyone gets a **Help** page (left side, above Lock): short how-to steps for ringing up, half servings, GCash, meal stubs, split payments, Senior/PWD, voids, no-sale drawer opens, closing the shift, stock counts, the menu, online orders and attendance. Staff can type a question in English or Tagalog ("paano mag void?"), and the right steps come up, even offline.

Settings › **Helper on this tablet** downloads a small AI model (Qwen2.5 0.5B through [WebLLM](https://github.com/mlc-ai/web-llm), Apache 2.0, about 300 MB, once per tablet). It runs inside the tablet's browser on its graphics chip, so answers need no server and no internet, and it replies in the staff member's language using only the how-to steps. It needs HTTPS (port 8093) and a browser with WebGPU (recent iPads and newer Android tablets); where that is missing, Help keeps using the plain search.

Known limits in this version:
- Two tablets that sell the last portion while both are offline can both succeed, so stock can dip below zero until the next count.
- Receipt numbers can repeat across tablets.
