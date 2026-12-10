# Balaji Grocery Store: test report

> **Portfolio / demo project, not a live client deployment.** All shop data, customers, phone numbers and orders in the demo are invented.

Run with `node tests/e2e.js` (Playwright + Chromium). Every test starts in a fresh browser session; the default window is 375px wide. Raw results: `tests/results.json`. A word after the command filters tests, for example `node tests/e2e.js "Stage 5F"`.

**Latest run (Stage 5F, final): 318 tests. 318 PASS, 0 FAIL, 0 skipped** (the runner has no skip option). Chromium only; no real phone, Safari or Firefox runs.

## Stage log (Module 3 and Stage 5)
| Stage | What it added | Tests after |
|---|---|---|
| Module 3, Stages 1-4 | order accounting, order fields and history, orders list and detail, customer timeline, shopkeeper-created orders (part payment, "Create and deliver now") | 247 (with 5A) |
| 5A | return logic, stock restore, optional refund, CSV import fix for linked groups | 247 |
| 5B | return card, refund option, return history, customer return status | 260 |
| 5C | Payments screen (To collect, History) | 278 |
| 5D | Dues by order, CSV, 40-customer paging | 293 |
| 5E | Dashboard To collect, advances held beyond dues, net after advances, money collected | 305 |
| 5F | Branding to Balaji Grocery Store, UI polish, final review | 318 |

## Stage 5F checks
- **Branding:** tab title, header, demo data, sample messages, file names and the no-JavaScript message use "Balaji Grocery Store"; no "Hisaab" or English "Kirana Store" on the main screens in English, Hindi or Telugu. The shopkeeper's editable shop name still works. Storage keys (`hisaab.*`) and the backup format id (`hisaab-backup`) are kept on purpose so older data and backups still load.
- **Polish:** "1 customer owes money" / "N customers owe money"; the Ledger customer list shows "Advance ₹500" instead of a bare negative number; the unused `netAdvance` text is removed; Payments and storefront search placeholders fit at 320px in English and Hindi; the Part Paid badge stays on one line at 375px and 320px.
- **Journey and reconciliation:** one test creates an order, delivers it with a part payment, pays the rest, returns and refunds, then checks that the dashboard, Ledger page, Payments and By order agree, and that a ledger CSV export and import leaves every figure unchanged.
- **Privacy:** customer pages in all three languages show no balances, advances, refunds, To collect or ledger terms.

## Needs real-device or native-speaker review (not done)
- Telugu letter-spacing looks wide and the date shows a stray comma ("25, నవం 2026"). No unverified CSS or date changes were made.
- The Telugu storefront search placeholder is slightly cut off at 320px in the home hero.
- Hindi and Telugu wording has not been reviewed by native speakers. The Hindi and Telugu taglines still use the local word for a kirana (grocery) store.
- Everything on real phones (touch, keyboard, UPI and WhatsApp links), Safari and Firefox.

## Failed tests

None in the latest run.

## Module log

### Module 2: customer ledger and payment tracking
- **What changed:** each order now has its own "pocket" holding its amount (recorded once), its payments, returns and any advance used. Old entries stay in the "earlier" pocket, exactly as saved. The balance formula (credits minus payments) is unchanged. New logic is in `js/model.js`; screens in `js/ui-ledger.js`; text in `js/i18n-ledger.js`.
- **Money shown separately:** Outstanding dues, Advance, Net balance (dues − advance = net, tested for every demo customer).
- **Payments:** must say what they are for (an order, previous balance, or customer advance). Unknown Order IDs are refused. Overpaying an order asks first and the extra becomes a separate advance. Two genuine identical payments are both kept; a double tap or re-sent Entry ID is refused.
- **Advance, returns, refunds:** advance can be applied to an order or the previous balance (balance unchanged). Partial and full returns reduce the order; paid money moves to advance. Refunds cannot exceed the advance and are listed in a history. Delivered-order cancellation workflow is Module 5, not done here.
- **Statuses:** Unpaid, Part Paid, Paid, Partially Returned, Returned.
- **CSV:** new export with the three balance columns (balances are AFTER each row, oldest first, last row of a customer is final). Importing replaces the data, so nothing is duplicated; errors name the row. Old-format CSV files still import.
- **Existing tests changed (not weakened):** payments in 8 old tests now choose what they are for; the CSV export header test expects the new columns; two tests that edited a store-order entry's amount now check the amount is locked (and still test the old-style entry); the entry tag count test follows the new tags. All other old tests ran unchanged.
- **Failures seen while building (all fixed):** the same Order ID on one customer gave the wrong message; a refund test scene had no advance; wrong CSV row counts in my new tests; plain payments lost an empty screenshot field (`shot`) in saved data; backup round-trip test reloaded wrongly.
- Screenshots: `docs/screenshots/module-2/` (includes `sample-export.csv`).

