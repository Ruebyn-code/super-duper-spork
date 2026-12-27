# Opstack console

Opstack accounts are separate from network users. An **Opstack owner** creates networks, invites other owners and support staff, manages shared account setup emails, edits platform branding and reviews activity. **Opstack support** can open every active network without requesting approval. Support cannot create networks, manage Opstack accounts or change platform settings.

## First owner on Railway

1. Deploy the update and wait for Railway to show the deployment as Active.
2. Open the Railway SSH session for the app service, as used during the original setup. These commands must run **on Railway**, with the app volume mounted and the existing `DATA_DIR` environment variable.
3. Run `cd /app`, then `npm run opstack:owner`.
4. Enter your name, email and a new password of at least 12 characters. Confirm the password. Password entry is hidden.
5. Open `https://opstack.up.railway.app/opstack` and sign in using those new Opstack credentials. The blue account menu and app sign-in page also link to **Opstack console**.

The command creates only the first Opstack owner. It does not promote a network Head Office account or reset any existing user. Once an owner exists, further Opstack accounts must be invited from the console. At least one active owner must remain; pending invitations do not count. A network user, even Head Office with all custom permissions, cannot grant themselves Opstack access.

## Shared settings

**Account setup emails** contains the sender address, Resend API key, enable switch and welcome template. Use a sender on a domain verified in Resend. Saved API keys are never returned to the browser; leaving the box blank preserves the key. The screen confirms when a key is saved. Existing shared sender settings are retained in the same file when the console is enabled.

Subject, heading, welcome message and password button text can be edited. `{{name}}`, `{{inviter}}` and `{{company}}` fill in automatically. Opstack always includes a single-use password link, the sign-in email and 48-hour expiry information. Account setup is separate from supplier order email templates and location sender credentials.

**New network defaults** sets the starting primary/secondary colours, built-in font, personalised home greeting and sign-in welcome. The initial defaults are primary **#008CFF**, secondary **#45EFC3**, Arial, **Hello {user}**, and **Welcome to Opstack**. Keep `{user}` exactly once in the greeting; the app fills in the signed-in person's name. New networks take a snapshot of these values, and companies subsequently created within those networks start from that same snapshot. New companies in older networks without a snapshot also receive these defaults, independently of the existing company's custom formatting. Saving new defaults affects future networks, preserving existing networks and company customisations. The company appearance reset button uses its saved starting theme. The default greeting is Hello followed by the person's name; the old Yassou label is no longer shown in Home or the appearance editor. Existing custom greeting wording remains supported.

**Platform appearance** opens the existing editor for shared sign-in branding, backgrounds and default logos. Only Opstack owners can edit these settings after the first owner is created. New networks with a defaults snapshot use their own starting colours, normal font and welcome text on sign-in while retaining the shared Opstack logo and background images. Networks without a snapshot keep the existing shared sign-in appearance. Each company retains its own in-app appearance. Shared platform appearance and account emails are no longer editable by network Head Office accounts.

On the first network request after this update, a one-time migration checks all existing companies. It applies the new defaults only when all existing styling still matches the old or current defaults. Any custom colours, fonts, text, blank labels, backgrounds, images, logos, uploaded fonts, App edit overrides or rearranged layouts preserve the entire network's existing formatting. Business records and accounts are never changed. The result is recorded in `defaults-migration-v2.json`, so later edits are not overwritten on restart.

## Networks

In **Networks**, choose **Create network**, enter a unique network code, the initial company and location, and the first Head Office user's name and email. A working shared email sender must be configured first. New networks start with an empty catalogue and no old users or history. The initial Head Office user receives a network-specific setup link and chooses their own password.

