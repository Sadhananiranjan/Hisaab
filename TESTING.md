# Hisaab test report

Run with `node tests/e2e.js` (Playwright + Chromium). Every test starts in a fresh browser session. Result file: `tests/results.json`.

**Total: 103 tests, 103 PASS, 0 FAIL.**

Default viewport is 375px wide. Layout tests also run at 320, 768 and 1280px and in dark mode.


## Original: customers and search

| # | Test | Result |
|---|---|---|
| 1 | Empty app shows a meaningful empty state | PASS |
| 2 | Blank name, bad phone and duplicate phone show messages and change nothing | PASS |
| 3 | Search by name and phone, with a no-match message | PASS |
| 4 | Overdue filter lists debtors only, longest first; All restores | PASS |
| 5 | Overdue count restarts after the balance has been cleared | PASS |
| 6 | Overdue same-day payment and new credit do not depend on typing order | PASS |
| 7 | Edit customer: validation, duplicate check, new phone keeps entries | PASS |
| 8 | Delete customer needs two taps and updates the total | PASS |

## Original: ledger calculations

| # | Test | Result |
|---|---|---|
| 1 | Empty and invalid amounts, empty and future dates are rejected with messages | PASS |
| 2 | Indian and international comma grouping are accepted | PASS |
| 3 | Paise arithmetic is exact (0.10 + 0.20 - 0.30 = 0) | PASS |
| 4 | Balance and total stay correct after add, edit, cancel and two-tap delete | PASS |
| 5 | An advance shows as negative and the total says it is net of advances | PASS |
| 6 | An entry deleted in another tab is not brought back by an open edit | PASS |
| 7 | A save based on out-of-date data is refused, not overwritten | PASS |
| 8 | A failed save (full storage) shows a message and leaves balances unchanged | PASS |

## Original: WhatsApp and UPI

| # | Test | Result |
|---|---|---|
| 1 | Every reminder link has the right phone, name, amount and UPI amount | PASS |
| 2 | Reminder opens a new tab at the wa.me address (WhatsApp itself is stubbed) | PASS |
| 3 | Reminder updates after a new entry; advance wording has no UPI link | PASS |
| 4 | Opening Settings never overwrites what is being typed, even after a cart change elsewhere | PASS |
| 5 | Shop settings: invalid UPI and shop phone rejected; valid values saved | PASS |

## Original: payment screenshots

| # | Test | Result |
|---|---|---|
| 1 | Upload, thumbnail, viewer, reload retention | PASS |
| 2 | Viewer closes with Close, Escape, backdrop and Back navigation | PASS |
| 3 | Editing keeps a screenshot; switching to credit cannot drop it silently | PASS |
| 4 | A file that is not a picture shows an error and saves nothing | PASS |
| 5 | Amount reading: offline falls back to typing | PASS |
| 6 | Amount reading: result fills the field (text reader SIMULATED) | PASS |

## Original: JSON import and undo

| # | Test | Result |
|---|---|---|
| 1 | Invalid JSON and invalid records show specific errors and change nothing | PASS |
| 2 | Import needs confirmation when it replaces data; undo restores it exactly | PASS |
| 3 | Undo warns before discarding changes made after the import | PASS |
| 4 | If the undo copy cannot be saved, nothing is replaced without a second consent | PASS |
| 5 | Settings-only data can be undone after an import | PASS |
| 6 | Open settings panel refreshes after import and cannot overwrite the new name | PASS |
| 7 | Flat lists, aliases and the raw saved (paise) format all import | PASS |
| 8 | JSON file chooser loads and imports; a wrong file type is rejected | PASS |
| 9 | Imported text is shown as text, never run as HTML | PASS |

## CSV export and import

