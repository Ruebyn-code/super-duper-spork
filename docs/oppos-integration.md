# OpPOS integration

OpPOS (the till) pushes each store's sales into OpStack. Every store has its own key, and a key can only ever write that store's sales.

## Linking a store

1. In OpStack open Users → Locations, edit the store and choose the **OpPOS** tab (needs sales editing permission and access to that location; not shown for Head Office or when Sales is switched off for the network).
2. Choose **Make key**. The key is shown once, with a Copy button.
3. In OpPOS open Central Management › Shop setup › OpStack, paste the key and use the address `https://opstack.up.railway.app`.

The tab shows whether a key exists, its last four characters, when and by whom it was made, when sales last came in and the last problem. **Make new key** replaces the key (the old one stops working straight away); **Remove key** revokes it and keeps the history. Writes need CSRF and are refused on kiosks.

Keys look like `opk.<networkId>.<43 random base64url characters>`. Only a SHA-256 hash is stored (`oppos-keys.json` in the network folder, mode 0600) and keys are compared with a timing-safe check. Keys are never logged or shown again.

## Endpoint

`POST /api/integrations/oppos/sales` with `Authorization: Bearer <key>` and `Content-Type: application/json`:

```json
{"source":"OpPOS","store":"Main","days":[{"date":"2026-12-10","totalCents":184250,"hours":[0,0,0,0,0,0,0,0,0,0,0,12000,...]}]}
```

- Amounts are integer cents of gross sales including GST, by Melbourne calendar day and hour (index 0 = 00:00–01:00).
- `days`: 1–92 entries; each date a real `YYYY-MM-DD`, not in the future (Melbourne), no duplicates; `hours` exactly 24 non-negative safe integers; `totalCents` equal to their sum and within the daily sales maximum. Body ≤ 200 KB.
- Responses: `200 {"ok":true,"days":n}`; `400 {"error":"…"}` in plain English; `401` for a missing, wrong, replaced or removed key (never saying whether a location exists); `403` for an archived location, suspended network or Sales switched off; `405` for other methods; `429` over 60 sends a minute per key (also 30 failed keys a minute and 600 sends a minute per address).

No browser session, cookie, CSRF token or required reading is involved; the route is handled before all of those and does nothing else.

## What a send does

- **Daily sales:** sets that date in `location-sales/<locationId>/<weekStart>.json` to `totalCents` through the normal per-week queue, with an atomic write, revision bump and no attribution.
- **Hourly sales:** replaces `hourly-sales/<locationId>.json` `days[date].hours` with the sent hours (calendar days, no trading-day conversion).
- Saved sales carry no OpPOS marking (no `recordedBy`, account or source): they look exactly like any other saved day on every page and report. Only the location's OpPOS tab shows that sales are arriving.
- Every send **replaces** the day; it never adds. An identical send changes nothing (no revision bump). OpPOS wins over a hand-entered figure for the same day; an open Daily sales page with the old figure gets the usual "changed elsewhere" conflict.
- Saved days look like any other saved sales: Sales, projections, ordering budgets, labour budgets and the roster Day view's hourly sales all read them. Open pages refresh through live changes.
- Home's Your work Daily sales card shows the day's saved figure as "$… so far" all day, before its entry window opens (the window and editing rules are unchanged).
- The last successful receive and the last problem are saved for the OpPOS tab.

Code: `oppos-integration.js`, `sales.js` `replaceDays`, `hourly-sales.js` `replaceDays`, `server.js`, `opstack-router.js`, `public/location-oppos.js`. Tests: `oppos-integration.test.js`.
