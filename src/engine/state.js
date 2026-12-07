/**
 * Unified LoTM Game Engine — Canonical State, Deterministic PRNG & Netlist Snapshot Codec.
 * Every card in the 78-card Tarot deck has a unique cardCode (S1..CK, X0..X21) and stable uid.
 */
import { PATHWAYS, SUITS, RANK_LABELS, ROMAN } from '../data/constants.js';
import { cardCode, cardShortName, buildMajorCard } from '../utils/cards.js';
import { pCode, digestionCode } from '../utils/netlist.js';

// ============================================================================
// DETERMINISTIC PRNG (stored directly on state.rngState for snapshot parity)
// ============================================================================
export function nextRand(state) {
  let a = (state.rngState = ((state.rngState >>> 0) + 0x6D2B79F5) >>> 0);
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function randInt(state, max) {
  if (max <= 1) return 0;
  return Math.floor(nextRand(state) * max);
}

export function shuffleDeterministic(arr, state) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(state, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ============================================================================
// CANONICAL 78-CARD FACTORY & CODE PARSER (1-to-1 cardCode <-> Card)
// ============================================================================
const SUIT_BY_LETTER = { S: 'swords', W: 'wands', P: 'pentacles', C: 'cups' };
const RANK_BY_TOKEN = {
  '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
  P: 11, N: 12, Q: 13, K: 14
};

export function makeCardFromCode(rawCode) {
  if (!rawCode || rawCode === '—' || rawCode === 'NONE') return null;
  const code = String(rawCode).trim().toUpperCase().replace(/^(\+\/|\-\/|\+|\-)/, '').replace(/(G|S|=\d+)$/i, '');
  const majM = code.match(/^X(\d+)$/);
  if (majM) {
    const id = parseInt(majM[1], 10);
    if (PATHWAYS[id]) return { ...buildMajorCard(id), uid: `X${id}` };
    return null;
  }
  const minM = code.match(/^([SWPC])(10|[1-9]|[PNQK])$/);
  if (minM) {
    const suit = SUIT_BY_LETTER[minM[1]];
    const rank = RANK_BY_TOKEN[minM[2]];
    return {
      uid: `${minM[1]}${minM[2]}`,
      type: 'minor',
      suit,
      rank,
      label: RANK_LABELS[rank] || String(rank)
    };
  }
  return null;
}

export function buildCanonicalDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (let rank = 1; rank <= 14; rank++) {
      const c = { uid: '', type: 'minor', suit, rank, label: RANK_LABELS[rank] };
      c.uid = cardCode(c);
      deck.push(c);
    }
  }
  for (let id = 0; id < 22; id++) {
    const m = buildMajorCard(id);
    m.uid = `X${id}`;
    deck.push(m);
  }
  return deck;
}

export function normalizeCard(c) {
  if (!c) return null;
  const code = cardCode(c);
  if (c.uid) return { ...c };
  return { ...c, uid: code };
}

// ============================================================================
// PLAYER & GAME STATE CREATION / CLONING
// ============================================================================
export function createEmptyPlayer({ id, name, pathwayId = 0, seq = 9, isHuman = false, brain = null }) {
  return {
    id,
    name: name || (isHuman ? 'You' : `Seat #${id + 1}`),
    isHuman: !!isHuman,
    brain,
    pathwayId,
    seq,
    seqRounds: 0,
    actingDone: false,
    safeRoundsCount: 0,
    abilityUsed: false,
    abilityCastsThisSeq: 0,
    ascendedThisRound: false,
    skipNextTurn: false,
    skippedThisRound: false,
    bagLostThisRound: false,
    targetedThisRound: false,
    lostCardThisRound: false,
    playedAttackThisRound: false,
    exiledBagUids: [], // Persists across rounds (Secrets Sorcerer P1S4)
    pageTrapUids: [],    // Single-card Page Traps (Bizarro Sorcerer P0S4)
    mods: {},
    faceCounts: { K: 0, Q: 0, N: 0, P: 0 },
    hand: [],
    bag: []
  };
}

function cloneMods(mods) {
  if (!mods) return {};
  const out = {};
  for (const k of Object.keys(mods)) {
    const v = mods[k];
    out[k] = Array.isArray(v) ? [...v] : v;
  }
  return out;
}

