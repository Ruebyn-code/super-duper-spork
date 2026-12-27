# Error log

When something unexpected fails, the person sees a short message with a six-character reference, and OpStack records what
happened. Opstack owners review it in **Opstack console → Errors** (`/opstack#errors`).

- **What is recorded.** Unexpected failures in requests, scheduled work (AI reports, billing, phone alerts), saving sign-ins
  and crashes that stop the server. Ordinary messages such as "Enter a date" or "You don't have access" are not errors, and
  neither is a browser that disconnects.
- **Grouped by cause.** The same failure is one row with its reference, count, first and last time, and the networks affected.
  **Mark as fixed** closes it; it opens again if the failure returns. The newest 200 causes are kept, and fixed ones are
  removed after 30 days.
- **No private details.** Only the error type, a cleaned message, the route pattern and code locations are stored. Emails,
  phone numbers, keys, links, long numbers and IDs are removed, and request bodies, names and cookies are never read.
- **Emails.** With **Email owners about new errors** on (the default), every active Opstack owner gets one email for new
  causes, at most every 15 minutes, through the shared **Account setup emails** sender. A cause that keeps happening is
  mentioned again after a day. The send is claimed first, so an uncertain email is never repeated. Without a working sender
  the errors still appear in the console.
- **Access.** Owners only; support accounts and network permissions can't open it. Changes need CSRF, and the email choice is
  revision-checked. The log is `opstack/error-log.json` (0600), and one line per error also goes to the server log.

Logging never changes the outcome of a request, and a failure to write the log is ignored. Tests: `error-log.test.js`.
