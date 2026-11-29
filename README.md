# Kusinaku Smart-PoS prototype

A working tablet prototype covering three flows: inventory setup, ordering and payment.
It is an offline web app (PWA). Data stays on the tablet in the browser (IndexedDB), and there is no server yet.

## What works

- **Inventory setup**: add and edit items (price, cost, unit, warm meal, stock tracking). Set starting counts, record stock in and waste. Every change is kept as history.
- **Ordering**: menu grid by category with search, dine-in or take-out. Shows stock left. Sales that would push stock below zero are blocked (on the register and again when the sale is saved).
- **Payment**: cash with quick amounts and change, GCash QR, GCash tap (reference number required), and iQOR meal stubs (color and serial). Senior and PWD discounts require a name, ID number and an ID photo from the tablet camera. VAT is a setting: 12%, zero-rated (Ecozone) or custom.
- **Receipt**: prints on 80 mm paper through the browser print dialog. It is marked as not an official receipt.
- **Sales tonight**: business day runs 7 PM to 1 PM. Totals are shown by payment method.

Sample menu and stock load on first run. Settings > Reset prototype data reloads them.

## Run it

```
npm ci
npm test         # 16 tests: VAT, Senior/PWD, business day, stock blocking
npm run dev      # open the printed address on the tablet (same Wi-Fi)
npm run build    # static files in dist/
```

The tablet must open the app over HTTPS (or localhost) for the camera and offline mode to work.

## Not in this build yet

Split payment, voids and refunds, the daily menu carry-over, multi-tablet sync, the GCash API, direct Bluetooth printing, and user logins.