export function cloneState(state) {
  return {
    ...state,
    trumpCard: state.trumpCard ? { ...state.trumpCard } : null,
    deck: (state.deck || []).map(c => ({ ...c })),
    grave: (state.grave || []).map(c => ({ ...c })),
    centerDraft: (state.centerDraft || []).map(c => ({ ...c })),
    draftOrder: [...(state.draftOrder || [])],
    trickOrder: [...(state.trickOrder || [])],
    bagDoneSeats: [...(state.bagDoneSeats || [])],
    ascendDoneSeats: [...(state.ascendDoneSeats || [])],
    trickPlays: (state.trickPlays || []).map(tp => ({ ...tp, card: { ...tp.card } })),
    roundMods: { ...(state.roundMods || {}) },
    revealed: { ...(state.revealed || {}) },
    pending: state.pending ? JSON.parse(JSON.stringify(state.pending)) : null,
    pendingQueue: (state.pendingQueue || []).map(item => JSON.parse(JSON.stringify(item))),
    netlistLog: [...(state.netlistLog || [])],
    logs: [...(state.logs || [])],
    players: (state.players || []).map(p => ({
      ...p,
      hand: (p.hand || []).map(c => ({ ...c })),
      bag: (p.bag || []).map(c => ({ ...c })),
      exiledBagUids: [...(p.exiledBagUids || [])],
      pageTrapUids: [...(p.pageTrapUids || [])],
      mods: cloneMods(p.mods),
      faceCounts: { ...(p.faceCounts || { K: 0, Q: 0, N: 0, P: 0 }) }
    }))
  };
}

export function createInitialState({
  playerCount = 3,
  pathways = null,
  humanSeats = [0],
  names = null,
  brains = null,
  seed = 42,
  handLimitMode = '10-7'
} = {}) {
  const state = {
    version: 2,
    seed: seed >>> 0,
    rngState: seed >>> 0,
    handLimitMode,
    round: 1,
    dealerIdx: 0,
    phase: 'BAG', // BAG | DRAFT | TRICK | TRICK_REWARD | ASCEND | TRIM | GAME_OVER
    activeSeat: 0,
    bagDoneSeats: [],
    ascendDoneSeats: [],
    draftOrder: [],
    draftTurnIdx: 0,
    trickOrder: [],
    trickTurnIdx: 0,
    trickPlays: [],
    trickWinnerId: null,
    winnerId: null,
    trumpCard: null,
    centerDraft: [],
    deck: [],
    grave: [],
    roundMods: {},
    revealed: {},
    pending: null,
    pendingQueue: [],
    netlistLog: [],
    logs: [],
    players: []
  };

  // Assign pathways deterministically if not provided
  const pwPool = shuffleDeterministic(PATHWAYS.map(p => p.id), state);
  const chosenPathways = pathways && pathways.length >= playerCount
    ? pathways.slice(0, playerCount)
    : pwPool.slice(0, playerCount);

  const humanSet = new Set(humanSeats || []);
  for (let i = 0; i < playerCount; i++) {
    state.players.push(createEmptyPlayer({
      id: i,
      name: names?.[i] || (humanSet.has(i) ? 'You' : `${PATHWAYS[chosenPathways[i]].arcana} Bot #${i + 1}`),
      pathwayId: chosenPathways[i],
      seq: 9,
      isHuman: humanSet.has(i),
      brain: brains?.[i] || null
    }));
  }

  // Shuffle full 78-card deck
  state.deck = shuffleDeterministic(buildCanonicalDeck(), state);

  // Emit Setup Netlist Header
  const seatSpec = state.players.map(p => `${pCode(p.id)}: z${p.pathwayId}`).join(', ');
  state.netlistLog.push(`G= ${seatSpec}; mode=${handLimitMode}; seed=${state.seed}`);

  // Deal 7 cards to each player
  for (const p of state.players) {
    const dealt = state.deck.splice(0, 7);
    p.hand.push(...dealt);
    state.netlistLog.push(`${pCode(p.id)}: ${dealt.map(c => '+' + cardCode(c)).join(',')}`);
  }

  state.netlistLog.push('R1=');
  state.activeSeat = 0;
  return state;
}

// ============================================================================
// CORE ATOMIC HELPERS (Always deterministic, always return netlist deltas)
// ============================================================================
export function pickWorstCardIdx(hand, seq = 9) {
  if (!hand || hand.length === 0) return -1;
  const nextSeq = Math.max(1, seq - 1);
  let worstIdx = 0;
  let worstSc = 999;
  for (let i = 0; i < hand.length; i++) {
    const c = hand[i];
    let sc;
    if (c.type === 'major') {
      sc = (c.majorId === 19 || c.majorId === 17 || c.majorId === 9) ? 12
        : (c.majorId === 10 || c.majorId === 11) ? 8
          : 4;
    } else if (c.rank === 10) {
      sc = 24;
    } else if (c.rank === 1) {
      sc = 21;
    } else if (c.rank === seq) {
      sc = 19;
    } else if (c.rank === 2 && seq >= 2) {
      sc = 16;
    } else if (c.rank === nextSeq) {
      sc = 14;
    } else if (c.rank === 3 && seq <= 5) {
      sc = 13;
    } else if (c.rank === 12) {
      sc = 11;
    } else if (c.rank === 13) {
      sc = 10;
    } else if (c.rank <= seq) {
      sc = c.suit === 'pentacles' ? 11 : 8;
    } else {
      sc = c.suit === 'pentacles' ? 6 : 2;
    }
    if (sc < worstSc) {
      worstSc = sc;
      worstIdx = i;
    }
  }
  return worstIdx;
}

