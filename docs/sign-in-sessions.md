# Sign-in sessions

Sign-ins survive restarts and deploys. `session-store.js` keeps them in each network's private `sessions.json` (and
`opstack/sessions.json` for the Opstack console), written atomically with mode 0600.

- **Nothing usable is saved.** The file holds a SHA-256 hash of each sign-in token, the account ID, its account version, the
  chosen location and the times. The CSRF token is derived from the sign-in token, so it isn't saved either.
- **How long they last.** An ordinary sign-in ends after 8 hours. **Keep me signed in** on the sign-in page lasts 30 days from
  the last use, up to 180 days in total. Each account keeps its 30 newest sign-ins.
- **What ends one early.** Signing out, a new or reset password, disabling or removing the account and permission changes
  that already revoked sessions all still do. The account is checked on every request.
- **Kiosks are unchanged.** Kiosk staff sessions stay in memory only, so a restart locks the kiosk. Keep me signed in is not
  available to them, and pairing carries on as before.
- **Opstack support access** to a network stays in memory and must be opened again after a restart.
- A missing or damaged file only means signing in again. A failed write never blocks a sign-in; it is recorded under
  [Errors](error-log.md).

Password resets are covered in [password security](password-security.md). Tests: `sessions-reset.test.js`.