Each network card shows its sign-in URL. All URLs use the same Opstack sign-in branding. Users can open the main app URL and sign in with their email and password; Opstack verifies the credentials and selects their network automatically. An old network or support selection does not override normal sign-in. Network-specific sign-in links remain scoped to their network. The optional Network code field is available for legacy accounts whose same credentials exist in multiple networks; no network directory is exposed. Each tenant email can belong to only one network. Network creation, invitations and email/username edits reject addresses owned by another network, including pending users and suspended networks. The check and write are serialized to prevent concurrent duplicate claims. Existing duplicates are retained for an authorised administrator to resolve; users can sign in with their network code in the meantime. Opstack owner/support accounts remain separate from tenant membership. A password session still expires after eight hours. Failed invitation delivery leaves the network and pending user available; correct the sender and choose **Resend setup email**.

**Open network** enters using the Opstack account's own support identity, without signing in as a customer or creating an employee account. The orange support indicator identifies the network and links back to the console. Support can manage network records, companies, users and permissions using that identity. Active Opstack operators appear in Comms with an Opstack label and can chat using their own identity. Personal features such as another employee's clock PIN and private chat membership are not impersonated; support sees private conversations only when it is a participant. Company/location switching continues to work. Opstack owners can rename or suspend networks; a suspended network cannot be opened until reactivated.