export function drawFromDeck(state, count = 1) {
  const drawn = [];
  for (let i = 0; i < count; i++) {
    if (state.deck.length === 0 && state.grave.length > 0) {
      state.deck = shuffleDeterministic(state.grave, state);
      state.grave = [];
    }
    if (state.deck.length > 0) {
      drawn.push(state.deck.shift());
    }
  }
  return drawn;
}

export function drawForPlayer(state, player, count = 1, tokens = null) {
  const drawn = drawFromDeck(state, count);
  if (drawn.length > 0) {
    player.hand.push(...drawn);
    if (tokens) {
      tokens.push(`${pCode(player.id)}: ${drawn.map(c => '+' + cardCode(c)).join(',')}`);
    }
  }
  return drawn;
}

export function markDigested(state, player, reason = '', tokens = null) {
  if (!player || player.actingDone) return false;
  player.actingDone = true;
  if (tokens) tokens.push(digestionCode(player));
  if (state.logs) {
    const nextId = (state.logs[0]?.id || 0) + 1;
    state.logs.unshift({
      id: nextId,
      text: `${player.name} digested Sequence ${player.seq} (${PATHWAYS[player.pathwayId]?.seqs[player.seq]?.name}): ${reason}`,
      tone: 'emerald',
      code: digestionCode(player)
    });
  }
  return true;
}

export function getActiveOpponents(state, actorId) {
  return state.players.filter(p => p.id !== actorId && !p.skippedThisRound);
}

export function resolveTarget(state, actorId, targetId = null) {
  const opps = getActiveOpponents(state, actorId);
  if (targetId != null) {
    const found = opps.find(o => o.id === targetId);
    if (found) return found;
  }
  return opps[0] || null;
}

export function findCardIndexInZone(zone, codeOrUid) {
  if (!zone || !codeOrUid) return -1;
  const norm = String(codeOrUid).trim().toUpperCase();
  return zone.findIndex(c => c.uid === codeOrUid || cardCode(c).toUpperCase() === norm);
}

export function removeCardFromZone(zone, codeOrUid) {
  const idx = findCardIndexInZone(zone, codeOrUid);
  if (idx === -1) return null;
  return zone.splice(idx, 1)[0];
}

export function isCardExiled(player, card) {
  if (!player || !card) return false;
  const code = cardCode(card);
  if (player.mods?.protectedBagUid && (player.mods.protectedBagUid === card.uid || player.mods.protectedBagUid === code)) {
    return true;
  }
  if (!player.exiledBagUids?.length) return false;
  return player.exiledBagUids.includes(card.uid) || player.exiledBagUids.includes(code);
}

export function trackGainedCards(player, cards) {
  if (!player || !cards) return;
  const list = Array.isArray(cards) ? cards : [cards];
  if (!player.mods) player.mods = {};
  if (!Array.isArray(player.mods.gainedCodes)) player.mods.gainedCodes = [];
  for (const c of list) {
    if (!c) continue;
    const code = typeof c === 'string' ? c : cardCode(c);
    if (code && !player.mods.gainedCodes.includes(code)) player.mods.gainedCodes.push(code);
  }
}

export function isCardPageTrap(player, card) {
  if (!player || !card) return false;
  if (card.rank === 11) return true;
  if (player.mods?.despairTraps) return true;
  if (player.pageTrapUids?.length) {
    const code = cardCode(card);
    return player.pageTrapUids.includes(card.uid) || player.pageTrapUids.includes(code);
  }
  return false;
}

// ============================================================================
// FULL BOARD SNAPSHOT SERIALIZER / DESERIALIZER (FEN-style Netlist)
// Guarantees the complete board state is 100% defined by netlist text alone!
// ============================================================================
function encodeList(cards) {
  return `[${(cards || []).map(cardCode).join(',')}]`;
}

