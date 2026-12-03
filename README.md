# Channel Boards for Mattermost

[![CI](https://github.com/Elevator-Robot/mattermost-plugin-channel-boards/actions/workflows/ci.yml/badge.svg)](https://github.com/Elevator-Robot/mattermost-plugin-channel-boards/actions/workflows/ci.yml)

Self-hosted task boards inside Mattermost. No Trello account, external API, or
task-service subscription. Community-maintained, MIT licensed, **pre-1.0**;
not an official Mattermost product or Marketplace-approved plugin.

## Features

- One board per channel, starting with To Do, In Progress, and Done.
- Add/rename lists and create/edit/delete cards with descriptions.
- Drag cards between lists, or change their list using the keyboard-friendly editor.
- Create a card from a message's dropdown menu.
- Explicit channel membership and read permission required on every request.
- Posting permission required to edit; archived channels are read-only.
- Cluster-safe compare-and-set prevents silent lost edits. Conflicts keep your
  draft so you can refresh and retry.

## Install

1. Download the `.tar.gz` and matching `.sha256` from
   [Releases](https://github.com/Elevator-Robot/mattermost-plugin-channel-boards/releases).
2. Verify: `sha256sum -c com.elevatorrobot.channel-boards-0.1.2.tar.gz.sha256`.
3. Back up your database and test on a non-production server.
4. Upload through **System Console → Plugins → Plugin Management**, then enable.
5. Reload the web/desktop client and open **Channel Boards** from a channel header
   or the main menu. No plugin settings or API keys are required.

An administrator must permit plugin uploads server-side. Restore your previous
upload policy afterward. Bundles are unsigned: do **not** disable signature
enforcement; signature-required installations need a properly signed build.
Checksums are integrity checks, not signatures.

### Compatibility

Target: Mattermost **11.7+**, Linux **amd64/arm64** server, web/desktop clients.
The earlier private build was exercised on Mattermost 11.7; public revisions have
unit and simulated browser tests, not a full live version/edition matrix.
Native mobile plugin UI and non-Linux server binaries are not supported.
React is supplied by the host; developer React packages are only for tests.
Manifest IDs remain stable across updates.

## Privacy, permissions, and data

Board data is stored in Mattermost's plugin KV database and shared with channel
members. Every member who can post can edit/delete **all** cards on that board;
cards are not private to their creator. A card created from a message stays on
that message's channel board. No analytics or external runtime services are used.

Refresh manually to see others' edits. Back up plugin KV data with the database.
Disable the plugin to pause it; do not delete its data. Back up before upgrading
and retain a previous bundle; reinstall only schema-compatible versions.
Deleting cards/lists has confirmation but no undo.

Limits: 20 lists, 500 cards, 512 KiB per board; 300-byte titles, 100-byte list names,
12000-byte descriptions. Unicode can consume multiple bytes.
No assignments, due dates, labels, attachments, notifications, import, or live sync yet.

## Build and test

Go **1.26.11+**, Node.js **24**, npm, make, tar, and Chromium:

```sh
make setup
cd webapp && npx playwright install chromium && cd ..
make test
make dist
```

For a system Chromium, set `CHROMIUM_PATH=/usr/bin/chromium`. If Go is managed by
mise, prefix make with `mise exec go@1.26.4 -- env GOTOOLCHAIN=go1.26.11`.
Bundles/checksums appear in `dist/`; staging does not include source or dependencies.
Mocked tests cover writes/CSRF, permissions, conflicts, lists, cards, narrow
layouts, and header icons. They do not certify live-server compatibility.

See [contributing](CONTRIBUTING.md), [security reporting](SECURITY.md),
[changelog](CHANGELOG.md), and the [MIT license](LICENSE).
