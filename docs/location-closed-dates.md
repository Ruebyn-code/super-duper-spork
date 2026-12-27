# Location closed dates

Edit location → Trading hours has a **Closed dates** list below the weekly hours. Each entry is a single day or a date range (From, optional To, optional note such as "Christmas Day"). It saves with the location popup's one **Save settings** action through the native `PUT /api/locations/:id` writer (`locations.manage` + location access, CSRF).

## Data

- Saved on the location record as `closedDates: [{from, to, note?}]` (Melbourne calendar dates `YYYY-MM-DD`).
- Validated by `locationHoursModel.closedDates` (`public/location-hours-model.js`): up to 60 entries, real dates, `to` ≥ `from` (blank `to` means one day), each period ≤ 92 days, notes ≤ 80 characters, no overlaps; sorted on save.
- Older writers that omit `closedDates` keep the saved list; `[]` clears it (the field is removed from the record).
- Location reads return `closedDates` beside `tradingHours`.

## Effect

A closed date closes the **trading day** that opens on that date (an overnight period that started the evening before still runs to its closing time).

- **Trading status** (`locationHoursModel.status`): Home and the Locations directory show **Closed** (Home adds the note, e.g. "Closed · Christmas Day").
- **Home daily sales reminder** (`salesEntry`): no entry for a closed trading day.
- **Checklist planners that follow trading hours** and **timed sections that follow trading hours**: the day is treated as closed (planners don't open; timed sections use their fallback times). The server passes closed dates with each store's hours via a non-enumerable `closedDates` property (`locationHoursModel.dated`), read by `ops-planner-model` (`dayHours`) and `ops-step-timing`.

Not changed: sales projections, ordering budgets, rosters, hourly sales mapping, supplier delivery planning and saved records. Reads never write.

Tests: `location-closed-dates.test.js`.

## Projections

A closed date is forecast as **$0 sales** (Daily sales shows "Closed" in its Based on fold-out), and past closed dates are left out of every projection average like a public holiday, so the next older normal same weekday stands in. This flows through ordering budgets, roster forecasts and labour budgets, hourly forecasts and delivery planning (`holiday-projections.js` `closedDays`; `adjustments` returns `{status:'adjusted',amountCents:0,closed:true}` for closed dates, ahead of any public holiday on the same day). The closed day's $0 comes off the weekly projected sales, the ordering budget (current and upcoming week), Home figures, roster daily forecasts and labour budgets; hourly forecasts give every hour $0 (`method:'closed'`), and Projections & budget shows the day as "Closed · note · no sales projected". Saved sales are never changed.

## Company Closed days

Settings → Locations & devices → **Closed days** (`public/company-closed-days.js`, `locations.manage`) shows every closed date across the company's active stores (Head Office excluded) as rows of dates/note with a tick for each closed store. `GET /api/locations/closed-days` groups each store's own `closedDates`; `PUT` (CSRF, `revision` hash → 409 when anything changed) rewrites each accessible store's `closedDates` from the ticked rows in one atomic location write (overlaps are reported with the store's name). There is no separate company copy: the store settings are the only record, so edits in either place show in both. Stores the editor cannot access are not shown and never changed. Opening the popup never saves.

The same popup also opens from **Admin → Companies** through each company's **Closed days** button (shown with `locations.manage`), for that company even when it isn't the current one: the endpoints take `?companyId=` (must be a company the person can access; their permissions in that company apply), and only that company's stores are listed or changed.
