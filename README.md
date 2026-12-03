# Channel Boards

A native Mattermost task board. No Trello, external API, service subscription,
analytics, external fonts, or runtime network dependency outside Mattermost.
Running and maintaining your Mattermost server still has infrastructure costs.

## First version

- One board per channel, starting with To Do, In Progress, and Done.
- Add/rename lists; delete empty lists with confirmation.
- Create/edit/delete cards and descriptions, with deletion confirmation.
- Drag cards between lists, or change their list in the card editor.
- Create a card from a message using its dropdown menu.
- Data stored in Mattermost's plugin key-value database.
- Explicit channel membership required on every read and write, including public
  channels. Reads also require ReadChannel; writes require CreatePost.
- Archived channels and members without posting permission are read-only.
- Compare-and-set updates prevent silent lost edits. A conflict keeps the local
  draft; refresh and retry. Refresh manually to see other members' changes.

Board data is shared with channel members, not private to its creator.
All members with posting permission can edit/delete all board cards.
Messages converted to cards remain in their source channel's board.

## Build

Requires Go 1.26.4+, Node, npm, make, and tar.

```sh
cd webapp
npm install
cd ..
mise exec go@1.26.4 -- make test dist
```

Browser tests use `/usr/bin/chromium` (override with `CHROMIUM_PATH`).
Bundle: `dist/com.elevatorrobot.channel-boards-0.1.1.tar.gz`
(Linux amd64 and arm64). No API key or plugin configuration is necessary.

## Installation and acceptance

Not installed automatically. Back up Mattermost, test on a non-production
instance, upload through System Console → Plugins → Plugin Management, and enable.
Open **Channel Boards** from the channel header or main menu.

Before live use, verify two-user shared edits, private-channel isolation,
guest/read-only behavior, archived channels, conflicts, message conversion,
restart persistence, and backup/restore. Tests against a simulated host do not
prove live Mattermost compatibility.

Back up the Mattermost database including plugin key-value data. Uninstalling
or deleting plugin data is not a rollback mechanism: disable the plugin instead.
List/card deletion has no undo; use database backups for disaster recovery.

## Deliberate limits

20 lists, 500 cards, and 512 KiB serialized data per board; 300-byte card titles,
100-byte list names, and 12000-byte descriptions. Unicode characters can occupy
multiple bytes; the backend enforces byte limits.

No attachments, labels, assignees, due dates, activity history, notifications,
imports, multiple boards per channel, within-list reordering, or live updates
yet. There is no recurring service bill, but this custom code still needs
maintenance and compatibility/security review before production use.

The earlier Trello prototype is a separate project and is unchanged.