### Module 1: CSV dates
- **Cause found:** the CSV import accepted only `2026-12-01`. Dates saved again by Excel (`01/12/2026`, `01-Dec-26`, `46357`) were all rejected.
- **Change:** `H.parseDateCell` in `js/core.js` reads YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY, `1 Dec 2026`, `1-Dec-26` and Excel date numbers (2000 to 2099). Day always comes first. The download format is unchanged.
- **Never silent:** any date that was converted is listed with examples. Dates that could mean two days (like 03/04/2026) and Excel numbers need a second tap before import, even on an empty app.
- **Also fixed while there:** `;` and tab separated files, `₹` and `Rs.` in amounts, phone numbers Excel shortened to `9E+09`.
- **Failures seen while building (all fixed):** a real bug in my code (Excel number limit allowed the year 2100); five mistakes in my own new tests (wrong expected day for 46357, wrong confirmation wording, a missing second tap, and a test that typed before the page had finished switching category).
- **Checked the tests catch the problem:** run against the code from before Module 1, 8 of the new tests fail; the original-template test passes on both.
- **Unexplained once:** a search test failed in one full run, later traced to the test race above (a wait that finished on the previous category). It passed 6 of 6 afterwards.
- Screenshots: `docs/screenshots/module-1/`.

## Passed tests

### Original: customers and search (8)

1. Empty app shows a meaningful empty state
2. Blank name, bad phone and duplicate phone show messages and change nothing
3. Search by name and phone, with a no-match message
4. Overdue filter lists debtors only, longest first; All restores
5. Overdue count restarts after the balance has been cleared
6. Overdue same-day payment and new credit do not depend on typing order
7. Edit customer: validation, duplicate check, new phone keeps entries
8. Delete customer needs two taps and updates the total

### Original: ledger calculations (8)

1. Empty and invalid amounts, empty and future dates are rejected with messages
2. Indian and international comma grouping are accepted
3. Paise arithmetic is exact (0.10 + 0.20 - 0.30 = 0)
4. Balance and total stay correct after add, edit, cancel and two-tap delete
5. An advance shows as negative and the total says it is net of advances
6. An entry deleted in another tab is not brought back by an open edit
7. A save based on out-of-date data is refused, not overwritten
8. A failed save (full storage) shows a message and leaves balances unchanged

### Original: WhatsApp and UPI (5)

1. Every reminder link has the right phone, name, amount and UPI amount
2. Reminder opens a new tab at the wa.me address (WhatsApp itself is stubbed)
3. Reminder updates after a new entry; advance wording has no UPI link
4. Opening Settings never overwrites what is being typed, even after a cart change elsewhere
5. Shop settings: invalid UPI and shop phone rejected; valid values saved

### Original: payment screenshots (6)

1. Upload, thumbnail, viewer, reload retention
2. Viewer closes with Close, Escape, backdrop and Back navigation
3. Editing keeps a screenshot; switching to credit cannot drop it silently
4. A file that is not a picture shows an error and saves nothing
5. Amount reading: offline falls back to typing
6. Amount reading: result fills the field (text reader SIMULATED)

### Original: JSON import and undo (9)

1. Invalid JSON and invalid records show specific errors and change nothing
2. Import needs confirmation when it replaces data; undo restores it exactly
3. Undo warns before discarding changes made after the import
4. If the undo copy cannot be saved, nothing is replaced without a second consent
5. Settings-only data can be undone after an import
6. Open settings panel refreshes after import and cannot overwrite the new name
7. Flat lists, aliases and the raw saved (paise) format all import
8. JSON file chooser loads and imports; a wrong file type is rejected
9. Imported text is shown as text, never run as HTML

### CSV export and import (8)

1. Ledger CSV downloads with the order-tracking columns and correct rows
2. Ledger CSV round trip keeps balances, order and tricky notes
3. Invalid ledger CSV files give row-level errors and change nothing
4. Product CSV: bad rows change nothing; good file adds and updates after confirmation
5. Product CSV file chooser works and rejects other file types
6. All report downloads produce the expected data
7. Empty reports show a message instead of an empty file
8. Full backup restores ledger, screenshots, products and orders into a fresh session

### Demo data and persistence (8)

1. Fresh session loads the demo: ₹11,820 total, Ravi ₹670
2. Demo cannot be loaded over existing records
3. Data, cart and language survive reload and reopening the page
4. Data written by the ORIGINAL app opens unchanged in the new app
5. An undo copy made by the original app still works (with a warning)
6. Damaged saved data: warning, no overwrite, raw download
7. Blocked storage does not crash the app
8. The app also works when index.html is opened directly as a file

### Storefront (12)

