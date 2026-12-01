/**
 * 四川麻将 · 血战到底 — client half of the bundle.
 *
 * One module owns the whole table: the rule engine, the three local AI seats and
 * the React panel. Nothing here calls the Host or a model, so a round costs no
 * tokens; the table lives only in this page.
 */
window.__ModuleLoader__.load({
  id: '@pykkkkk/dsh-sichuan-mahjong',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /* ------------------------------------------------------------------ */
    /* Tiles                                                              */
    /* ------------------------------------------------------------------ */

    const SUIT_CN = ['万', '条', '筒'];
    const SUIT_EN = ['Characters', 'Bamboo', 'Dots'];
    const NUM_CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

    const suitOf = (t) => (t / 9) | 0;
    const rankOf = (t) => (t % 9) + 1;
    const sortHand = (hand) => hand.sort((a, b) => a - b);

    function tileName(tile, lang) {
      const s = suitOf(tile);
      const r = rankOf(tile);
      return lang === 'en' ? `${r} ${SUIT_EN[s]}` : `${NUM_CN[r - 1]}${SUIT_CN[s]}`;
    }

    function makeWall(rng) {
      const wall = [];
      for (let i = 0; i < 108; i++) wall.push(i % 27);
      for (let i = wall.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = wall[i];
        wall[i] = wall[j];
        wall[j] = tmp;
      }
      return wall;
    }

    function mulberry32(seed) {
      let a = seed >>> 0;
      return function () {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    /* ------------------------------------------------------------------ */
    /* Rules                                                              */
    /* ------------------------------------------------------------------ */

    // Tile faces, drawn after a real Sichuan set:
    // 筒 = dark ring + cream gap + red core; 条 = jointed bamboo (八条 zig-zags);
    // 万 = black numeral over a big red 萬.
    // One radius (13) and one pitch (30) for every dot face so the rhythm is
    // identical across ranks; `faceOffset` re-centres the result.
    const DOTS = {
      1: 'rosette',
      2: [[50, 55, 13], [50, 85, 13]],
      3: [[28, 44, 13], [50, 64, 13, 1], [72, 84, 13]],
      4: [[35, 55, 13], [65, 55, 13], [35, 85, 13], [65, 85, 13]],
      5: [[35, 40, 13], [65, 40, 13], [50, 70, 13, 1], [35, 100, 13], [65, 100, 13]],
      6: [[35, 40, 13], [65, 40, 13], [35, 70, 13], [65, 70, 13], [35, 100, 13], [65, 100, 13]],
      // 七筒: shallow diagonal of three, then a red 2x2 block.
      7: [[22, 32, 13], [50, 46, 13], [78, 60, 13], [35, 88, 13, 1], [65, 88, 13, 1], [35, 118, 13, 1], [65, 118, 13, 1]],
      // 八筒: two columns of four, one pitch apart.
      8: [[35, 27, 13], [65, 27, 13], [35, 57, 13], [65, 57, 13], [35, 87, 13], [65, 87, 13], [35, 117, 13], [65, 117, 13]],
      // 九筒: three rows, the middle row red.
      9: [[20, 40, 13], [50, 40, 13], [80, 40, 13], [20, 70, 13, 1], [50, 70, 13, 1], [80, 70, 13, 1], [20, 100, 13], [50, 100, 13], [80, 100, 13]],
    };

    // [x, y, width, height, rotation, red] — one pitch between rows.
    const STICKS = {
      2: [[45.5, 32, 9, 42], [45.5, 82, 9, 42]],
      3: [[45.5, 30, 9, 40], [34, 76, 9, 40], [57, 76, 9, 40]],
      4: [[34, 38, 9, 40], [57, 38, 9, 40], [34, 84, 9, 40], [57, 84, 9, 40]],
      5: [[34, 24, 9, 34], [57, 24, 9, 34], [45.5, 62, 9, 34, 0, 1], [34, 100, 9, 34], [57, 100, 9, 34]],
      6: [[26, 40, 8.5, 40], [45.5, 40, 8.5, 40], [65, 40, 8.5, 40], [26, 86, 8.5, 40], [45.5, 86, 8.5, 40], [65, 86, 8.5, 40]],
      7: [[45.5, 20, 8.5, 32, 0, 1], [26, 56, 8.5, 32], [45.5, 56, 8.5, 32], [65, 56, 8.5, 32], [26, 92, 8.5, 32], [45.5, 92, 8.5, 32], [65, 92, 8.5, 32]],
      8: [[22, 18, 8, 40, 0], [37, 18, 8, 40, 26], [55, 18, 8, 40, -26], [70, 18, 8, 40, 0],
        [22, 82, 8, 40, 0], [37, 82, 8, 40, -26], [55, 82, 8, 40, 26], [70, 82, 8, 40, 0]],
      9: [[26, 28, 8, 34], [45.5, 28, 8, 34, 0, 1], [65, 28, 8, 34], [26, 64, 8, 34], [45.5, 64, 8, 34, 0, 1], [65, 64, 8, 34], [26, 100, 8, 34], [45.5, 100, 8, 34, 0, 1], [65, 100, 8, 34]],
    };

    /** Centre a face on the tile: hand-written coordinates drift otherwise. */
    function faceOffset(shapes, isDot) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const s of shapes) {
        let x0;
        let x1;
        let y0;
        let y1;
        if (isDot) {
          x0 = s[0] - s[2];
          x1 = s[0] + s[2];
          y0 = s[1] - s[2];
          y1 = s[1] + s[2];
        } else {
          const w = s[2];
          const len = s[3];
          const a = (Math.abs(s[4] || 0) * Math.PI) / 180;
          const bw = Math.abs(w * Math.cos(a)) + Math.abs(len * Math.sin(a));
          const bh = Math.abs(w * Math.sin(a)) + Math.abs(len * Math.cos(a));
          const cx = s[0] + w / 2;
          const cy = s[1] + len / 2;
          x0 = cx - bw / 2;
          x1 = cx + bw / 2;
          y0 = cy - bh / 2;
          y1 = cy + bh / 2;
        }
        if (x0 < minX) minX = x0;
        if (x1 > maxX) maxX = x1;
        if (y0 < minY) minY = y0;
        if (y1 > maxY) maxY = y1;
      }
      if (!Number.isFinite(minX)) return [0, 0];
      return [50 - (minX + maxX) / 2, 70 - (minY + maxY) / 2];
    }

    function countTiles(list) {
      const c = new Array(27).fill(0);
      for (let i = 0; i < list.length; i++) c[list[i]]++;
      return c;
    }

    function decomposeMelds(c) {
      let i = 0;
      while (i < 27 && c[i] === 0) i++;
      if (i === 27) return true;
      if (c[i] >= 3) {
        c[i] -= 3;
        const ok = decomposeMelds(c);
        c[i] += 3;
        if (ok) return true;
      }
      const rank = i % 9;
      if (rank <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
        c[i]--; c[i + 1]--; c[i + 2]--;
        const ok = decomposeMelds(c);
        c[i]++; c[i + 1]++; c[i + 2]++;
        if (ok) return true;
      }
      return false;
    }

    function findStandard(c) {
      for (let i = 0; i < 27; i++) {
        if (c[i] < 2) continue;
        c[i] -= 2;
        const ok = decomposeMelds(c);
        c[i] += 2;
        if (ok) return true;
      }
      return false;
    }

    function isPungOnly(c) {
      for (let i = 0; i < 27; i++) {
        if (c[i] < 2) continue;
        const rest = c.slice();
        rest[i] -= 2;
        let ok = true;
        for (let j = 0; j < 27; j++) {
          if (rest[j] === 0) continue;
          if (rest[j] !== 3) { ok = false; break; }
        }
        if (ok) return true;
      }
      return false;
    }

    /**
     * Score a finished hand. `concealed` already contains the winning tile.
     * Returns null when the tiles are not a legal hand.
     */
    function evaluateHand(concealed, melds, que) {
      const total = concealed.length + melds.length * 3;
      if (total !== 14) return null;
      if (que != null && concealed.some((t) => suitOf(t) === que)) return null;

      const c = countTiles(concealed);
      const sevenPairs = melds.length === 0 && concealed.length === 14 && c.every((n) => n % 2 === 0);
      const dragonPairs = sevenPairs && c.some((n) => n === 4);
      if (!sevenPairs && !findStandard(c)) return null;

      const all = concealed.concat(melds.map((m) => m.tile));
      const suits = new Set(all.map(suitOf));
      const qingyise = suits.size === 1;
      const jingou = !sevenPairs && melds.length === 3 && concealed.length === 2;

      let fan;
      const names = [];
      if (sevenPairs) {
        fan = dragonPairs ? 8 : qingyise ? 6 : 4;
        names.push(dragonPairs ? 'dragonSeven' : 'sevenPairs');
        if (qingyise) names.push('qingyise');
      } else {
        fan = 1;
        names.push('ping');
        if (isPungOnly(c)) { fan += 1; names.push('pengpeng'); }
        if (qingyise) { fan += 3; names.push('qingyise'); }
        if (jingou) { fan = Math.max(fan, 2); names.push('jingou'); }
        const gen = melds.filter((m) => m.kind !== 'peng').length;
        if (gen) { fan += gen; names.push('gen'); }
      }
      return { fan, names, gen: names.includes('gen') ? fan : 0 };
    }

    function canHuWith(state, pid, tile) {
      const p = state.players[pid];
      if (p.hu) return false;
      if (p.que == null) return false;
      if (suitOf(tile) === p.que) return false;
      if (p.hand.length % 3 !== 1) return false;
      return !!evaluateHand(p.hand.concat([tile]), p.melds, p.que);
    }

    function selfOptionsFor(state, pid) {
      const p = state.players[pid];
      if (p.hu || p.que == null) return null;
      const opts = { hu: false, angang: [], bugang: [] };
      if (p.hand.length % 3 === 2) opts.hu = !!evaluateHand(p.hand, p.melds, p.que);
      const c = countTiles(p.hand);
      for (let i = 0; i < 27; i++) {
        if (c[i] === 4 && suitOf(i) !== p.que) opts.angang.push(i);
      }
      for (const m of p.melds) {
        if (m.kind === 'peng' && p.hand.includes(m.tile) && suitOf(m.tile) !== p.que) opts.bugang.push(m.tile);
      }
      if (!opts.hu && !opts.angang.length && !opts.bugang.length) return null;
      return opts;
    }

    /* ------------------------------------------------------------------ */
    /* Seats and personas                                                 */
    /* ------------------------------------------------------------------ */

    const SEATS = [
      { name: '你', nameKey: 'seat.you', human: true },
      { name: '李幺妹', nameKey: 'seat.li', persona: 'reckless' },
      { name: '王大爷', nameKey: 'seat.wang', persona: 'cautious' },
      { name: '张眼镜', nameKey: 'seat.zhang', persona: 'calculator' },
    ];

    // Matches the compass: seat 0 sits south (the human), then east/north/west.
    const WINDS = ['南', '东', '北', '西'];

    const PERSONA = {
      reckless: { peng: 0.88, gang: 0.92, safe: 0, pairLove: 1.5, risk: 0.45, tagKey: 'persona.reckless' },
      cautious: { peng: 0.3, gang: 0.45, safe: 0.9, pairLove: 1.0, risk: 1.8, tagKey: 'persona.cautious' },
      calculator: { peng: 0.62, gang: 0.72, safe: 0.45, pairLove: 1.15, risk: 1.05, tagKey: 'persona.calculator' },
    };

    /* ------------------------------------------------------------------ */
    /* Engine                                                             */
    /* ------------------------------------------------------------------ */

    function pushLog(state, entry) {
      state.log.push(entry);
      if (state.log.length > 80) state.log.splice(0, state.log.length - 80);
    }

    function createRound(opts) {
      const round = opts.round || 1;
      const dealer = opts.dealer == null ? round % 4 : opts.dealer;
      const scores = opts.scores || [0, 0, 0, 0];
      const rng = mulberry32(opts.seed == null ? (Date.now() >>> 0) : opts.seed);
      const wall = makeWall(rng);
      const players = SEATS.map((s, i) => ({
        seat: i,
        name: s.name,
        nameKey: s.nameKey,
        human: !!s.human,
        persona: s.persona || null,
        hand: [],
        melds: [],
        discards: [],
        que: null,
        hu: null,
        score: scores[i] || 0,
        say: null,
      }));
      for (let i = 0; i < 4; i++) {
        const count = i === dealer ? 14 : 13;
        for (let k = 0; k < count; k++) players[i].hand.push(wall.pop());
        sortHand(players[i].hand);
      }
      const state = {
        round,
        dealer,
        wall,
        players,
        startScores: scores.slice(),
        modelSeats: [],
        phase: 'dingque',
        mode: 'dingque',
        turn: dealer,
        drawn: null,
        lastDiscard: null,
        claim: null,
        selfOptions: null,
        gangFlower: false,
        gangSeat: null,
        gangPao: false,
        pendingGang: null,
        log: [],
        result: null,
      };
      pushLog(state, { kind: 'deal', round, dealer });
      return state;
    }

    function aiChooseQue(hand) {
      const counts = [0, 0, 0];
      for (const t of hand) counts[suitOf(t)]++;
      let best = 0;
      for (let i = 1; i < 3; i++) if (counts[i] < counts[best]) best = i;
      const tied = [0, 1, 2].filter((i) => counts[i] === counts[best]);
      return tied[Math.floor(Math.random() * tied.length)];
    }

    function commitQue(state, que) {
      state.players[0].que = que;
      for (let i = 1; i < 4; i++) state.players[i].que = aiChooseQue(state.players[i].hand);
      state.phase = 'play';
      state.mode = 'discard';
      state.turn = state.dealer;
      state.selfOptions = selfOptionsFor(state, state.dealer);
      pushLog(state, { kind: 'que', seat: 0, suit: que });
      return state;
    }

    function removeTiles(hand, tile, n) {
      let left = n;
      for (let i = hand.length - 1; i >= 0 && left > 0; i--) {
        if (hand[i] === tile) {
          hand.splice(i, 1);
          left--;
        }
      }
    }

    function takeDiscard(state, seat, tile) {
      const list = state.players[seat].discards;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i] === tile) {
          list.splice(i, 1);
          return;
        }
      }
    }

    function payGang(state, seat, tile, kind) {
      const amount = kind === 'angang' ? 2 : 1;
      const p = state.players[seat];
      for (const q of state.players) {
        if (q.seat === seat || q.hu) continue;
        q.score -= amount;
        p.score += amount;
      }
      pushLog(state, { kind: 'gang', seat, tile, gangKind: kind, amount });
    }

    function endRound(state, reasonKey) {
      if (state.phase === 'over') return;
      if (reasonKey === 'end.wallEmpty') {
        settleFlowerPigs(state);
        settleWaiting(state);
      }
      state.phase = 'over';
      state.mode = 'over';
      state.claim = null;
      state.selfOptions = null;
      pushLog(state, { kind: 'end', reason: reasonKey });
      state.result = {
        reason: reasonKey,
        rows: state.players.map((p) => ({
          seat: p.seat,
          score: p.score,
          delta: p.score - (state.startScores ? state.startScores[p.seat] : 0),
        })),
      };
    }

    /** 查花猪: at a drawn round, whoever still holds the missing suit pays the clean players. */
    function settleFlowerPigs(state) {
      const pigs = state.players.filter((p) => !p.hu && p.que != null
        && p.hand.some((t) => suitOf(t) === p.que));
      if (!pigs.length) return;
      const clean = state.players.filter((p) => !p.hu && !pigs.includes(p));
      if (!clean.length) return;
      const fee = 8;
      for (const pig of pigs) {
        for (const q of clean) {
          pig.score -= fee;
          q.score += fee;
        }
        pig.say = { kind: 'text', text: '花猪' };
      }
      pushLog(state, { kind: 'flowerPig', seats: pigs.map((p) => p.seat), fee });
    }

    /** 听牌: some discarding line leaves a hand one tile away from a win. */
    function isWaiting(p) {
      const base = p.hand.slice();
      const completes = (hand) => {
        if (hand.length % 3 !== 1) return false;
        for (let t = 0; t < 27; t++) {
          if (suitOf(t) === p.que) continue;
          if (evaluateHand(hand.concat([t]), p.melds, p.que)) return true;
        }
        return false;
      };
      if (completes(base)) return true;
      if (base.length % 3 !== 2) return false;
      for (const tile of Array.from(new Set(base))) {
        const hand = base.slice();
        hand.splice(hand.indexOf(tile), 1);
        if (completes(hand)) return true;
      }
      return false;
    }

    /** 查大叫: at a drawn round, players who are not waiting pay the ones who are. */
    function settleWaiting(state) {
      const alive = state.players.filter((p) => !p.hu);
      const waiting = alive.filter(isWaiting);
      const idle = alive.filter((p) => !waiting.includes(p));
      if (!waiting.length || !idle.length) return;
      const fee = 4;
      for (const n of idle) {
        for (const w of waiting) {
          n.score -= fee;
          w.score += fee;
        }
      }
      pushLog(state, { kind: 'chajiao', seats: idle.map((p) => p.seat), fee });
    }

    function buildClaimQueue(state, seat, tile) {
      const entries = [];
      for (let k = 1; k <= 3; k++) {
        const pid = (seat + k) % 4;
        const p = state.players[pid];
        if (p.hu) continue;
        if (p.que == null) continue;
        // 缺门未打完：不能碰、杠、胡
        if (p.hand.some((t) => suitOf(t) === p.que)) continue;
        const options = [];
        if (canHuWith(state, pid, tile)) options.push('hu');
        const same = p.hand.filter((t) => t === tile).length;
        if (same >= 3) options.push('gang');
        if (same >= 2) options.push('peng');
        if (!options.length) continue;
        const rank = options[0] === 'hu' ? 0 : options[0] === 'gang' ? 1 : 2;
        entries.push({ seat: pid, options, rank, order: k });
      }
      entries.sort((a, b) => a.rank - b.rank || a.order - b.order);
      return entries;
    }

    function drawFor(state, seat, afterGang) {
      const p = state.players[seat];
      if (!state.wall.length) {
        endRound(state, 'end.wallEmpty');
        return;
      }
      const tile = state.wall.pop();
      p.hand.push(tile);
      sortHand(p.hand);
      state.drawn = tile;
      state.gangFlower = !!afterGang;
      state.gangSeat = afterGang ? seat : null;
      state.selfOptions = selfOptionsFor(state, seat);
      state.mode = 'discard';
    }

    function nextTurn(state, from) {
      if (state.phase === 'over') return;
      state.gangPao = false;
      const alive = state.players.filter((p) => !p.hu).length;
      if (alive <= 1) {
        endRound(state, 'end.threeWon');
        return;
      }
      let seat = from;
      for (let i = 0; i < 4; i++) {
        seat = (seat + 1) % 4;
        if (!state.players[seat].hu) break;
      }
      state.turn = seat;
      state.mode = 'discard';
      state.selfOptions = null;
      drawFor(state, seat, false);
    }

    function doDiscard(state, seat, tile) {
      const p = state.players[seat];
      const idx = p.hand.indexOf(tile);
      if (idx < 0) return false;
      p.hand.splice(idx, 1);
      sortHand(p.hand);
      p.discards.push(tile);
      p.say = null;
      state.lastDiscard = { seat, tile };
      state.drawn = null;
      state.selfOptions = null;
      state.gangFlower = false;
      // 杠上炮: a discard right after a kong makes any win on it one fan bigger.
      state.gangPao = !!state.gangSeat && state.gangSeat === seat;
      state.gangSeat = null;
      pushLog(state, { kind: 'discard', seat, tile });
      try { playClack(); } catch (err) { /* sound is optional */ }
      const queue = buildClaimQueue(state, seat, tile);
      if (queue.length) {
        state.mode = 'claim';
        state.claim = {
          discarder: seat, tile, queue, index: 0, decided: {}, awaiting: null,
          huClaims: [], robbing: false,
        };
      } else {
        nextTurn(state, seat);
      }
      return true;
    }

    /** Score one winning hand and pay it; does not advance the turn. */
    function scoreHu(state, seat, opts) {
      const p = state.players[seat];
      if (p.hu) return false;
      const concealed = opts.selfDraw ? p.hand.slice() : p.hand.concat([opts.tile]);
      const ev = evaluateHand(concealed, p.melds, p.que);
      if (!ev) return false;
      let fan = ev.fan;
      const names = ev.names.slice();
      if (opts.selfDraw) { fan += 1; names.push('selfDraw'); }
      if (!opts.selfDraw && state.gangPao) { fan += 1; names.push('gangPao'); }
      if (opts.robbing) { fan += 1; names.push('qiangGang'); }
      if (state.gangFlower) { fan += 1; names.push('gangFlower'); }
      if (!state.wall.length) { fan += 1; names.push('haidi'); }
      fan = Math.min(fan, 8);
      const points = 1 << (fan - 1);

      const payers = state.players.filter((q) => q.seat !== seat && !q.hu);
      if (opts.selfDraw) {
        for (const q of payers) { q.score -= points; p.score += points; }
      } else if (opts.fromSeat != null) {
        const q = state.players[opts.fromSeat];
        q.score -= points;
        p.score += points;
      }
      sortHand(concealed);
      p.hand = concealed;
      p.hu = {
        fan, points, names, selfDraw: !!opts.selfDraw, fromSeat: opts.fromSeat,
        tile: opts.tile, robbing: !!opts.robbing,
      };
      p.say = { kind: 'hu' };
      pushLog(state, {
        kind: 'hu', seat, fan, points, names,
        selfDraw: !!opts.selfDraw, fromSeat: opts.fromSeat, robbing: !!opts.robbing, tile: opts.tile,
      });
      return true;
    }

    function applyHu(state, seat, opts) {
      if (!scoreHu(state, seat, opts)) return false;
      state.claim = null;
      state.selfOptions = null;
      state.pendingGang = null;
      if (state.players.filter((q) => !q.hu).length <= 1) {
        endRound(state, 'end.threeWon');
        return true;
      }
      nextTurn(state, opts.selfDraw ? seat : opts.fromSeat);
      return true;
    }

    /** 一炮多响: every claimant wins on the same discard, each paid by the discarder. */
    function applyMultiHu(state, seats, tile, fromSeat, robbing) {
      if (!robbing) takeDiscard(state, fromSeat, tile);
      let any = false;
      for (const seat of seats) {
        if (scoreHu(state, seat, { tile, fromSeat, robbing })) any = true;
      }
      state.claim = null;
      state.selfOptions = null;
      state.pendingGang = null;
      if (!any) {
        if (state.lastDiscard) nextTurn(state, state.lastDiscard.seat);
        return;
      }
      if (state.players.filter((q) => !q.hu).length <= 1) {
        endRound(state, 'end.threeWon');
        return;
      }
      nextTurn(state, fromSeat);
    }

    function resolveClaim(state, seat, kind) {
      const c = state.claim;
      if (!c) return;
      const tile = c.tile;
      const discarder = c.discarder;
      const p = state.players[seat];
      state.claim = null;
      state.awaiting = null;

      if (kind === 'hu') {
        takeDiscard(state, discarder, tile);
        applyHu(state, seat, { tile, fromSeat: discarder });
        return;
      }
      if (kind === 'peng') {
        takeDiscard(state, discarder, tile);
        removeTiles(p.hand, tile, 2);
        p.melds.push({ kind: 'peng', tile });
        p.say = { kind: 'peng', tile };
        pushLog(state, { kind: 'peng', seat, tile });
        state.turn = seat;
        state.mode = 'discard';
        state.selfOptions = null;
        state.drawn = null;
        return;
      }
      if (kind === 'gang') {
        takeDiscard(state, discarder, tile);
        removeTiles(p.hand, tile, 3);
        p.melds.push({ kind: 'minggang', tile });
        payGang(state, seat, tile, 'minggang');
        p.say = { kind: 'gang', tile };
        state.turn = seat;
        state.mode = 'discard';
        drawFor(state, seat, true);
      }
    }

    function doSelfGang(state, seat, tile) {
      const p = state.players[seat];
      const c = countTiles(p.hand);
      const isBugang = c[tile] !== 4
        && p.melds.some((m) => m.kind === 'peng' && m.tile === tile)
        && p.hand.includes(tile);
      if (isBugang) {
        // 抢杠胡: the tile about to complete the kong can be robbed.
        const queue = buildHuQueue(state, seat, tile);
        if (queue.length) {
          state.pendingGang = { seat, tile };
          state.mode = 'claim';
          state.claim = {
            discarder: seat, tile, queue, index: 0, decided: {}, awaiting: null,
            huClaims: [], robbing: true,
          };
          pushLog(state, { kind: 'robwait', seat, tile });
          return;
        }
      }
      applyGang(state, seat, tile);
    }

    /** The kong itself, also used when nobody robbed it. */
    function applyGang(state, seat, tile) {
      const p = state.players[seat];
      const c = countTiles(p.hand);
      if (c[tile] === 4) {
        removeTiles(p.hand, tile, 4);
        p.melds.push({ kind: 'angang', tile });
        payGang(state, seat, tile, 'angang');
      } else {
        removeTiles(p.hand, tile, 1);
        const meld = p.melds.find((m) => m.tile === tile && m.kind === 'peng');
        if (!meld) return;
        meld.kind = 'bugang';
        payGang(state, seat, tile, 'bugang');
      }
      p.say = { kind: 'gang', tile };
      drawFor(state, seat, true);
    }

    /** Only a win may claim a tile that is being added to a kong. */
    function buildHuQueue(state, seat, tile) {
      const entries = [];
      for (let k = 1; k <= 3; k++) {
        const pid = (seat + k) % 4;
        const p = state.players[pid];
        if (p.hu || p.que == null) continue;
        if (p.hand.some((t) => suitOf(t) === p.que)) continue;
        if (!canHuWith(state, pid, tile)) continue;
        entries.push({ seat: pid, options: ['hu'], rank: 0, order: k });
      }
      return entries;
    }

    /* ------------------------------------------------------------------ */
    /* Local AI                                                           */
    /* ------------------------------------------------------------------ */

    /** Every tile the table can see: my hand is passed in separately. */
    function seenCount(state, seat, tile) {
      let n = 0;
      for (const q of state.players) {
        if (q.seat === seat) continue;
        for (const t of q.discards) if (t === tile) n += 1;
        for (const m of q.melds) if (m.tile === tile) n += m.kind === 'peng' ? 3 : 4;
      }
      return n;
    }

    /** Tiles that complete this 13-tile hand, with the fan each would score. */
    function waitTiles(hand, melds, que) {
      const out = [];
      for (let t = 0; t < 27; t += 1) {
        if (que != null && suitOf(t) === que) continue;
        const res = evaluateHand(hand.concat([t]), melds, que);
        if (res) out.push({ tile: t, fan: res.fan });
      }
      return out;
    }

    /** Is this exact 13-tile hand already listening? */
    function isWaitingHand(hand, melds, que) {
      return waitTiles(hand, melds, que).length > 0;
    }

    /** How much fan the hand's shape is building towards (清一色 / 七对 / 金钩钓). */
    function shapeValue(hand, melds, que) {
      const all = hand.concat(melds.map((m) => m.tile));
      if (!all.length) return 0;
      let v = 0;
      const suits = new Set(all.map(suitOf));
      if (suits.size === 1) v += 6;
      const counts = countTiles(hand);
      const pairs = counts.filter((n) => n === 2).length;
      const trips = counts.filter((n) => n === 3).length;
      if (pairs + trips >= 5) v += 4;
      if (melds.length === 3) v += 3;
      return v;
    }

    /** How close an opponent looks to listening, from public information only. */
    function tenpaiLikelihood(q) {
      if (q.hu) return 0;
      let p = 0;
      if (q.melds.length >= 1) p += 0.22;
      if (q.melds.length >= 2) p += 0.22;
      if (q.discards.length >= 8) p += 0.18;
      if (q.discards.length >= 12) p += 0.12;
      // 先打幺九、后打中张，是典型的成型信号
      const early = q.discards.slice(0, 4);
      const late = q.discards.slice(-3);
      const earlyEdge = early.length >= 3 && early.every((t) => rankOf(t) <= 3 || rankOf(t) >= 7);
      const lateMiddle = late.some((t) => rankOf(t) >= 4 && rankOf(t) <= 6);
      if (earlyEdge && lateMiddle) p += 0.2;
      return Math.min(1, p);
    }

    /** 0 (safe) .. ~1.4 (likely to deal in), from 现物 / 筋 / 牌河走向 / 对手成型度. */
    function dangerOf(state, seat, tile) {
      const suit = suitOf(tile);
      const rank = rankOf(tile);
      let risk = 0;
      for (const q of state.players) {
        if (q.seat === seat || q.hu) continue;
        let d = 0.3;
        if (q.discards.includes(tile)) {
          d = 0;
        } else {
          const suji = q.discards.some((t) => suitOf(t) === suit && Math.abs(rankOf(t) - rank) === 3);
          if (suji) d *= 0.45;
          if (tenpaiLikelihood(q) >= 0.6) d *= rank >= 4 && rank <= 6 ? 2.2 : 1.3;
          // 牌河走向：对手在这一门打得越多，越不像在收这一门
          const suitDiscards = q.discards.filter((t) => suitOf(t) === suit).length;
          if (suitDiscards >= 3) d *= 0.65;
        }
        if (d > risk) risk = d;
      }
      return Math.min(1.4, risk);
    }

    function keepScore(state, p, tile) {
      const persona = PERSONA[p.persona] || PERSONA.calculator;
      let v = 0;
      let same = 0;
      for (const t of p.hand) if (t === tile) same++;
      v += (same - 1) * (3.2 * persona.pairLove);

      const suit = suitOf(tile);
      const rank = rankOf(tile);
      for (const t of p.hand) {
        if (t === tile || suitOf(t) !== suit) continue;
        const d = Math.abs(rankOf(t) - rank);
        if (d === 1) v += 2.0;
        else if (d === 2) v += 0.9;
      }
      if (rank === 1 || rank === 9) v -= 0.6;
      if (persona.safe) {
        let seen = 0;
        for (const q of state.players) {
          if (q.seat === p.seat) continue;
          for (const t of q.discards) if (t === tile) seen++;
        }
        v -= persona.safe * seen * 0.9;
      }
      return v;
    }

    /** Cheap greedy block count; a 13-tile hand can only be listening at 4+. */
    function blockCount(hand) {
      const c = countTiles(hand);
      let blocks = 0;
      for (let i = 0; i < 27; i += 1) {
        while (c[i] >= 3) { blocks += 1; c[i] -= 3; }
      }
      for (let s = 0; s < 3; s += 1) {
        for (let r = 0; r < 7; r += 1) {
          const a = s * 9 + r;
          while (c[a] && c[a + 1] && c[a + 2]) {
            blocks += 1;
            c[a] -= 1;
            c[a + 1] -= 1;
            c[a + 2] -= 1;
          }
        }
      }
      for (let i = 0; i < 27; i += 1) {
        while (c[i] >= 2) { blocks += 1; c[i] -= 2; }
      }
      return blocks;
    }

    function aiDiscardTile(state, p) {
      const persona = PERSONA[p.persona] || PERSONA.calculator;
      const queTiles = p.que == null ? [] : p.hand.filter((t) => suitOf(t) === p.que);
      const pool = queTiles.length ? queTiles : p.hand;
      let best = pool[0];
      let bestScore = Infinity;
      for (const tile of pool) {
        const rest = p.hand.slice();
        rest.splice(rest.indexOf(tile), 1);
        // 留牌价值越低越该打；形状（清一色/七对/金钩钓）越强越该保
        let score = keepScore(state, p, tile) - shapeValue(rest, p.melds, p.que) * 0.6;
        // 安全张：现物/筋/牌河走向/对手成型度
        score += dangerOf(state, p.seat, tile) * (1.1 + persona.risk);
        // 听牌判断只对「打掉之后的 13 张」有意义；4 块以下不可能听，先跳过
        if (!queTiles.length && blockCount(rest) >= 4) {
          const waits = waitTiles(rest, p.melds, p.que);
          if (waits.length) {
            let remain = 0;
            let fan = 0;
            for (const w of waits) {
              remain += Math.max(0, 4 - seenCount(state, p.seat, w.tile));
              fan += w.fan;
            }
            // 保住听牌远比留搭子值钱：剩余张数越多、番数越高越优先
            score -= 60 + remain * 2.5 + (fan / waits.length) * 2;
          }
        }
        score += Math.random() * 0.35;
        if (score < bestScore) { bestScore = score; best = tile; }
      }
      return best;
    }

    function aiClaim(state, entry) {
      const p = state.players[entry.seat];
      const persona = PERSONA[p.persona] || PERSONA.calculator;
      if (entry.options.includes('hu')) return 'hu';
      // 七对在望时别碰/杠，一碰就没了
      const counts = countTiles(p.hand);
      const pairs = counts.filter((n) => n === 2).length;
      const sevenPairsShape = p.melds.length === 0 && pairs >= 5;
      if (entry.options.includes('gang') && !sevenPairsShape && Math.random() < persona.gang) return 'gang';
      if (entry.options.includes('peng')) {
        if (sevenPairsShape) return 'pass';
        // 稳当型：牌还多的时候不急着碰
        if (persona === PERSONA.cautious && p.hand.length > 8) return 'pass';
        // 清一色在望时更积极
        const claimTile = state.claim && state.claim.tile;
        const suits = new Set(p.hand.concat(claimTile == null ? [] : [claimTile]).map(suitOf));
        const oneSuit = suits.size === 1 ? 0.25 : 0;
        if (Math.random() < Math.min(0.98, persona.peng + oneSuit)) return 'peng';
      }
      return 'pass';
    }

    function aiSelf(state, p) {
      const o = state.selfOptions;
      if (!o) return null;
      const persona = PERSONA[p.persona] || PERSONA.calculator;
      if (o.hu) return { kind: 'hu' };
      if (o.bugang.length && Math.random() < persona.gang) return { kind: 'gang', tile: o.bugang[0] };
      if (o.angang.length && Math.random() < persona.gang) return { kind: 'gang', tile: o.angang[0] };
      return null;
    }

    /**
     * Perform at most one AI action. Returns true when the table advanced.
     * The human seat never acts here; the UI drives it.
     *
     * `consumeOnly` performs the bookkeeping that has no thinking in it — the
     * already-decided claim entries and the queue's resolution — but never lets
     * an AI seat make a fresh decision, so a paced seat cannot jump the queue.
     */
    function advanceAI(state, opts) {
      if (!state || state.phase === 'over') return false;
      const consumeOnly = !!(opts && opts.consumeOnly);

      if (state.mode === 'claim') {
        const c = state.claim;
        if (!c) return false;
        if (!c.huClaims) c.huClaims = [];
        while (c.index < c.queue.length) {
          const entry = c.queue[c.index];
          const decided = c.decided[entry.seat];
          if (decided === undefined) {
            if (state.players[entry.seat].human || isModelSeat(state, entry.seat)) {
              c.awaiting = entry.seat;
              return false;
            }
            if (consumeOnly) {
              c.awaiting = entry.seat;
              return false;
            }
            c.decided[entry.seat] = aiClaim(state, entry);
            return true;
          }
          if (decided === 'hu') {
            if (!c.huClaims.includes(entry.seat)) c.huClaims.push(entry.seat);
            c.index++;
            c.awaiting = null;
            continue;
          }
          if (decided === 'gang' || decided === 'peng') {
            // Once somebody wins, a lower-priority claim on the same tile is void.
            if (c.huClaims.length) {
              c.index++;
              c.awaiting = null;
              continue;
            }
            resolveClaim(state, entry.seat, decided);
            return true;
          }
          c.index++;
          c.awaiting = null;
        }
        const hus = (c.huClaims || []).slice();
        const discarder = c.discarder;
        const tile = c.tile;
        const robbing = !!c.robbing;
        const gang = state.pendingGang;
        state.claim = null;
        c.awaiting = null;
        if (hus.length) {
          state.pendingGang = null;
          applyMultiHu(state, hus, tile, discarder, robbing);
          return true;
        }
        if (gang) {
          state.pendingGang = null;
          applyGang(state, gang.seat, gang.tile);
          return true;
        }
        if (state.lastDiscard) nextTurn(state, state.lastDiscard.seat);
        return true;
      }

      if (state.mode === 'discard') {
        const p = state.players[state.turn];
        if (!p || p.human) return false;
        if (isModelSeat(state, p.seat)) return false;
        if (consumeOnly) return false;
        if (state.selfOptions) {
          const act = aiSelf(state, p);
          if (act && act.kind === 'hu') {
            applyHu(state, p.seat, { selfDraw: true, tile: state.drawn });
            return true;
          }
          if (act && act.kind === 'gang') {
            doSelfGang(state, p.seat, act.tile);
            return true;
          }
        }
        const tile = aiDiscardTile(state, p);
        if (tile == null) return false;
        doDiscard(state, p.seat, tile);
        return true;
      }
      return false;
    }

    function humanDiscard(state, tile) {
      if (!state || state.phase === 'over') return false;
      if (state.mode !== 'discard' || state.turn !== 0) return false;
      if (state.players[0].hu) return false;
      if (!state.players[0].hand.includes(tile)) return false;
      return doDiscard(state, 0, tile);
    }

    function humanClaim(state, kind) {
      if (!state || state.mode !== 'claim' || !state.claim) return false;
      if (state.claim.awaiting !== 0) return false;
      const c = state.claim;
      // Record only: the queue consumes it, so a win can still share the tile.
      c.decided[0] = kind;
      c.awaiting = null;
      return true;
    }

    function humanSelf(state, kind, tile) {
      if (!state || state.mode !== 'discard' || state.turn !== 0) return false;
      if (kind === 'hu') return applyHu(state, 0, { selfDraw: true, tile: state.drawn });
      if (kind === 'gang') { doSelfGang(state, 0, tile); return true; }
      return false;
    }

    /* ------------------------------------------------------------------ */
    /* Copy                                                               */
    /* ------------------------------------------------------------------ */

    const STRINGS = {
      zh: {
        'trigger': '麻将',
        'triggerTitle': '四川麻将 · 和 3 个 AI 打一局',
        'title': '四川麻将',
        'subtitle': '血战到底 · 第 {n} 局',
        'close': '关闭牌桌',
        'start': '开局',
        'resume': '继续这局',
        'startHint': '108 张万、条、筒，无字牌。先定缺，缺门牌没打完不能碰、杠、胡。',
        'newRound': '再来一局',
        'reset': '从头记分',
        'resetConfirm': '确认清空',
        'dingque': '定缺',
        'dingqueHint': '选一门打出，之后缺门牌打完前不能碰杠胡。',
        'suitCount': '{n} 张',
        'suggested': '建议',
        'wall': '牌墙',
        'lastDiscard': '刚刚打出',
        'queBlocks': '缺门牌还剩 {n} 张，打完才能碰杠胡',
        'claimHu': '胡',
        'claimPeng': '碰',
        'claimGang': '杠',
        'claimPass': '过',
        'hand': '手牌',
        'melds': '碰杠',
        'river': '牌河',
        'name': '玩家',
        'roundDelta': '本局',
        'total': '总分',
        'queBadge': '缺{suit}',
        'queLeft': '缺{suit} 剩 {n} 张',
        'queCleared': '缺{suit} 已清',
        'huBadge': '胡 {n} 番',
        'outBadge': '已胡',
        'score': '分',
        'roundOver': '本局结束',
        'nextDealer': '下一局 {name} 坐庄',
        'settings.open': '对手难度',
        'settings.title': '对手难度',
        'settings.hint': '每个座位单独设置。本地是不耗 token 的脚本 AI；off / low / high / max 是模型推理档位，等待上限依次 10 / 15 / 24 / 34 秒，超时按缺门兜底。',
        'settings.done': '完成',
        'settings.sound': '落桌音效',
        'settings.soundHint': '牌打出去时响一下，合成音，不含音频文件',
        'settings.mode': '对局模式',
        'mode.fast': '快速',
        'mode.full': '火力全开',
        'mode.fastHint': '按档位限时限量，超时按缺门兜底',
        'mode.fullHint': '不设 token 上限，每人最多想 60 秒，超时打最右一张',
        'sound.on': '开',
        'sound.off': '关',
        'settings.localHint': '本地脚本，不耗 token',
        'settings.modelHint': '模型出牌，最多等 {n} 秒',
        'level.local': '本地',
        'level.off': 'off',
        'level.low': 'low',
        'level.high': 'high',
        'level.max': 'max',
        'log': '牌局',
        'logTitle': '出牌记录',
        'you': '你',
        'aiCount': '3 个 AI 对手',
        'noQue': '未定缺',
        'end.wallEmpty': '牌墙摸完，流局',
        'end.threeWon': '三家和了，本局结束',
        'fan.ping': '平胡',
        'fan.pengpeng': '碰碰胡',
        'fan.qingyise': '清一色',
        'fan.sevenPairs': '七对',
        'fan.dragonSeven': '龙七对',
        'fan.jingou': '金钩钓',
        'fan.gen': '根',
        'fan.selfDraw': '自摸',
        'fan.qiangGang': '抢杠胡',
        'fan.gangPao': '杠上炮',
        'fan.gangFlower': '杠上花',
        'fan.haidi': '海底捞月',
        'persona.reckless': '辣手',
        'persona.cautious': '稳当',
        'persona.calculator': '算牌',
        'seat.you': '你',
        'seat.li': '李幺妹',
        'seat.wang': '王大爷',
        'seat.zhang': '张眼镜',
        'say.discard': '打{tile}',
        'say.think': '思考中…',
        'say.peng': '碰！{tile}',
        'say.gang': '杠一手',
        'say.hu': '胡了！',
        'llm.badge': '模型',
        'llm.timeout': '{name} 等满 {n} 秒，系统代打',
        'llm.noMove': '{name} 的回复不合规，系统代打',
        'llm.truncated': '{name} 想太久没写完，系统代打',
        'llm.skipped': '{name} 没跟上，过',
        'llm.fail': '{name} 的模型没接上，换本地算',
        'log.modelOff': '模型座位关闭，改用本地 AI',
        'log.unstick': '牌桌停住了，已自动恢复',
        'log.deal': '第 {n} 局开始，{name} 坐庄',
        'log.que': '{name} 定缺{suit}',
        'log.discard': '{name} 打出 {tile}',
        'log.peng': '{name} 碰 {tile}',
        'log.gang': '{name} {kind} {tile}，每家 {n} 分',
        'log.hu': '{name} 胡了！{fans}，{fan} 番 · {pts} 分',
        'log.huSelf': '（自摸）',
        'log.huFrom': '（{name} 点炮）',
        'log.huRob': '（抢 {name} 的杠）',
        'log.robwait': '{name} 补杠 {tile}，等大家抢',
        'log.flowerPig': '{names} 是花猪，各赔 {fee} 分',
        'log.chajiao': '{names} 没听牌，各赔 {fee} 分',
        'gang.minggang': '明杠',
        'gang.angang': '暗杠',
        'gang.bugang': '补杠',
      },
      en: {
        'trigger': 'Mahjong',
        'triggerTitle': 'Sichuan mahjong · play a round against 3 AI seats',
        'title': 'Sichuan Mahjong',
        'subtitle': 'Blood battle · round {n}',
        'close': 'Close the table',
        'start': 'Deal',
        'resume': 'Resume this round',
        'startHint': '108 tiles of characters, bamboo and dots, no honors. Pick a missing suit first: until its tiles are gone you cannot peng, gang or hu.',
        'newRound': 'Next round',
        'reset': 'Reset scores',
        'resetConfirm': 'Clear?',
        'dingque': 'Missing suit',
        'dingqueHint': 'Choose the suit you will not keep. Until its tiles leave your hand you cannot peng, gang or hu.',
        'suitCount': '{n} tiles',
        'suggested': 'shortest',
        'wall': 'Wall',
        'lastDiscard': 'last discard',
        'queBlocks': '{n} tile(s) of your missing suit left: clear them before you claim',
        'claimHu': 'Hu',
        'claimPeng': 'Peng',
        'claimGang': 'Gang',
        'claimPass': 'Pass',
        'hand': 'Hand',
        'melds': 'Melds',
        'river': 'River',
        'name': 'Seat',
        'roundDelta': 'Round',
        'total': 'Total',
        'queBadge': 'no {suit}',
        'queLeft': 'no {suit} · {n} left',
        'queCleared': 'no {suit} · clear',
        'huBadge': 'hu {n} fan',
        'outBadge': 'won',
        'score': 'pts',
        'roundOver': 'Round over',
        'nextDealer': '{name} deals next',
        'settings.open': 'Opponent level',
        'settings.title': 'Opponent level',
        'settings.hint': 'Set each seat on its own. Local is the scripted AI and costs no tokens; off / low / high / max are model reasoning tiers with a 10 / 15 / 24 / 34 s wait before the missing-suit fallback.',
        'settings.done': 'Done',
        'settings.sound': 'Tile sound',
        'settings.soundHint': 'A short click when a tile hits the felt (synthesized)',
        'settings.mode': 'Match mode',
        'mode.fast': 'Quick',
        'mode.full': 'Full power',
        'mode.fastHint': 'Per-tier time and token caps, missing suit first',
        'mode.fullHint': 'No token cap; each seat gets 60 s, then the right-most tile',
        'sound.on': 'on',
        'sound.off': 'off',
        'settings.localHint': 'Scripted, no tokens',
        'settings.modelHint': 'Model, waits up to {n}s',
        'level.local': 'local',
        'level.off': 'off',
        'level.low': 'low',
        'level.high': 'high',
        'level.max': 'max',
        'log': 'Table',
        'logTitle': 'Discard log',
        'you': 'You',
        'aiCount': '3 AI seats',
        'noQue': 'no suit picked',
        'end.wallEmpty': 'The wall ran out: drawn round',
        'end.threeWon': 'Three seats won: round over',
        'fan.ping': 'plain',
        'fan.pengpeng': 'all pungs',
        'fan.qingyise': 'one suit',
        'fan.sevenPairs': 'seven pairs',
        'fan.dragonSeven': 'dragon seven pairs',
        'fan.jingou': 'single wait',
        'fan.gen': 'roots',
        'fan.selfDraw': 'self draw',
        'fan.qiangGang': 'robbed the kong',
        'fan.gangPao': 'kong then dealt in',
        'fan.gangFlower': 'flower on kong',
        'fan.haidi': 'last tile',
        'persona.reckless': 'hot hand',
        'persona.cautious': 'steady',
        'persona.calculator': 'counting',
        'seat.you': 'You',
        'seat.li': 'Li Yaomei',
        'seat.wang': 'Uncle Wang',
        'seat.zhang': 'Glasses Zhang',
        'say.discard': 'plays {tile}',
        'say.think': 'thinking…',
        'say.peng': 'peng! {tile}',
        'say.gang': 'kong',
        'say.hu': 'hu!',
        'llm.badge': 'model',
        'llm.timeout': '{name} ran out of {n} s; the system discarded',
        'llm.noMove': '{name} answered off-script; the system discarded',
        'llm.truncated': '{name} ran out of tokens; the system discarded',
        'llm.skipped': '{name} did not follow, passed',
        'llm.fail': '{name} lost the model call; local AI stepped in',
        'log.modelOff': 'Model seat off: local AI only',
        'log.unstick': 'The table stalled; recovered automatically',
        'log.deal': 'Round {n} begins, {name} deals',
        'log.que': '{name} drops {suit}',
        'log.discard': '{name} discards {tile}',
        'log.peng': '{name} pongs {tile}',
        'log.gang': '{name} kongs {tile}, {n} from each',
        'log.hu': '{name} wins! {fans}, {fan} fan · {pts} pts',
        'log.huSelf': '(self draw)',
        'log.huFrom': '({name} dealt in)',
        'log.huRob': '(robbed {name} kong)',
        'log.robwait': '{name} adds to a kong with {tile}; anyone may rob',
        'log.flowerPig': '{names} held the missing suit: {fee} each',
        'log.chajiao': '{names} were not waiting: {fee} each',
        'gang.minggang': 'open kong',
        'gang.angang': 'hidden kong',
        'gang.bugang': 'added kong',
      },
    };

    function translate(lang, key, params) {
      const dict = STRINGS[lang] || STRINGS.zh;
      let text = dict[key];
      if (text == null) text = STRINGS.zh[key];
      if (text == null) text = key;
      if (params) {
        for (const name of Object.keys(params)) {
          text = text.split('{' + name + '}').join(String(params[name]));
        }
      }
      return text;
    }

    /* ------------------------------------------------------------------ */
    /* Store                                                              */
    /* ------------------------------------------------------------------ */

    const PANEL_W = 1180;
    const PANEL_H = 760;

    const store = {
      open: false,
      state: null,
      round: 1,
      scores: [0, 0, 0, 0],
      pos: null,
      rev: 0,
      timer: null,
      watchTimer: null,
      clock: null,
      model: null,
      modelStartedAt: 0,
      modelFails: 0,
      modelOff: false,
      settingsOpen: false,
      modelOk: {},
      soundOn: true,
      // 'fast' keeps the per-tier time/token caps; 'full' removes the token cap
      // and only stops at 60 s, then the right-most tile goes out.
      matchMode: 'fast',
      seatLevels: { 1: 'off', 2: 'off', 3: 'off' },
      usage: { input: 0, output: 0, calls: 0 },
      roundAnon: {},
      // One id per page load: threads are keyed by session + round + seat.
      session: Math.random().toString(36).slice(2, 10),      // Set by setOpen(): every open lands on the start screen.
      upfront: false,
      listeners: new Set(),
    };

    /* ------------------------------------------------------------------ */
    /* Sound                                                              */
    /* ------------------------------------------------------------------ */

    let audioCtx = null;
    let noiseBuf = null;

    /** Created on the first pointer gesture so browsers allow playback. */
    function ensureAudio() {
      if (typeof window === 'undefined') return null;
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      if (!audioCtx) {
        try { audioCtx = new Ctor(); } catch (err) { return null; }
      }
      if (audioCtx.state === 'suspended') {
        try { audioCtx.resume(); } catch (err) { /* stays suspended */ }
      }
      return audioCtx;
    }

    /** A tile landing on felt: filtered noise crack plus a wooden body thump. */
    function playClack() {
      if (!store.soundOn) return;
      const ac = ensureAudio();
      if (!ac) return;
      try {
        const now = ac.currentTime + 0.004;
        if (!noiseBuf) {
          const len = Math.floor(ac.sampleRate * 0.11);
          noiseBuf = ac.createBuffer(1, len, ac.sampleRate);
          const data = noiseBuf.getChannelData(0);
          for (let i = 0; i < len; i += 1) {
            const t = i / len;
            data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3);
          }
        }
        const src = ac.createBufferSource();
        src.buffer = noiseBuf;
        const band = ac.createBiquadFilter();
        band.type = 'bandpass';
        band.frequency.value = 1900 + Math.random() * 900;
        band.Q.value = 1.1;
        const gain = ac.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.45, now + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0006, now + 0.1);
        src.connect(band);
        band.connect(gain);
        gain.connect(ac.destination);
        src.start(now);
        src.stop(now + 0.12);

        const osc = ac.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(280 + Math.random() * 70, now);
        osc.frequency.exponentialRampToValueAtTime(120, now + 0.07);
        const body = ac.createGain();
        body.gain.setValueAtTime(0.0001, now);
        body.gain.exponentialRampToValueAtTime(0.28, now + 0.004);
        body.gain.exponentialRampToValueAtTime(0.0005, now + 0.09);
        osc.connect(body);
        body.connect(ac.destination);
        osc.start(now);
        osc.stop(now + 0.1);
      } catch (err) { /* sound is a nicety, never fatal */ }
    }

    /** Per-seat opponent strength: local script, or a model at one reasoning tier. */
    const LEVELS = ['local', 'off', 'low', 'high', 'max'];
    const LEVEL_TIMEOUT_MS = { off: 10000, low: 15000, high: 24000, max: 34000 };
    // 火力全开: one cap for every tier.
    const FULL_TIMEOUT_MS = 60000;
    // 碰/杠/胡/过 is a yes-no call: ten seconds, then it counts as 过.
    const CLAIM_TIMEOUT_MS = 10000;

    const levelOf = (seat) => store.seatLevels[seat] || 'local';
    const timeoutFor = (level, claiming) => {
      if (claiming) return CLAIM_TIMEOUT_MS;
      return store.matchMode === 'full' ? FULL_TIMEOUT_MS : (LEVEL_TIMEOUT_MS[level] || 10000);
    };

    function syncModelSeats(s) {
      if (!s) return;
      s.modelSeats = [1, 2, 3].filter((seat) => levelOf(seat) !== 'local');
    }

    function applyLevel(s, seat, level) {
      store.seatLevels[seat] = level;
      // max only exists in 火力全开: picking it switches the mode.
      if (level === 'max') store.matchMode = 'full';
      syncModelSeats(s);
      if (store.model && store.model.seat === seat && level === 'local') cancelModel();
      store.modelFails = 0;
      store.modelOff = false;
      emit();
      schedule();
    }

    function viewport() {
      if (typeof window === 'undefined') return { w: 1440, h: 900 };
      return { w: window.innerWidth || 1440, h: window.innerHeight || 900 };
    }

    function panelSize() {
      const vp = viewport();
      return { w: Math.min(PANEL_W, vp.w * 0.96), h: Math.min(PANEL_H, vp.h * 0.92) };
    }

    /** Keep a slice of the panel on screen so it can never be dragged away. */
    function clampPos(x, y) {
      const vp = viewport();
      const size = panelSize();
      return {
        x: Math.round(Math.min(Math.max(x, 160 - size.w), vp.w - 160)),
        y: Math.round(Math.min(Math.max(y, 0), vp.h - 72)),
      };
    }

    function ensurePos() {
      if (store.pos) return store.pos;
      const vp = viewport();
      const size = panelSize();
      store.pos = {
        x: Math.round(Math.max(8, (vp.w - size.w) / 2)),
        y: Math.round(Math.max(8, (vp.h - size.h) / 2)),
      };
      return store.pos;
    }

    /**
     * Local seats think at a human pace rather than firing within milliseconds.
     * The pause is drawn from a normal distribution (mean 3 s) and clamped, so
     * three AI seats neither race nor drag: about 95% land in 1.2–4.8 s.
     */
    const LOCAL_PACE = { mean: 3000, sd: 900, min: 1200, max: 6500 };

    /** One standard normal sample (Box–Muller), scaled to `mean`/`sd`. */
    function normalMs(mean, sd) {
      const u = 1 - Math.random();   // (0, 1], so log() stays finite
      const v = Math.random();
      return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    }

    /** Randomised "thinking" pause, so three AI seats do not tick like a metronome. */
    function aiDelay() {
      const ms = Math.round(normalMs(LOCAL_PACE.mean, LOCAL_PACE.sd));
      return Math.min(LOCAL_PACE.max, Math.max(LOCAL_PACE.min, ms));
    }

    /** Test hook only: the headless suite runs the clock at a few milliseconds. */
    function setLocalPace(next) {
      Object.assign(LOCAL_PACE, next || {});
      return Object.assign({}, LOCAL_PACE);
    }

    let panelNode = null;

    function startDrag(ev) {
      if (!ev || ev.button !== 0) return;
      if (ev.target && ev.target.closest && ev.target.closest('button')) return;
      if (typeof window === 'undefined') return;
      if (ev.preventDefault) ev.preventDefault();
      const pos = ensurePos();
      const sx = ev.clientX;
      const sy = ev.clientY;
      const ox = pos.x;
      const oy = pos.y;
      const move = (e) => {
        store.pos = clampPos(ox + e.clientX - sx, oy + e.clientY - sy);
        // Move the frame directly so a 150-node table is not re-rendered per pointer event.
        if (panelNode) {
          panelNode.style.left = store.pos.x + 'px';
          panelNode.style.top = store.pos.y + 'px';
        }
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        emit();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    }

    function emit() {
      store.rev++;
      for (const fn of Array.from(store.listeners)) fn(store.rev);
    }

    /** A 500 ms tick while a seat thinks, so the compass can count down. */
    function startClock() {
      if (store.clock) return;
      if (typeof setInterval !== 'function') return;
      store.clock = setInterval(() => {
        if (store.model) emit();
        else stopClock();
      }, 500);
    }

    function stopClock() {
      if (!store.clock) return;
      clearInterval(store.clock);
      store.clock = null;
    }

    function thinkingSeconds() {
      if (!store.model || !store.modelStartedAt) return null;
      const budget = store.model.timeout || MODEL_TIMEOUT_MS;
      const left = budget - (Date.now() - store.modelStartedAt);
      return Math.max(0, Math.ceil(left / 1000));
    }

    /** Opening resumes the table; closing freezes it so an AI never plays unseen. */
    function setOpen(open) {
      store.open = open;
      // Every open lands on the start screen, keeping the round behind it.
      if (open) store.upfront = true;
      if (!open) {
        if (store.timer) {
          clearTimeout(store.timer);
          store.timer = null;
        }
        cancelWatchdog();
        cancelModel();
      }
      emit();
      if (open) schedule();
    }

    function cancelModel() {
      const pending = store.model;
      stopClock();
      store.modelStartedAt = 0;
      if (!pending) return;
      pending.cancelled = true;
      store.model = null;
      try {
        if (pending.controller) pending.controller.abort();
      } catch (err) { /* already settled */ }
    }

    function bootRound(round) {
      cancelModel();
      cancelWatchdog();
      if (store.timer) {
        clearTimeout(store.timer);
        store.timer = null;
      }
      store.state = createRound({
        round,
        dealer: round % 4,
        scores: store.scores,
      });
      syncModelSeats(store.state);
      store.roundAnon = {};
      emit();
      schedule();
      // A new round only pings the seats; their role and skill were set at init.
      try {
        if (typeof fetch === 'function' && store.seatLevels && Object.values(store.seatLevels).some((lv) => lv !== 'local')) {
          fetch('/dsh-sichuan-mahjong/round', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              round: store.round,
              ques: (store.state.players || []).map((p) => (p.que == null ? null : SUIT_CN[p.que])),
              names: (store.state.players || []).map((p, i) => (i === 0 ? 'human player' : p.name)),
            }),
          }).catch(() => {});
        }
      } catch (err) { /* the notice is optional */ }
    }

    function startRound() {
      const prev = store.state;
      if (prev && prev.phase === 'over' && prev.result) {
        store.scores = prev.result.rows.map((r) => r.score);
      }
      bootRound(store.round);
    }

    function beginMatch() {
      store.round = 1;
      store.scores = [0, 0, 0, 0];
      store.state = null;
      startRound();
    }

    function nextRound() {
      if (store.state && store.state.phase === 'over' && store.state.result) {
        store.scores = store.state.result.rows.map((r) => r.score);
      }
      store.round += 1;
      bootRound(store.round);
    }

    function resetMatch() {
      store.round = 0;
      store.scores = [0, 0, 0, 0];
      store.state = null;
      nextRound();
    }

    function schedule() {
      if (store.timer) return;
      if (!store.open) return;
      const s = store.state;
      if (!s || s.phase === 'over') {
        cancelWatchdog();
        return;
      }
      if (pendingModel(s)) {
        askModel(s);
        return;
      }
      if (!pendingAI(s)) {
        armWatchdog();
        return;
      }
      store.timer = setTimeout(tick, aiDelay());
    }

    /**
     * Safety net: if nobody is driving an AI or model seat, force it to act.
     * A seat the player owns is never touched.
     */
    const WATCHDOG_MS = 5000;

    function armWatchdog() {
      if (store.watchTimer) return;
      store.watchTimer = setTimeout(runWatchdog, WATCHDOG_MS);
    }

    function cancelWatchdog() {
      if (!store.watchTimer) return;
      clearTimeout(store.watchTimer);
      store.watchTimer = null;
    }

    function runWatchdog() {
      store.watchTimer = null;
      const s = store.state;
      if (!s || s.phase === 'over' || !store.open) return;
      if (store.timer || store.model) return;
      if (pendingModel(s) || pendingAI(s)) return;

      let recovered = false;
      if (s.mode === 'claim' && s.claim) {
        const c = s.claim;
        const current = c.awaiting != null ? c.awaiting : (c.queue[c.index] || {}).seat;
        if (current === 0) return; // the player owns this decision
        if (c.awaiting != null) {
          c.decided[c.awaiting] = 'pass';
          c.awaiting = null;
        } else if (c.index < c.queue.length) {
          c.decided[c.queue[c.index].seat] = 'pass';
        }
        advanceAI(s);
        recovered = true;
      } else if (s.mode === 'discard' && !s.players[s.turn].human) {
        const p = s.players[s.turn];
        const tile = p.hand[p.hand.length - 1];
        if (tile != null) recovered = doDiscard(s, s.turn, tile);
      }
      if (recovered) {
        pushLog(s, { kind: 'unstick' });
        emit();
        schedule();
      }
    }

    /** Whether the model seat is the one the table is waiting on. */
    function pendingModel(s) {
      if (store.model) return false;
      if (s.modelSeats == null || !s.modelSeats.length) return false;
      const actor = modelActor(s);
      return actor != null;
    }

    function modelActor(s) {
      if (!s) return null;
      if (s.mode === 'claim') {
        const c = s.claim;
        if (!c || c.awaiting == null) return null;
        return isModelSeat(s, c.awaiting) ? c.awaiting : null;
      }
      if (s.mode === 'discard' && isModelSeat(s, s.turn) && !s.players[s.turn].hu) return s.turn;
      return null;
    }

    function pendingAI(s) {
      if (s.mode === 'claim') {
        const c = s.claim;
        if (!c || c.awaiting != null || c.index >= c.queue.length) return false;
        const entry = c.queue[c.index];
        // A decided entry still needs one tick to be consumed and resolved.
        if (c.decided[entry.seat] !== undefined) return true;
        return !isModelSeat(s, entry.seat);
      }
      if (s.mode === 'discard') return !s.players[s.turn].human && !isModelSeat(s, s.turn);
      return false;
    }

    function tick() {
      store.timer = null;
      const s = store.state;
      if (!s) return;
      advanceAI(s);
      emit();
      schedule();
    }

    function act(fn) {
      const s = store.state;
      if (!s) return;
      const changed = fn(s);
      if (!changed) return;
      // Only claim bookkeeping runs here (decided entries, queue resolution).
      // Every local decision, including the answer to the player's own move,
      // waits for the scheduled think pause.
      advanceAI(s, { consumeOnly: true });
      emit();
      schedule();
    }

    /* ------------------------------------------------------------------ */
    /* The model seat                                                     */
    /* ------------------------------------------------------------------ */

    const MODEL_SEAT = 3;
    const MODEL_TIMEOUT_MS = 10000;
    const MIN_THINK_MS = 2000;
    const MAX_THINK_MS = 3000;
    // Model seats talk to their own fixed session (3 parent agents), not a bare completion.
    const MODEL_ROUTE = '/dsh-sichuan-mahjong/seat';

    const isModelSeat = (s, seat) => !!(s && Array.isArray(s.modelSeats) && s.modelSeats.includes(seat));

    const NAME_TO_TILE = (() => {
      const map = new Map();
      for (let t = 0; t < 27; t++) {
        map.set(tileName(t, 'zh'), t);
        map.set(String(rankOf(t)) + SUIT_CN[suitOf(t)], t);
      }
      return map;
    })();

    function tileFromName(hand, name) {
      if (typeof name !== 'string') return null;
      const key = name.replace(/\s+/g, '');
      const tile = NAME_TO_TILE.get(key);
      if (tile == null) return null;
      return hand.includes(tile) ? tile : null;
    }

    /** This seat's own last few actions, spelled out for the model's context. */
    function recentMoves(s, seat) {
      const out = [];
      for (let i = s.log.length - 1; i >= 0 && out.length < 4; i -= 1) {
        const e = s.log[i];
        if (e.seat !== seat) continue;
        if (e.kind === 'discard') out.push('打出 ' + tileName(e.tile, 'zh'));
        else if (e.kind === 'peng') out.push('碰 ' + tileName(e.tile, 'zh'));
        else if (e.kind === 'gang') out.push('杠 ' + tileName(e.tile, 'zh'));
        else if (e.kind === 'hu') out.push('胡牌');
      }
      return out.reverse();
    }

    function buildView(s, seat) {
      const p = s.players[seat];
      const claiming = s.mode === 'claim' && s.claim;
      const opts = s.selfOptions || { hu: false, angang: [], bugang: [] };
      const legal = claiming
        ? ((s.claim.queue.find((e) => e.seat === seat) || {}).options || []).concat('pass')
        : ['discard']
          .concat(opts.hu ? ['hu'] : [])
          .concat(opts.angang.length || opts.bugang.length ? ['gang'] : []);
      return {
        hand: p.hand.map((t) => tileName(t, 'zh')),
        melds: p.melds.map((m) => (m.kind === 'peng' ? '碰 ' : '杠 ') + tileName(m.tile, 'zh')),
        discards: p.discards.map((t) => tileName(t, 'zh')),
        que: p.que == null ? null : SUIT_CN[p.que],
        wall: s.wall.length,
        lastDiscard: s.lastDiscard
          ? (s.lastDiscard.seat === 0 ? 'human player' : s.players[s.lastDiscard.seat].name)
            + ' 打出 ' + tileName(s.lastDiscard.tile, 'zh')
          : null,
        prompt: claiming
          ? '别人打出 ' + (s.lastDiscard ? tileName(s.lastDiscard.tile, 'zh') : '一张牌')
            + '，你现在只能从这些里选：' + legal.join(' / ') + '（这一手不能出牌）'
          : '轮到你出牌',
        discardsOptions: p.hand.map((t) => tileName(t, 'zh')),
        legal,
        effort: levelOf(seat),
        mode: store.matchMode,
        claim: !!claiming,
        // Who am I and how long do I have: the model is a fresh, stateless call
        // each time, so both have to be spelled out.
        me: { seat, name: p.name, wind: WINDS[seat] },
        limit: Math.round(timeoutFor(levelOf(seat), !!claiming) / 1000),
        // First decision of a round: state everyone's missing suit once.
        quesToday: store.roundAnon && store.roundAnon[seat] ? undefined : s.players.map((q) => 'seat' + (q.seat + 1) + '=' + (q.que == null ? '未定' : SUIT_CN[q.que])),
        // Thread identity: one persistent, isolated conversation per seat and round.
        session: store.session,
        round: store.round,
        recent: recentMoves(s, seat),
        // Chronological public events, so the delta can report them in order.
        events: s.log
          .filter((e) => e.kind === 'discard' || e.kind === 'peng' || e.kind === 'gang' || e.kind === 'hu')
          .slice(-24)
          .map((e) => ({
            seat: e.seat,
            kind: e.kind,
            tile: e.tile == null ? null : tileName(e.tile, 'zh'),
          })),
        eventsTotal: s.log.filter((e) => e.kind === 'discard' || e.kind === 'peng'
          || e.kind === 'gang' || e.kind === 'hu').length,
        // Public table state: every seat's discards and melds, never their hand.
        rivers: s.players.map((q) => ({
          seat: q.seat,
          // Positions, not names: model-facing text uses seat1..seat4.
          name: 'seat' + (q.seat + 1),
          discards: q.discards.map((t) => tileName(t, 'zh')),
          melds: q.melds.map((m) => (m.kind === 'peng' ? '碰 ' : '杠 ') + tileName(m.tile, 'zh')),
          won: !!q.hu,
        })),
      };
    }

    function askModel(s) {
      if (store.model) return;
      const seat = modelActor(s);
      if (seat == null) return;
      if (typeof fetch !== 'function') {
        s.modelSeats = [];
        pushLog(s, { kind: 'modelOff' });
        return;
      }
      const p = s.players[seat];
      const view = buildView(s, seat);
      if (store.roundAnon) store.roundAnon[seat] = true;
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const entry = {
        seat, controller, cancelled: false, settled: false, timeout: timeoutFor(levelOf(seat), s.mode === 'claim'),
      };
      store.model = entry;
      store.modelStartedAt = Date.now();
      p.say = { kind: 'think' };
      emit();
      startClock();

      let timer = null;
      let holding = null;
      const startedAt = Date.now();
      const holdUntil = startedAt + MIN_THINK_MS + Math.random() * (MAX_THINK_MS - MIN_THINK_MS);

      const settleNow = (move, reason) => {
        if (entry.settled) return;
        entry.settled = true;
        if (timer) clearTimeout(timer);
        if (store.model === entry) store.model = null;
        store.modelStartedAt = 0;
        stopClock();
        if (entry.cancelled || store.state !== s || s.phase === 'over') {
          emit();
          schedule();
          return;
        }
        if (move && move.offScript) {
          pushLog(s, { kind: 'fallback', seat, reason: 'llm.skipped', secs: 0 });
        }
        const applied = move ? applyModelMove(s, seat, move) : applyFallback(s, seat, reason);
        if (!applied && move) applyFallback(s, seat, 'no-move');
        // The next local seat gets its own think pause via schedule(), not a
        // free step here.
        emit();
        schedule();
      };

      // A fast model answer still waits a beat, so the table keeps a human pace.
      const settle = (move, reason) => {
        if (entry.settled) return;
        const wait = holdUntil - Date.now();
        if (reason !== 'timeout' && wait > 40 && !holding) {
          holding = setTimeout(() => { holding = null; settleNow(move, reason); }, wait);
          return;
        }
        settleNow(move, reason);
      };

      timer = setTimeout(() => {
        try {
          if (controller) controller.abort();
        } catch (err) { /* already settled */ }
        settle(null, 'timeout');
      }, entry.timeout);

      fetch(MODEL_ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(view),
        signal: controller ? controller.signal : undefined,
      })
        .then((res) => res.json().then((body) => ({ res, body }), () => ({ res, body: null })))
        .then(({ res, body }) => {
          if (!body || !body.ok || !res.ok) {
            const reason = (body && body.reason) || 'http-' + res.status;
            // A slow or unparsable answer still proves the route answered.
            const dead = reason === 'no-llm' || reason === 'forbidden' || reason === 'network'
              || reason.indexOf('http-') === 0;
            store.modelOk[seat] = !dead;
            tallyUsage(body && body.use);
            // A reply that ran out of tokens is a budget problem, not a broken call.
            const cut = body && body.finish === 'max-tokens';
            settle(null, cut ? 'truncated' : reason);
            return;
          }
          store.modelOk[seat] = true;
          tallyUsage(body.use);
          const move = normalizeMove(s, seat, body);
          if (!move) settle(null, 'unparsed');
          else settle(move, null);
        })
        .catch((err) => {
          const timedOut = err && err.name === 'AbortError';
          if (!timedOut) store.modelOk[seat] = false;
          settle(null, timedOut ? 'timeout' : 'network');
        });
    }

    /** Running token spend for the header of the table. */
    function tallyUsage(use) {
      if (!use || typeof use !== 'object') return;
      const input = Number(use.inputTokens) || 0;
      const output = Number(use.outputTokens) || 0;
      if (!input && !output) return;
      store.usage.input += input;
      store.usage.output += output;
      store.usage.calls += 1;
    }

    function fmtTokens(n) {
      if (n >= 10000) return (n / 1000).toFixed(1) + 'k';
      if (n >= 1000) return (n / 1000).toFixed(2) + 'k';
      return String(n);
    }

    // A seat must not narrate its own hand to the table.
    const SAY_LEAK = /缺|听|搭子|对子|单吊|自摸|清一色|番|万|条|筒/;
    function sanitizeSay(text) {
      if (typeof text !== 'string') return '';
      const clean = text.trim();
      if (!clean || SAY_LEAK.test(clean)) return '';
      return clean.slice(0, 24);
    }

    function normalizeMove(s, seat, body) {
      const p = s.players[seat];
      const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
      if (!['discard', 'peng', 'gang', 'hu', 'pass'].includes(action)) return null;
      if (s.mode === 'claim' && s.claim) {
        const entry = s.claim.queue.find((e) => e.seat === seat);
        const allowed = entry ? entry.options.concat('pass') : ['pass'];
        if (!allowed.includes(action)) {
          // Off-script in a claim window: passing is the only move left, and it
          // is a normal decision, not a connection failure.
          return { action: 'pass', offScript: true };
        }
      }
      const move = { action };
      const say = sanitizeSay(body.say);
      if (say) move.say = say;

      if (action === 'discard') {
        const tile = tileFromName(p.hand, body.tile);
        if (tile == null) return null;
        move.tile = tile;
        return move;
      }
      if (action === 'gang') {
        if (s.mode === 'claim' && s.claim) return move;
        const opts = s.selfOptions || { angang: [], bugang: [] };
        const tiles = (opts.angang || []).concat(opts.bugang || []);
        const named = tileFromName(p.hand, body.tile);
        move.tile = named != null && tiles.includes(named) ? named : tiles[0];
        return move.tile == null ? null : move;
      }
      if ((action === 'peng' || action === 'hu' || action === 'pass') && s.mode !== 'claim') {
        if (action === 'hu' && s.selfOptions && s.selfOptions.hu) return move;
        return null;
      }
      return move;
    }

    function applyModelMove(s, seat, move) {
      const p = s.players[seat];
      if (s.mode === 'claim') {
        const c = s.claim;
        if (!c || c.awaiting !== seat) return false;
        c.awaiting = null;
        // Record only; the queue consumes the decision so 一炮多响 keeps working.
        c.decided[seat] = move.action === 'discard' ? 'pass' : move.action;
        if (move.say) p.say = { kind: 'text', text: move.say };
        return true;
      }
      if (s.mode !== 'discard' || s.turn !== seat) return false;
      if (move.action === 'hu' && s.selfOptions && s.selfOptions.hu) {
        applyHu(s, seat, { selfDraw: true, tile: s.drawn });
      } else if (move.action === 'gang' && move.tile != null) {
        doSelfGang(s, seat, move.tile);
      } else if (move.action === 'discard' && move.tile != null) {
        if (!doDiscard(s, seat, move.tile)) return false;
      } else {
        return false;
      }
      store.modelFails = 0;
      if (move.say) p.say = { kind: 'text', text: move.say };
      return true;
    }

    /** The user's rule: no answer in time means the missing suit first, else the right-most tile. */
    function applyFallback(s, seat, reason) {
      const p = s.players[seat];
      const claiming = s.mode === 'claim' && s.claim && s.claim.awaiting === seat;
      const secs = Math.round(timeoutFor(levelOf(seat), claiming) / 1000);
      let key = 'llm.fail';
      if (reason === 'timeout') key = 'llm.timeout';
      else if (reason === 'truncated') key = 'llm.truncated';
      else if (claiming) key = 'llm.skipped';
      else if (reason === 'unparsed' || reason === 'illegal-action' || reason === 'no-move') key = 'llm.noMove';
      pushLog(s, { kind: 'fallback', seat, reason: key, secs });
      // A timeout still means the route answered: only a dead route should be
      // allowed to flip the whole table to the local AI.
      const dead = reason === 'no-llm' || reason === 'network' || reason === 'forbidden'
        || String(reason).indexOf('http-') === 0;
      if (dead) {
        store.modelFails = (store.modelFails || 0) + 1;
      } else {
        store.modelFails = 0;
      }
      if (store.modelFails >= 3) {
        store.modelOff = true;
        for (const seat of [1, 2, 3]) store.seatLevels[seat] = 'local';
        s.modelSeats = [];
        pushLog(s, { kind: 'modelOff' });
      }
      if (s.mode === 'claim' && s.claim && s.claim.awaiting === seat) {
        s.claim.awaiting = null;
        s.claim.decided[seat] = 'pass';
        p.say = null;
        return true;
      }
      if (s.mode === 'discard' && s.turn === seat) {
        // 快速模式: missing suit first, else the right-most tile.
        // 火力全开: the spec is simply "play the right-most tile".
        const queTiles = p.que == null ? [] : p.hand.filter((t) => suitOf(t) === p.que);
        const wantQue = store.matchMode !== 'full' && queTiles.length > 0;
        const tile = wantQue ? queTiles[0] : p.hand[p.hand.length - 1];
        if (tile != null) return doDiscard(s, seat, tile);
      }
      return false;
    }

    /* ------------------------------------------------------------------ */
    /* Components                                                         */
    /* ------------------------------------------------------------------ */

    const dotCache = new Map();
    const stickCache = new Map();

    function dotNode(p, key) {
      const x = p[0];
      const y = p[1];
      const r = p[2];
      const red = !!p[3];
      // Near-black rings, as on the reference set; red tiles use the same
      // four-step ring in red.
      const ring = red ? '#C8322E' : '#14161A';
      const mid = red ? '#D96A62' : '#5A5F5C';
      const core = red ? '#8E1B16' : '#0B0D0F';
      return h('g', { key },
        h('circle', { cx: x, cy: y, r, fill: ring }),
        h('circle', { cx: x, cy: y, r: r * 0.72, fill: mid }),
        h('circle', { cx: x, cy: y, r: r * 0.42, fill: core }),
        h('circle', { cx: x, cy: y, r: r * 0.16, fill: '#E8EFE6' }));
    }

    /** 一筒 is the rosette: eight petals around a red heart. */
    function rosetteFace() {
      const petals = [];
      for (let i = 0; i < 8; i++) {
        const a = (Math.PI * 2 * i) / 8 - Math.PI / 2;
        petals.push(h('circle', {
          key: 'p' + i,
          cx: 50 + Math.cos(a) * 22,
          cy: 70 + Math.sin(a) * 22,
          r: 7,
          fill: '#14161A',
        }));
      }
      return [
        h('circle', { key: 'o', cx: 50, cy: 70, r: 38, fill: '#14161A' }),
        h('circle', { key: 'm', cx: 50, cy: 70, r: 31, fill: '#F3EAD2' }),
      ].concat(petals, [
        h('circle', { key: 'c', cx: 50, cy: 70, r: 13, fill: '#C8322E' }),
        h('circle', { key: 'd', cx: 50, cy: 70, r: 6, fill: '#F3EAD2' }),
      ]);
    }

    function DotsFace(props) {
      const n = props.n;
      if (dotCache.has(n)) return dotCache.get(n);
      const layout = DOTS[n];
      let nodes;
      if (layout === 'rosette') {
        nodes = rosetteFace();
      } else {
        const shapes = layout || [];
        const off = faceOffset(shapes, true);
        nodes = [h('g', {
          key: 'ctr',
          transform: 'translate(' + off[0].toFixed(2) + ' ' + off[1].toFixed(2) + ')',
        }, shapes.map((p, i) => dotNode(p, i)))];
      }
      const svg = h('svg', { viewBox: '0 0 100 140', className: 'dshmj-face-svg', 'aria-hidden': 'true' }, nodes);
      dotCache.set(n, svg);
      return svg;
    }

    /** 一条 is the 幺鸡: a line-drawn bird, crest, hatched body, long forked tail. */
    function BirdFace() {
      const ink = '#1B4F2C';
      return h('svg', { viewBox: '0 0 100 140', className: 'dshmj-face-svg', 'aria-hidden': 'true' },
        h('polygon', { points: '50,84 64,130 50,118 40,130', fill: '#F7F1DE', stroke: ink, strokeWidth: 2.4 }),
        h('polygon', { points: '40,54 60,54 58,74 54,90 46,90 42,74', fill: '#F7F1DE', stroke: ink, strokeWidth: 2.6 }),
        h('line', { x1: 43, y1: 66, x2: 57, y2: 66, stroke: ink, strokeWidth: 1.5 }),
        h('line', { x1: 43, y1: 74, x2: 57, y2: 74, stroke: ink, strokeWidth: 1.5 }),
        h('line', { x1: 45, y1: 82, x2: 55, y2: 82, stroke: ink, strokeWidth: 1.5 }),
        h('line', { x1: 45, y1: 30, x2: 37, y2: 18, stroke: ink, strokeWidth: 2.2 }),
        h('line', { x1: 50, y1: 29, x2: 49, y2: 15, stroke: ink, strokeWidth: 2.2 }),
        h('line', { x1: 55, y1: 30, x2: 62, y2: 18, stroke: ink, strokeWidth: 2.2 }),
        h('circle', { cx: 50, cy: 42, r: 12, fill: '#F7F1DE', stroke: ink, strokeWidth: 2.8 }),
        h('polygon', { points: '61,37 74,43 61,49', fill: ink }),
        h('circle', { cx: 53, cy: 39, r: 4.2, fill: '#F7F1DE', stroke: ink, strokeWidth: 1.6 }),
        h('circle', { cx: 53, cy: 39, r: 1.7, fill: ink }),
        h('circle', { cx: 33, cy: 70, r: 6.5, fill: 'none', stroke: ink, strokeWidth: 2.2 }));
    }

    function stickNode(p, key) {
      const x = p[0];
      const y = p[1];
      const w = p[2];
      const len = p[3];
      const rot = p[4];
      const red = !!p[5];
      const fill = red ? '#C8322E' : '#2A7A46';
      const stroke = red ? '#7D1A16' : '#1B4F2C';
      const bands = [0.28, 0.5, 0.72].map((f, k) => h('line', {
        key: 'b' + k,
        x1: x + 1.4,
        x2: x + w - 1.4,
        y1: y + len * f,
        y2: y + len * f,
        stroke: red ? '#F6D9D2' : '#DCEFD8',
        strokeWidth: 1.3,
        strokeLinecap: 'round',
      }));
      return h('g', {
        key,
        transform: rot ? 'rotate(' + rot + ' ' + (x + w / 2) + ' ' + (y + len / 2) + ')' : undefined,
      },
      h('rect', { x, y, width: w, height: len, rx: w / 2, fill, stroke, strokeWidth: 1.4 }),
      bands);
    }

    function SticksFace(props) {
      const n = props.n;
      if (n === 1) return h(BirdFace);
      if (stickCache.has(n)) return stickCache.get(n);
      const shapes = STICKS[n] || [];
      const off = faceOffset(shapes, false);
      const svg = h('svg', { viewBox: '0 0 100 140', className: 'dshmj-face-svg', 'aria-hidden': 'true' },
        h('g', { transform: 'translate(' + off[0].toFixed(2) + ' ' + off[1].toFixed(2) + ')' },
          shapes.map((p, i) => stickNode(p, i))));
      stickCache.set(n, svg);
      return svg;
    }

    function TileFace(props) {
      const tile = props.tile;
      const suit = suitOf(tile);
      const rank = rankOf(tile);
      if (suit === 0) {
        return h('span', { className: 'dshmj-face-wan' },
          h('span', { className: 'dshmj-wn' }, NUM_CN[rank - 1]),
          h('span', { className: 'dshmj-wc' }, '萬'));
      }
      return suit === 1 ? h(SticksFace, { n: rank }) : h(DotsFace, { n: rank });
    }

    function Tile(props) {
      const cls = ['dshmj-tile'];
      if (props.size) cls.push('dshmj-' + props.size);
      if (props.drawn) cls.push('is-drawn');
      if (props.dim) cls.push('is-dim');
      if (props.flat) cls.push('is-flat');
      if (props.que) cls.push('is-que');
      if (props.fresh) cls.push('is-fresh');
      if (props.hand) cls.push('is-hand');
      const disabled = !props.onClick;
      return h('button', {
        type: 'button',
        className: cls.join(' '),
        title: props.title || '',
        'aria-label': props.title || '',
        style: props.style,
        disabled,
        tabIndex: disabled ? -1 : 0,
        onClick: disabled ? undefined : props.onClick,
      }, h(TileFace, { tile: props.tile }));
    }

    function BackTile(props) {
      const cls = ['dshmj-tile-back'];
      if (props.size) cls.push('dshmj-' + props.size);
      return h('span', { className: cls.join(' '), 'aria-hidden': 'true' });
    }

    function Chip(props) {
      const cls = ['dshmj-chip'];
      if (props.tone) cls.push('is-' + props.tone);
      return h('span', { className: cls.join(' ') }, props.children);
    }

    function Melds(props) {
      const melds = props.melds;
      if (!melds.length) return null;
      return h('div', { className: 'dshmj-melds' }, melds.map((m, i) =>
        h('span', { key: i, className: 'dshmj-meld' },
          Array.from({ length: m.kind === 'peng' ? 3 : 4 }, (_, k) =>
            h(Tile, { key: k, tile: m.tile, size: 'xs', flat: true })))));
    }

    const AVATAR_TONE = { reckless: 'orange', cautious: 'purple', calculator: 'blue' };

    // The DeepSeek whale mark, de-backgrounded to white so it sits on the blue
    // chip (source: assets/whale.png, embedded to keep the client self-contained).
    const WHALE_IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABgAAAASCAYAAABB7B6eAAABCklEQVR42p1Vy60DIQycrSTv4ldGTukEpRF3Qie8tJELncy7mA2ybEIy0mq1Bjz+DF5gEyRvJAvJ4uxKUrJzR+CoALgCuEzmn+n79ziO57SfAP4A3Gf7CMpHuANxTvq8Zn7U7P1T5wNlIqiLfXqm+QXUzorLYqCTFFjjvoUagfdRz1KSbMZW7GlJRBmaIxAETaqJLCOiamth7SN9d5It0b5YhL62NVAQT9UkMpPFJdOogYH6NDpc08Vc74x6tRoBL1nlBPKm+boTnUaOF6XKa+/nz0wynE7ZzbaI5LYzLdXVV1x2LSEZd0h2SfrmxfJN7rtzX94MMJ+NfPQ/CGb51d4XAA8ADz/3V/gHZwrFujV7pRUAAAAASUVORK5CYII=';

    function Avatar(props) {
      const cls = 'dshmj-avatar is-' + props.tone + (props.whale ? ' is-model' : '');
      if (!props.whale) {
        return h('span', { className: cls, 'aria-hidden': 'true' },
          h('svg', { viewBox: '0 0 24 24', fill: 'none' },
            h('circle', { cx: 12, cy: 8, r: 4, fill: '#F5E9C8' }),
            h('path', { d: 'M4 21C4 16.6 7.6 13 12 13C16.4 13 20 16.6 20 21Z', fill: '#F5E9C8' })));
      }
      // Connected to a model: the DeepSeek whale mark.
      return h('span', { className: cls, 'aria-hidden': 'true' },
        h('img', { className: 'dshmj-whale', src: WHALE_IMG, alt: '' }));
    }

    function SeatHeader(props) {
      const p = props.player;
      const t = props.t;
      const lang = props.lang;
      const say = p.say ? renderSay(p, t, lang) : '';
      return h('div', { className: 'dshmj-seat-head' },
        h(Avatar, { tone: AVATAR_TONE[p.persona] || 'blue', whale: props.whale }),
        h('div', { className: 'dshmj-who' },
          h('div', { className: 'dshmj-who-top' },
            h('span', { className: 'dshmj-name' }, t(p.nameKey)),
            say ? h('span', { className: 'dshmj-say' + (p.say.kind === 'think' ? ' is-think' : '') }, say) : null),
          h('div', { className: 'dshmj-who-tags' },
            h(Chip, { tone: 'gold' }, t(PERSONA[p.persona].tagKey)),
            props.llm ? h(Chip, { tone: 'ai' }, t('llm.badge')) : null,
            p.que != null
              ? h(Chip, { tone: 'que' }, t('queBadge', { suit: lang === 'en' ? SUIT_EN[p.que] : SUIT_CN[p.que] }))
              : null,
            p.hu ? h(Chip, { tone: 'win' }, t('huBadge', { n: p.hu.fan })) : null,
            h('span', { className: 'dshmj-score' }, p.score))));
    }

    function SeatTop(props) {
      const p = props.player;
      const backs = p.hu ? 0 : p.hand.length;
      return h('div', {
        className: 'dshmj-seat dshmj-seat-top' + (p.hu ? ' is-out' : ''),
      },
      h(SeatHeader, { player: p, t: props.t, lang: props.lang, llm: props.llm, whale: props.whale }),
      h('div', { className: 'dshmj-backs' }, Array.from({ length: backs }, (_, i) =>
        h(BackTile, { key: i, size: 'sm' }))),
      h(Melds, { melds: p.melds }));
    }

    function SeatSide(props) {
      const p = props.player;
      const backs = p.hu ? 0 : p.hand.length;
      return h('div', {
        className: 'dshmj-seat dshmj-seat-side is-' + props.side + (p.hu ? ' is-out' : ''),
      },
      h(SeatHeader, { player: p, t: props.t, lang: props.lang, llm: props.llm, whale: props.whale }),
      h('div', { className: 'dshmj-side-body' },
        h('div', { className: 'dshmj-backs is-col' }, Array.from({ length: backs }, (_, i) =>
          h(BackTile, { key: i, size: 'xs' }))),
        h(Melds, { melds: p.melds })));
    }

    // A river is a fixed lane of rings around the compass: ring 0 touches the
    // compass and later rings sit further out, so the oldest tile is the one
    // nearest the centre. Inside one ring the tiles run in play order, which
    // is counter-clockwise around the table: south left→right, east
    // bottom→top, north right→left, west top→bottom.
    const RIVER_ALONG = { n: 7, s: 7, e: 6, w: 6 };
    const RIVER_RINGS = { n: 2, s: 2, e: 3, w: 3 };

    function riverCell(dir, index) {
      const along = RIVER_ALONG[dir];
      const rings = RIVER_RINGS[dir];
      const ring = Math.floor(index / along);
      const slot = index % along;
      if (dir === 's') return { gridRow: String(ring + 1), gridColumn: String(slot + 1) };
      if (dir === 'n') return { gridRow: String(rings - ring), gridColumn: String(along - slot) };
      if (dir === 'e') return { gridRow: String(along - slot), gridColumn: String(ring + 1) };
      return { gridRow: String(slot + 1), gridColumn: String(rings - ring) };
    }

    function River(props) {
      const dir = props.dir || 's';
      const all = props.player.discards;
      // Show the newest tiles: the river never grows past its fixed lane.
      const max = props.max || RIVER_ALONG[dir] * RIVER_RINGS[dir];
      const shown = all.length > max ? all.slice(all.length - max) : all;
      const vertical = dir === 'e' || dir === 'w';
      return h('div', { className: 'dshmj-river ' + (vertical ? 'is-col' : 'is-row') },
        shown.map((tile, i) => h(Tile, {
          key: i, tile, size: 'xs', flat: true, fresh: i === shown.length - 1,
          style: riverCell(dir, i),
        })));
    }

    function Compass(props) {
      const angle = { 0: 0, 1: 270, 2: 180, 3: 90 }[props.activeSeat];
      return h('div', { className: 'dshmj-compass' },
        h('span', { className: 'dshmj-dir n' }, '北'),
        h('span', { className: 'dshmj-dir s' }, '南'),
        h('span', { className: 'dshmj-dir w' }, '西'),
        h('span', { className: 'dshmj-dir e' }, '东'),
        props.activeSeat >= 0
          ? h('div', {
            className: 'dshmj-needle',
            style: { transform: 'rotate(' + angle + 'deg)' },
          })
          : null,
        h('div', { className: 'dshmj-core' + (props.thinking != null ? ' is-thinking' : '') },
          h('span', { className: 'dshmj-core-num' }, props.thinking != null ? props.thinking : props.wall),
          h('span', { className: 'dshmj-core-label' }, props.thinking != null ? props.t('say.think') : props.t('wall'))));
    }

    function TableCenter(props) {
      const s = props.state;
      return h('div', { className: 'dshmj-table-center' },
        h('div', { className: 'dshmj-zone is-n' }, h(River, { player: s.players[2], dir: 'n', max: 14 })),
        h('div', { className: 'dshmj-zone is-w' },
          h(River, { player: s.players[3], dir: 'w', max: 18 })),
        h('div', { className: 'dshmj-compass-wrap' }, h(Compass, {
          t: props.t,
          wall: s.wall.length,
          thinking: props.thinking,
          activeSeat: props.activeSeat,
        })),
        h('div', { className: 'dshmj-zone is-e' },
          h(River, { player: s.players[1], dir: 'e', max: 18 })),
        h('div', { className: 'dshmj-zone is-s' }, h(River, { player: s.players[0], dir: 's', max: 14 })));
    }

    function MeSeat(props) {
      const me = props.state.players[0];
      const t = props.t;
      const lang = props.lang;
      const queLeft = me.que == null ? 0 : me.hand.filter((tile) => suitOf(tile) === me.que).length;
      return h('div', { className: 'dshmj-me' },
        h('div', { className: 'dshmj-me-title' },
          h('span', { className: 'dshmj-name' }, t('seat.you')),
          me.que != null
            ? h(Chip, { tone: 'que' }, queLeft > 0
              ? t('queLeft', { suit: lang === 'en' ? SUIT_EN[me.que] : SUIT_CN[me.que], n: queLeft })
              : t('queCleared', { suit: lang === 'en' ? SUIT_EN[me.que] : SUIT_CN[me.que] }))
            : h(Chip, { tone: 'gold' }, t('noQue')),
          me.hu ? h(Chip, { tone: 'win' }, t('huBadge', { n: me.hu.fan })) : null,
          h('span', { className: 'dshmj-score' }, me.score + ' ' + t('score'))),
        h('div', { className: 'dshmj-hand' }, me.hand.map((tile, i) =>
          h(Tile, {
            key: i,
            tile,
            size: 'lg',
            hand: true,
            title: tileName(tile, lang),
            que: me.que != null && suitOf(tile) === me.que,
            drawn: props.myTurn && props.state.drawn === tile && i === me.hand.lastIndexOf(tile),
            onClick: props.myTurn ? () => props.onDiscard(tile) : undefined,
          }))));
    }

    function renderSay(p, t, lang) {
      const say = p.say;
      if (!say) return '';
      if (say.kind === 'text') return say.text;
      if (say.kind === 'think') return t('say.think');
      if (say.kind === 'hu') return t('say.hu');
      if (say.kind === 'peng') return t('say.peng', { tile: tileName(say.tile, lang) });
      if (say.kind === 'gang') return t('say.gang');
      return '';
    }

    function renderLog(entry, t, lang) {
      const seatName = (seat) => t(SEATS[seat].nameKey);
      switch (entry.kind) {
        case 'deal':
          return t('log.deal', { n: entry.round, name: seatName(entry.dealer) });
        case 'que':
          return t('log.que', { name: seatName(entry.seat), suit: lang === 'en' ? SUIT_EN[entry.suit] : SUIT_CN[entry.suit] });
        case 'discard':
          return t('log.discard', { name: seatName(entry.seat), tile: tileName(entry.tile, lang) });
        case 'peng':
          return t('log.peng', { name: seatName(entry.seat), tile: tileName(entry.tile, lang) });
        case 'gang':
          return t('log.gang', {
            name: seatName(entry.seat),
            kind: t('gang.' + entry.gangKind),
            tile: tileName(entry.tile, lang),
            n: entry.amount,
          });
        case 'hu': {
          const fans = entry.names.map((k) => t('fan.' + k)).join('、');
          const tail = entry.selfDraw
            ? t('log.huSelf')
            : entry.robbing
              ? t('log.huRob', { name: entry.fromSeat == null ? '' : seatName(entry.fromSeat) })
              : t('log.huFrom', { name: entry.fromSeat == null ? '' : seatName(entry.fromSeat) });
          return t('log.hu', {
            name: seatName(entry.seat),
            fans: fans + tail,
            fan: entry.fan,
            pts: entry.points,
          });
        }
        case 'robwait':
          return t('log.robwait', { name: seatName(entry.seat), tile: tileName(entry.tile, lang) });
        case 'flowerPig':
          return t('log.flowerPig', {
            names: entry.seats.map(seatName).join('、'),
            fee: entry.fee,
          });
        case 'chajiao':
          return t('log.chajiao', {
            names: entry.seats.map(seatName).join('、'),
            fee: entry.fee,
          });
        case 'end':
          return t(entry.reason);
        case 'fallback':
          return t(entry.reason, { name: seatName(entry.seat), n: entry.secs || 10 });
        case 'modelOff':
          return t('log.modelOff');
        case 'unstick':
          return t('log.unstick');
        default:
          return '';
      }
    }

    function useStore() {
      const [rev, setRev] = React.useState(store.rev);
      React.useEffect(() => {
        const fn = (r) => setRev(r);
        store.listeners.add(fn);
        return () => { store.listeners.delete(fn); };
      }, []);
      return rev;
    }

    function useLang() {
      const [lang, setLang] = React.useState(detectLang);
      React.useEffect(() => {
        const api = localeApi();
        if (!api || typeof api.subscribe !== 'function') return undefined;
        return api.subscribe(() => setLang(detectLang()));
      }, []);
      return lang;
    }

    let locale = null;
    function localeApi() {
      return locale;
    }

    function detectLang() {
      try {
        const api = localeApi();
        if (api && typeof api.getSnapshot === 'function') {
          const snap = api.getSnapshot();
          const id = snap && (snap.locale || snap.id || snap.current || snap.language);
          if (typeof id === 'string' && id) return id.toLowerCase().startsWith('zh') ? 'zh' : 'en';
        }
      } catch (err) { /* fall through */ }
      const docLang = typeof document !== 'undefined' && document.documentElement
        ? document.documentElement.lang
        : '';
      return String(docLang || 'zh').toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }

    function triggerLang() {
      return detectLang();
    }

    function Trigger() {
      useStore();
      const lang = useLang();
      const t = (key, params) => translate(lang, key, params);
      return h(React.Fragment, null,
        h(StyleTag),
        h('button', {
          type: 'button',
          className: 'dshmj-trigger' + (store.open ? ' is-open' : ''),
          'aria-label': t('triggerTitle'),
          title: t('triggerTitle'),
          onClick: () => setOpen(!store.open),
        },
        h('span', { className: 'dshmj-trigger-icon', 'aria-hidden': 'true' },
          h('svg', { viewBox: '0 0 24 24', width: 16, height: 16 },
            h('rect', { x: 4.5, y: 2, width: 15, height: 20, rx: 2.4, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 }),
            h('circle', { cx: 9.2, cy: 8, r: 1.5, fill: 'currentColor', opacity: 0.85 }),
            h('circle', { cx: 14.8, cy: 12, r: 1.5, fill: 'currentColor', opacity: 0.85 }),
            h('circle', { cx: 9.2, cy: 16, r: 1.5, fill: 'currentColor', opacity: 0.85 }))),
        h('span', null, t('trigger')),
        store.state && store.state.phase !== 'over'
          ? h('span', { className: 'dshmj-trigger-dot', 'aria-hidden': 'true' })
          : null));
    }

    function DingquePicker(props) {
      const { state, t, lang } = props;
      const hand = state.players[0].hand;
      const counts = [0, 0, 0];
      for (const tile of hand) counts[suitOf(tile)]++;
      const fewest = Math.min.apply(null, counts);
      return h('div', { className: 'dshmj-dingque' },
        h('div', { className: 'dshmj-dingque-title' }, t('dingque')),
        h('div', { className: 'dshmj-dingque-hint' }, t('dingqueHint')),
        h('div', { className: 'dshmj-dingque-row' }, [0, 1, 2].map((suit) =>
          h('button', {
            key: suit,
            type: 'button',
            className: 'dshmj-que-btn' + (counts[suit] === fewest ? ' is-recommended' : ''),
            onClick: () => act((s) => { commitQue(s, suit); return true; }),
          },
          h('span', { className: 'dshmj-que-suit' }, lang === 'en' ? SUIT_EN[suit] : SUIT_CN[suit]),
          h('span', { className: 'dshmj-que-count' }, t('suitCount', { n: counts[suit] })),
          counts[suit] === fewest
            ? h('span', { className: 'dshmj-que-rec' }, t('suggested'))
            : null))),
        h('div', { className: 'dshmj-dingque-hand' }, hand.map((tile, i) =>
          h(Tile, { key: i, tile, size: 'sm', flat: true, title: tileName(tile, lang) }))));
    }

    function ResultCard(props) {
      const { state, t, lang } = props;
      const rows = state.result
        ? state.result.rows
        : state.players.map((p) => ({ seat: p.seat, score: p.score, delta: 0 }));
      const deltas = rows.map((r) => (typeof r.delta === 'number' ? r.delta : 0));
      const best = Math.max.apply(null, deltas);
      const winners = state.players.filter((p) => p.hu);
      return h('div', { className: 'dshmj-result' },
        h('div', { className: 'dshmj-result-head' },
          h('div', { className: 'dshmj-result-title' }, t('roundOver')),
          h('div', { className: 'dshmj-result-reason' },
            t(state.result ? state.result.reason : 'end.threeWon'))),
        winners.length
          ? h('div', { className: 'dshmj-result-winners' }, winners.map((p) =>
            h('div', { key: p.seat, className: 'dshmj-result-winner' },
              h('span', { className: 'dshmj-result-winner-name' },
                t(p.nameKey), ' · ', t('huBadge', { n: p.hu.fan })),
              h('span', { className: 'dshmj-result-winner-hand' },
                p.hu.names.map((k) => t('fan.' + k)).join('、'),
                p.hu.tile != null ? ' · ' + tileName(p.hu.tile, lang) : ''))))
          : null,
        h('div', { className: 'dshmj-result-table' },
          h('div', { className: 'dshmj-result-row is-head' },
            h('span', null, t('name')),
            h('span', null, t('roundDelta')),
            h('span', null, t('total'))),
          rows.map((r) => {
            const delta = typeof r.delta === 'number' ? r.delta : 0;
            return h('div', { key: r.seat, className: 'dshmj-result-row' + (delta === best && best > 0 ? ' is-best' : '') },
              h('span', null, t(SEATS[r.seat].nameKey)),
              h('span', { className: 'dshmj-result-delta' + (delta > 0 ? ' is-up' : delta < 0 ? ' is-down' : '') },
                (delta > 0 ? '+' : '') + delta),
              h('span', { className: 'dshmj-result-total' }, r.score));
          })));
    }

    function setMode(mode) {
      store.matchMode = mode === 'full' ? 'full' : 'fast';
      // 快速模式不能有 max: clamp those seats back to high.
      if (store.matchMode === 'fast') {
        for (const seat of [1, 2, 3]) {
          if (store.seatLevels[seat] === 'max') store.seatLevels[seat] = 'high';
        }
      }
      store.modelFails = 0;
      emit();
      schedule();
    }

    function SettingsCard(props) {
      const t = props.t;
      const s = props.s;
      const close = () => { store.settingsOpen = false; emit(); };
      return h('div', { className: 'dshmj-settings', onClick: close },
        h('div', {
          className: 'dshmj-settings-card',
          onClick: (ev) => { if (ev && ev.stopPropagation) ev.stopPropagation(); },
        },
        h('div', { className: 'dshmj-settings-title' }, t('settings.title')),
        h('div', { className: 'dshmj-settings-hint' }, t('settings.hint')),
        h('div', { className: 'dshmj-settings-row' },
          h('div', { className: 'dshmj-settings-who' },
            h('span', { className: 'dshmj-name' }, t('settings.mode')),
            h('span', { className: 'dshmj-settings-sub' },
              store.matchMode === 'full' ? t('mode.fullHint') : t('mode.fastHint'))),
          h('div', { className: 'dshmj-levels' },
            h('button', {
              type: 'button',
              className: 'dshmj-level' + (store.matchMode === 'fast' ? ' is-on' : ''),
              onClick: () => setMode('fast'),
            }, t('mode.fast')),
            h('button', {
              type: 'button',
              className: 'dshmj-level' + (store.matchMode === 'full' ? ' is-on' : ''),
              onClick: () => setMode('full'),
            }, t('mode.full')))),
        [1, 2, 3].map((seat) => h('div', { key: seat, className: 'dshmj-settings-row' },
          h(Avatar, {
            tone: AVATAR_TONE[SEATS[seat].persona] || 'blue',
            whale: levelOf(seat) !== 'local' && store.modelOk[seat] === true,
          }),
          h('div', { className: 'dshmj-settings-who' },
            h('span', { className: 'dshmj-name' }, t(SEATS[seat].nameKey)),
            h('span', { className: 'dshmj-settings-sub' }, levelOf(seat) === 'local'
              ? t('settings.localHint')
              : t('settings.modelHint', { n: Math.round(timeoutFor(levelOf(seat)) / 1000) }))),
          h('div', { className: 'dshmj-levels' }, LEVELS.map((lv) => h('button', {
            key: lv,
            type: 'button',
            className: 'dshmj-level' + (levelOf(seat) === lv ? ' is-on' : ''),
            onClick: () => applyLevel(s, seat, lv),
          }, t('level.' + lv)))))),
        h('div', { className: 'dshmj-settings-row' },
          h('div', { className: 'dshmj-settings-who' },
            h('span', { className: 'dshmj-name' }, t('settings.sound')),
            h('span', { className: 'dshmj-settings-sub' }, t('settings.soundHint'))),
          h('div', { className: 'dshmj-levels' },
            h('button', {
              type: 'button',
              className: 'dshmj-level' + (store.soundOn ? ' is-on' : ''),
              onClick: () => {
                store.soundOn = !store.soundOn;
                if (store.soundOn) playClack();
                emit();
              },
            }, store.soundOn ? t('sound.on') : t('sound.off')))),
        h('div', { className: 'dshmj-settings-actions' },
          h('button', { type: 'button', className: 'dshmj-btn dshmj-btn-primary', onClick: close },
            t('settings.done')))));
    }

    function Table() {
      useStore();
      const lang = useLang();
      const [armed, setArmed] = React.useState(false);
      const t = (key, params) => translate(lang, key, params);
      const s = store.state;
      const me = s ? s.players[0] : null;
      const myTurn = !!(s && me && s.mode === 'discard' && s.turn === 0 && !me.hu);
      const claimNow = !!(s && s.mode === 'claim' && s.claim && s.claim.awaiting === 0);
      const claim = claimNow ? s.claim : null;
      const claimOptions = claim ? ((claim.queue.find((e) => e.seat === 0) || {}).options || []).concat('pass') : [];
      const canHuNow = !!(myTurn && s.selfOptions && s.selfOptions.hu);
      const gangTiles = myTurn && s.selfOptions
        ? s.selfOptions.angang.concat(s.selfOptions.bugang)
        : [];
      const activeSeat = !s ? -1 : claimNow ? 0 : s.phase === 'play' ? s.turn : -1;
      const claimLabel = (kind) => {
        const name = t('claim' + kind.charAt(0).toUpperCase() + kind.slice(1));
        return kind !== 'pass' && claim && claim.tile != null ? name + ' ' + tileName(claim.tile, lang) : name;
      };
      const actions = [];
      if (s && s.phase === 'over') {
        actions.push(h('button', {
          key: 'next',
          type: 'button',
          className: 'dshmj-btn dshmj-btn-primary',
          onClick: () => nextRound(),
        }, t('newRound')));
      } else if (s) {
        for (const kind of claimOptions) {
          actions.push(h('button', {
            key: kind,
            type: 'button',
            className: 'dshmj-btn ' + (kind === 'hu' ? 'dshmj-btn-primary' : kind === 'pass' ? '' : 'dshmj-btn-accent'),
            onClick: () => act((st) => humanClaim(st, kind)),
          }, claimLabel(kind)));
        }
        if (canHuNow) {
          actions.push(h('button', {
            key: 'hu',
            type: 'button',
            className: 'dshmj-btn dshmj-btn-primary',
            onClick: () => act((st) => humanSelf(st, 'hu')),
          }, t('claimHu')));
        }
        gangTiles.forEach((tile, i) => {
          actions.push(h('button', {
            key: 'gang' + i,
            type: 'button',
            className: 'dshmj-btn dshmj-btn-accent',
            onClick: () => act((st) => humanSelf(st, 'gang', tile)),
          }, t('claimGang') + ' ' + tileName(tile, lang)));
        });
      }

      const content = (!s || store.upfront)
        ? h('div', { className: 'dshmj-empty' },
          h('div', { className: 'dshmj-empty-title' }, t('title')),
          h('div', { className: 'dshmj-empty-hint' }, t('startHint')),
          h('div', { className: 'dshmj-empty-actions' },
            h('button', {
              type: 'button',
              className: 'dshmj-btn dshmj-btn-primary',
              onClick: () => { store.upfront = false; beginMatch(); },
            }, t('start')),
            s ? h('button', {
              type: 'button',
              className: 'dshmj-btn',
              onClick: () => { store.upfront = false; emit(); schedule(); },
            }, t('resume')) : null))
        : h(React.Fragment, null,
          s.phase === 'over' ? h(ResultCard, { state: s, t, lang }) : null,
          s.phase === 'dingque'
            ? h(DingquePicker, { state: s, t, lang })
            : h('div', { className: 'dshmj-table' },
              h('div', { className: 'dshmj-felt' },
              h('div', { className: 'dshmj-cell-top' },
                h(SeatTop, {
                  player: s.players[2], t, lang, active: activeSeat === 2, llm: isModelSeat(s, 2),
                  whale: isModelSeat(s, 2) && store.modelOk[2] === true,
                })),
              h('div', { className: 'dshmj-cell-left' },
                h(SeatSide, {
                  player: s.players[3], t, lang, active: activeSeat === 3, side: 'left', llm: isModelSeat(s, 3),
                  whale: isModelSeat(s, 3) && store.modelOk[3] === true,
                })),
              h('div', { className: 'dshmj-cell-center' },
                h(TableCenter, { state: s, t, thinking: thinkingSeconds(), activeSeat })),
              h('div', { className: 'dshmj-cell-right' },
                h(SeatSide, {
                  player: s.players[1], t, lang, active: activeSeat === 1, side: 'right', llm: isModelSeat(s, 1),
                  whale: isModelSeat(s, 1) && store.modelOk[1] === true,
                })),
              h('div', { className: 'dshmj-usage' },
                h('span', { className: 'dshmj-usage-v' },
                  '↑' + fmtTokens(store.usage.input) + '  ↓' + fmtTokens(store.usage.output))),
              h('div', { className: 'dshmj-log-panel' },
                h('div', { className: 'dshmj-log-title' }, t('logTitle')),
                h('div', { className: 'dshmj-log' }, s.log.slice(-4).map((entry, i, arr) => h('div', {
                  key: i,
                  className: 'dshmj-log-line'
                    + (entry.kind === 'hu' ? ' is-hu' : entry.kind === 'gang' ? ' is-gang' : '')
                    + (i === arr.length - 1 ? ' is-last' : ''),
                }, renderLog(entry, t, lang))))),
              h('div', { className: 'dshmj-wall-badge' },
                h('span', null, t('wall')),
                h('b', null, s.wall.length)),
              h('div', { className: 'dshmj-cell-ops' },
                h('div', { className: 'dshmj-ops-melds' }, h(Melds, { melds: me.melds })),
                h('div', { className: 'dshmj-actions' }, actions)),
              h('div', { className: 'dshmj-cell-mine' },
                h(MeSeat, {
                  state: s,
                  t,
                  lang,
                  myTurn,
                  onDiscard: (tile) => act((st) => humanDiscard(st, tile)),
                })))));

      return h('div', { className: 'dshmj-body' },
        h('div', { className: 'dshmj-head', onPointerDown: startDrag },
          h('span', { className: 'dshmj-grip', 'aria-hidden': 'true' }, '⠿'),
          h('div', { className: 'dshmj-head-main' },
            h('span', { className: 'dshmj-title' }, t('title')),
            s ? h('span', { className: 'dshmj-subtitle' }, t('subtitle', { n: s.round })) : null,
            h('span', { className: 'dshmj-ai-tag' }, t('aiCount'))),
          h('div', { className: 'dshmj-head-actions' },
            s ? h('button', {
              type: 'button',
              className: 'dshmj-icon-btn is-settings' + (store.settingsOpen ? ' is-on' : ''),
              title: t('settings.open'),
              'aria-label': t('settings.open'),
              onClick: () => { store.settingsOpen = !store.settingsOpen; emit(); },
            }, '⚙') : null,
            s ? h('button', {
              type: 'button',
              className: 'dshmj-icon-btn' + (armed ? ' is-armed' : ''),
              title: armed ? t('resetConfirm') : t('reset'),
              'aria-label': armed ? t('resetConfirm') : t('reset'),
              onClick: () => {
                if (!armed) {
                  setArmed(true);
                  setTimeout(() => setArmed(false), 3500);
                  return;
                }
                setArmed(false);
                resetMatch();
              },
            }, armed ? t('resetConfirm') : '↺') : null,
            h('button', {
              type: 'button',
              className: 'dshmj-icon-btn',
              title: t('close'),
              'aria-label': t('close'),
              onClick: () => setOpen(false),
            }, '×'))),

        h('div', { className: 'dshmj-scroll' }, content),

        store.settingsOpen && s ? h(SettingsCard, { t, s }) : null);
    }

    function Panel() {
      useStore();
      const lang = useLang();
      const t = (key, params) => translate(lang, key, params);
      React.useEffect(() => {
        const onKey = (ev) => {
          if (ev.key === 'Escape' && store.open) {
            ev.stopPropagation();
            setOpen(false);
          }
        };
        const onResize = () => {
          if (!store.pos) return;
          store.pos = clampPos(store.pos.x, store.pos.y);
          emit();
        };
        window.addEventListener('keydown', onKey);
        window.addEventListener('resize', onResize);
        return () => {
          window.removeEventListener('keydown', onKey);
          window.removeEventListener('resize', onResize);
        };
      }, []);
      if (!store.open) return null;
      const pos = ensurePos();
      return h('div', { className: 'dshmj-root' },
        h(StyleTag),
        h('div', {
          className: 'dshmj-panel',
          role: 'dialog',
          'aria-label': t('title'),
          style: { left: pos.x + 'px', top: pos.y + 'px' },
          tabIndex: -1,
          onPointerDown: () => { ensureAudio(); },
          ref: (node) => {
            panelNode = node;
            if (!node || node.dataset.dshmjFocus) return;
            node.dataset.dshmjFocus = '1';
            try { node.focus(); } catch (err) { /* focus is best effort */ }
          },
        }, h(Table)));
    }

    /* ------------------------------------------------------------------ */
    /* Styles                                                             */
    /* ------------------------------------------------------------------ */

    const CSS = `
.dshmj-root{position:fixed;inset:0;pointer-events:none;font:inherit}
.dshmj-panel{position:fixed;pointer-events:auto;display:flex;flex-direction:column;width:min(1180px,96vw);height:min(760px,92vh);background:#082B2C;color:#F5E9C8;border:1px solid rgba(217,179,97,.45);border-radius:16px;box-shadow:0 24px 70px rgba(0,0,0,.5),0 2px 10px rgba(0,0,0,.25);overflow:hidden}
.dshmj-body{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;padding:6px 10px 10px;gap:8px}
.dshmj-head{flex:0 0 auto;display:flex;align-items:center;gap:10px;padding:6px 4px 8px;border-bottom:1px solid rgba(217,179,97,.22);cursor:grab;user-select:none;touch-action:none}
.dshmj-head:active{cursor:grabbing}
.dshmj-grip{color:#C9B77E;opacity:.6;font-size:15px;line-height:1;letter-spacing:-2px}
.dshmj-head-main{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;flex:1 1 auto;min-width:0}
.dshmj-title{font-size:15px;font-weight:700;color:#F5E9C8;letter-spacing:.02em}
.dshmj-subtitle{font-size:12px;color:#C9B77E}
.dshmj-ai-tag{font-size:11px;color:#9FE7DC;border:1px solid rgba(111,242,226,.35);border-radius:999px;padding:1px 8px;background:rgba(111,242,226,.08)}
.dshmj-head-actions{margin-left:auto;display:flex;gap:6px}
.dshmj-icon-btn{width:28px;height:28px;border-radius:8px;border:1px solid rgba(217,179,97,.35);background:rgba(8,51,52,.7);color:#E7D9AE;font-size:15px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:background .15s ease,color .15s ease}
.dshmj-icon-btn:hover{background:rgba(33,153,140,.25);color:#FFF4D6}
.dshmj-icon-btn.is-armed{width:auto;padding:0 8px;font-size:11px;border-color:#C8322E;color:#FFB4A8}
.dshmj-icon-btn.is-settings.is-on{color:#6FF2E2;border-color:rgba(111,242,226,.6);background:rgba(111,242,226,.14)}
.dshmj-settings{position:absolute;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;background:rgba(3,20,22,.72);padding:16px}
.dshmj-settings-card{width:min(560px,100%);max-height:100%;overflow:auto;display:flex;flex-direction:column;gap:10px;padding:16px 18px;border-radius:14px;background:#0B3A3C;border:1.5px solid rgba(217,179,97,.6);box-shadow:0 18px 40px rgba(0,0,0,.5)}
.dshmj-settings-title{font-size:15px;font-weight:700;color:#FFE9A8}
.dshmj-settings-hint{font-size:11.5px;line-height:1.6;color:#BFD8CE}
.dshmj-settings-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:6px 0;border-top:1px solid rgba(217,179,97,.18)}
.dshmj-settings-who{display:flex;flex-direction:column;gap:1px;min-width:110px}
.dshmj-settings-sub{font-size:10.5px;color:#9FC2B8}
.dshmj-levels{display:flex;gap:4px;flex-wrap:wrap;margin-left:auto}
.dshmj-level{font:inherit;font-size:11px;padding:3px 9px;border-radius:8px;border:1px solid rgba(217,179,97,.3);background:rgba(8,51,52,.7);color:#C9B77E;cursor:pointer;transition:background .15s ease,color .15s ease,border-color .15s ease}
.dshmj-level:hover{border-color:#D9B361;color:#F5E9C8}
.dshmj-level.is-on{background:linear-gradient(180deg,#F2CC6E,#C99B3C);border-color:#F2CC6E;color:#2A1E08;font-weight:700}
.dshmj-settings-actions{display:flex;justify-content:flex-end}
.dshmj-scroll{flex:1 1 auto;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:8px}
.dshmj-table{flex:1 1 auto;display:flex;min-height:460px;padding:9px;border-radius:22px;background:#123F43;border:2px solid #D9B361;box-shadow:0 18px 38px rgba(0,0,0,.55),inset 0 0 0 6px rgba(0,0,0,.12)}
.dshmj-felt{position:relative;flex:1 1 auto;display:grid;grid-template-columns:190px minmax(0,1fr) 190px;grid-template-rows:auto minmax(0,1fr) auto auto;grid-template-areas:"top top top" "left center right" "ops ops ops" "mine mine mine";gap:6px;padding:14px 20px;border-radius:14px;overflow:hidden;background:radial-gradient(ellipse at center,#21998C 0%,#12796F 48%,#0A4F4F 100%)}
.dshmj-felt::before,.dshmj-felt::after{content:"";position:absolute;top:12%;bottom:12%;width:5px;border-radius:3px;background:linear-gradient(180deg,#72521F,#F2CC6E 50%,#72521F);background-size:100% 220%;animation:dshmjRail 6s linear infinite;opacity:.8;pointer-events:none}
.dshmj-felt::before{left:8px}
.dshmj-felt::after{right:8px}
@keyframes dshmjRail{0%{background-position:0 0}100%{background-position:0 -220%}}
.dshmj-cell-top{grid-area:top;display:flex;justify-content:center;min-width:0;position:relative;z-index:1}
.dshmj-cell-left{grid-area:left;min-width:0;position:relative;z-index:1}
.dshmj-cell-right{grid-area:right;min-width:0;position:relative;z-index:1}
.dshmj-cell-center{grid-area:center;display:flex;align-items:center;justify-content:center;min-width:0;position:relative;z-index:1}
.dshmj-cell-mine{grid-area:mine;min-width:0;position:relative;z-index:1}
.dshmj-cell-ops{grid-area:ops;display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0;position:relative;z-index:1}
.dshmj-ops-melds{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.dshmj-seat{display:flex;flex-direction:column;gap:5px;padding:6px 8px;border-radius:10px;background:rgba(3,26,28,.35);border:1px solid rgba(111,242,226,.1);color:#EAF6F5;min-width:0}
.dshmj-seat.is-out{opacity:.62}
.dshmj-seat-top{width:min(100%,560px);align-items:center}
.dshmj-seat-side{height:100%}
.dshmj-seat-side.is-right .dshmj-side-body{flex-direction:row-reverse}
.dshmj-seat-head{display:flex;align-items:center;gap:8px;min-width:0;width:100%}
.dshmj-avatar{position:relative;flex:0 0 auto;width:34px;height:34px;border-radius:50%;display:flex;align-items:center;justify-content:center;border:2px solid #D9B361;box-shadow:0 4px 10px rgba(0,0,0,.5)}
.dshmj-avatar svg{width:18px;height:18px}
.dshmj-avatar.is-orange{background:linear-gradient(135deg,#EB8C59,#8C3333)}
.dshmj-avatar.is-purple{background:linear-gradient(135deg,#8C6BDB,#3D2E7A)}
.dshmj-avatar.is-blue{background:linear-gradient(135deg,#6BC7D1,#295284)}
/* after the tone rules: a connected model seat drops the persona colour */
.dshmj-avatar.is-model{background:linear-gradient(135deg,#3B5BFF,#15225C);border-color:rgba(147,170,255,.9);box-shadow:0 0 14px rgba(77,107,254,.55),0 4px 10px rgba(0,0,0,.5);animation:dshmjWhale .5s ease-out}
.dshmj-avatar.is-model svg{width:24px;height:24px}
.dshmj-avatar.is-model .dshmj-whale{width:24px;height:18px;object-fit:contain;image-rendering:auto;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}
@keyframes dshmjWhale{from{transform:scale(.7);opacity:.25}to{transform:scale(1);opacity:1}}
.dshmj-avatar::after{content:"";position:absolute;inset:-4px;border-radius:50%;border:1px solid rgba(217,179,97,.35);animation:dshmjPulse 3s ease-in-out infinite}
@keyframes dshmjPulse{0%,100%{transform:scale(1);opacity:.25}50%{transform:scale(1.12);opacity:.7}}
.dshmj-who{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 auto}
.dshmj-who-top{display:flex;align-items:baseline;gap:6px;min-width:0;flex-wrap:wrap}
.dshmj-name{font-size:13px;font-weight:700;color:#F5E9C8;white-space:nowrap}
.dshmj-score{font-size:11px;color:#C9B77E;font-variant-numeric:tabular-nums;white-space:nowrap}
.dshmj-who-tags{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.dshmj-say{font-size:10.5px;line-height:16px;color:#FFE9A8;background:rgba(0,0,0,.28);border-radius:6px;padding:0 6px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;animation:dshmjSay .3s ease both}
.dshmj-say.is-think{color:#8FE7DC}
@keyframes dshmjSay{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
.dshmj-chip{font-size:10px;line-height:17px;padding:0 7px;border-radius:9px;white-space:nowrap;font-weight:500}
.dshmj-chip.is-gold{background:#7A5C22;color:#FFE9A8}
.dshmj-chip.is-que{background:#8E3B2C;color:#FFD9C2}
.dshmj-chip.is-ai{background:rgba(111,242,226,.16);color:#8FE7DC;border:1px solid rgba(111,242,226,.4)}
.dshmj-chip.is-win{background:#1F5E3A;color:#BDF5C9}
.dshmj-backs{display:flex;gap:3px;flex-wrap:wrap;max-width:100%}
.dshmj-backs.is-col{display:grid;grid-template-columns:repeat(2,13px);gap:2px;align-content:flex-start;max-height:100%;overflow:hidden}
.dshmj-side-body{display:flex;gap:6px;align-items:flex-start;min-height:0;flex:1 1 auto;overflow:hidden}
.dshmj-melds{display:flex;gap:5px;flex-wrap:wrap}
.dshmj-meld{display:flex;gap:1px;padding:1px;border-radius:3px;background:rgba(0,0,0,.18)}
/* Rivers are fixed lanes: every cell is a whole pixel box so tiles never land
   on a half pixel. Placed explicitly by riverCell(), never auto-flowed. */
.dshmj-river{display:grid;gap:2px;justify-content:center;align-content:center;min-width:0;min-height:0}
.dshmj-river.is-row{grid-template-columns:repeat(7,22px);grid-template-rows:repeat(2,31px)}
.dshmj-river.is-col{grid-template-columns:repeat(3,31px);grid-template-rows:repeat(6,22px)}
.dshmj-river .dshmj-tile{justify-self:start;align-self:start}
/* Rotated river tiles: rotation happens around the box origin, not its centre,
   so the 22x31 tile lands exactly on a 31x22 cell (a centred rotation leaves a
   .5px offset and the browser resamples the glyphs). backface-visibility forces
   one rasterised layer instead of a second resampling pass. */
.dshmj-river.is-col .dshmj-tile{transform-origin:0 0;transform:translateX(31px) rotate(90deg);backface-visibility:hidden;animation:dshmjDropCol .3s cubic-bezier(.2,1.3,.5,1) both}
.dshmj-river.is-col .dshmj-tile.is-flat:hover{transform-origin:0 0;transform:translateX(31px) rotate(90deg)}
@keyframes dshmjDropCol{from{opacity:0;transform:translateX(31px) rotate(90deg) translateY(-8px) scale(.94)}to{opacity:1;transform:translateX(31px) rotate(90deg)}}
.dshmj-seat-top .dshmj-backs,.dshmj-seat-top .dshmj-melds{justify-content:center}
.dshmj-center{display:flex;flex-direction:column;align-items:center;gap:8px;width:100%;min-width:0}
.dshmj-table-center{display:grid;grid-template-columns:97px 170px 97px;grid-template-rows:64px 150px 64px;grid-template-areas:"n n n" "w c e" "s s s";gap:6px 8px;justify-content:center;align-content:center;width:100%;height:100%;min-width:0}
.dshmj-zone{display:block;min-width:0;min-height:0;overflow:hidden}
.dshmj-zone.is-n{grid-area:n;justify-self:center;width:170px}
.dshmj-zone.is-s{grid-area:s;justify-self:center;width:170px}
.dshmj-zone.is-w{grid-area:w;width:97px}
.dshmj-zone.is-e{grid-area:e;width:97px}
.dshmj-compass-wrap{grid-area:c;display:flex;align-items:center;justify-content:center}
.dshmj-compass{position:relative;flex:0 0 auto;width:150px;height:150px;border-radius:50%;background:radial-gradient(circle at 45% 42%,#175E62 0%,#062C33 100%);border:3px solid rgba(217,179,97,.85);box-shadow:inset 0 6px 16px rgba(0,0,0,.6),0 12px 24px rgba(0,0,0,.5),0 0 30px rgba(111,242,226,.12);animation:dshmjBreath 4s ease-in-out infinite}
@keyframes dshmjBreath{0%,100%{box-shadow:inset 0 6px 16px rgba(0,0,0,.6),0 12px 24px rgba(0,0,0,.5),0 0 24px rgba(111,242,226,.08)}50%{box-shadow:inset 0 6px 16px rgba(0,0,0,.6),0 12px 24px rgba(0,0,0,.5),0 0 48px rgba(111,242,226,.24)}}
.dshmj-dir{position:absolute;width:20px;height:20px;line-height:20px;text-align:center;font-size:12px;color:#F5E9C8;opacity:.8}
.dshmj-dir.n{left:calc(50% - 10px);top:5px}
.dshmj-dir.s{left:calc(50% - 10px);bottom:5px}
.dshmj-dir.w{left:5px;top:calc(50% - 10px)}
.dshmj-dir.e{right:5px;top:calc(50% - 10px)}
.dshmj-core{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px}
.dshmj-needle{position:absolute;left:50%;top:50%;width:4px;height:58px;margin-left:-2px;transform-origin:50% 0;background:linear-gradient(180deg,#FFE9A8 0%,#D9B361 78%,rgba(217,179,97,.15) 100%);clip-path:polygon(50% 0,100% 10%,62% 100%,38% 100%,0 10%);transition:transform .5s cubic-bezier(.4,0,.2,1);pointer-events:none;filter:drop-shadow(0 0 6px rgba(255,217,136,.55))}
.dshmj-core-num{font-size:32px;font-weight:800;line-height:1;color:#F7FDF9;font-variant-numeric:tabular-nums;text-shadow:0 0 14px rgba(255,255,255,.25)}
.dshmj-core.is-thinking .dshmj-core-num{font-size:40px;color:#6FF2E2;text-shadow:0 0 18px rgba(111,242,226,.85),0 0 40px rgba(111,242,226,.35)}
.dshmj-core-label{font-size:10px;color:#C9B77E;letter-spacing:1px}
.dshmj-core.is-thinking .dshmj-core-label{color:#8FE7DC}
.dshmj-log-panel{position:absolute;right:26px;top:12px;width:212px;max-height:104px;overflow:hidden;padding:5px 10px;border-radius:10px;background:rgba(5,33,36,.8);border:1px solid rgba(217,179,97,.35);z-index:3}
.dshmj-wall-badge{position:absolute;left:26px;top:12px;display:flex;align-items:baseline;gap:6px;padding:3px 12px;border-radius:14px;background:rgba(5,33,36,.8);border:1px solid rgba(217,179,97,.35);color:#C9B77E;font-size:11px;z-index:3}
.dshmj-wall-badge b{font-size:16px;color:#FFE9A8;font-variant-numeric:tabular-nums}
.dshmj-log-title{font-size:10px;font-weight:700;color:#F5E9C8;letter-spacing:2px;margin-bottom:1px}
.dshmj-log{display:flex;flex-direction:column;min-width:0}
.dshmj-log-line{font-size:10.5px;line-height:18px;color:#BFD8CE;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;animation:dshmjLog .35s ease both}
.dshmj-log-line.is-hu{color:#BDF5C9}
.dshmj-log-line.is-gang{color:#FFD9A1}
.dshmj-log-line.is-last{color:#F5E9C8}
@keyframes dshmjLog{from{opacity:0;transform:translateX(-12px)}to{opacity:1;transform:none}}
.dshmj-me{display:flex;flex-direction:column;gap:5px;align-items:center;padding:6px 10px 8px;border-radius:12px;background:rgba(8,41,43,.92);border:1.5px solid rgba(217,179,97,.45)}
.dshmj-me.is-active{border-color:rgba(217,179,97,.95);box-shadow:0 0 0 1px rgba(217,179,97,.3),0 0 24px rgba(111,242,226,.14)}
.dshmj-me-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center}
.dshmj-hand{display:flex;gap:4px;flex-wrap:wrap;justify-content:center;max-width:100%}
.dshmj-actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;align-items:center;flex:0 0 auto}
.dshmj-btn{font:inherit;font-size:12.5px;padding:6px 15px;border-radius:9px;border:1px solid rgba(217,179,97,.45);background:rgba(8,51,52,.85);color:#F5E9C8;cursor:pointer;font-weight:600;transition:transform .1s ease,background .15s ease,box-shadow .15s ease}
.dshmj-btn:hover{background:rgba(33,153,140,.3);border-color:#D9B361;box-shadow:0 2px 8px rgba(0,0,0,.35)}
.dshmj-btn:active{transform:translateY(1px)}
.dshmj-btn-primary{background:linear-gradient(180deg,#F2CC6E,#C99B3C);color:#2A1E08;border-color:#F2CC6E;text-shadow:0 1px 0 rgba(255,255,255,.35)}
.dshmj-btn-primary:hover{filter:brightness(1.06)}
.dshmj-btn-accent{background:rgba(242,184,74,.18);border-color:rgba(242,184,74,.75);color:#FFE9A8}
.dshmj-btn-accent:hover{background:rgba(242,184,74,.3)}
.dshmj-tile{--tw:34px;--th:46px;width:var(--tw);height:var(--th);padding:0;border-radius:4px;border:1px solid rgba(120,105,80,.55);background:linear-gradient(180deg,#FFFDF2 0%,#F6F0DE 58%,#E8E0C9 100%);box-shadow:0 3px 6px rgba(0,0,0,.35),inset 0 1px 0 #fff,inset 0 -2px 0 rgba(0,0,0,.06);display:grid;place-items:center;overflow:hidden;cursor:pointer;font:inherit;transition:transform .2s ease,box-shadow .2s ease,border-color .2s ease}
.dshmj-river .dshmj-tile{animation:dshmjDrop .3s cubic-bezier(.2,1.3,.5,1) both}
@keyframes dshmjDrop{from{opacity:0;transform:translateY(-12px) scale(.88)}to{opacity:1;transform:none}}
.dshmj-tile:hover:not(:disabled){transform:translateY(-6px)}
.dshmj-tile:disabled{cursor:default}
.dshmj-tile.is-flat{box-shadow:0 2px 4px rgba(0,0,0,.3);cursor:default}
.dshmj-tile.is-flat:hover{transform:none}
.dshmj-tile.is-hand{--tw:44px;--th:60px;border-radius:5px}
.dshmj-tile.is-hand:hover:not(:disabled){transform:translateY(-9px);box-shadow:0 10px 16px rgba(0,0,0,.45)}
.dshmj-tile.is-drawn{outline:2px solid rgba(242,184,74,.95);outline-offset:1px}
.dshmj-tile.is-que{box-shadow:0 3px 6px rgba(0,0,0,.35),inset 0 -4px 0 rgba(242,184,74,.9)}
.dshmj-tile.is-fresh{outline:2px solid rgba(242,184,74,.8);outline-offset:0}
.dshmj-tile.is-dim{opacity:.55}
.dshmj-tile.dshmj-xs{--tw:22px;--th:31px;border-radius:3px}
.dshmj-tile.dshmj-sm{--tw:26px;--th:36px;border-radius:3px}
.dshmj-tile.dshmj-md{--tw:30px;--th:42px}
.dshmj-tile.dshmj-lg{--tw:46px;--th:62px;border-radius:5px}
.dshmj-face-svg{display:block;width:100%;height:100%}
.dshmj-face-wan{display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1;gap:0}
.dshmj-wn{font-size:calc(var(--th) * .30);font-weight:800;color:#20242B;letter-spacing:.05em}
.dshmj-wc{font-size:calc(var(--th) * .40);font-weight:800;color:#C8322E;margin-top:-.04em}
.dshmj-tile-back{width:20px;height:27px;border-radius:3px;background:linear-gradient(150deg,#2FA98F 0%,#157A69 46%,#0A594F 100%);border:1px solid rgba(190,235,215,.5);box-shadow:inset 0 1px 0 rgba(255,255,255,.35),inset 0 -2px 0 rgba(0,0,0,.18)}
.dshmj-tile-back.dshmj-sm{width:20px;height:27px}
.dshmj-tile-back.dshmj-xs{width:13px;height:18px;border-radius:2px}
.dshmj-dingque{display:flex;flex-direction:column;gap:10px;padding:18px;border-radius:16px;background:radial-gradient(ellipse at center,#21998C 0%,#12796F 48%,#0A4F4F 100%);border:2px solid #D9B361;color:#F5E9C8}
.dshmj-dingque-title{font-size:16px;font-weight:700;color:#FFE9A8}
.dshmj-dingque-hint{font-size:12px;color:rgba(245,233,200,.78);max-width:52em}
.dshmj-dingque-row{display:flex;gap:10px;flex-wrap:wrap}
.dshmj-que-btn{position:relative;flex:1 1 120px;display:flex;flex-direction:column;gap:2px;align-items:flex-start;padding:10px 14px;border-radius:10px;border:1px solid rgba(245,233,200,.28);background:rgba(3,26,28,.35);color:#F5E9C8;cursor:pointer;font:inherit;transition:background .15s ease,border-color .15s ease,transform .1s ease}
.dshmj-que-btn:hover{background:rgba(3,26,28,.55);border-color:#D9B361;transform:translateY(-1px)}
.dshmj-que-btn.is-recommended{border-color:rgba(242,204,110,.8)}
.dshmj-que-rec{position:absolute;top:6px;right:8px;font-size:10px;line-height:1.4;padding:0 5px;border-radius:999px;background:rgba(242,204,110,.2);color:#FFE9A8}
.dshmj-que-suit{font-size:16px;font-weight:700}
.dshmj-que-count{font-size:11px;opacity:.72}
.dshmj-dingque-hand{display:flex;gap:3px;flex-wrap:wrap}
.dshmj-empty-actions{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
.dshmj-usage{position:absolute;right:26px;bottom:10px;display:flex;align-items:center;gap:6px;padding:2px 10px;border-radius:12px;background:rgba(5,33,36,.8);border:1px solid rgba(217,179,97,.3);color:#9FC2B8;font-size:10.5px;font-variant-numeric:tabular-nums;z-index:3}
.dshmj-usage-v{color:#F5E9C8;letter-spacing:.5px}
.dshmj-empty{display:flex;flex-direction:column;align-items:center;gap:12px;padding:30px 18px;border-radius:16px;background:radial-gradient(ellipse at center,#21998C 0%,#12796F 48%,#0A4F4F 100%);border:2px solid #D9B361;color:#F5E9C8;text-align:center}
.dshmj-empty-title{font-size:18px;font-weight:700;color:#FFE9A8}
.dshmj-empty-hint{font-size:12.5px;color:rgba(245,233,200,.8);max-width:46em;line-height:1.7}
.dshmj-result{display:flex;flex-direction:column;gap:6px;padding:14px 18px;border-radius:12px;border:1.5px solid rgba(217,179,97,.5);background:rgba(5,33,36,.85);color:#F5E9C8}
.dshmj-result-head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.dshmj-result-title{font-size:15px;font-weight:700;color:#FFE9A8}
.dshmj-result-reason{font-size:12px;color:#C9B77E}
.dshmj-result-winners{display:flex;flex-direction:column;gap:2px}
.dshmj-result-winner{display:flex;flex-wrap:wrap;gap:6px;font-size:12.5px}
.dshmj-result-winner-name{font-weight:700;color:#FFE9A8}
.dshmj-result-winner-hand{color:#C9B77E}
.dshmj-result-table{display:flex;flex-direction:column;gap:2px;margin:2px 0 4px}
.dshmj-result-row{display:grid;grid-template-columns:1fr 64px 56px;gap:8px;font-size:13px;color:#C9B77E;font-variant-numeric:tabular-nums}
.dshmj-result-row.is-best{color:#F5E9C8;font-weight:700}
.dshmj-result-row.is-head{font-size:11px;opacity:.65;font-weight:400}
.dshmj-result-delta{text-align:right}
.dshmj-result-delta.is-up{color:#7FE0A0}
.dshmj-result-delta.is-down{color:#FF9A8C}
.dshmj-result-total{text-align:right;opacity:.8}
.dshmj-trigger{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 9px;border-radius:7px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;transition:background .15s ease,color .15s ease}
.dshmj-trigger:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dshmj-trigger.is-open{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dshmj-trigger-icon{display:inline-flex}
.dshmj-trigger-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary)}
@media (prefers-reduced-motion: reduce){
  .dshmj-tile,.dshmj-btn,.dshmj-que-btn,.dshmj-icon-btn{transition:none}
  .dshmj-tile:hover:not(:disabled){transform:none}
  .dshmj-felt::before,.dshmj-felt::after,.dshmj-compass,.dshmj-avatar::after,.dshmj-say,.dshmj-log-line{animation:none}
}
@media (max-width:900px){
  .dshmj-felt{grid-template-columns:1fr 1fr;grid-template-areas:"top top" "left right" "center center" "ops ops" "mine mine";min-height:0}
  .dshmj-seat-side{height:auto}
  .dshmj-backs.is-col{display:flex;flex-wrap:wrap;max-height:none}
  .dshmj-log-panel{position:static;width:100%;max-height:88px}
  .dshmj-tile.is-hand{--tw:34px;--th:47px}
}
@media (max-width:640px){
  .dshmj-tile.is-hand{--tw:28px;--th:39px}
  .dshmj-tile.dshmj-xs{--tw:18px;--th:25px}
  .dshmj-compass{width:120px;height:120px}
  .dshmj-core-num{font-size:26px}
}
`;

    function StyleTag() {
      return h('style', { 'data-dshmj': 'true' }, CSS);
    }

    /* ------------------------------------------------------------------ */
    /* Plugin                                                             */
    /* ------------------------------------------------------------------ */

    return {
      inject: ['slots'],
      apply(ctx) {
        locale = (() => {
          try {
            if (ctx.get) {
              const found = ctx.get('locale');
              if (found) return found;
            }
          } catch (err) { /* no locale service */ }
          return null;
        })();

        if (locale && typeof locale.register === 'function') {
          ctx.effect(() => locale.register('mahjong', 'zh', STRINGS.zh), 'sichuan-mahjong: zh dictionary');
          ctx.effect(() => locale.register('mahjong', 'en', STRINGS.en), 'sichuan-mahjong: en dictionary');
        }

        ctx.effect(() => () => {
          if (store.timer) {
            clearTimeout(store.timer);
            store.timer = null;
          }
          store.listeners.clear();
        }, 'sichuan-mahjong: table timer');

        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'sichuan-mahjong',
          order: 30,
          label: () => translate(triggerLang(), 'trigger'),
        }, Trigger));

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'sichuan-mahjong.table',
          order: 200,
        }, Panel));

        // Exposed for the headless tests only; dropped with the plugin.
        try {
          if (typeof globalThis !== 'undefined') {
            globalThis.__DSH_SICHUAN_MAHJONG__ = {
              createRound, commitQue, advanceAI, humanDiscard, humanClaim, humanSelf,
              evaluateHand, selfOptionsFor, tileName, store,
              askModel, applyFallback, applyModelMove, pendingAI, normalizeMove, buildView, MODEL_SEAT,
              runWatchdog, doSelfGang, endRound, buildClaimQueue, doDiscard,
              isWaitingHand, waitTiles, dangerOf, tenpaiLikelihood, aiDiscardTile, blockCount,
              aiDelay, normalMs, setLocalPace, LOCAL_PACE,
              renderFace: (tile) => TileFace({ tile }),
            };
          }
        } catch (err) { /* test hooks are optional */ }
      },
    };
  },
});
