# Sales versus projection badges

Sales → Daily sales and Sales → Weekly report show a small badge beside each
recorded day's total:

- **▲ green**: above that day's projected sales, with the dollar and percentage
  difference (for example `▲ $356.22 · 35.6%`).
- **▼ red**: below projection, in the same format.
- **● grey**: exactly on projection.

The weekly total (Weekly report **Totals** column and Daily sales **Recorded
weekly sales**) shows the same badge, comparing the recorded days with the sum of
those same days' projections. Part-recorded weeks say how many days are included
in the hover text; if any recorded day has no projection, the week badge is hidden.

Badges stay on one line inside the existing cell: when a column is narrow the
badge text eases down in size (re-fitted on resize) instead of wrapping or widening
the column. The Weekly report week total uses the same larger figure as day totals.

Days without a recorded total, or without a known projection, show no badge.
A zero projection shows only the dollar difference. Badges update live while
typing and use the existing success/danger theme colours in light and dark mode.

## Data

`GET /api/sales` and `GET /api/weekly-sales-reports` add
`dailyProjection: {weekStart, days: [cents | null × 7]}` for the selected week.
It reuses `sales.rosterProjection`, the same weekly-report-first forecast with
public-holiday adjustments that rosters use. Historical weeks only use the four
completed weeks before them, so past weeks compare with what was forecast at the
time. Only revenue aggregates are returned, under each page's existing
permissions; reads never write. The comparison is `public/sales-vs-projection.js`.

The Weekly report day total only appears once Till sales, Uber Eats and DoorDash
are entered (existing rule), so its badge appears at the same point.


## Where each projection comes from

`GET /api/sales` adds `dailyProjection.sources` (seven entries, one per day): `dates` lists the saved days the projection averages, each with its weekly-report-first `salesCents` (`null` when not recorded). These are the same weekday in the four weeks before the projection's anchor week, or the replacement days `normalForecast` chose when public holidays or unusual days were left out (`sourceDates` from `sales.rosterProjection`). Holiday-adjusted days add `holiday` {name, previousDate, previousSalesCents, growthPercent} (promotions no longer add an uplift, so `promotion` never appears). Daily sales shows them in a collapsed **Based on n days** fold-out under each day (`public/sales.js` `renderSources`, styles at the end of `public/daily-sales.css`), noting when older days stood in. Display only: reads never write, and only `/api/sales` (sales viewers) includes sources. See `projection-sources.test.js`.