1. Homepage has hero, 2 banners, 7 categories and products with working images
2. Empty storefront shows an empty state and demo button
3. Search (live, Hindi/Telugu names), category filters, no-match and clear
4. Home search button: empty shows a message; a term opens results
5. Cart: add, increase, decrease, remove, total, stock limit, empty state
6. Cart blocks checkout when stock drops or a product is deleted
7. Checkout validates empty name, phone and delivery address
8. Typed checkout details survive a language change and another-tab update
9. Order placement: confirmation, one order, stock reduced, cart cleared, history
10. Order is not placed if the price changed while checking out
11. UPI link has the order amount and says payment is unverified; shop WhatsApp link is correct
12. UPI choice is hidden when the shop has no UPI ID; empty history and unknown pages explain

### Dashboard and inventory (5)

1. Dashboard figures match the demo data
2. Product form validates every field
3. Add, edit with photo, remove photo, cancel and two-tap delete a product
4. Stock buttons, low and out indicators, filters and search
5. Order filters and empty filter state

### Integration: stock, orders, ledger (9)

1. Cash order: accept, mark paid, deliver; sales rise, ledger unchanged
2. Credit order posts exactly once on delivery and links to the ledger
3. Credit order for a new phone creates the ledger customer
4. If saving the order fails after the ledger, the ledger is rolled back; retry charges once
5. A half-finished delivery (entry exists, order open) cannot double-charge or be cancelled
6. Editing or deleting an order entry in the ledger is flagged on the order
7. Cancel restores stock once, adds no credit, and removes it from open orders
8. Order links to WhatsApp and ledger are correct; deleting a product keeps order history
9. An open orders screen updates when another tab places an order

### Order on WhatsApp button (1)

1. Order page explains when no shop WhatsApp number is set, and shows the button once it is

### Module 1: CSV dates (13)

1. Every supported date format is read as the right day
2. Excel serial 46357 is exactly 1 December 2026 (checked against known dates)
3. Impossible, month-first, 2-digit-year and unreadable dates are refused with the right reason
4. A bad date gives a row-specific message naming the line, column and value, and changes nothing
5. The downloaded template still imports unchanged: dates stay in YYYY-MM-DD
6. A file edited and re-saved in Excel (dates changed to DD/MM/YYYY) imports to the same days, only after a check
7. On an empty app, ambiguous dates and Excel serials still need a second tap; clear dates do not
8. Changing the text after the check restarts the check (no stale confirmation)
9. Day and month are never swapped: 03/04/2026 is 3 April, 31/12/2026 is 31 December
10. Other edit damage: semicolon files, ₹ amounts and Excel-shortened phone numbers
11. Product CSV also accepts semicolon files
12. Date errors and the check message appear in Hindi and Telugu
13. Shopkeeper + customer after a date-edited import: imported customer can order and credit lands on the same ledger

### Regression: bugs found by independent review (7)

1. Saving a product edit does not overwrite stock changed meanwhile (same tab and other tab)
2. Undo is refused when it would orphan a delivered credit order; nothing changes
3. An import warns when it would detach delivered credit orders from their ledger entries
4. Typing in settings or customer edit is not wiped by another tab; cart-only changes do not reset the screen
5. Changing a customer phone moves their open orders so credit lands on the same customer
6. Checkout accepts +91 and spaced phone numbers and stores 10 digits
7. Product edit mode does not leak to another screen

### Module 2: order pockets and payments (24)

1. Old Hisaab data: every balance and entry is unchanged, and dues − advance = net
2. Data saved by the original app (no new fields) loads with balances intact and shows as earlier entries
3. A new order records its amount once; two payments add up to Paid with no duplicated amount
4. Two genuine identical payments are both kept, each with its own Entry ID
5. Accidental double submit saves once; re-sending the same Entry ID is refused
6. Several orders for one customer keep separate pockets; the total is their sum plus earlier dues
7. A payment must say what it is for; nothing is saved until the shopkeeper chooses
8. Payment towards previous balance cannot exceed it; with no previous balance it is refused
9. Unknown Order ID is refused with a clear message and nothing changes
10. Order IDs must be new, valid and unique across all customers
11. Payments cannot be dated before their order
12. Overpaying an order asks first; confirmed extra becomes a separate customer advance
13. A payment to an already-paid order is all extra: it needs confirmation and becomes advance
14. Advance can be used on a later order; the balance does not change and history is complete
15. Using advance cannot exceed what is due or what is available
16. Partial and full returns adjust the order, the advance and the balance
17. Returning goods that were already paid moves the money to advance (partial, then full)
18. Return of a part-paid order reduces what is owed first and only the excess becomes advance
19. Refund: never more than the advance; every refund is listed in the history
20. All five order statuses are shown clearly
21. Entries of the order system keep their amount: edit changes date, note and method only
22. Deleting: a payment can go; an order with payments, or money already refunded, cannot; linked parts go together
23. Old-style entries can still be edited and deleted as before
24. Overdue days are not reset by returns or advance moves, only by real payments