function decodeCardList(str) {
  if (!str) return [];
  const inner = str.replace(/^\[|\]$/g, '').trim();
  if (!inner) return [];
  return inner.split(',').map(x => makeCardFromCode(x.trim())).filter(Boolean);
}

export function stateToNetlist(state) {
  const lines = [];
  const rmJson = Object.keys(state.roundMods || {}).length > 0 ? JSON.stringify(state.roundMods) : '{}';
  lines.push(
    `S= R${state.round} PH=${state.phase} DL=${pCode(state.dealerIdx)} ACT=${pCode(state.activeSeat)} ` +
    `MODE=${state.handLimitMode || '10-7'} RNG=${state.rngState >>> 0} ` +
    `T=${state.trumpCard ? cardCode(state.trumpCard) : 'NONE'} ` +
    `D=${encodeList(state.centerDraft)} G=${encodeList(state.grave)} K=${encodeList(state.deck)} ` +
    `DO=[${(state.draftOrder || []).join(',')}] DI=${state.draftTurnIdx || 0} ` +
    `TO=[${(state.trickOrder || []).join(',')}] TI=${state.trickTurnIdx || 0} ` +
    `TW=${state.trickWinnerId == null ? 'NONE' : state.trickWinnerId} ` +
    `WIN=${state.winnerId == null ? 'NONE' : state.winnerId} ` +
    `PD=[${(state.bagDoneSeats || []).join(',')}] AD=[${(state.ascendDoneSeats || []).join(',')}] ` +
    `RM=${rmJson}`
  );
  for (const p of state.players) {
    const modsJson = Object.keys(p.mods || {}).length > 0 ? JSON.stringify(p.mods) : '{}';
    lines.push(
      `P${p.id + 1}= z${p.pathwayId} q${p.seq} sr=${p.seqRounds || 0} hum=${p.isHuman ? 1 : 0} ` +
      `dig=${p.actingDone ? 1 : 0} ab=${p.abilityUsed ? 1 : 0} asc=${p.ascendedThisRound ? 1 : 0} ` +
      `skp=${p.skippedThisRound ? 1 : 0} skn=${p.skipNextTurn ? 1 : 0} ` +
      `safe=${p.safeRoundsCount || 0} atk=${p.playedAttackThisRound ? 1 : 0} ` +
      `pl=${p.bagLostThisRound ? 1 : 0} lc=${p.lostCardThisRound ? 1 : 0} tg=${p.targetedThisRound ? 1 : 0} ` +
      `H=${encodeList(p.hand)} B=${encodeList(p.bag)} ` +
      `EX=[${(p.exiledBagUids || []).join(',')}] PT=[${(p.pageTrapUids || []).join(',')}] ` +
      `M=${modsJson}`
    );
  }
  if (state.trickPlays?.length > 0) {
    lines.push(`TP= ${JSON.stringify(state.trickPlays.map(tp => ({
      ...tp,
      card: cardCode(tp.card)
    })))}`);
  }
  if (state.pending) {
    lines.push(`WAIT= ${JSON.stringify(state.pending)}`);
  }
  if (state.pendingQueue?.length > 0) {
    lines.push(`QUEUE= ${JSON.stringify(state.pendingQueue)}`);
  }
  return lines.join('\n');
}

