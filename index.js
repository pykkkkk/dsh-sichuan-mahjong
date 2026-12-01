/**
 * Host half of 四川麻将.
 *
 * One job: turn "this seat's view of the table" into a model call and hand back
 * one legal move. The rule engine and every tile decision stay in the browser;
 * this half never sees a session, a log, or another seat's hand.
 *
 * The route is a plain Node handler (not a resource): resources answer GET/HEAD
 * only, and a decision arrives as a POST.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';


const ROUTE = '/dsh-sichuan-mahjong/decide';
const SEAT_ROUTE = '/dsh-sichuan-mahjong/seat';
const ROUND_ROUTE = '/dsh-sichuan-mahjong/round';
const DEALER_ROUTE = '/dsh-sichuan-mahjong/dealer';
const PREFIX = '/dsh-sichuan-mahjong';
const PROVIDER = 'deepseek-account';
const MODEL = 'deepseek-flash';
const EFFORT = 'off'; // default reasoning tier for a seat
const EFFORTS = ['off', 'low', 'high', 'max'];
// A harder tier needs more time; the client aborts a second earlier than this.
const EFFORT_TIMEOUT_MS = { off: 9000, low: 14000, high: 23000, max: 33000 };
// Reasoning tokens come out of the same budget, so a deeper tier needs more room
// or the answer arrives empty.
const EFFORT_MAX_TOKENS = { off: 120, low: 900, high: 1800, max: 2800 };
// 火力全开 has no token cap; the only stop is 60 s, and the client aborts at 60.
const FULL_TIMEOUT_MS = 59000;
// 碰/杠/胡/过 is a yes-no call: always quick, whatever the mode.
const CLAIM_TIMEOUT_MS = 9000;
const DEMO_MAX_TOKENS = 400;
const MAX_BODY = 24 * 1024;

/**
 * Which route answers this seat: the profile's own default model first, so a
 * machine that never configured `deepseek-account` still reaches its agent,
 * then this bundle's bundled default as a last resort.
 */
function routeFor(ctx) {
  try {
    const picker = ctx.get ? ctx.get('agentDefaultModel') : undefined;
    const selection = picker && typeof picker.currentSelection === 'function'
      ? picker.currentSelection()
      : null;
    if (selection && selection.provider && selection.model) {
      return { provider: selection.provider, model: selection.model, source: 'profile-default' };
    }
  } catch (err) { /* fall through to the bundled default */ }
  return { provider: PROVIDER, model: MODEL, source: 'bundled-default' };
}

/**
 * The rulebook ships as a file so the prompt can stay purely descriptive:
 * identity, hand, public table, legal actions, deadline. Everything normative
 * lives in rules/sichuan-blood-battle.md.
 */
const RULES = (() => {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    return readFileSync(path.join(here, 'rules', 'sichuan-blood-battle.md'), 'utf8').trim();
  } catch (err) {
    return '';
  }
})();

const SYSTEM_PROMPT = [
  '你在替四川麻将桌上的一位玩家出牌（血战到底）。',
  '你是哪一家、坐哪个方位、手牌与公开信息，都在这次发来的局面里写明，以局面为准。',
  '你看不到别家的手牌，也不要编造看不见的牌。',
  '',
  '规则一律以这份手册为准：',
  '',
  RULES || '（规则手册缺失：只按局面给出的信息与示例格式出牌。）',
].join('\n');

export function apply(ctx) {
  // `ctx.get` at apply time loses a boot-order race: on a cold start this row
  // activates before webServer listens, so the route would never register.
  // `inject` waits for the dependency and disposes with it.
  ctx.inject(['webServer'], (scope) => {
    const server = scope.webServer;
    scope.effect(() => server.register({
      kind: 'prefix',
      path: PREFIX,
      handler: (req, res) => handle(ctx, req, res, server),
    }), 'sichuan-mahjong: decide route');
  });

  // The table's dealer lives in its own session, created once and named 庄家.
  ctx.inject(['agents'], (scope) => {
    const timer = setTimeout(() => {
      // Initialisation IS the first time: build the three seat sessions only.
      const boot = new AbortController();
      Promise.all([1, 2, 3].map((seat) => ensureSeatSession(ctx, seat, boot.signal).catch(() => null)))
        .catch((err) => {
          dealer.error = String((err && err.message) || err);
        });
    }, 0);
    if (scope && typeof scope.effect === 'function') {
      scope.effect(() => () => clearTimeout(timer), 'sichuan-mahjong: seat bootstrap timer');
    }
  });
}

