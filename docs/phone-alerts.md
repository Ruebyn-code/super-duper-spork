# Phone alerts

People can get alerts on their own phone or computer while OpStack is closed: bell → settings → **Alerts on this phone**.
Nothing is asked for until they turn it on.

## What is sent

`push-alerts.js` reads the same permission-checked [notifications](notifications.md) the bell shows and sends each new one
once. An alert has the notification's title, its short detail and a link into the app; message text, wages and answers are
never included.

- **On by default once enabled:** messages, posts, training, agreements, roster and leave. The other types can be switched on.
  Types muted in the bell are never sent.
- **Rosters** alert when the person's own shifts are first published, change or are removed. Publishing again with the same
  shifts is silent, and drafts are never mentioned.
- **Quiet hours** are 10 pm to 7 am Melbourne time. Messages still arrive, and a shift starting early is announced an hour
  before it starts. Everything else waits until 7 am.
- **No floods.** Existing notifications stay quiet when alerts or a type are first switched on. More than three at once become
  one summary. A failed or uncertain send is not repeated; the notification is still in the bell.
- **Required reading** comes first: while a required post is waiting, only posts are sent.

Alerts are checked a few seconds after a relevant save and every five minutes. Checking never marks anything as read.

## Devices

- iPhones and iPads need OpStack on the Home Screen ([install](install-app.md)) and opened from there; the settings show how.
  Android phones and computers work in the browser.
- A browser alerts one person at a time. Signing out, a new password, a removed account, blocking alerts on the device or 90
  days without use ends it. Each person can have ten devices and stop any of them from the settings.
- Shared kiosks and Opstack support can't turn alerts on.

## How it works

- `web-push.js` implements Web Push (RFC 8030, 8291 and 8292) with Node's own cryptography. Messages are encrypted for the
  one browser, so the phone maker's delivery service can't read them. The server only contacts the known Google, Apple,
  Mozilla and Microsoft push services over HTTPS. Its key pair is created on first use in `opstack/push-keys.json` (0600);
  if that file is lost, each device registers again the next time it is opened.
- `public/push-worker.js` is a service worker that only shows alerts and opens their link. It has no fetch handler and caches
  nothing.
- `/api/notifications/push` (GET, POST), `/push/release`, `/push/test` (POST) and `/push/types` (PUT) need a normal sign-in,
  and every write needs CSRF. Responses give device names, never their addresses. State is in each network's private
  `push-subscriptions.json` (0600).

Tests: `push-alerts.test.js`, with a pretend browser and delivery service.
