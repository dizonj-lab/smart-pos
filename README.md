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
- **Cash drawer vs sales tonight** (on Sales tonight): cash sales + starting cash = what should be in the drawers, next to what was counted at close, with over/short, for every tablet's drawer. Before closing, type a quick count to check the drawer without saving it. Cash taken while no shift was open is listed so it never goes missing from the comparison.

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

## Run it in Docker

```
docker compose up -d --build     # builds, runs the tests, serves on port 8092
docker compose logs -f smart-pos
```

Open `http://<this computer's address>:8092` on the tablet. The build stops if any test fails.

The port defaults to 8092. To use another one: `SMART_POS_PORT=8090 docker compose up -d --build` (or put `SMART_POS_PORT=8090` in a `.env` file next to `docker-compose.yml`).

Note: tablets only allow the camera (for ID photos) and offline mode on HTTPS or localhost.
Over plain `http://` on the Wi-Fi, the app works but the ID photo button may not open the camera.
Put it behind HTTPS (for example a reverse proxy with a certificate) for the full prototype.

## Look

Settings > Look switches between **Aura Glass** (default) and the original **Smoked glass**, and picks one of nine accent colors. Aura Glass is ported from the [Aura Glass](https://github.com/DevWebeloper/aura-glass) GNOME theme (MIT): its radii, white hairlines, hover steps and accents, rebuilt as web CSS in `src/styles.css` and `src/theme.ts`. The choice is saved per tablet.

## Backup and sync

`docker compose up -d --build` now starts two containers:

- **smart-pos**: the app, on port 8092.
- **smart-pos-sync**: the sync service (`server/`). It is a small Node service with no dependencies, and it uses Node's built-in SQLite. The app reaches it through nginx at `/api`, so it needs no port of its own.

Each tablet keeps working offline. Every 20 seconds, and as soon as the Wi-Fi comes back, it sends its changes and receives the other tablets' changes for the same **outlet code** (Settings > Backup and sync). Records match across tablets by a shared id. When two tablets change the same record, the newer edit wins. Each tablet only sees its own open shift and cash drawer.

The data lives on Buddy's in `./data/sync/smart-pos.sqlite`. A backup copy goes to `./data/sync/backups/` when the service starts and then every 6 hours, and the newest 14 copies are kept. A reset or replaced tablet gets everything back on its next sync.

To require a key, put `SYNC_KEY=something` in a `.env` file next to `docker-compose.yml` and enter the same key on each tablet.

Known limits in this version:
- Two tablets that sell the last portion while both are offline can both succeed, so stock can dip below zero until the next count.
- Receipt numbers can repeat across tablets.