/* ------------------------------------------------------------------ */
/* Dealer session                                                       */
/* ------------------------------------------------------------------ */

const DEALER_TITLE = '庄家';
const dealer = { id: null, title: null, cwd: null, live: false, attached: false, error: null };

/** The workspace that owns this plugin directory. */
function dealerCwd() {
  return path.dirname(fileURLToPath(import.meta.url));
}

function dealerStatePath() {
  return path.join(dealerCwd(), '.dealer.json');
}

function readDealerId() {
  try {
    const raw = readFileSync(dealerStatePath(), 'utf8');
    const parsed = JSON.parse(raw);
    return typeof parsed.id === 'string' ? parsed.id : null;
  } catch (err) {
    return null;
  }
}

function writeDealerId(id) {
  try {
    writeFileSync(dealerStatePath(), JSON.stringify({ id, title: DEALER_TITLE, at: Date.now() }, null, 2));
  } catch (err) { /* a read-only package dir just means we may recreate later */ }
}

/** Make the dealer visible in the workspace that owns this plugin. */
async function attachToWorkspace(ctx, sessionId) {
  const registry = ctx.get ? ctx.get('workspaceRegistry') : undefined;
  if (!registry) return false;
  try {
    const ws = await registry.resolveByPath(dealerCwd());
    if (!ws) return false;
    if (!ws.sessionIds.includes(sessionId)) await ws.attachSession(sessionId);
    dealer.attached = ws.sessionIds.includes(sessionId);
    return dealer.attached;
  } catch (err) {
    dealer.error = 'attach: ' + String((err && err.message) || err);
    return false;
  }
}

/** Reuse the saved dealer session; create it through the same service the UI uses. */
async function ensureDealer(ctx) {
  const sc = ctx.get ? ctx.get('sessionController') : undefined;
  const registry = ctx.get ? ctx.get('workspaceRegistry') : undefined;
  if (!sc) return null;
  const cwd = dealerCwd();

  let ws = null;
  try {
    ws = registry ? await registry.resolveByPath(cwd) : null;
  } catch (err) { /* fall back to a cwd-only session */ }

  const savedId = readDealerId();
  if (savedId) {
    const live = ctx.get('agents') ? ctx.get('agents').get(savedId) : undefined;
    if (live) {
      dealer.id = String(live.id);
      dealer.title = DEALER_TITLE;
      dealer.cwd = cwd;
      dealer.live = true;
      await attachToWorkspace(ctx, live.id);
      return live;
    }
    try {
      const agent = await sc.resolveAgent(savedId);
      if (agent && agent.agent) {
        dealer.id = String(savedId);
        dealer.title = DEALER_TITLE;
        dealer.cwd = cwd;
        dealer.live = true;
        await attachToWorkspace(ctx, savedId);
        return agent.agent;
      }
    } catch (err) {
      dealer.error = 'resolve: ' + String((err && err.message) || err);
    }
  }

  // Same path the GUI takes: a persisted session bound to this workspace.
  const created = await sc.create(ws ? { workspaceId: ws.id } : { cwd });
  const id = String(created.sessionId);
  try {
    await sc.rename({ sessionId: created.sessionId, title: DEALER_TITLE });
  } catch (err) {
    dealer.error = String((err && err.message) || err);
  }
  // A blank session stays hidden in the workspace list, so give it one turn.
  try {
    const signal = new AbortController().signal;
    await sc.prompt({
      requestId: 'dealer-hello-' + Date.now().toString(36),
      sessionId: created.sessionId,
      mode: 'queue',
      content: [{ type: 'text', text: '你是这一桌的庄家。之后每一手我会把局面发给你，你负责转交给对应座位。' }],
    }, signal);
  } catch (err) {
    dealer.error = 'prompt: ' + String((err && err.message) || err);
  }
  dealer.id = id;
  dealer.title = DEALER_TITLE;
  dealer.cwd = cwd;
  writeDealerId(id);
  await attachToWorkspace(ctx, created.sessionId);
  return null;
}

const dealerReady = (async () => {
  // The service is read lazily so a profile without agents simply skips this.
  try {
    await new Promise((resolve) => setTimeout(resolve, 0));
  } catch (err) { /* ignore */ }
})();

const SEAT_NAMES = { 1: '李幺妹', 2: '王大爷', 3: '张眼镜' };

function seatsPath() {
  return path.join(dealerCwd(), '.seats.json');
}

