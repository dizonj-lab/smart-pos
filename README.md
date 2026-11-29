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

On first run the app loads the Kusinaku item list exported from Utak (`src/data/kusinaku-items.csv`, 500 items).
Each item + option becomes one item, e.g. "Pork Adobo (Combo)". Settings > Reset prototype data reloads it.
To update the list, replace that CSV with a newer Utak "Items" export and rebuild.

Import rules: categories lose their number prefix ("01 Beef" becomes "Beef"); the many spellings of "Ala Carte" are merged;
rows with no price are skipped. Coffee, rice, service fees and events are not stock-tracked; everything else is.
Utak's "Morning Inventory" counts down with every sale even when nobody counted, so it is negative for almost every item.
Only positive values are used as starting counts; everything else starts at 0. Do a starting count in Inventory before selling.

## Run it

```
npm ci
npm test         # 33 tests: Utak import, VAT, Senior/PWD, business day, stock blocking, split payment, voids, shift close, counts, daily menu
npm run dev      # open the printed address on the tablet (same Wi-Fi)
npm run build    # static files in dist/
```

The tablet must open the app over HTTPS (or localhost) for the camera and offline mode to work.

## Not in this build yet

Multi-tablet sync, the GCash API, direct Bluetooth printing, and user logins.

## Run it in Docker

```
docker compose up -d --build     # builds, runs the tests, serves on port 8080
docker compose logs -f smart-pos
```

Open `http://<this computer's address>:8080` on the tablet. The build stops if any test fails.

Note: tablets only allow the camera (for ID photos) and offline mode on HTTPS or localhost.
Over plain `http://` on the Wi-Fi, the app works but the ID photo button may not open the camera.
Put it behind HTTPS (for example a reverse proxy with a certificate) for the full prototype.
