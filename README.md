# Balaji Grocery Store: storefront, shopkeeper dashboard and customer ledger

> **Portfolio / demo project.** This is a demonstration built for a portfolio. It is **not a live client deployment**: the shop, customers, phone numbers, prices and orders in the demo are invented, and no real money, messages or customer data are handled. Data lives only in the browser it was entered in.

A lightweight web app for an Indian neighbourhood grocery (kirana) store. No build step and no server: open `index.html` or host the folder on any static host. The shop name is editable by the shopkeeper; the demo uses "Balaji Grocery Store (Demo)".

## Final feature list

**Customers (storefront, `#/shop`)**
- Catalogue with search and categories, cart, checkout (pickup or delivery; cash, UPI or credit), order history.
- Order page with a simple status timeline (placed, accepted, delivered or cancelled, expected delivery date, and "Items returned" with a date). Customers never see balances, advances, refunds, ledger or shopkeeper information.

**Shopkeeper (`#/admin`)**
- **Dashboard:** *To collect* (what customers owe after their own advances), *Advances held beyond dues*, *Net after all advances*, sales, open orders, stock, and *Money collected* (today, last 7 days, this month; refunds and returns shown apart and never counted as collected).
- **Orders:** accept, deliver, cancel; create an order for a customer (counter sale, "Create and deliver now", part payment received now).
- **Returns and refunds:** return items from a delivered order (full or partial), put stock back or not, optional Cash/UPI refund, with a live preview; return history; Returned / Part returned badges.
- **Payments screen:** *To collect* (customers who owe, search, sort, expandable orders), *By order* (every unpaid order, earlier balances and advances kept separate, filters, paging, CSV), *History* (payments, refunds and returns with filters).
- **Customer ledger:** order-by-order balances, advance, returns, refunds, WhatsApp reminders, CSV import and export.
- **Products and stock**, CSV reports, full JSON backup and restore.
- English, Hindi and Telugu; light and dark themes follow the device; designed for 320 px and 375 px phones.

## Accounting rules in one place
- Each customer's own balance decides what they owe. **One customer's advance is never set against another customer's dues**, and an advance is never silently applied to an order.
- *To collect* = sum of what each customer owes (a customer who is ahead counts zero). *Advances held beyond dues* = what customers are ahead by. *Net after all advances* = the difference, which equals the ledger's total balance. These figures agree on the dashboard, the Ledger page, Payments and By order.

## Known limitations
- **Browser-only storage:** no sync between devices, no login, no server, no real payments or messages. Download a backup regularly.
- **Telugu:** letter-spacing looks wide and the date format shows a stray comma (for example "25, నవం 2026"); not yet verified on real devices, so no unverified CSS or date changes were made.
- **Translations:** Hindi and Telugu wording has not been reviewed by native speakers.
- **Testing:** automated tests run in Chromium only; no real-phone testing yet.
- Importing a ledger CSV loses the link between a return and its store order; the orders CSV report does not show returns yet; the By order and CSV column names and status words are English only.
- Existing internal names (storage keys such as `hisaab.v1`, the backup format id `hisaab-backup`) are kept so older saved data and backups still load.

## Files
`index.html`, `css/app.css`, `js/` (`core.js` money, storage, import and export; `model.js` ledger rules; `store.js` products, orders and returns; `ui-*.js` screens; `i18n*.js` text), `tests/e2e.js`, `docs/` (screenshots), `backup/index.original.html` (the untouched original ledger). See `TESTING.md` for test results.

## Orders, payments and advance (Module 2)

- Each order has its own Order ID and its own balance. Its amount is recorded once; payments, returns and advance used are added against it, so nothing is counted twice.
- Old ledger entries are untouched and show as "Earlier entries". The balance is still credits minus payments.
- The customer page shows **Outstanding dues**, **Advance** and **Net balance** (dues − advance = net).
- A payment must say what it is for: an order, the previous balance, or customer advance. Paying more than an order needs asks first and keeps the extra as advance.
- Advance can be used on an order or the previous balance. Returns (partial or full) reduce the order. Refunds can never be more than the advance, and every refund is listed.
- Order status: Unpaid, Part Paid, Paid, Partially Returned, Returned.
- CSV export has one row per entry, oldest first. **Order Outstanding, Customer Outstanding and Customer Advance on a row are the balances after that row**; the last row of a customer is the final balance. Importing replaces the data, so nothing is added twice. Old-format CSV files still import.