| # | Test | Result |
|---|---|---|
| 1 | Ledger CSV downloads with original columns and correct rows | PASS |
| 2 | Ledger CSV round trip keeps balances, order and tricky notes | PASS |
| 3 | Invalid ledger CSV files give row-level errors and change nothing | PASS |
| 4 | Product CSV: bad rows change nothing; good file adds and updates after confirmation | PASS |
| 5 | Product CSV file chooser works and rejects other file types | PASS |
| 6 | All report downloads produce the expected data | PASS |
| 7 | Empty reports show a message instead of an empty file | PASS |
| 8 | Full backup restores ledger, screenshots, products and orders into a fresh session | PASS |

## Demo data and persistence

| # | Test | Result |
|---|---|---|
| 1 | Fresh session loads the demo: ₹11,820 total, Ravi ₹670 | PASS |
| 2 | Demo cannot be loaded over existing records | PASS |
| 3 | Data, cart and language survive reload and reopening the page | PASS |
| 4 | Data written by the ORIGINAL app opens unchanged in the new app | PASS |
| 5 | An undo copy made by the original app still works (with a warning) | PASS |
| 6 | Damaged saved data: warning, no overwrite, raw download | PASS |
| 7 | Blocked storage does not crash the app | PASS |
| 8 | The app also works when index.html is opened directly as a file | PASS |

## Storefront

| # | Test | Result |
|---|---|---|
| 1 | Homepage has hero, 2 banners, 7 categories and products with working images | PASS |
| 2 | Empty storefront shows an empty state and demo button | PASS |
| 3 | Search (live, Hindi/Telugu names), category filters, no-match and clear | PASS |
| 4 | Home search button: empty shows a message; a term opens results | PASS |
| 5 | Cart: add, increase, decrease, remove, total, stock limit, empty state | PASS |
| 6 | Cart blocks checkout when stock drops or a product is deleted | PASS |
| 7 | Checkout validates empty name, phone and delivery address | PASS |
| 8 | Typed checkout details survive a language change and another-tab update | PASS |
| 9 | Order placement: confirmation, one order, stock reduced, cart cleared, history | PASS |
| 10 | Order is not placed if the price changed while checking out | PASS |
| 11 | UPI link has the order amount and says payment is unverified; shop WhatsApp link is correct | PASS |
| 12 | UPI choice is hidden when the shop has no UPI ID; empty history and unknown pages explain | PASS |

## Dashboard and inventory

| # | Test | Result |
|---|---|---|
| 1 | Dashboard figures match the demo data | PASS |
| 2 | Product form validates every field | PASS |
| 3 | Add, edit with photo, remove photo, cancel and two-tap delete a product | PASS |
| 4 | Stock buttons, low and out indicators, filters and search | PASS |
| 5 | Order filters and empty filter state | PASS |

## Integration: stock, orders, ledger

| # | Test | Result |
|---|---|---|
| 1 | Cash order: accept, mark paid, deliver; sales rise, ledger unchanged | PASS |
| 2 | Credit order posts exactly once on delivery and links to the ledger | PASS |
| 3 | Credit order for a new phone creates the ledger customer | PASS |
| 4 | If saving the order fails after the ledger, the ledger is rolled back; retry charges once | PASS |
| 5 | A half-finished delivery (entry exists, order open) cannot double-charge or be cancelled | PASS |
| 6 | Editing or deleting an order entry in the ledger is flagged on the order | PASS |
| 7 | Cancel restores stock once, adds no credit, and removes it from open orders | PASS |
| 8 | Order links to WhatsApp and ledger are correct; deleting a product keeps order history | PASS |
| 9 | An open orders screen updates when another tab places an order | PASS |

## Order on WhatsApp button

| # | Test | Result |
|---|---|---|
| 1 | Order page explains when no shop WhatsApp number is set, and shows the button once it is | PASS |

## Regression: bugs found by independent review

