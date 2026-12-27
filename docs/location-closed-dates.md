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
