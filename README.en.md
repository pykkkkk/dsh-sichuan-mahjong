# Sichuan Mahjong · Blood Battle

> A DeepSeek Harness (DSH) plugin that opens a Sichuan mahjong table inside the chat UI, where you play a full blood-battle round against three model or scripted opponents.

[![version](https://img.shields.io/badge/version-1.0.0-blue)](CHANGELOG.md)
[![license](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![platform](https://img.shields.io/badge/platform-DSH%20Web%20GUI-lightgrey)](https://github.com/deepseek-ai/deepseek-harness)
[![dsh](https://img.shields.io/badge/dsh-0.2.2--rc.5-informational)](package.json)
[![node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](package.json)

English · [简体中文](README.md)

![Sichuan Mahjong banner: a gold-framed teal table, a large gold title and a start button on the left, a compass and the 1-dot, 8-bamboo and 9-character tiles on the right](docs/banner.png)

## What it is

In one line: **a Sichuan mahjong table that lives inside the DSH chat**, floating above the conversation — put it away whenever you like, pick it up where you left off.

- **A break that does not take over the app**: the table is an overlay with no scrim, and closing it pauses the round.
- **A rules-bound, adversarial, hidden-information playground for models**: each seat is its own isolated context and only ever sees its own hand plus the public table.
- **Readable source**: plain JavaScript (Host routes + browser UI), no build step, no runtime dependencies.

Every tile face is drawn as vector art — all 27 dot, bamboo and character tiles follow the real patterns (a flower-heart one-dot, an M/W-shaped eight bamboo, the bird one-bamboo, a red 萬 under black character numerals):

![All 27 tile faces: nine dots, nine bamboo and nine characters](docs/faces.png)

## Highlights

- **Compass table**: the needle points at the seat to act and turns into a countdown while it thinks. The four discard rivers hug the compass edges — **the oldest tile sits nearest the compass and each later one moves outward**, following the counter-clockwise order of play.
- **Opponents that think**: model seats pause 2–3 s before every move, and scripted seats draw their pause from a normal distribution (mean 3 s) instead of answering instantly.
- **Complete rules**: missing-suit declaration, peng/kong/win, multiple winners on one discard, robbing a promoted kong, kong-replacement and kong-discard bonuses, last-tile win, the end-of-wall 花猪/大叫 penalties, and blood battle to the end.
- **Information isolation**: each seat receives only its own hand and the public discards; another seat's hand cannot reach a request body by construction.
- **Zero dependencies**: no audio files (drops are synthesised with Web Audio), no outbound network, no account setup.

Discard layout (rendered from the plugin's real stylesheet, not a live screenshot): north and south grow outward row by row, east and west stack their tiles sideways into columns, and every river starts at the compass edge.

![Discard rivers: north and south horizontal, east and west vertical, all growing outwards from the compass](docs/river-layout.png)

## Interface

![The full table: title bar, four seats, central compass and rivers, my melds and claim buttons, hand, discard log and token spend](docs/ui-overview.png)

Rendered from the plugin's **real stylesheet and real tile faces** (an illustration, not a live screenshot). Top to bottom:

1. **Title bar** — round and dealer, the "3 AI opponents" tag, and the gear (settings) / `↺` (clear) / `×` (close) controls.
2. **Seats** — an avatar switches from a person to the blue whale once that seat really answers from a model; underneath sit the persona tag, declared suit, fan and score, plus its face-down hand and melds.
3. **Compass** — the needle points at the seat to act and turns into a countdown while it thinks; the four rivers hug the compass edges with the oldest tile nearest.
4. **Action row** — my melds on the left, the Peng / Kong / Win / Pass buttons on the right.
5. **Hand** — missing-suit tiles carry a gold underline, and the tile just drawn is outlined in orange.
6. **Overlays** — wall count top left, discard log top right, token spend bottom right.

## Contents

- [Interface](#interface)
- [Install](#install)
- [Usage](#usage)
- [Rules](#rules)
- [Opponents](#opponents)
- [Pace](#pace)
- [Security](#security)
- [Limitations](#limitations)
- [Layout](#layout)
- [Contributing](#contributing)
- [License](#license)

## Install

**Requirements**

| Item | Requirement |
| --- | --- |
| DeepSeek Harness | `>=0.2.2-rc.5 <0.3.0` (`engines.dsh`) |
| Node.js | `>=20` |
| Surface | the DSH client UI (the plugin registers on the `web` platform) |

**Steps**

1. Open **Plugins → Add plugin** in DSH.
2. Pick this repository's root directory (the level that contains `package.json`). The package name is `@pykkkkk/dsh-sichuan-mahjong`.
3. DSH links that directory into the current profile as a local path; it takes effect immediately.
4. A **Mahjong** button appears at the left of the composer toolbar — you are done.

To reinstall or move the package: remove the plugin with the same name first, then add it again. DSH answers `already-installed` when the package name is still registered.

## Usage

1. Click the **Mahjong** button in the toolbar, then **Start** on the opening screen.
2. **Declare a missing suit.** Until that suit is gone from your hand you cannot peng, kong or win.
3. **Discard** by clicking any tile in your hand.
4. **Respond**: when a discard gives you a claim, `Peng / Kong / Win / Pass` appears above your hand. If you pick nothing within **10 seconds**, it counts as Pass.
5. **Settings**: the gear in the title bar switches the match mode and sets each seat's opponent type.
6. **Put it away**: click `×` or press `Esc`. The round pauses and resumes from the same place; refreshing the page starts a new round.

The title bar drags the whole table and its position is remembered. The discard log sits at the top right, and the live token spend at the bottom right.

## Rules

108 tiles across dots, bamboo and characters (27 kinds × 4), no honours, no chow.

| Item | Rule |
| --- | --- |
| Missing suit | Declared at the start; the suit must be cleared before any claim or win |
| Peng / Kong | Exposed kong (刮风) pays 1 point, concealed kong (下雨) pays 2 |
| Multiple winners | One discard can be won by several seats; each is paid by the discarder at its own fan |
| Robbing a kong | Only on a **promoted** kong; a concealed kong cannot be robbed |
| Bonus fan | Kong replacement, kong discard, robbing a kong and last-tile win each add 1 fan |
| Wall exhausted | Uncleared suit (花猪) pays 8 points per seat; not ready (大叫) pays 4 |
| Blood battle | Winners leave, the rest play on until one seat remains or the wall runs out |
| Scoring | Starts at 1 fan, capped at 8, `score = 2^(fan-1)` |

## Opponents

By default all three seats are driven by the plugin's Host half through **the profile's default model** (falling back to `deepseek-account / deepseek-flash` only when that lookup fails).

- **One snapshot per seat**: a decision carries that seat's own hand, the public discards and melds of all four seats, the wall count, who it is, how many seconds are left, and its own recent moves. The three seats share no state.
- **Prompts state facts, not rules**: the rules live in a skill; tile types, waits and suit names are filtered out by both the prompt and the client.
- **A dead model never stalls the table**: if the provider rejects `reasoningEffort`, the field is dropped and the call retried; after three failures the whole table falls back to the scripted AI for that page.
- **Scripted AI**: costs no tokens. It weighs keep value, shape value (flush / seven pairs / all-pungs single wait), whether a discard keeps its wait, and safe-tile risk (genbutsu → suji → river trend → opponent readiness); peng and kong follow the same shape logic. No multi-step search.

## Pace

The gear sets each seat separately and switches the match mode:

| Tier | Discard wait cap | Token cap in Quick mode |
| --- | --- | --- |
| Local | ~3 s (normal distribution) | 0 |
| off | 10 s | 120 |
| low | 15 s | 900 |
| high | 24 s | 1800 |
| max | 34 s | Full-power mode only |

- **Quick** honours the per-tier limits; on timeout the seat discards a missing-suit tile first, otherwise the right-most tile.
- **Full power** removes the token cap (the provider decides), allows 60 s per move, then discards the right-most tile. `max` only exists in full power: picking it switches the mode, and switching back to Quick downgrades it to `high`.
- **Local-seat pause**: `N(3000 ms, 900 ms)`, clamped to 1200–6500 ms. Even the answer to the tile you just discarded waits out its own think pause.
- **Claim window**: `Peng / Kong / Win / Pass` always get 10 seconds in both modes.
- **Watchdog**: if nobody advances the table for 5 seconds, a seat is forced to act and a log line is written; the player's own decision is never taken over.

A round usually takes 4–6 minutes (about 60 model calls). The only way to go faster is a shorter wait — the pace is part of the experience, and instant moves are deliberately not offered.

## Security

- **No outbound traffic**: model calls happen inside the local DSH Host process and need no extra account setup.
- **Loopback only**: the `/dsh-sichuan-mahjong/decide`, `/seat` and `/round` routes accept loopback requests only and verify `Host`, `Origin` and `Sec-Fetch-Site`.
- **Other hands stay hidden**: a request body contains only that seat's own hand, and a test pins this.
- **No saved game state**: the round lives in page memory and disappears on refresh; only the three seat session ids are stored in `.seats.json` next to the plugin, which `.gitignore` excludes.

## Limitations

- No persistence: refreshing the page starts over, and there is no replay.
- Multiple winners settle per winner's fan; the not-ready penalty is a flat 4 points per seat.
- No heavenly/earthly hands, and only a promoted kong can be robbed.
- Sichuan blood battle only — this is not meant to become a generic mahjong engine.
- It only renders inside DSH; there is no standalone window or mobile layout.

## Layout

```text
.
├─ index.js            Host half: /decide, /seat, /round, /dealer routes and seat sessions
├─ client.js           Web half: table, tile faces, compass, rivers, settings, local AI
├─ cordis.patch.yml    bundle patch (plugin entry)
├─ package.json        package metadata, engines, files, dsh manifest
├─ locale/             Chinese and English plugin titles and descriptions
├─ rules/              the rules handbook injected into model seats
├─ docs/               detail image, tile-face preview, river layout figure
├─ assets/             avatar source art (already inlined in the client)
├─ icon.svg            plugin icon
├─ CHANGELOG.md
└─ LICENSE
```

Changes take effect differently per half: `client.js` needs only a page refresh, while `index.js` (the Host half) needs the plugin row reloaded or DSH restarted.

## Contributing

Issues and pull requests are welcome. When reporting a problem, please include:

1. your DSH version and operating system;
2. the tier of each seat (local / off / low / high / max);
3. reproduction steps, ideally with a screenshot of the table;
4. any relevant console or DSH log lines.

Before sending code: keep `node --check index.js && node --check client.js` green, add no new runtime dependencies, and never commit local paths, session ids or tokens.

## License

Released under the MIT license; see [LICENSE](LICENSE) for the full text.

Copyright (c) 2026 dsh-sichuan-mahjong contributors