| # | Test | Result |
|---|---|---|
| 1 | Saving a product edit does not overwrite stock changed meanwhile (same tab and other tab) | PASS |
| 2 | Undo is refused when it would orphan a delivered credit order; nothing changes | PASS |
| 3 | An import warns when it would detach delivered credit orders from their ledger entries | PASS |
| 4 | Typing in settings or customer edit is not wiped by another tab; cart-only changes do not reset the screen | PASS |
| 5 | Changing a customer phone moves their open orders so credit lands on the same customer | PASS |
| 6 | Checkout accepts +91 and spaced phone numbers and stores 10 digits | PASS |
| 7 | Product edit mode does not leak to another screen | PASS |

## Layout at 375px (and other widths)

| # | Test | Result |
|---|---|---|
| 1 | All 12 screens at 375px in en: no sideways scroll, overlap, clipping, broken image or tiny text | PASS |
| 2 | All 12 screens at 375px in hi: no sideways scroll, overlap, clipping, broken image or tiny text | PASS |
| 3 | All 12 screens at 375px in te: no sideways scroll, overlap, clipping, broken image or tiny text | PASS |
| 4 | All screens at 320px, light theme: layout checks | PASS |
| 5 | All screens at 768px, light theme: layout checks | PASS |
| 6 | All screens at 1280px, light theme: layout checks | PASS |
| 7 | All screens at 375px, dark theme: layout checks | PASS |
| 8 | All screens at 1280px, dark theme: layout checks | PASS |
| 9 | Text contrast is at least 4.5:1 on all screens, light and dark | PASS |

## Navigation and language

| # | Test | Result |
|---|---|---|
| 1 | Every internal link on every screen leads to a real screen | PASS |
| 2 | Menu, area switch, back link, browser Back and skip link work by clicking | PASS |
| 3 | Outstanding balances are not shown on storefront screens | PASS |
| 4 | Language hi: no leftover English interface text on any screen | PASS |
| 5 | Language te: no leftover English interface text on any screen | PASS |
| 6 | Import errors, validation messages and the reminder are translated | PASS |
| 7 | All three languages have every text key with matching placeholders | PASS |

## Console

| # | Test | Result |
|---|---|---|
| 1 | No page errors, console errors or failed local files during the whole run | PASS |

## Not tested, or only simulated

- **Real WhatsApp and UPI apps:** links are checked for correct address, customer, amount and text. A new tab opening at the wa.me address is tested with the page stubbed. Whether WhatsApp or a UPI app then opens depends on the phone.
- **Screenshot amount reading:** the text reader downloads from a public CDN, which was blocked here. Offline fallback is tested; successful reading is tested only with a SIMULATED reader. Real accuracy on real payment screenshots is untested.
- **Real devices and other browsers:** only desktop Chromium with phone-sized windows. Not tested on real Android, iPhone, Safari or Firefox.
- **Hindi and Telugu wording:** all text is translated and checked for missing keys, matching placeholders and leftover English, but a native speaker has not reviewed the wording. In the sandbox's fonts Telugu rendered with poor spacing in a screenshot; check it on a real phone.
- **Storage limits:** browsers allow roughly 5 MB per site. Full storage is simulated by making saves fail; the real limit was not filled.
- **Original sample data:** the repository contains no sample data. The demo dataset was invented to total ₹11,820 with Ravi at ₹670. That matches the figures you quoted but does not confirm your original dataset.
- **Long-term use:** no test with thousands of products, orders or customers.
- **Accessibility:** automated checks for contrast, tap-target size and labels only. No screen reader testing.

## Known limitations (by design)

- Data lives in one browser (localStorage). There is **no sync between devices**, and an order placed on a customer's phone never reaches the shopkeeper's phone. Clearing site data erases everything; download the full backup regularly.
- There is **no login**. The dashboard and ledger are one tap away for anyone using the browser, so do not hand the device to customers while it holds real records.
- UPI payments cannot be verified by the app; the shopkeeper marks them paid.
- Demo data uses invented names and phone numbers; do not send reminders to them.
