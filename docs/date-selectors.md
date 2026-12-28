# Date selectors

Every date or date-range selector that chooses what a page shows looks like Sales → Daily sales:
a label, a square calendar button that opens the browser's date picker, then **← Previous**, **Next →**
and **Today** (single days) or **This week** (weeks and ranges) buttons.

Shared files: `public/date-nav.js` and `public/date-nav.css`. Both load on every signed-in page.

## Using it on a new page

Mark the page's own date input. The script builds the controls around it:

| Attribute | Meaning |
| --- | --- |
| `data-date-nav="day"` | One date. Steps move one day. |
| `data-date-nav="week"` | Week start. Steps move seven days; This week picks the current week start. |
| `data-date-nav-week="sunday"` | The week starts on Sunday instead of Monday. |
| `data-date-nav="range"` + `data-date-nav-to="<id>"` | A From/To pair. Steps move the whole range by its length; This week picks Monday–Sunday. |
| `data-date-nav-submit` | Submit the input's form after a step, for filters that load on Apply. |
| `data-date-nav-steps-only` | Keep the page's own calendar control and only add the step buttons after it. |
| `data-date-nav-current="<id>"` | Reuse the page's own Today button, for example one that knows the trading day. |

For a bar a page builds itself, call `dateNav.adopt({group, calendar, previous, next, current, previousText, nextText})`.
Rostering, Checklists and Prep list do this. Their buttons and handlers stay the same.
An optional `fit` list of classes keeps a bar on one line: when it is measured too narrow, each class is added in turn
(`date-nav-short` turns Previous/Next into their arrows). Rostering uses this so the week, view switch and
Copy/Publish stay on one line without scrolling, keeping full words whenever they fit. It measures again when the window or the bar's own controls change size, such as when Day adds its day picker.

## Rules

- The page's input stays where it was, hidden under the calendar button. Steps set its value and fire the
  ordinary `input`/`change` events, so the page's existing handlers, drafts, guards and saves run unchanged.
- Steps respect the input's `min` and `max`.
- Dates use the Australia/Melbourne calendar day.
- Step buttons keep the company's normal button styling and use the compact Daily sales sizes, with touch sizes on phones.
- Fixed wording is marked through `appWording.label`, so company wording overrides still apply.
- Date fields used for entering data in forms (promotion dates, equipment, transfer date, closures and similar) stay as ordinary fields.
- Display only: nothing here saves or calls a server.

## Pages

Daily sales and Weekly report (the original look), Hourly sales, Stock count → Usage, Order history,
Reporting custom dates, Wastage, Stock transfers, Rostering, Checklists and Prep list.
