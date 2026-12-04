# Hisaab: kirana store and ledger

A lightweight store for an Indian kirana shop. No build step and no server: open `index.html` or host the folder on any static host.

- **Storefront** (`#/shop`): catalogue, search, categories, cart, checkout, order history.
- **Shopkeeper dashboard** (`#/admin`): sales, orders, products and stock, customer ledger (the original Hisaab), CSV reports, full JSON backup.
- English, Hindi and Telugu. Light and dark themes follow the device.

Files: `index.html`, `css/app.css`, `js/` (`core.js` money, storage, import and export; `store.js` products and orders; `ui-*.js` screens; `i18n.js` text), `tests/e2e.js`, `backup/index.original.html` (the untouched original).

**Data is saved only in the browser it was entered in. There is no sync between devices and no login.** See `TESTING.md` for test results and limitations.

## Orders, payments and advance (Module 2)

- Each order has its own Order ID and its own balance. Its amount is recorded once; payments, returns and advance used are added against it, so nothing is counted twice.
- Old ledger entries are untouched and show as "Earlier entries". The balance is still credits minus payments.
- The customer page shows **Outstanding dues**, **Advance** and **Net balance** (dues − advance = net).
- A payment must say what it is for: an order, the previous balance, or customer advance. Paying more than an order needs asks first and keeps the extra as advance.
- Advance can be used on an order or the previous balance. Returns (partial or full) reduce the order. Refunds can never be more than the advance, and every refund is listed.
- Order status: Unpaid, Part Paid, Paid, Partially Returned, Returned.
- CSV export has one row per entry, oldest first. **Order Outstanding, Customer Outstanding and Customer Advance on a row are the balances after that row**; the last row of a customer is the final balance. Importing replaces the data, so nothing is added twice. Old-format CSV files still import.