### Module 2: CSV export and import (6)

1. CSV export: one row per entry, oldest first, balances are the balances AFTER each row, last row is final
2. CSV round trip with orders, partial payments, advance, returns and refunds: no duplicates, no double counting, same file again
3. Backup JSON round trip keeps every new field
4. CSV import errors name the row and change nothing (unknown order, bad pocket, wrong balances, duplicate Entry ID, and more)
5. CSV import: ambiguous day-first dates still need the second tap; rows without balances or Entry IDs are accepted
6. Old-format CSV files (Name, Phone, Date, Type, Amount) still import unchanged

### Module 2: customer and shopkeeper together (3)

1. Customer orders on credit; shopkeeper delivers; partial payments and an extra payment are tracked against that Order ID
2. Ledger order using a store order number is given its own ID when delivered (no clash)
3. Payments against old store orders delivered before this version stay in the earlier pocket (nothing re-labelled)

### Module 2: layout and language (2)

1. Customer page with orders, advance and refunds fits 375px and 320px in English, Hindi and Telugu
2. Hindi and Telugu show statuses, tiles and form choices in their own language

### Layout at 375px (and other widths) (9)

1. All 12 screens at 375px in en: no sideways scroll, overlap, clipping, broken image or tiny text
2. All 12 screens at 375px in hi: no sideways scroll, overlap, clipping, broken image or tiny text
3. All 12 screens at 375px in te: no sideways scroll, overlap, clipping, broken image or tiny text
4. All screens at 320px, light theme: layout checks
5. All screens at 768px, light theme: layout checks
6. All screens at 1280px, light theme: layout checks
7. All screens at 375px, dark theme: layout checks
8. All screens at 1280px, dark theme: layout checks
9. Text contrast is at least 4.5:1 on all screens, light and dark

### Navigation and language (7)

1. Every internal link on every screen leads to a real screen
2. Menu, area switch, back link, browser Back and skip link work by clicking
3. Outstanding balances are not shown on storefront screens
4. Language hi: no leftover English interface text on any screen
5. Language te: no leftover English interface text on any screen
6. Import errors, validation messages and the reminder are translated
7. All three languages have every text key with matching placeholders

### Console (1)

1. No page errors, console errors or failed local files during the whole run

## Not tested, or only simulated

- **Real WhatsApp and UPI apps:** links are checked for correct address, customer, amount and text. A new tab opening at the wa.me address is tested with the page stubbed. Whether WhatsApp or a UPI app then opens depends on the phone.
- **Screenshot amount reading:** the text reader downloads from a public CDN, which was blocked here. Offline fallback is tested; successful reading is tested only with a SIMULATED reader. Real accuracy on real payment screenshots is untested.
- **Real devices and other browsers:** only desktop Chromium with phone-sized windows. Not tested on real Android, iPhone, Safari or Firefox.
- **Telugu letter spacing (real-device checklist):** in headless Chromium screenshots the Telugu letters look unevenly spaced on every screen. The cause is probably the test machine's Telugu font, but this is not confirmed. No CSS has been changed for it. Check Telugu on a real Android phone and an iPhone before release.
- **Hindi and Telugu wording:** all text is translated and checked for missing keys, matching placeholders and leftover English, but a native speaker has not reviewed the wording. In the sandbox's fonts Telugu rendered with poor spacing in a screenshot; check it on a real phone.
- **Storage limits:** browsers allow roughly 5 MB per site. Full storage is simulated by making saves fail; the real limit was not filled.
- **Original sample data:** the repository contains no sample data. The demo dataset was invented to total ₹11,820 with Ravi at ₹670. That matches the figures you quoted but does not confirm your original dataset.
- **Long-term use:** no test with thousands of products, orders or customers.
- **Accessibility:** automated checks for contrast, tap-target size and labels only. No screen reader testing.

- **Module 2 specifics:** returns change the money only; stock for store orders is not restored by a ledger return (Module 5). Screenshots are not carried by CSV files. Entry IDs of old entries are only as unique as the app made them. A very large ledger (thousands of rows per customer) was not timed.

## Known limitations (by design)

- Data lives in one browser (localStorage). There is **no sync between devices**, and an order placed on a customer's phone never reaches the shopkeeper's phone. Clearing site data erases everything; download the full backup regularly.
- There is **no login**. The dashboard and ledger are one tap away for anyone using the browser, so do not hand the device to customers while it holds real records.
- UPI payments cannot be verified by the app; the shopkeeper marks them paid.
- Demo data uses invented names and phone numbers; do not send reminders to them.
- Going back to a version older than Module 2 after using advances or returns: old code shows those entries as plain credits and payments and the balance stays correct, but the order details are not shown. Download a backup first.