export function netlistToState(snapshotText) {
  const lines = String(snapshotText || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const state = {
    version: 2,
    seed: 0,
    rngState: 1,
    handLimitMode: '10-7',
    round: 1,
    dealerIdx: 0,
    phase: 'TRICK',
    activeSeat: 0,
    bagDoneSeats: [],
    ascendDoneSeats: [],
    draftOrder: [],
    draftTurnIdx: 0,
    trickOrder: [],
    trickTurnIdx: 0,
    trickPlays: [],
    trickWinnerId: null,
    winnerId: null,
    trumpCard: null,
    centerDraft: [],
    deck: [],
    grave: [],
    roundMods: {},
    revealed: {},
    pending: null,
    pendingQueue: [],
    netlistLog: [],
    logs: [],
    players: []
  };

  for (const line of lines) {
    if (line.startsWith('S=')) {
      const getVal = (key) => {
        const m = line.match(new RegExp(`\\b${key}=([^\\s]+)`));
        return m ? m[1] : null;
      };
      const rmIdx = line.indexOf(' RM=');
      if (rmIdx !== -1) {
        try { state.roundMods = JSON.parse(line.slice(rmIdx + 4)); } catch (_) { state.roundMods = {}; }
      }
      const rM = line.match(/\bR(\d+)\b/);
      if (rM) state.round = parseInt(rM[1], 10);
      state.phase = getVal('PH') || 'TRICK';
      const dl = getVal('DL');
      if (dl) state.dealerIdx = Math.max(0, parseInt(dl.replace('#', ''), 10) - 1);
      const act = getVal('ACT');
      if (act) state.activeSeat = Math.max(0, parseInt(act.replace('#', ''), 10) - 1);
      state.handLimitMode = getVal('MODE') || '10-7';
      const rng = getVal('RNG');
      if (rng) state.rngState = parseInt(rng, 10) >>> 0;
      const tVal = getVal('T');
      state.trumpCard = tVal && tVal !== 'NONE' ? makeCardFromCode(tVal) : null;
      state.centerDraft = decodeCardList(getVal('D'));
      state.grave = decodeCardList(getVal('G'));
      state.deck = decodeCardList(getVal('K'));
      const parseIntList = (v) => {
        if (!v) return [];
        const inner = v.replace(/^\[|\]$/g, '').trim();
        return inner ? inner.split(',').map(n => parseInt(n, 10)).filter(n => !Number.isNaN(n)) : [];
      };
      state.draftOrder = parseIntList(getVal('DO'));
      state.draftTurnIdx = parseInt(getVal('DI') || '0', 10);
      state.trickOrder = parseIntList(getVal('TO'));
      state.trickTurnIdx = parseInt(getVal('TI') || '0', 10);
      const tw = getVal('TW');
      state.trickWinnerId = tw && tw !== 'NONE' ? parseInt(tw, 10) : null;
      const win = getVal('WIN');
      state.winnerId = win && win !== 'NONE' ? parseInt(win, 10) : null;
      state.bagDoneSeats = parseIntList(getVal('PD'));
      state.ascendDoneSeats = parseIntList(getVal('AD'));
    } else if (/^P\d+=/.test(line)) {
      const seatM = line.match(/^P(\d+)=/);
      const id = parseInt(seatM[1], 10) - 1;
      const zM = line.match(/\bz(\d+)\b/);
      const qM = line.match(/\bq(\d+)\b/);
      const getVal = (key) => {
        const m = line.match(new RegExp(`\\b${key}=([^\\s]+)`));
        return m ? m[1] : null;
      };
      const p = createEmptyPlayer({
        id,
        name: id === 0 ? 'You' : `Seat #${id + 1}`,
        pathwayId: zM ? parseInt(zM[1], 10) : 0,
        seq: qM ? parseInt(qM[1], 10) : 9,
        isHuman: getVal('hum') === '1'
      });
      p.seqRounds = parseInt(getVal('sr') || '0', 10);
      p.actingDone = getVal('dig') === '1';
      p.abilityUsed = getVal('ab') === '1';
      p.ascendedThisRound = getVal('asc') === '1';
      p.skippedThisRound = getVal('skp') === '1';
      p.skipNextTurn = getVal('skn') === '1';
      p.safeRoundsCount = parseInt(getVal('safe') || '0', 10);
      p.playedAttackThisRound = getVal('atk') === '1';
      p.bagLostThisRound = getVal('pl') === '1';
      p.lostCardThisRound = getVal('lc') === '1';
      p.targetedThisRound = getVal('tg') === '1';
      p.hand = decodeCardList(getVal('H'));
      p.bag = decodeCardList(getVal('B'));
      const parseStrList = (v) => {
        if (!v) return [];
        const inner = v.replace(/^\[|\]$/g, '').trim();
        return inner ? inner.split(',').map(x => x.trim()).filter(Boolean) : [];
      };
      p.exiledBagUids = parseStrList(getVal('EX'));
      p.pageTrapUids = parseStrList(getVal('PT'));
      const mIdx = line.indexOf(' M=');
      if (mIdx !== -1) {
        try { p.mods = JSON.parse(line.slice(mIdx + 3)); } catch (_) { p.mods = {}; }
      }
      state.players[id] = p;
    } else if (line.startsWith('TP=')) {
      try {
        const arr = JSON.parse(line.slice(3).trim());
        state.trickPlays = arr.map(tp => ({ ...tp, card: makeCardFromCode(tp.card) })).filter(tp => tp.card);
      } catch (_) { state.trickPlays = []; }
    } else if (line.startsWith('WAIT=')) {
      try { state.pending = JSON.parse(line.slice(5).trim()); } catch (_) { state.pending = null; }
    } else if (line.startsWith('QUEUE=')) {
      try { state.pendingQueue = JSON.parse(line.slice(6).trim()); } catch (_) { state.pendingQueue = []; }
    }
  }
  return state;
}

export { cardCode, cardShortName, pCode, ROMAN };