**Billing** on a network card (owners only) opens that network's own billing settings: its automatic user-count updates switch, default payer, location/user fees and Stripe Tax for new location plans, and each location's own billing plan (add, edit or remove its payer, fees and Stripe Tax, then **Checkout & updates** to finish it in Billing). All networks share the one platform Stripe account. See [Stripe billing](stripe-billing.md#per-network-billing-settings).

## Monthly report

Owners configure **Stripe Billing** under Billing, with separate Sandbox and Live credentials. Each location has a monthly location price and user price, linked to its paying Stripe Customer. Settings save without charging; owners explicitly review a hosted checkout or existing subscription quantity update. Approved automatic plans follow active user memberships and retain durable idempotent retries. See [Stripe billing setup](stripe-billing.md).

The **Monthly report** shows full-month recurring estimates for Stripe-linked locations and existing manual fees for unlinked locations. Expense drafts retain their independent save. **Collections** shows paid/open/uncollectible invoices and refunds, separate from estimates and bank payouts. Historical user counts are never reconstructed from today's users. Archived GoCardless snapshots remain read-only; no GoCardless connection or sync remains. Existing external GoCardless subscriptions must be cancelled there before Stripe starts.

## Storage and activity

- Existing network files remain at the original `DATA_DIR` location. No old data is moved or deleted.
- Additional networks live under `DATA_DIR/networks/<network-id>/`, each with separate accounts, companies, locations, catalogue, records and company customisations.
- Opstack accounts, network registry and the latest 5,000 activity events live in `DATA_DIR/opstack/platform.json`.
- Dated location fees live in `DATA_DIR/opstack/monthly-location-fees.json`; monthly Opstack expenses live in `DATA_DIR/opstack/monthly-expenses/YYYY-MM.json`. Both are included when backing up the whole data directory.
- Future-network defaults live in `DATA_DIR/opstack/new-network-defaults.json`; each new network's initial snapshot is in its own `network-defaults.json`. New companies also retain `company-defaults.json` in their customisation folder.
- The shared account sender remains in `DATA_DIR/account-email-settings.json`; platform appearance remains in `DATA_DIR/platform-appearance/`.
- Back up the **entire** persistent data directory, including those folders. Keep a single application replica with the existing file storage design.

Platform login, account changes, network opens and support API mutations are logged under **Activity**. Logs include the Opstack identity, network, action, timestamp and response status, excluding passwords, keys, request bodies and setup tokens. Disabling or changing an Opstack account invalidates its active sessions immediately. Platform and network sign-ins survive an app restart ([sign-in sessions](sign-in-sessions.md)); an opened support view of a network does not.

Owners also have **Errors**, listing unexpected failures across every network with an email alert. See [error log](error-log.md).

Automated tests use temporary directories and simulated email responses. They do not send real invitations or modify Railway production data.

## Network features

Opstack owners can switch features off for an individual network from **Networks → Features** on that network's card. The card shows how many features are off. Support accounts can see the count but cannot change it.

The switchable features are defined in `public/network-features-model.js`: Ordering & stock, Sales & finance, Reporting, Rostering & timesheets (including award compliance), Checklists, Learning centre, Knowledge centre, Comms, Equipment, Labels, OpStack intelligence and Kiosk devices. Home, users, locations, companies, appearance and permission levels always stay on.

- The choice is saved in the network's own data folder as `network-features.json` (revision-checked; stale saves return 409) and recorded in console activity as `network.features.updated`.
- `permission-levels.js` reads it alongside the permission levels and `decorate()` removes the feature's permissions (and switches off parentless detailed actions such as OpStack intelligence search) from every resolved account, including support sessions, kiosk staff and per-location contexts. All existing API checks, page redirects, menus, Home widgets and scheduled reports therefore follow the switch immediately, with no per-page changes.
- Saved permission levels and all data are left untouched. Switched-off keys stay in roles and never block editing or assigning them (`canAssign` ignores them), so switching a feature back on restores everyone's access exactly as before.
- Other networks are unaffected.

### Everything for a switched-off feature is hidden

Besides removing permissions, the app hides settings and options that belong to a switched-off feature even when the person could otherwise see the screen. The session and page bootstrap carry `disabledFeatures` and `disabledFeatureKeys`, and `appAccess.featureOn(id)` / `appAccess.featureOff(key)` expose them to pages.

- **Permission levels editor:** switched-off permissions, their detailed actions and empty groups are hidden and left out of the counts. Saving keeps them in the role exactly as stored.
- **Users:** with Rostering & timesheets off, the user settings popup shows only Personal (no Pay Conditions, Time & Attendance or Leave & Availability), the clock PIN hint is hidden, the User setup popup has no Roster details step and its phone step is called Phone. The Employment agreements account-menu link and Home agreement tasks are hidden.
- **Locations:** with Ordering off, the Supplier delivery days tab and the Target level system choice (location settings and Add location) are hidden. Sending, Employer setup and Devices tabs already follow their permissions.
- **Location setup:** tasks for switched-off features are removed and not required (Employer setup for Rostering; Ordering sending email and Target level system for Ordering; Kiosk device for Kiosk devices).
- **Help:** guides and whole categories for switched-off features are hidden, including related-guide links and direct links (which fall back to browsing).

## Console design

The console's look lives in `public/opstack-modern.css`, loaded last on `/opstack` and scoped to `body.opstack-console` so tenant pages are unaffected. It provides a dark gradient sidebar with labelled navigation (a scrolling pill bar on screens up to 860 px), a frosted top bar with the signed-in person's initials, large page headings, rounded cards with soft shadows, gradient primary buttons using the console gradient `linear-gradient(90deg, #0057FF 0%, #00C8F8 50%, #00E5D4 100%)` (blue → cyan → teal, also used for accents, avatars, focus rings and the sign-in glow), segmented tabs, modern fields and tables, a timeline-style Activity list, toggle switches in the Features dialog and a full-screen gradient sign-in. Networks show summary stats (networks, active, suspended, features switched off) and initials avatars; accounts show avatars and toned status pills. A round dark mode switch sits beside Sign out and in the top corner of the sign-in card; it uses the shared `appTheme` preference (stored per console account in the browser) and changes only appearance. Light/dark themes, keyboard focus, reduced motion, reduced transparency and forced colours are supported.


## Prep list and Labels

Prep list and Labels are separate feature switches. They share the `prep.*` permissions, so a permission is only removed when every feature using it is off: with Labels off the prep list keeps `prep.view`/`prep.manage` while `prep.print`, label templates, printing, history and settings are blocked (`/api/prep-labels` answers 403); with Prep list off, `/api/prep-list` and `/api/home-prep` answer 403 and the Prep group is hidden. The page, navigation, phone More, Home quick link and search use the name of what is on: **Prep & labels**, **Prep list** or **Labels**. Networks that switched off the old combined feature (saved before `prepSplit`) are read with both off until their next save.