function readSeats() {
  try {
    return JSON.parse(readFileSync(seatsPath(), 'utf8')) || {};
  } catch (err) {
    return {};
  }
}

function writeSeats(map) {
  try {
    writeFileSync(seatsPath(), JSON.stringify(map, null, 2));
  } catch (err) { /* best effort */ }
}

/** Pull the last one-line JSON out of a session's assistant records. */
function moveFromRecords(records) {
  const texts = [];
  for (const record of records || []) {
    const event = record && record.event ? record.event : record;
    if (!event || event.type !== 'assistant/message') continue;
    const content = event.data && event.data.message && event.data.message.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block && block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
    }
  }
  return parseMove(texts.join('\n'));
}

async function handleSeatLegacy(ctx, req, res, server) {
  if (guard(req, server)) return send(res, 403, { ok: false, reason: 'forbidden' });
  if (req.method !== 'POST') return send(res, 405, { ok: false, reason: 'method' });
  const subs = ctx.get ? ctx.get('subagents') : undefined;
  const sc = ctx.get ? ctx.get('sessionController') : undefined;
  if (!subs || !sc) return send(res, 200, { ok: false, reason: 'no-subagents' });
  const provider = ['spawn', 'fork'].find((name) => subs.getProvider(name));
  if (!provider) return send(res, 200, { ok: false, reason: 'no-provider' });

  let view;
  try {
    view = JSON.parse(await readBody(req));
  } catch (err) {
    return send(res, 400, { ok: false, reason: 'bad-json' });
  }
  const seat = view && view.me ? Number(view.me.seat) : null;
  const name = SEAT_NAMES[seat] || (view && view.me ? view.me.name : '座位');
  const prompt = describe(view);

  const started = Date.now();
  let dealerAgent = null;
  try {
    dealerAgent = await ensureDealer(ctx);
    if (!dealerAgent) {
      const resolved = await sc.resolveAgent(readDealerId());
      dealerAgent = resolved && resolved.agent ? resolved.agent : null;
    }
  } catch (err) {
    dealerAgent = null;
  }
  if (!dealerAgent) return send(res, 200, { ok: false, stage: 'dealer', reason: 'no-agent' });

  const controller = new AbortController();
  const signal = controller.signal;
  const timer = setTimeout(() => controller.abort(), 120000);
  const seats = readSeats();
  const known = seats[seat];
  try {
    // Reuse: message the same named child and read its reply from the session.
    if (known && known.id) {
      const before = await sc.state({ sessionId: known.id }, signal);
      await subs.sendMessage(dealerAgent, known.id, [{ type: 'text', text: prompt }], { signal });
      const waited = await sc.wait({
        sessionId: known.id, afterSeq: before.cursor, timeoutMs: 60000, maxMessages: 8,
      }, signal);
      const move = moveFromRecords(waited.output ? waited.output.records : []);
      return send(res, 200, {
        ok: !!move, seat, name, childId: known.id, reused: true,
        action: move ? move.action : undefined, tile: move ? move.tile : undefined,
        say: move ? move.say : undefined, ms: Date.now() - started,
      });
    }

    // First time for this seat: activate a child, name it, then remember it.
    const activation = await subs.startActivation({
      parent: dealerAgent, provider, label: name, delivery: 'parent', signal,
      prompt: [{ type: 'text', text: prompt }],
    });
    const childId = String(activation.childId);
    const result = await activation.result;
    const move = moveFromRecords((result.output || []).map((block) => ({ event: null, block })));
    const direct = move || parseMove((result.output || [])
      .filter((block) => block && block.type === 'text')
      .map((block) => block.text)
      .join('\n'));
    try {
      await sc.rename({ sessionId: activation.childId, title: name });
    } catch (err) { /* naming is best effort */ }
    seats[seat] = { id: childId, name };
    writeSeats(seats);
    return send(res, 200, {
      ok: !!direct, seat, name, childId, reused: false,
      action: direct ? direct.action : undefined,
      tile: direct ? direct.tile : undefined,
      say: direct ? direct.say : undefined,
      ms: Date.now() - started,
    });
  } catch (err) {
    return send(res, 200, {
      ok: false, stage: known ? 'reuse' : 'child', provider, name,
      reason: String((err && err.message) || err), ms: Date.now() - started,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function ensureSeatSession(ctx, seat, signal) {
  const sc = ctx.get ? ctx.get('sessionController') : undefined;
  const registry = ctx.get ? ctx.get('workspaceRegistry') : undefined;
  if (!sc) return null;
  const name = SEAT_NAMES[seat];
  const seats = readSeats();
  const known = seats[seat];
  const skillPrompt = `请先加载 skill \`sichuan-mahjong-rules\`（血战到底规则手册）并遵守它。你是四川麻将玩家「${name}」，之后每一手我会把局面发给你，你只回一行 JSON 动作，不要解释。`;
  if (known && known.id) {
    try {
      await sc.state({ sessionId: known.id }, signal);
      if (!known.skill) {
        try {
          await sc.prompt({
            requestId: 'seat-skill-' + Date.now().toString(36),
            sessionId: known.id,
            mode: 'queue',
            content: [{ type: 'text', text: skillPrompt }],
          }, signal);
          seats[seat] = { id: known.id, name, skill: true };
          writeSeats(seats);
        } catch (err) { /* reinjection is best effort */ }
      }
      return known.id;
    } catch (err) { /* the session is gone; create it again */ }
  }
  let ws = null;
  try { ws = registry ? await registry.resolveByPath(dealerCwd()) : null; } catch (err) { ws = null; }
  const created = await sc.create(ws ? { workspaceId: ws.id } : { cwd: dealerCwd() });
  const id = String(created.sessionId);
  try { await sc.rename({ sessionId: created.sessionId, title: name }); } catch (err) { /* naming is best effort */ }
  try {
    await sc.prompt({
      requestId: 'seat-role-' + Date.now().toString(36),
      sessionId: created.sessionId,
      mode: 'queue',
      content: [{
        type: 'text',
        text: skillPrompt,
      }],
    }, signal);
  } catch (err) { /* the role turn is a nicety; the view still arrives */ }
  seats[seat] = { id, name, skill: true };
  writeSeats(seats);
  return id;
}

/**
 * Only send what changed since this seat's previous prompt. The skill already
 * holds the rules, so repeating them each move is pure waste.
 */
const lastView = new Map();

function summarizeView(view) {
  return {
    hand: (view.hand || []).slice(),
    melds: (view.melds || []).join(' '),
    wall: view.wall,
    rivers: (view.rivers || []).map((r) => ({
      name: r.name,
      n: (r.discards || []).length,
      melds: (r.melds || []).join(' '),
      won: !!r.won,
    })),
    events: (view.events || []).length,
    eventsTotal: Number(view.eventsTotal) || 0,
  };
}

/** Multiset difference so a delta can name the drawn tile instead of the hand. */
function diffTiles(prev, now) {
  const pool = prev.slice();
  const added = [];
  for (const tile of now) {
    const at = pool.indexOf(tile);
    if (at >= 0) pool.splice(at, 1);
    else added.push(tile);
  }
  return { added, removed: pool };
}

function deltaText(prev, view) {
  if (!prev) return describe(view);
  const hand = (view.hand || []).slice();
  const change = diffTiles(prev.hand, hand);
  const parts = [];
  if (change.added.length === 1 && change.removed.length <= 1) {
    parts.push('你摸到 ' + change.added[0]);
  } else {
    parts.push('你的手牌：' + hand.join(' '));
  }
  parts.push('牌墙剩余 ' + view.wall);
  const mySeat = view.me ? Number(view.me.seat) : null;
  const myName = view.me && view.me.name ? String(view.me.name) : '';
  const acts = [];
  const namesBySeat = {};
  for (const river of view.rivers || []) namesBySeat[Number(river.seat)] = river.name;
  const list = view.events || [];
  const total = Number(view.eventsTotal) || list.length;
  const firstIndex = total - list.length;
  const fromCount = prev.eventsTotal || prev.events || 0;
  for (let i = 0; i < list.length; i += 1) {
    if (firstIndex + i < fromCount) continue;
    const event = list[i];
    const seatNum = Number(event.seat);
    if (mySeat != null && seatNum === mySeat) continue;
    const who = 'seat' + (seatNum + 1);
    if (who === myName) continue;
    if (event.kind === 'discard') acts.push(who + ' 打了 ' + event.tile);
    else if (event.kind === 'peng') acts.push(who + ' 碰了 ' + event.tile);
    else if (event.kind === 'gang') acts.push(who + ' 杠了 ' + event.tile);
    else if (event.kind === 'hu') acts.push(who + ' 胡了');
  }
  parts.push('其他玩家新增动作：' + (acts.length ? acts.join('；') : '无'));
  parts.push('可做动作：' + ((view.legal || []).join('/') || 'discard'));
  parts.push('限时：' + (Number(view.limit) > 0 ? view.limit : 10) + ' 秒');
  return parts.join('；') + '。';
}

/** Pin the seat session's reasoning tier; only changed when it actually differs. */
async function applySeatEffort(ctx, seat, sessionId, effort) {
  const sc = ctx.get ? ctx.get('sessionController') : undefined;
  if (!sc) return 'off';
  const want = ['off', 'low', 'high', 'max'].includes(effort) ? effort : 'off';
  const seats = readSeats();
  const known = seats[seat];
  if (known && known.effort === want) return want;
  try {
    await sc.selectModel({
      sessionId,
      provider: 'deepseek-account',
      model: 'deepseek-flash',
      reasoningEffort: want,
    });
  } catch (err) { /* keep the previous tier rather than failing the move */ }
  seats[seat] = Object.assign({}, known, { id: sessionId, name: SEAT_NAMES[seat], effort: want });
  writeSeats(seats);
  return want;
}

/** One seat decision through that seat's own fixed session. */
async function handleSeat(ctx, req, res, server) {
  if (guard(req, server)) return send(res, 403, { ok: false, reason: 'forbidden' });
  if (req.method !== 'POST') return send(res, 405, { ok: false, reason: 'method' });
  const sc = ctx.get ? ctx.get('sessionController') : undefined;
  if (!sc) return send(res, 200, { ok: false, reason: 'no-sessions' });

  let view;
  try {
    view = JSON.parse(await readBody(req));
  } catch (err) {
    return send(res, 400, { ok: false, reason: 'bad-json' });
  }
  const seat = view && view.me ? Number(view.me.seat) : null;
  const name = SEAT_NAMES[seat] || (view && view.me ? view.me.name : '座位');
  const started = Date.now();
  const controller = new AbortController();
  const signal = controller.signal;
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const sessionId = await ensureSeatSession(ctx, seat, signal);
    if (!sessionId) return send(res, 200, { ok: false, seat, name, reason: 'no-session' });
    const effort = await applySeatEffort(ctx, seat, sessionId, view && view.effort);
    const viewKey = seat + '#' + (Number(view.round) || 1);
    const delta = deltaText(lastView.get(viewKey), view);
    lastView.set(viewKey, summarizeView(view));
    const before = await sc.state({ sessionId }, signal);
    await sc.prompt({
      requestId: 'seat-' + Date.now().toString(36),
      sessionId,
      mode: 'queue',
      content: [{ type: 'text', text: delta }],
    }, signal);
    const waited = await sc.wait({
      sessionId, afterSeq: before.cursor, timeoutMs: 60000, maxMessages: 8,
    }, signal);
    const move = moveFromRecords(waited.output ? waited.output.records : []);
    return send(res, 200, {
      ok: !!move, seat, name, sessionId, effort,
      action: move ? move.action : undefined,
      tile: move ? move.tile : undefined,
      say: move ? move.say : undefined,
      ms: Date.now() - started,
    });
  } catch (err) {
    return send(res, 200, {
      ok: false, seat, name, stage: 'session',
      reason: String((err && err.message) || err), ms: Date.now() - started,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** A new round only adds a notice; the seats already hold the role and the skill. */
async function handleRound(ctx, req, res, server) {
  if (guard(req, server)) return send(res, 403, { ok: false, reason: 'forbidden' });
  if (req.method !== 'POST') return send(res, 405, { ok: false, reason: 'method' });
  const sc = ctx.get ? ctx.get('sessionController') : undefined;
  if (!sc) return send(res, 200, { ok: false, reason: 'no-sessions' });
  let body = {};
  try { body = JSON.parse((await readBody(req)) || '{}'); } catch (err) { body = {}; }
  const round = Number(body.round) > 0 ? Number(body.round) : 1;
  const ques = Array.isArray(body.ques) ? body.ques : [];
  const names = Array.isArray(body.names) ? body.names : ['human player', '李幺妹', '王大爷', '张眼镜'];
  const missing = names
    .map((name, seat) => (ques[seat] ? name + '=' + ques[seat] : null))
    .filter(Boolean)
    .join('，');
  const notice = '新的一局（第 ' + round + ' 局），每个人的定缺：' + (missing || '未定')
    + '。记住：打缺是底线，流局时手里绝不能留缺门牌（花猪赔 8 分）；下叫尽量，听不了可以接受。';
  const controller = new AbortController();
  const seats = readSeats();
  const sent = [];
  for (const seat of [1, 2, 3]) {
    const known = seats[seat];
    if (!known || !known.id) continue;
    try {
      await sc.prompt({
        requestId: 'round-' + round + '-' + seat,
        sessionId: known.id,
        mode: 'queue',
        content: [{ type: 'text', text: notice }],
      }, controller.signal);
      sent.push(seat);
    } catch (err) { /* one seat failing must not block the others */ }
  }
  return send(res, 200, { ok: true, round, notified: sent });
}

async function handleDealer(ctx, req, res) {
  const url = String(req.url || '');
  if (url.indexOf('drop=') >= 0) {
    // Detach named sessions from this workspace (cleanup of earlier attempts).
    const raw = url.split('drop=')[1].split('&')[0];
    const ids = decodeURIComponent(raw).split(',').map((s) => s.trim()).filter(Boolean);
    const registry = ctx.get ? ctx.get('workspaceRegistry') : undefined;
    const dropped = [];
    if (registry) {
      try {
        const ws = await registry.resolveByPath(dealerCwd());
        const have = ws ? ws.sessionIds.map(String) : [];
        for (const id of ids) {
          if (!have.includes(id)) continue;
          try { await ws.detachSession(id); dropped.push(id); } catch (err) { /* skip */ }
        }
      } catch (err) { /* report below */ }
    }
    return send(res, 200, { ok: true, dropped });
  }
  if (url.indexOf('seats=1') >= 0) {
    // Build all three seat sessions now, each with its skill-loaded role turn.
    const seatInfo = {};
    const controller = new AbortController();
    for (const seat of [1, 2, 3]) {
      try {
        const id = await ensureSeatSession(ctx, seat, controller.signal);
        seatInfo[seat] = { id, name: SEAT_NAMES[seat] };
      } catch (err) {
        seatInfo[seat] = { error: String((err && err.message) || err) };
      }
    }
    return send(res, 200, { ok: true, seats: seatInfo });
  }
  if (url.indexOf('rebuild=1') >= 0) {
    // Rebuild: drop the old binding, then create a plain default-preset session.
    const registry = ctx.get ? ctx.get('workspaceRegistry') : undefined;
    const oldId = readDealerId();
    if (registry && oldId) {
      try {
        const ws = await registry.resolveByPath(dealerCwd());
        if (ws && ws.sessionIds.map(String).includes(oldId)) await ws.detachSession(oldId);
      } catch (err) { /* detaching is best effort */ }
    }
    try {
      const fs = await import('node:fs');
      fs.unlinkSync(dealerStatePath());
    } catch (err) { /* no state file */ }
    dealer.id = null;
    dealer.title = null;
    await ensureDealer(ctx).catch((err) => {
      dealer.error = String((err && err.message) || err);
    });
  }
  let workspace = null;
  let sessions = null;
  const registry = ctx.get ? ctx.get('workspaceRegistry') : undefined;
  const sc = ctx.get ? ctx.get('sessionController') : undefined;
  if (sc) {
    try {
      const list = await sc.list({});
      sessions = (list.items || []).slice(0, 8).map((item) => ({
        id: String(item.sessionId),
        cwd: item.cwd,
        blank: item.blank,
        origin: item.origin,
        updatedAt: item.updatedAt,
      }));
    } catch (err) {
      sessions = { error: String((err && err.message) || err) };
    }
  }
  if (registry) {
    try {
      const ws = await registry.resolveByPath(dealerCwd());
      if (ws) {
        const ids = ws.sessionIds.map(String);
        workspace = {
          path: ws.path, title: ws.title, sessions: ids,
          hasDealer: dealer.id ? ids.includes(dealer.id) : false,
        };
      }
    } catch (err) {
      workspace = { error: String((err && err.message) || err) };
    }
  }
  return send(res, 200, { ok: true, seats: readSeats(), dealer, workspace, sessions });
}

/**
 * Only the page served by this Host may spend tokens: loopback peer, matching
 * Host (DNS rebinding), same-origin, and no cross-site fetch metadata.
 * The origin is read per request because `getOrigin()` throws before listen.
 */
function guard(req, server) {
  let expectedHost = '';
  try {
    expectedHost = String((server && server.getOrigin && server.getOrigin()) || '').replace(/^https?:\/\//, '');
  } catch (err) {
    expectedHost = '';
  }
  const socket = req.socket || {};
  const addr = String(socket.remoteAddress || '');
  if (addr && addr !== '::1' && addr !== '127.0.0.1' && addr !== '::ffff:127.0.0.1') return 'loopback';
  const headers = req.headers || {};
  const host = String(headers.host || '');
  if (expectedHost && host && host !== expectedHost) return 'host';
  const origin = String(headers.origin || '').replace(/^https?:\/\//, '');
  if (origin && expectedHost && origin !== expectedHost) return 'origin';
  const site = String(headers['sec-fetch-site'] || '');
  if (site && site !== 'same-origin' && site !== 'none') return 'site';
  return null;
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  try {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(text),
      'cache-control': 'no-store',
    });
    res.end(text);
  } catch (err) {
    try { res.end(); } catch (inner) { /* client went away */ }
  }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('body too large'), { code: 'too-large' }));
        try { req.destroy(); } catch (err) { /* already gone */ }
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handle(ctx, req, res, server) {
  const path = String(req.url || '').split('?')[0];
  if (path === DEALER_ROUTE) return handleDealer(ctx, req, res);
  if (path === SEAT_ROUTE) {
    try {
      return await handleSeat(ctx, req, res, server);
    } catch (err) {
      return send(res, 200, { ok: false, stage: 'uncaught', reason: String((err && err.message) || err) });
    }
  }
  if (path === ROUND_ROUTE) return handleRound(ctx, req, res, server);
  if (path !== ROUTE) return send(res, 404, { ok: false, reason: 'not-found' });
  if (guard(req, server)) return send(res, 403, { ok: false, reason: 'forbidden' });
  if (req.method !== 'POST') return send(res, 405, { ok: false, reason: 'method' });
  // JSON only: a cross-site form cannot set this header, and a cross-origin
  // fetch would need a preflight this route never grants.
  const type = String((req.headers && req.headers['content-type']) || '');
  if (!type.toLowerCase().includes('application/json')) {
    return send(res, 415, { ok: false, reason: 'content-type' });
  }

  let view;
  try {
    const raw = await readBody(req, MAX_BODY);
    view = JSON.parse(raw);
  } catch (err) {
    const tooLarge = err && err.code === 'too-large';
    return send(res, tooLarge ? 413 : 400, { ok: false, reason: tooLarge ? 'too-large' : 'bad-json' });
  }

  const llm = ctx.get ? ctx.get('llm') : undefined;
  if (!llm) return send(res, 200, { ok: false, reason: 'no-llm' });

  const effort = EFFORTS.includes(view && view.effort) ? view.effort : EFFORT;
  const unlimited = !!(view && view.mode === 'full');
  const claiming = !!(view && view.claim);
  const route = routeFor(ctx);
  const started = Date.now();
  const controller = new AbortController();
  const budget = claiming ? CLAIM_TIMEOUT_MS : (unlimited ? FULL_TIMEOUT_MS : (EFFORT_TIMEOUT_MS[effort] || 9000));
  const timer = setTimeout(() => controller.abort(), budget);
  const userText = describe(view);
  try {
    const out = await callModel(llm, userText, controller.signal, effort, route, unlimited);
    const move = parseMove(out.text);
    if (!move) {
      return send(res, 200, {
        ok: false, reason: 'unparsed', raw: String(out.text).slice(0, 240),
        detail: out.detail, route, finish: out.finish, use: out.usage, ms: Date.now() - started,
      });
    }
    const allowed = Array.isArray(view.legal) ? view.legal : [];
    if (allowed.length && !allowed.includes(move.action)) {
      return send(res, 200, { ok: false, reason: 'illegal-action', action: move.action, route, ms: Date.now() - started });
    }
    return send(res, 200, {
      ok: true, effort, route, use: out.usage,
      thinking: String(out.thinking || '').trim().slice(0, 4000),
      ...move, ms: Date.now() - started,
    });
  } catch (err) {
    const aborted = controller.signal.aborted;
    const reason = aborted ? 'timeout' : String((err && err.message) || err);
    return send(res, 200, { ok: false, reason, ms: Date.now() - started });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Try the typed content shape first, then a plain string, and finally drop
 * `reasoningEffort` for providers that reject the field. A timeout is never
 * retried.
 */
async function callModel(llm, userText, signal, effort, route, unlimited) {
  const attempts = [
    { content: [{ type: 'text', text: userText }], effort },
    { content: userText, effort },
  ];
  if (effort !== 'off') attempts.push({ content: [{ type: 'text', text: userText }], effort: undefined });
  let lastError = null;
  for (const attempt of attempts) {
    try {
      return await streamText(llm, attempt.content, signal, attempt.effort, route, unlimited);
    } catch (err) {
      if (err && (err.name === 'AbortError' || signal.aborted)) throw err;
      lastError = err;
    }
  }
  throw lastError || new Error('llm call failed');
}

async function streamText(llm, content, signal, effort, route, unlimited) {
  const options = {
    provider: route.provider,
    model: route.model,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content }],
    temperature: 0.5,
    signal,
  };
  // 火力全开 leaves the ceiling to the provider.
  if (!unlimited) options.maxTokens = EFFORT_MAX_TOKENS[effort] || DEMO_MAX_TOKENS;
  if (effort) options.reasoningEffort = effort;
  const chunks = llm.stream(options);
  let text = '';
  let thinking = '';
  let finish = null;
  let usage = null;
  let detail = null;
  for await (const chunk of chunks) {
    if (!chunk) continue;
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text;
    if (chunk.type === 'reasoning-delta' && typeof chunk.text === 'string') thinking += chunk.text;
    if (chunk.type === 'error') detail = JSON.stringify(chunk.error || chunk).slice(0, 400);
    if (chunk.type === 'finish') {
      finish = chunk.reason && chunk.reason.kind;
      if (finish === 'error') detail = JSON.stringify(chunk.reason).slice(0, 400);
    }
    if (chunk.type === 'usage') usage = chunk.usage;
  }
  return { text, thinking, finish, usage, detail };
}

function describe(view) {
  const lines = [];
  const limit = Number(view.limit) > 0 ? Number(view.limit) : 10;
  lines.push('这一手最多想 ' + limit + ' 秒。');
  if (view.me && view.me.seat != null) lines.push('你是 seat' + (Number(view.me.seat) + 1) + '。');
  if (Array.isArray(view.quesToday) && view.quesToday.length) {
    lines.push('新的一局（第 ' + (view.round || 1) + ' 局），每个人的定缺：' + view.quesToday.join('，') + '。');
  }
  if (Array.isArray(view.recent) && view.recent.length) {
    lines.push('我最近几手：' + view.recent.join('；'));
  }
  lines.push('我的手牌：' + (view.hand || []).join(' '));
  lines.push('我的碰杠：' + ((view.melds || []).length ? view.melds.join(' ') : '无'));
  lines.push('我定缺：' + (view.que || '未定'));
  lines.push('牌墙剩余：' + (view.wall == null ? '?' : view.wall) + ' 张');
  const rivers = Array.isArray(view.rivers) ? view.rivers : [];
  if (rivers.length) {
    lines.push('桌面四家的牌河与碰杠（公开信息）：');
    for (const r of rivers) {
      const discards = (r.discards || []).length ? r.discards.join(' ') : '还没打';
      const melds = (r.melds || []).length ? '｜碰杠 ' + r.melds.join(' ') : '';
      const won = r.won ? '（已胡）' : '';
      lines.push('- ' + r.name + won + '：' + discards + melds);
    }
  } else if ((view.discards || []).length) {
    lines.push('我的牌河：' + view.discards.join(' '));
  }
  if (view.lastDiscard) lines.push('桌面上刚打出的牌：' + view.lastDiscard);
  lines.push('轮到我做什么：' + (view.prompt || '出牌'));
  lines.push('可以做的动作：' + ((view.legal || []).join(' / ') || 'discard'));
  return lines.join('\n');
}

function parseMove(text) {
  if (!text) return null;
  const stripped = String(text).replace(/```[a-z]*/gi, '').trim();
  let data = null;
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      data = JSON.parse(stripped.slice(start, end + 1));
    } catch (err) {
      data = null;
    }
  }
  if (!data) {
    const action = /"action"\s*:\s*"([a-zA-Z]+)"/.exec(stripped);
    const tile = /"tile"\s*:\s*"([^"]+)"/.exec(stripped);
    const say = /"say"\s*:\s*"([^"]*)"/.exec(stripped);
    if (!action && !tile) return null;
    data = {
      action: action ? action[1] : undefined,
      tile: tile ? tile[1] : undefined,
      say: say ? say[1] : undefined,
    };
  }
  const action = typeof data.action === 'string' ? data.action.trim().toLowerCase() : '';
  if (!['discard', 'peng', 'gang', 'hu', 'pass'].includes(action)) return null;
  const move = { action };
  if (typeof data.tile === 'string') move.tile = data.tile.trim();
  if (typeof data.say === 'string') {
    const say = data.say.trim().replace(/\s+/g, ' ').slice(0, 24);
    if (say) move.say = say;
  }
  return move;
}
