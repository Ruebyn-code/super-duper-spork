# Comms: messaging and posts

Comms (`/communications`, `communications.js`, `communications-routes.js`, `public/communications.js`) has company/network posts, direct messages and group chats. This page covers the collaboration features added on top of the original posts, chats, reactions, pins, read receipts and required reading.

## Messages

- **Replies** — a message may carry `replyTo` (a message in the same conversation). Readers get a `reply` excerpt (author, ≤140 characters, or a deleted marker); tapping the quote scrolls to the original when it is loaded.
- **@mentions** — the composer suggests conversation members (and `@everyone` in group/store chats) as you type `@`. On send, the page derives `mentions` (member IDs whose `@name` appears in the text) and `mentionAll`; the server only accepts members of the conversation and rejects `@everyone` in direct messages. Mentioned readers see the message highlighted and get a high-priority “You were mentioned in …” notification, even in muted conversations.
- **Edit and delete** — only the author can edit (`PUT /api/communications/threads/:id/messages/:mid`); the message shows “edited”. The author, the group owner or anyone with the required-post permission (`comms.require`) in that company can delete in group chats (`DELETE …/messages/:mid`); direct messages can only be deleted by their author. Deletes keep a “Message deleted” placeholder. Up to 20 earlier versions are kept privately on the server (`history`) and are never returned. Edits and deletes reach other open readers through the existing reaction-delta cursor (`reactionUpdates[].message`).
- **Polls** — group and store chats (not direct messages) can send a poll (`poll:{question, options[2–10], multiple}`); votes use `PUT …/messages/:mid/poll` with `optionIds` (one, or any number for multiple-choice; an empty list clears your vote).
- **Poll types** — `poll.kind`: `poll` (default, omitted), `signup` (1–10 slots with optional `spots` 1–100; full slots reject newcomers), `rsvp` (Going / Maybe / Can’t go plus `event:{at, place?}`), `rating` (`scale` 5 or 10, `average`), `quiz` (2–10 answers and `correct` index; one try; the answer and `correctCount` show only after answering, ending, or to the author/moderators), `question` (typed replies ≤200, `answers`) and `number` (optional `min`/`max`/`unit`, average/lowest/highest). Votes use the same `PUT …/poll` with `optionIds`, `{text}`, `{value}` or `{clear:true}`, and every type can end early or at `closesAt`.
- **Poll creation and results** — the shared poll builder has a box per option (+ Add option, × remove, Enter adds the next option), Yes / No, Yes / No / Maybe and Weekdays presets, *Allow more than one answer* and an optional end time (`closesAt`: future, ≤90 days; No end / 1 hour / End of today / 1 day / 3 days / 1 week). Poll views add `voted`, `closed`, `closesAt`, `closedAt`/`closedByName`, `leading` (option IDs with the most votes) and `canClose`. Cards tick your choices, show percentages once anyone has voted, highlight the leader (Winner badge on Final results), list voters under *See who voted*, and offer **End poll** to the poll's author or a moderator (group owner or `comms.require`; post author or company/network manager for posts): `POST …/messages/:mid/poll/close` or `POST /api/communications/posts/:id/poll/close`. Ended or expired polls reject votes. Post editors can remove an unvoted poll.
- **Typing and seen-by** — `POST …/threads/:id/typing` marks you as typing for six seconds, in memory only (never saved). Message reads return `typing` (other people) and `seenBy` (people whose read position has reached your latest message); the page shows “… is typing…”, “Seen” (direct) or “Seen by …” (groups).

## Conversations

- **Mute and archive** (`PUT …/threads/:id/settings` with `muted`/`archived`, per person). Muted conversations only count and notify @mentions; archived conversations move to a collapsed Archived list until a newer message arrives. Thread DTOs add `muted`, `archived`, `alerts` (what counts toward badges) and `mentions`.
- **Store groups** — every active location has an automatic group chat (`kind:'location'`, a deterministic ID per location) whose members are everyone with access to that location (location access, or all-location authority). It appears under Store groups in Group chats, is created on the first write (reading never saves it) and keeps following location access. People without access to the location cannot read or write it.

## Posts

