# Live updates across devices

Pages refresh when something changes in another tab of the same browser through localStorage `…-updated` keys. Those
signals never leave a device, so a change saved on a phone used to appear on a computer only after a reload.

`live-changes.js` closes that gap:

- Every successful (2xx) non-GET `/api/…` request from a signed-in session records one in-memory entry per network:
  a sequence number, topic names mapped from the URL (sales, hourly-sales, weekly-report, operating-expenses, invoices,
  stock-prices, usage, order-delivery, supplier-deliveries, transfers, messages, required-posts, clock, roster,
  learning, checklists, location-setup), the session's company/location and a hashed origin for that sign-in. No record
  contents are kept. The last 500 entries are retained; a restart starts a new sequence.
- Company-wide settings that change projections everywhere (`/api/sales/projection-settings`) are recorded with no location; `live-sync.js` then refreshes the receiving device's own location.
- `GET /api/live-changes?since=<seq>` (signed in, `no-store`) returns `{seq, changes:[{seq, topics, locationId}]}` for the
  session's company only, excluding saves from the same sign-in (that device already refreshed). A missing, stale or
  future cursor returns `reset:true` with no changes. Reads never write.
- `public/live-sync.js` runs once in the parent shell. It polls every 10 s while the tab is visible (and straight away
  on focus/visibility/online), then writes the existing refresh keys (`live-<seq>` values so several tabs never fire
  twice) and dispatches the same `storage` event to the shell. Pages refresh through their existing listeners, keeping
  their draft guards.

Browser-only data stays on its device: the ordering cart and supplier notes, unsaved drafts, theme and view choices.
