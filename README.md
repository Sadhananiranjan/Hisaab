# Hisaab: kirana store and ledger

A lightweight store for an Indian kirana shop. No build step and no server: open `index.html` or host the folder on any static host.

- **Storefront** (`#/shop`): catalogue, search, categories, cart, checkout, order history.
- **Shopkeeper dashboard** (`#/admin`): sales, orders, products and stock, customer ledger (the original Hisaab), CSV reports, full JSON backup.
- English, Hindi and Telugu. Light and dark themes follow the device.

Files: `index.html`, `css/app.css`, `js/` (`core.js` money, storage, import and export; `store.js` products and orders; `ui-*.js` screens; `i18n.js` text), `tests/e2e.js`, `backup/index.original.html` (the untouched original).

**Data is saved only in the browser it was entered in. There is no sync between devices and no login.** See `TESTING.md` for test results and limitations.