- **Scheduled posts** — `publishAt` (future, ≤90 days) keeps a post visible only to its author (tagged “Scheduled”) until that time; then it appears in feeds, notifications, search, required reading and the kiosk feed. Editing can move or clear (`null` = publish now) the time until it is published; published posts cannot be rescheduled. Omitted `publishAt` keeps the saved value.
- **Polls** — posts may include a poll (same shape as chat polls); once anyone has voted the poll can no longer change. Votes: `PUT /api/communications/posts/:id/poll`.
- **Comments** — anyone with chat permission who can see a post may comment (`POST …/posts/:id/comments`, ≤1,000 characters, ≤500 per post, retry-safe `requestId`). Comment authors, the post author and managers (`comms.require`) can remove comments (`DELETE …/comments/:cid`), which leaves them hidden.
- **Remind unread** — on required posts, the author’s **Remind unread** (`POST …/posts/:id/remind`, revision-checked, at most once an hour) clears snoozes for everyone who hasn’t read the current version and re-notifies them (“Reminder — required post”). Read receipts list everyone in the post’s audience except the author.
- **People on shift now** — a new company post can target **People on shift now at <location>**: the server freezes `audience.userIds` from the published roster at the author’s location at that moment (Melbourne time, including overnight shifts that started the previous day). Only those people (and the author) see the post; it is never shown on kiosks. If nobody is on a published shift the post is refused.

All writes keep CSRF, the existing chat/post permissions and company/network scopes. Reads never write.

## Desktop chat layout
Direct messages and Group chats fill the space beside the Comms side bar on desktop. When a conversation is open (and the side bar is wide enough), the conversation list moves under the side bar so the conversation uses the full width. Phones and touch tablets keep the full-screen conversation.

## Phone list
On phones Comms opens to one list: recent posts as small cards that scroll sideways across the top, then one Messages list of direct messages and groups, newest activity first (a chat with a new message moves to the top) with a search box and a + Create menu (one menu at a time: pressing Create again, choosing something, tapping elsewhere, Escape or leaving the list closes it). Rows open the normal post view or the full-screen chat; ‹ Comms and Back return to the list. Opening the list never marks anything as read.

## Customising chats
⋯ → **Customise chat** (direct) or **Customise group** sets the chat colour, background, quick-reaction emoji and nicknames, and for groups a description and photo (owners can also rename ordinary groups). `PUT /api/communications/threads/:id/customise` with `revision`, `colour`, `background`, `emoji`, `nicknames`, and for groups `description`, `photoId` (and `name` for ordinary groups). Direct-chat looks are personal; group looks are shared and editable by the group owner or Comms managers.

Colours: default (company colour), ocean, teal, green, orange, red, pink, purple, slate, indigo, sky, emerald, lime, amber, rose, fuchsia, brown, charcoal. Backgrounds: plain, soft, dots, grid, waves, sunset, mint, night, ocean, lavender, peach, paper, stripes, checks, confetti, stars, forest, aurora (night, stars, forest and aurora are dark). All are allowlisted on the server and drawn with CSS only.

More look options (all optional; omitted fields keep the saved value, the first value is the default):

- **Themes** — one-click presets in the dialog (Classic, Midnight, Sunset, Ocean, Forest, Minimal, Playful, Retro, Aurora, Notebook) that fill in the options below; nothing is saved until **Save**.
- **Custom colour** — `colour:'custom'` with `customColour` (`#rrggbb`).
- **Emoji wallpaper** — `background:'emoji'` with `wallpaperEmoji`.
- `bubble` rounded/soft/square/pill · `sent` solid/gradient/glass/outline · `received` grey/tint/outline/white · `textSize` normal/small/large/xlarge · `font` default/rounded/serif/mono/handwriting · `density` normal/compact/roomy · `layout` split/left · `times` always/hover (hover only on mouse devices) · `names` show/others/hide.
- **Quick reactions** — `emojis`, one to three (duplicates removed). `emoji` stays the first one for older clients; sending only `emoji` moves it to the front. The background fills the whole open conversation (header, reaction row, messages and around a translucent composer); dark backgrounds switch the header and composer to light text.


## View options

Comms pages on desktop and tablet have a **View** switch beside the page title (`public/comms-views.js`/`.css`; display only, remembered per person in browser storage as `comms-view:<userId>`; hidden on phones, which keep the combined inbox, and while a conversation is open):

- **Posts** (All/Company/Network): **Cards** (the two-column grid), **List** (one readable column) or **Headlines** (title, author and a two-line preview; **Show more/Show less** opens one post at a time with its poll, reactions, read/receipt actions and comments). Opening a headline never marks a post as read or writes anything.
- **Direct messages and Group chats**: **Cards** (the grid), **List** (one conversation per row) or **Compact** (dense single-line rows with the name and latest message).

## Reactions

Reactions belong to individual messages and posts. Whole chats and groups can't be reacted to: conversation cards and the open-chat header no longer show a reaction bar, and `PUT /api/communications/threads/:id/reactions` (without a message) returns 405. Message and post reactions, quick reactions and their customisation are unchanged. Old whole-chat reactions stay in the data but are not shown.
