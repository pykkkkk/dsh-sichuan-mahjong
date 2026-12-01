# Changelog

All notable changes to this plugin are documented here. This project follows
[Semantic Versioning](https://semver.org/).

## 1.0.0

First public release.

### Table

- Gold-framed teal table with a central compass; the needle points at the seat to act and turns into a countdown while that seat thinks.
- Four discard rivers attached to the compass, laid out oldest-nearest and growing outwards counter-clockwise.
- 27 vector tile faces for dots, bamboo and characters, with a 3:2 tile proportion and per-suit drawing rules (one-dot flower, seven/eight/nine-dot patterns, M-shaped eight bamboo, the bird one-bamboo, a red 萬 under the character numerals).
- Wall counter, discard log, live token usage, drag-and-drop window without a full-screen scrim, and a synthesised drop sound.

### Game

- 108 tiles, no honours, no chow; missing-suit declaration at the start of the round; the declared suit must be cleared before claiming or winning.
- Multiple winners on one discard, robbing a promoted kong, kong-replacement and kong-discard bonuses, last-tile win, and the end-of-wall penalties for an uncleared suit and for not being ready.
- Blood battle to the end: winners leave, the rest play on. Caps at 8 fan with `score = 2^(fan-1)`.

### Opponents

- Three seats driven by the profile's default model through the Host half, each with an isolated per-decision snapshot: only its own hand, the public table, its seat identity, the remaining seconds and its own recent moves.
- Prompt and client-side filters keep tile types, waits and suit names out of the table talk.
- Scripted local AI that keeps its wait, weighs suit and shape value, and estimates safe tiles from discards; it can be assigned per seat.
- Every seat now thinks at a human pace: a local move waits a normal-distributed pause (mean 3 s, sd 0.9 s, clamped to 1.2–6.5 s) instead of firing the moment the previous seat moves.
- Fallback to local AI when a model call times out or answers off-script, and a watchdog that unsticks a table nobody advances.

### Modes

- Quick mode: per-tier limits (10/15/24 s; 120/900/1800 tokens). Full-power mode: no token cap, 60 s to think. The `max` tier is full-power only.

### Security

- The decision route only accepts loopback requests and verifies Host, Origin and `Sec-Fetch-Site`.
- Other players' hands never enter a request body.
