/**
 * Fogged State & Relational Action Feature Extractors for Browser Actor-Critic RL (v3).
 *
 * Tiers:
 *   - Small  : obs=64,  h1=64,  h2=32, act=52, actHid=48  (~10.5K params)
 *   - Medium : obs=92,  h1=96,  h2=48, act=54, actHid=56  (~19.8K params)
 *   - Large  : obs=140, h1=128, h2=64, act=56, actHid=64  (~35.1K params)
 *
 * Every tier receives rich, strictly fog-respecting game state + relational action features:
 *  - Fog-legal unseen card counting (remaining p.seq, nextSeq, 10s, Aces/2s, Knights/Queens)
 *  - Multi-step BAG pipeline (hand+bag plan, nextSeq / seq-2 preloading, dead Bag eviction)
 *  - Rule-derived 198-Ability Effect Archetypes (parsed directly from PATHWAYS ability text)
 *  - Exact 5-bit Major Arcana Chaos ID + fixed reactive INTERRUPT (PASS vs Block vs FIG vs :z vs :X)
 * with ZERO heuristic score leakage!
 */
import { PATHWAYS, SUITS, getCardSuit } from '../../data/constants.js';
import { cardCode, isNumberCard, isFaceCard } from '../../utils/cards.js';
import {
  getHandLimit,
  getUndigestedCost,
  findValidAscensionSubset,
  evaluateTrickWinner
} from '../../utils/rules.js';

export const TIER_DIMS = {
  small:  { inSize: 64,  hidSize: 64,  h2Size: 32, actSize: 52, actHidSize: 48, outSize: 52 },
  medium: { inSize: 92,  hidSize: 96,  h2Size: 48, actSize: 54, actHidSize: 56, outSize: 54 },
  large:  { inSize: 140, hidSize: 128, h2Size: 64, actSize: 56, actHidSize: 64, outSize: 56 }
};

// ============================================================================
// RULE-DERIVED 198-ABILITY EFFECT ARCHETYPES (parsed from PATHWAYS text, zero heuristics!)
// ============================================================================
const ABILITY_ARCHETYPE = new Map();
for (const pw of PATHWAYS) {
  for (let seq = 1; seq <= 9; seq++) {
    const s = pw.seqs?.[seq];
    if (!s?.tag) continue;
    const txt = String(s.ability || '');
    const drawsCards = /\b(draw|take|pull|search|steal|reclaim|retrieve|scry|reveal the top|add .* to hand|gives you)\b/i.test(txt) ? 1 : 0;
    const attacksOpp = /\b(destroy|force|opponent.*discard|every opponent.*loses|rival.*bag|rival.*hand|steal|penalty|halve|abolish|lock|forbid|swap 1 .* opponent)\b/i.test(txt) ? 1 : 0;
    const modifiesOwnBag = /\b(your bag|own bag|into bag|into your bag|from your bag|bag card|replacing 1 if full|tuck)\b/i.test(txt) ? 1 : 0;
    const boostsTrick = /(\+\d\b|\btrump\b|\bwin\b|\binvert\b|\btrick value\b|\blead\b|\bdouble\b|\bdisguise\b|\bcounts as\b)/i.test(txt) ? 1 : 0;
    const costsHandCard = /\b(discard 1|give 1|sacrifice|swap 1 hand|put 1 card from your hand)\b/i.test(txt) ? 1 : 0;
    ABILITY_ARCHETYPE.set(s.tag, { drawsCards, attacksOpp, modifiesOwnBag, boostsTrick, costsHandCard });
  }
}

export function getAbilityArchetype(pathwayId, seq) {
  const tag = PATHWAYS[pathwayId]?.seqs?.[seq]?.tag;
  return (tag && ABILITY_ARCHETYPE.get(tag)) || { drawsCards: 0, attacksOpp: 0, modifiesOwnBag: 0, boostsTrick: 0, costsHandCard: 0 };
}

export function cardUidId(c) {
  if (!c) return -1;
  if (c.type === 'major') return 56 + (c.majorId ?? 0);
  const s = SUITS.indexOf(c.suit);
  if (s < 0) return -1;
  return s * 14 + Math.max(0, Math.min(13, (c.rank || 1) - 1));
}

export const CARD_LOC = {
  DECK_OR_UNKNOWN: 0,
  SELF_HAND: 1,
  SELF_BAG: 2,
  OPP_HAND: 3,
  OPP_BAG: 4,
  GRAVE: 5,
  TRUMP: 6,
  CENTER: 7
};
export const CARD_LOC_N = 8;

const SUIT_INDEX = { swords: 0, wands: 1, pentacles: 2, cups: 3 };

function suitIdx(s) {
  return SUIT_INDEX[s] ?? -1;
}

/** Minimum distance from any non-empty Bag subset sum to target seq (0 = ready!). */
function bagMinGap(bag, seq, mods = {}) {
  if (!bag?.length) return Math.min(9, seq);
  if (findValidAscensionSubset(bag, seq, mods)) return 0;
  const nums = [];
  for (const c of bag) {
    if (isNumberCard(c)) nums.push(c.rank);
    else if (c.type === 'minor' && c.rank === 10 && mods?.astronomerWild) nums.push(1);
  }
  if (!nums.length) return Math.min(9, seq);
  let bestGap = seq;
  const m = 1 << Math.min(nums.length, 6);
  for (let mask = 1; mask < m; mask++) {
    let sum = 0;
    for (let i = 0; i < Math.min(nums.length, 6); i++) {
      if (mask & (1 << i)) sum += nums[i];
    }
    const g = Math.abs(seq - sum);
    if (g < bestGap) bestGap = g;
  }
  return Math.min(9, bestGap);
}

/**
 * Rule-based check: can `bag + hand` form a legal ascension subset for `targetSeq`
 * using at most `maxSlots` total Bag cards? Returns Set of hand card uids needed (or null).
 */
function findHandBagPlanUids(bag, hand, targetSeq, mods = {}) {
  const maxP = mods?.maxBag || 3;
  if (targetSeq < 1 || maxP <= 0) return null;
  if (findValidAscensionSubset(bag || [], targetSeq, mods)) return new Set();
  const bPool = (bag || []).filter(c => c.type === 'minor' && (c.rank <= 10 || (mods?.alchemistFaceWild && isFaceCard(c))));
  const hPool = (hand || []).filter(c => c.type === 'minor' && (c.rank <= 10 || (mods?.alchemistFaceWild && isFaceCard(c))));
  if (hPool.length === 0) return null;

  // 1-card from hand + subset of bag
  for (const hc of hPool) {
    if (findValidAscensionSubset([hc], targetSeq, mods)) return new Set([hc.uid]);
    for (let i = 0; i < bPool.length; i++) {
      if (findValidAscensionSubset([bPool[i], hc], targetSeq, mods)) return new Set([hc.uid]);
      if (maxP >= 3) {
        for (let j = i + 1; j < bPool.length; j++) {
          if (findValidAscensionSubset([bPool[i], bPool[j], hc], targetSeq, mods)) return new Set([hc.uid]);
        }
      }
    }
  }
  // 2-cards from hand (+ optional 1 from bag) if hand stays >=1 or we can tuck 2
  if (maxP >= 2 && hPool.length >= 2) {
    for (let i = 0; i < hPool.length; i++) {
      for (let j = i + 1; j < hPool.length; j++) {
        const pair = [hPool[i], hPool[j]];
        if (findValidAscensionSubset(pair, targetSeq, mods)) return new Set([hPool[i].uid, hPool[j].uid]);
        if (maxP >= 3) {
          for (const bc of bPool) {
            if (findValidAscensionSubset([bc, ...pair], targetSeq, mods)) return new Set([hPool[i].uid, hPool[j].uid]);
          }
        }
      }
    }
  }
  return null;
}

/** Count fog-legal visible copies of each minor rank (1..14) from `seat`'s POV. */
function countSeenRanks(state, seat) {
  const seen = new Uint8Array(15);
  const mark = (c) => {
    if (c && c.type === 'minor' && c.rank >= 1 && c.rank <= 14) seen[c.rank]++;
  };
  const me = state?.players?.[seat];
  for (const c of me?.hand || []) mark(c);
  for (const c of me?.bag || []) mark(c);
  for (const c of state?.grave || []) mark(c);
  if (state?.trumpCard) mark(state.trumpCard);
  for (const c of state?.centerDraft || []) mark(c);
  for (const tp of state?.trickPlays || []) mark(tp?.card);
  return seen;
}

/** Check whether playing `card` into the current trick would currently take the lead. */
function cardBeatsCurrentTrick(state, seat, card) {
  if (!card || card.type === 'major') return false;
  const p = state.players?.[seat];
  if (!p) return false;
  const plays = state.trickPlays || [];
  const rm = state.roundMods || {};
  const m = p.mods || {};
  const isFace = isFaceCard(card);
  if (isFace && !(m.ironBloodedKnight && (card.rank === 12 || card.rank === 14)) && !(m.knowledgeMoorKing && card.rank === 14)) {
    return false;
  }
  let effSuit = getCardSuit(card);
  if (m.disguiseSuit && SUIT_INDEX[m.disguiseSuit] != null) effSuit = m.disguiseSuit;
  else if (m.copyTrickSuit && SUIT_INDEX[m.copyTrickSuit] != null) effSuit = m.copyTrickSuit;
  else if (m.countsAsTrump && state.trumpCard) effSuit = getCardSuit(state.trumpCard) || effSuit;
  else if (m.cupsAreTrump && card.suit === 'cups' && state.trumpCard) effSuit = getCardSuit(state.trumpCard) || effSuit;
  else if (m.seafarerLeadTrump && plays.length === 0 && state.trumpCard) effSuit = getCardSuit(state.trumpCard) || effSuit;

  let effValue = card.rank;
  let isTenOverride = card.rank === 10 && !rm.noTenOverride && !rm.abolishTrump;
  if (m.degenerateTen) { effValue = 10; isTenOverride = true; }
  else if (m.ironBloodedKnight && (card.rank === 12 || card.rank === 14)) { effValue = 11; }
  else if (m.knowledgeMoorKing && card.rank === 14) { effValue = 10; }
  else if (card.rank <= 9) {
    let bonus = m.trickBonus || 0;
    if (m.barbarianLowBonus && card.rank <= 6) bonus += m.barbarianLowBonus;
    if (m.folkLeadExtra && plays.length === 0) bonus += m.folkLeadExtra;
    if (m.nightOwlLastBonus && plays.length >= (state.trickOrder?.length || 2) - 1) bonus += 1;
    if (m.biologistBagBonus) bonus += Math.min(4, p.bag?.length || 0);
    if (m.sunBoost && (card.suit === 'cups' || card.suit === 'pentacles')) bonus += m.sunBoost;
    if (m.worldTrickBonus) bonus += m.worldTrickBonus;
    if (m.corpseTopGraveBonus && state.grave?.[0] && getCardSuit(state.grave[0]) === effSuit) bonus += m.corpseTopGraveBonus;
    if (m.jackpotBoost && state.trumpCard && (effSuit === getCardSuit(state.trumpCard) || card.rank === state.trumpCard.rank)) {
      effValue = Math.min(10, effValue + 4);
    } else {
      effValue = Math.min(9, effValue + bonus);
    }
    const pen = (m.trickPenalty || 0) + (m.nonTrumpPenalty && effSuit !== getCardSuit(state.trumpCard) ? m.nonTrumpPenalty : 0);
    effValue = Math.max(1, effValue - pen);
    if (m.entropyHalve) effValue = Math.max(1, Math.floor(effValue / 2));
  }

  const candPlay = {
    playerId: seat,
    card,
    effSuit,
    effValue,
    isTenOverride,
    countsAsLead: !!m.countsAsLead,
    winsTies: !!m.winsTies,
    astronomerTenAsAce: !!(m.astronomerWild && card.rank === 10),
    ironBloodedWin: !!(m.ironBloodedKnight && (card.rank === 12 || card.rank === 14)),
    knowledgeMoorWin: !!(m.knowledgeMoorKing && card.rank === 14)
  };
  if (plays.length === 0) {
    const ts = state.trumpCard ? getCardSuit(state.trumpCard) : null;
    return isTenOverride || effValue >= 8 || (ts && effSuit === ts && effValue >= 5);
  }
  const simPlays = [...plays, candPlay];
  const winner = evaluateTrickWinner(simPlays, state.trumpCard, rm);
  return winner?.playerId === seat;
}

/** Build fogged 78-card location map from seat's POV (kept for compatibility). */
export function buildCardLocations(state, seat) {
  const loc = new Uint8Array(78);
  const mark = (c, code) => {
    const id = cardUidId(c);
    if (id >= 0 && id < 78) loc[id] = code;
  };
  const me = state?.players?.[seat];
  const opp = (state?.players || []).find(o => o.id !== seat);
  for (const c of me?.hand || []) mark(c, CARD_LOC.SELF_HAND);
  for (const c of me?.bag || []) mark(c, CARD_LOC.SELF_BAG);
  const knownHand = state?.knownOppHands?.[opp?.id] || opp?.knownHand || [];
  const knownBag = state?.knownOppBags?.[opp?.id] || opp?.knownBag || [];
  for (const c of knownHand) mark(c, CARD_LOC.OPP_HAND);
  for (const c of knownBag) mark(c, CARD_LOC.OPP_BAG);
  for (const c of state?.grave || []) mark(c, CARD_LOC.GRAVE);
  if (state?.trumpCard) mark(state.trumpCard, CARD_LOC.TRUMP);
  for (const c of state?.centerDraft || []) mark(c, CARD_LOC.CENTER);
  for (const tp of state?.trickPlays || []) {
    if (tp?.card) mark(tp.card, CARD_LOC.GRAVE);
  }
  return loc;
}

/**
 * Shared 64-dim core fogged state vector (used by Small, and prefix of Medium & Large).
 */
function fillCoreObs(v, state, seat, handLimitMode = '10-7') {
  const p = state?.players?.[seat];
  if (!p) return;
  const opps = (state.players || []).filter(o => o.id !== seat);
  const bestOpp = opps.length
    ? opps.reduce((best, o) => (o.seq < best.seq ? o : best), opps[0])
    : null;
  const cap = getHandLimit(p.seq, handLimitMode);
  const ascPool = p.mods?.handAscend ? [...(p.bag || []), ...(p.hand || [])] : (p.bag || []);
  const readySubset = findValidAscensionSubset(ascPool, p.seq, p.mods || {});
  const canAsc = readySubset ? 1 : 0;
  const undigCost = getUndigestedCost(p);
  const trumpSuit = state.trumpCard ? getCardSuit(state.trumpCard) : null;
  const plays = state.trickPlays || [];
  const rm = state.roundMods || {};

  // [0..9] Core game progress & resource ratios
  v[0] = (p.seq ?? 9) / 9;
  v[1] = (bestOpp?.seq ?? 9) / 9;
  v[2] = ((bestOpp?.seq ?? 9) - (p.seq ?? 9)) / 9; // positive = I am ahead!
  v[3] = Math.min(1.2, (p.hand?.length || 0) / Math.max(1, cap));
  v[4] = Math.min(1.5, (p.bag?.length || 0) / 3);
  v[5] = Math.min(1.2, (bestOpp?.hand?.length || 0) / 8);
  v[6] = Math.min(1.5, (bestOpp?.bag?.length || 0) / 3);
  v[7] = Math.min(1, (state.deck?.length || 0) / 78);
  v[8] = Math.min(1, (state.grave?.length || 0) / 40);
  v[9] = Math.min(1, (state.round || 1) / 25);

  // [10..19] Acting, digestion decay (v2.2), ability & turn status
  v[10] = p.actingDone ? 1 : 0;
  v[11] = bestOpp?.actingDone ? 1 : 0;
  v[12] = Math.min(1, (p.seqRounds || 0) / 3);
  v[13] = undigCost / 3;
  v[14] = p.abilityUsed ? 1 : 0;
  v[15] = bestOpp?.abilityUsed ? 1 : 0;
  v[16] = canAsc;
  v[17] = p.ascendedThisRound ? 1 : 0;
  v[18] = p.skippedThisRound ? 1 : 0;
  v[19] = bestOpp?.skippedThisRound ? 1 : 0;

  // [20..26] Phase one-hot (7)
  const ph = String(state.phase || '').toUpperCase();
  if (state.pending) v[26] = 1;
  else if (ph === 'BAG' || ph === 'BAG_ADD') v[20] = 1;
  else if (ph === 'DRAFT') v[21] = 1;
  else if (ph === 'TRICK') v[22] = 1;
  else if (ph === 'TRICK_REWARD' || ph === 'GAMBLE') v[23] = 1;
  else if (ph === 'ASCEND') v[24] = 1;
  else v[25] = 1;

  // [27..32] Trump Suit one-hot (5) + Trump rank
  if (trumpSuit === 'swords') v[27] = 1;
  else if (trumpSuit === 'wands') v[28] = 1;
  else if (trumpSuit === 'pentacles') v[29] = 1;
  else if (trumpSuit === 'cups') v[30] = 1;
  else if (trumpSuit === 'major') v[31] = 1;
  v[32] = state.trumpCard?.type === 'minor' ? (state.trumpCard.rank || 0) / 14 : (state.trumpCard ? 0.75 : 0);

  // [33..43] Current Trick state
  const nOrder = Math.max(2, state.trickOrder?.length || state.players?.length || 2);
  v[33] = plays.length / nOrder;
  v[34] = plays.length === 0 ? 1 : 0;
  v[35] = plays.length >= nOrder - 1 ? 1 : 0;
  if (plays.length > 0) {
    const leadS = plays[0].effSuit || getCardSuit(plays[0].card);
    const lsi = suitIdx(leadS);
    if (lsi >= 0) v[36 + lsi] = 1;
    const curW = evaluateTrickWinner(plays, state.trumpCard, rm);
    if (curW) {
      v[40] = Math.min(1.1, (curW.effValue || 0) / 10);
      v[41] = trumpSuit && curW.effSuit === trumpSuit ? 1 : 0;
      v[42] = curW.isTenOverride ? 1 : 0;
      v[43] = curW.playerId === seat ? 1 : 0;
    }
  }

  // [44..47] Bag math & composition
  let bagSum = 0, bagNums = 0, hasPage = 0;
  for (const c of p.bag || []) {
    if (isNumberCard(c)) { bagSum += c.rank; bagNums++; }
    else if (c.type === 'minor' && c.rank === 11) hasPage = 1;
  }
  v[44] = Math.min(1.5, bagSum / 14);
  v[45] = bagMinGap(ascPool, p.seq, p.mods || {}) / 9;
  v[46] = hasPage;
  v[47] = Math.min(1, bagNums / 3);

  // [48..55] Hand composition (suits, faces, majors, 10s, trump matches)
  let cS = 0, cW = 0, cP = 0, cC = 0, cFace = 0, cMaj = 0, cTen = 0, cTrump = 0;
  for (const c of p.hand || []) {
    if (c.type === 'major') {
      cMaj++;
    } else {
      if (c.suit === 'swords') cS++;
      else if (c.suit === 'wands') cW++;
      else if (c.suit === 'pentacles') cP++;
      else if (c.suit === 'cups') cC++;
      if (c.rank >= 11) cFace++;
      if (c.rank === 10) cTen++;
      if (trumpSuit && c.suit === trumpSuit) cTrump++;
    }
  }
  v[48] = Math.min(1, cS / 4);
  v[49] = Math.min(1, cW / 4);
  v[50] = Math.min(1, cP / 4);
  v[51] = Math.min(1, cC / 4);
  v[52] = Math.min(1, cFace / 4);
  v[53] = Math.min(1, cMaj / 3);
  v[54] = Math.min(1, cTen / 2);
  v[55] = Math.min(1, cTrump / 4);

  // [56..63] Fog-legal Card Counting & Multi-Step Pipeline Status (v3!)
  const seen = countSeenRanks(state, seat);
  const mySeq = Math.max(1, Math.min(9, p.seq || 9));
  const nextSeq = Math.max(1, mySeq - 1);
  v[56] = Math.max(0, 4 - seen[mySeq]) / 4; // unseen exact seq keys in deck/opp
  v[57] = Math.max(0, 4 - seen[nextSeq]) / 4; // unseen nextSeq keys
  v[58] = Math.max(0, 4 - seen[10]) / 4; // unseen 10 wildcards
  v[59] = Math.max(0, 8 - seen[1] - seen[2]) / 8; // unseen Aces & Twos
  v[60] = Math.max(0, 8 - seen[12] - seen[13]) / 8; // unseen Knights & Queens
  const planUids = !canAsc ? findHandBagPlanUids(p.bag, p.hand, mySeq, p.mods || {}) : null;
  v[61] = (canAsc || (planUids !== null)) ? 1 : 0; // hand+bag already solves current seq!
  if (readySubset && mySeq > 1) {
    const usedUids = new Set(readySubset.map(c => c.uid));
    const extraBag = (p.bag || []).filter(c => !usedUids.has(c.uid));
    v[62] = findValidAscensionSubset(extraBag, nextSeq, p.mods || {}) ? 1 : 0; // nextSeq already preloaded in Bag!
  }
  v[63] = (bestOpp && bestOpp.seq <= 3 && (bestOpp.bag?.length || 0) >= 1) ? 1 : 0; // imminent rival finish threat!
}

export function extractSmall(state, seat, handLimitMode = '10-7') {
  const v = new Float32Array(TIER_DIMS.small.inSize);
  fillCoreObs(v, state, seat, handLimitMode);
  return v;
}

export function extractMedium(state, seat, handLimitMode = '10-7') {
  const v = new Float32Array(TIER_DIMS.medium.inSize);
  fillCoreObs(v, state, seat, handLimitMode);
  const p = state?.players?.[seat];
  if (!p) return v;

  // [64..85] Own Pathway one-hot (22)
  const pid = p.pathwayId ?? 0;
  if (pid >= 0 && pid < 22) v[64 + pid] = 1;

  // [86..91] Top Grave suit (4) + round mods (invertTrick, abolishTrump/noTrump)
  const topG = state.grave?.[0];
  const gsi = topG ? suitIdx(getCardSuit(topG)) : -1;
  if (gsi >= 0) v[86 + gsi] = 1;
  v[90] = state.roundMods?.invertTrick ? 1 : 0;
  v[91] = (state.roundMods?.abolishTrump || state.roundMods?.noTrumpChariot) ? 1 : 0;
  return v;
}

export function extractLarge(state, seat, handLimitMode = '10-7') {
  const v = new Float32Array(TIER_DIMS.large.inSize);
  fillCoreObs(v, state, seat, handLimitMode);
  const p = state?.players?.[seat];
  if (!p) return v;
  const opps = (state.players || []).filter(o => o.id !== seat);
  const bestOpp = opps.length
    ? opps.reduce((best, o) => (o.seq < best.seq ? o : best), opps[0])
    : null;

  // [64..85] Own Pathway one-hot (22)
  const pid = p.pathwayId ?? 0;
  if (pid >= 0 && pid < 22) v[64 + pid] = 1;

  // [86..107] Leading Opponent Pathway one-hot (22)
  const opid = bestOpp?.pathwayId ?? -1;
  if (opid >= 0 && opid < 22) v[86 + opid] = 1;

  // [108..117] Own Hand number rank histogram (ranks 1..10)
  for (const c of p.hand || []) {
    if (c.type === 'minor' && c.rank >= 1 && c.rank <= 10) {
      v[108 + (c.rank - 1)] = Math.min(1, v[108 + (c.rank - 1)] + 0.5);
    }
  }

  // [118..127] Own Bag number rank histogram (ranks 1..10)
  for (const c of p.bag || []) {
    if (c.type === 'minor' && c.rank >= 1 && c.rank <= 10) {
      v[118 + (c.rank - 1)] = Math.min(1, v[118 + (c.rank - 1)] + 0.5);
    }
  }

  // [128..133] Top Grave suit (4) + Grave top rank + round mods
  const topG = state.grave?.[0];
  const gsi = topG ? suitIdx(getCardSuit(topG)) : -1;
  if (gsi >= 0) v[128 + gsi] = 1;
  v[132] = topG?.type === 'minor' ? (topG.rank || 0) / 14 : (topG ? 0.75 : 0);
  v[133] = state.roundMods?.invertTrick ? 1 : 0;

  // [134..139] Active player buffs & table state
  const m = p.mods || {};
  v[134] = Math.min(1, (m.trickBonus || 0) / 4);
  v[135] = (m.countsAsTrump || m.cupsAreTrump || m.seafarerLeadTrump) ? 1 : 0;
  v[136] = (m.bagImmune || m.handImmune || m.shieldOnce) ? 1 : 0;
  v[137] = (state.roundMods?.abolishTrump || state.roundMods?.noTrumpChariot) ? 1 : 0;
  v[138] = Math.min(1, (state.centerDraft?.length || 0) / 4);
  v[139] = p.mods?.usedAbil ? 1 : 0;
  return v;
}

export function extractObs(tier, state, seat, handLimitMode = '10-7') {
  if (tier === 'large') return extractLarge(state, seat, handLimitMode);
  if (tier === 'medium') return extractMedium(state, seat, handLimitMode);
  return extractSmall(state, seat, handLimitMode);
}

/**
 * Precompute per-state invariants ONCE per decision before scoring all K legal commands.
 * Eliminates Kx redundant subset/gap/handBagPlan scans and reduces O(K^2) play-cost loops to O(K)
 * with bit-for-bit identical feature output!
 */
export function buildActionContext(state, seat, allOpts = null) {
  const p = state?.players?.[seat];
  if (!p) return null;
  const bag = p.bag || [];
  const hand = p.hand || [];
  const mods = p.mods || {};
  const trumpSuit = state.trumpCard ? getCardSuit(state.trumpCard) : null;
  const plays = state.trickPlays || [];
  const leadSuit = plays.length > 0 ? (plays[0].effSuit || getCardSuit(plays[0].card)) : null;
  const isLeading = plays.length === 0;
  const opps = (state.players || []).filter(o => o.id !== seat && !o.skippedThisRound);
  const minOppSeq = opps.length ? Math.min(...opps.map(o => o.seq)) : 9;
  const readySubset = findValidAscensionSubset(bag, p.seq, mods);
  const alreadyCanAscend = !!readySubset;
  const curGap = alreadyCanAscend ? 0 : bagMinGap(bag, p.seq, mods);
  const maxP = mods.maxBag || 3;
  const nextSeq = Math.max(1, (p.seq || 1) - 1);
  const next2Seq = Math.max(1, (p.seq || 1) - 2);
  const handBagPlan = !alreadyCanAscend ? findHandBagPlanUids(bag, hand, p.seq, mods) : null;

  let extraBag = null;
  let nextReady = false;
  if (alreadyCanAscend && p.seq > 1) {
    const usedUids = new Set(readySubset.map(c => c.uid));
    extraBag = bag.filter(c => !usedUids.has(c.uid));
    nextReady = !!findValidAscensionSubset(extraBag, nextSeq, mods);
  }

  const handByCode = new Map();
  const handRankCounts = new Uint8Array(15);
  const handMajById = new Map();
  for (const c of hand) {
    handByCode.set(cardCode(c), c);
    if (c.type === 'major') handMajById.set(c.majorId, c);
    else if (c.rank >= 1 && c.rank <= 14) handRankCounts[c.rank]++;
  }
  const bagByCode = new Map();
  const bagRanks = new Uint8Array(15);
  for (const c of bag) {
    bagByCode.set(cardCode(c), c);
    if (c.type === 'minor' && c.rank >= 1 && c.rank <= 14) bagRanks[c.rank] = 1;
  }
  const draftByCode = new Map();
  for (const c of state.centerDraft || []) draftByCode.set(cardCode(c), c);

  // Precompute O(K) trick-play beat status & minimum winning/dump cost (replaces O(K^2) loop!)
  const playBeats = new Map();
  const playCost = new Map();
  let minWinCost = Infinity, minWinCmd = null, minWinCount = 0;
  let minAnyCost = Infinity, minAnyCmd = null, minAnyCount = 0;

  const calcCost = (c) => {
    if (!c) return 99;
    if (c.type === 'major') return 22;
    if (c.rank === 10) return 20;
    if (c.rank === 12 || c.rank === 13) return 15;
    if (c.rank === 14) return 16;
    if (c.rank === 11) return 12;
    const tPen = (trumpSuit && c.suit === trumpSuit) ? 5 : 0;
    const seqPen = (!alreadyCanAscend && c.rank === p.seq) ? 8 : 0;
    return c.rank + tPen + seqPen;
  };

  if (allOpts?.length && !isLeading) {
    for (const o of allOpts) {
      if (o.category !== 'play') continue;
      const oc = o.meta?.cardCode ? handByCode.get(o.meta.cardCode) || null : null;
      if (!oc) continue;
      const cost = calcCost(oc);
      playCost.set(o.cmd, cost);
      if (cost < minAnyCost) { minAnyCost = cost; minAnyCmd = o.cmd; minAnyCount = 1; }
      else if (cost === minAnyCost) { minAnyCount++; }
      if (oc.type === 'minor') {
        const beats = cardBeatsCurrentTrick(state, seat, oc);
        playBeats.set(o.cmd, beats);
        if (beats) {
          if (cost < minWinCost) { minWinCost = cost; minWinCmd = o.cmd; minWinCount = 1; }
          else if (cost === minWinCost) { minWinCount++; }
        }
      }
    }
  }

  return {
    p, bag, hand, mods, trumpSuit, plays, leadSuit, isLeading, opps, minOppSeq,
    readySubset, alreadyCanAscend, curGap, maxP, nextSeq, next2Seq, handBagPlan,
    extraBag, nextReady, handByCode, handRankCounts, handMajById, bagByCode, bagRanks,
    draftByCode, playBeats, playCost, calcCost, minWinCost, minWinCmd, minWinCount,
    minAnyCost, minAnyCmd, minAnyCount,
    oppHasBag: opps.find(o => (o.bag?.length || 0) > 0) || null,
    oppHasHand: opps.find(o => (o.hand?.length || 0) > 0) || null,
    uCost: getUndigestedCost(p),
    arch: getAbilityArchetype(p.pathwayId, p.seq)
  };
}

/**
 * Rich relational action feature encoder for ANY legal Unified Netlist command (v3).
 * Computes exact rule-based tactical relations purely from fogged board state
 * (ZERO heuristic scores!). Pass optional `ctx` from `buildActionContext` for ~2.5x faster encoding.
 */
export function encodeNetlistAction(tier, state, seat, opt, allOpts = null, ctx = null) {
  const dim = TIER_DIMS[tier]?.actSize || 52;
  const v = new Float32Array(dim);
  const c = ctx || buildActionContext(state, seat, allOpts);
  if (!c || !opt) return v;

  const {
    p, bag, mods, trumpSuit, leadSuit, isLeading, opps, minOppSeq,
    alreadyCanAscend, curGap, maxP, nextSeq, next2Seq, handBagPlan,
    extraBag, nextReady, handByCode, handRankCounts, handMajById, bagByCode, bagRanks,
    draftByCode, playBeats, playCost, calcCost, minWinCost, minWinCmd,
    minAnyCost, minAnyCmd, oppHasBag, oppHasHand, uCost, arch
  } = c;

  const cat = opt.category || '';
  const cmd = opt.cmd || '';
  const meta = opt.meta || {};

  let kindIdx = 9; // default pass/choice
  let card = null;
  let targetId = meta.targetId ?? null;
  let extraCards = null;
  let interruptSub = 0; // 0=none, 1=blockFace, 0.75=fig, 0.5=ability, 0.25=chaos, -1=PASS

  if (cat === 'bag') {
    if (cmd.includes('+/')) {
      kindIdx = 0; // tuck
      card = meta.cardCode ? handByCode.get(meta.cardCode) || null : null;
    } else {
      kindIdx = 1; // bag_evict
      card = meta.cardCode ? bagByCode.get(meta.cardCode) || null : null;
    }
  } else if (cat === 'draft') {
    kindIdx = 2;
    card = meta.cardCode ? draftByCode.get(meta.cardCode) || null : null;
  } else if (cat === 'play') {
    kindIdx = 3;
    card = meta.cardCode ? handByCode.get(meta.cardCode) || null : null;
  } else if (cat === 'ability') {
    kindIdx = 4;
  } else if (cat === 'chaos') {
    kindIdx = 5;
    const m = cmd.match(/!X(\d+)(?:\(#(\d+)\))?/);
    const cid = m ? Number(m[1]) : null;
    if (cid != null) card = handMajById.get(cid) || null;
    if (targetId == null && m && m[2]) targetId = Number(m[2]) - 1;
  } else if (cat === 'ascend') {
    kindIdx = 6;
    extraCards = (meta.cards || []).map(code => bagByCode.get(code) || handByCode.get(code)).filter(Boolean);
    card = extraCards[0] || null;
  } else if (cat === 'reward') {
    if (cmd.endsWith('?0')) {
      kindIdx = 7; // take Trump card
      card = state.trumpCard || null;
    } else {
      kindIdx = 8; // Suit-Guess gamble
    }
  } else if (cat === 'trim' || cat === 'discard') {
    kindIdx = 9;
    extraCards = (meta.cards || []).map(code => handByCode.get(code)).filter(Boolean);
    card = extraCards[0] || null;
  } else if (cat === 'interrupt') {
    if (cmd.includes('PASS') || cmd.includes('DECLINE')) {
      kindIdx = 9;
      interruptSub = -1;
    } else if (cmd.includes(': X')) {
      kindIdx = 5;
      interruptSub = 0.25;
      const m = cmd.match(/:\s*X(\d+)/);
      const cid = m ? Number(m[1]) : null;
      if (cid != null) card = handMajById.get(cid) || null;
    } else if (cmd.includes(': z')) {
      kindIdx = 4;
      interruptSub = 0.5;
    } else if (cmd.includes('FIG(')) {
      kindIdx = 4;
      interruptSub = 0.75;
      card = meta.handCode ? handByCode.get(meta.handCode) || null : null;
    } else {
      kindIdx = 4;
      interruptSub = 1.0;
      card = meta.cardCode ? handByCode.get(meta.cardCode) || null : null;
    }
  } else {
    kindIdx = 9; // phase pass / choice
  }

  // [0..9] Action Kind one-hot (10)
  v[kindIdx] = 1;

  if (card) {
    if (card.type === 'major') {
      v[11] = 1;
      v[15] = (card.majorId || 0) / 21;
    } else {
      v[10] = 1;
      const si = suitIdx(card.suit);
      if (si >= 0) v[12 + si] = 1;
      v[15] = Math.min(1, (card.rank || 0) / 10);
      if (card.rank === 10) v[16] = 1;
      if (card.rank === 1) v[17] = 1;
      if (card.rank === 11) v[18] = 1;
      if (card.rank >= 12) v[19] = (card.rank - 11) / 3;
    }
  }

  if (card && card.type === 'minor') {
    if (trumpSuit && card.suit === trumpSuit) v[20] = 1;
    if (leadSuit && card.suit === leadSuit) v[21] = 1;
    if (kindIdx === 3 && !isLeading) {
      const beats = playBeats.has(cmd) ? playBeats.get(cmd) : cardBeatsCurrentTrick(state, seat, card);
      v[22] = beats ? 1 : 0;
    }
    if (isNumberCard(card) && card.rank === p.seq) v[23] = 1;

    // Bag completion / gap reduction (for tuck, draft, or reward take)
    if (kindIdx === 0 || kindIdx === 2 || kindIdx === 7) {
      if (!alreadyCanAscend) {
        const simBag = [...bag, card];
        const willAsc = !!findValidAscensionSubset(simBag, p.seq, mods);
        if (willAsc) v[24] = 1;
        const newGap = willAsc ? 0 : bagMinGap(simBag, p.seq, mods);
        if (newGap < curGap) v[25] = (curGap - newGap) / 9;
      } else if (kindIdx === 0) {
        v[26] = 1;
      }
    } else if (kindIdx === 1) {
      if (alreadyCanAscend) {
        const simBag = bag.filter(bc => bc.uid !== card.uid);
        if (!findValidAscensionSubset(simBag, p.seq, mods)) v[26] = 1;
      }
    } else if (kindIdx === 3 || kindIdx === 9) {
      if (!alreadyCanAscend && isNumberCard(card)) {
        const simBag = [...bag, card];
        if (findValidAscensionSubset(simBag, p.seq, mods)) v[26] = 1;
      }
    }

    // [42] Multi-step BAG nextSeq / seq-2 preload fit!
    if (alreadyCanAscend && extraBag && (kindIdx === 0 || kindIdx === 2 || kindIdx === 7) && p.seq > 1) {
      if (!nextReady && (card.rank === nextSeq || card.rank === 10 || (card.rank < nextSeq && findValidAscensionSubset([...extraBag, card], nextSeq, mods)))) {
        v[42] = 1.0;
      } else if (nextReady && p.seq > 2 && (card.rank === next2Seq || card.rank === 10)) {
        v[42] = 0.75;
      } else if (!nextReady && card.rank < nextSeq && bag.length < maxP) {
        v[42] = 0.4;
      }
    }

    // [43] Dead Bag card eviction
    if (kindIdx === 1 && !alreadyCanAscend) {
      const dead = card.rank === 11 || (card.rank > p.seq && card.rank !== 10 && (!mods.savantSubtract || card.rank > 9));
      v[43] = dead ? 1.0 : 0;
    }

    // [44] Part of Hand+Bag Ascension Plan
    if (handBagPlan && handBagPlan.has(card.uid)) {
      v[44] = kindIdx === 0 ? 1.0 : (kindIdx === 3 || kindIdx === 9 ? -1.0 : 0.5);
    }

    // [45] Sole late-game Hoard Key
    if (p.seq <= 5 && card.rank >= 1 && card.rank <= 3) {
      if (handRankCounts[card.rank] === 1) v[45] = (4 - card.rank) / 3;
    }
  } else if (kindIdx === 1 && card?.type === 'major' && !alreadyCanAscend) {
    v[43] = 1.0;
  }

  // Ascension / Ability / Chaos / Multi-Card Trim signals
  if (kindIdx === 6) {
    v[24] = (p.actingDone || uCost === 0 || p.seq === 1) ? 1 : 0;
    v[25] = Math.max(0, 1 - ((extraCards?.length || 1) - 1) * 0.35);
    v[26] = (!p.actingDone && uCost > 0 && p.seq > 1) ? (uCost / 3) : 0;
    if (p.seq > 1 && extraCards?.length) {
      const usedSet = new Set(extraCards.map(ec => ec.uid));
      const rem = bag.filter(bc => !usedSet.has(bc.uid));
      if (rem.length > 0 && findValidAscensionSubset(rem, nextSeq, mods)) v[42] = 1.0;
    }
  } else if (kindIdx === 4 && (cat === 'ability' || interruptSub === 0.5)) {
    v[24] = !p.actingDone ? 1 : 0;
    v[26] = p.actingDone ? 1 : 0;
    v[46] = arch.drawsCards;
    v[47] = arch.attacksOpp;
    v[48] = arch.modifiesOwnBag;
    v[49] = arch.boostsTrick;
    v[50] = arch.costsHandCard;
  } else if (kindIdx === 5 && card?.type === 'major') {
    const cid = card.majorId ?? 0;
    const selfHarm =
      (cid === 13 && bag.length >= 2) ||
      (cid === 12 && (p.hand?.length || 0) <= 3) ||
      (cid === 18 && alreadyCanAscend);
    v[26] = selfHarm ? 1 : 0;
    v[24] = !selfHarm ? 1 : 0;
  }

  // Target threat [27..29] (and clean phase-pass context)
  if (targetId != null && state.players?.[targetId]) {
    const tgt = state.players[targetId];
    v[27] = tgt.seq <= minOppSeq ? 1 : 0;
    v[28] = Math.min(1, (tgt.bag?.length || 0) / 3);
    v[29] = Math.min(1, (tgt.hand?.length || 0) / 8);
  } else if (kindIdx === 9 && cat === 'phase') {
    v[27] = (state.phase === 'ASCEND' && alreadyCanAscend) ? 1 : 0;
    v[28] = (state.phase === 'BAG' && !alreadyCanAscend && bag.length < maxP) ? 1 : 0;
    v[29] = (state.phase === 'BAG' && alreadyCanAscend) ? 1 : 0;
  }

  // [30..37] Honest card-play, suit-action, trim & bag-efficiency relations
  if (card && card.type === 'minor') {
    if (kindIdx === 3 || kindIdx === 2) {
      if (card.suit === 'swords') {
        const tgt = targetId != null ? state.players?.[targetId] : oppHasBag;
        v[32] = (tgt && (tgt.bag?.length || 0) > 0 && !tgt.mods?.bagImmune) ? 1 : 0;
      } else if (card.suit === 'wands') {
        const tgt = targetId != null ? state.players?.[targetId] : oppHasHand;
        v[32] = (tgt && (tgt.hand?.length || 0) > 0 && !tgt.mods?.handImmune) ? 1 : 0;
      } else if (card.suit === 'pentacles') {
        v[32] = (p.hand?.length || 0) <= 5 ? 1 : 0.55;
      } else if (card.suit === 'cups') {
        const topG = state.grave?.[0];
        if (topG) {
          const goodG = topG.type === 'major' || topG.rank === 10 || topG.rank >= 8 || topG.rank === p.seq || (trumpSuit && topG.suit === trumpSuit);
          v[32] = goodG ? 1 : 0.45;
        }
      }
    }

    const usableForBag =
      (isNumberCard(card) && card.rank <= p.seq) ||
      card.rank === 11 ||
      (card.rank === 10 && !!mods.astronomerWild) ||
      (isFaceCard(card) && !!mods.alchemistFaceWild);
    v[33] = usableForBag ? 1 : 0;
    const isZeroValFaceInTrick =
      isFaceCard(card) &&
      !(mods.ironBloodedKnight && (card.rank === 12 || card.rank === 14)) &&
      !(mods.knowledgeMoorKing && card.rank === 14);
    if ((kindIdx === 0 && (card.rank === 12 || card.rank === 13) && !mods.alchemistFaceWild) ||
        (kindIdx === 3 && isZeroValFaceInTrick)) {
      v[34] = 1;
    }

    if (kindIdx === 2 && isNumberCard(card)) {
      if (opps.some(o => o.seq === card.rank)) v[35] = 1;
    }
    if (isNumberCard(card) && p.seq > 1 && card.rank === nextSeq) {
      v[36] = 1;
    }

    if (kindIdx === 3 && allOpts?.length) {
      const myCost = playCost.has(cmd) ? playCost.get(cmd) : calcCost(card);
      if (isLeading) {
        v[30] = isZeroValFaceInTrick ? 0 : (card.rank === 10 ? 1.0 : Math.min(1, card.rank / 9));
        v[31] = 0;
      } else if (v[22] > 0.5) {
        const cheaperWin = minWinCost < myCost && minWinCmd !== cmd;
        v[30] = cheaperWin ? 0.25 : 1.0;
      } else {
        const cheaperDump = minAnyCost < myCost && minAnyCmd !== cmd;
        v[31] = cheaperDump ? 0.1 : 1.0;
      }
    } else if (kindIdx === 9 && (cat === 'trim' || cat === 'discard') && extraCards?.length) {
      let rankSum = 0, anyPremium = 0, anySeq = 0, anyTrump = 0;
      for (const ec of extraCards) {
        if (ec.type === 'major') { rankSum += 10; anyPremium = 1; }
        else {
          rankSum += Math.min(10, ec.rank || 0);
          if (ec.rank === 10 || ec.rank === 12 || ec.rank === 13 || ec.rank === 14) anyPremium = 1;
          if (!alreadyCanAscend && ec.rank === p.seq) anySeq = 1;
          if (trumpSuit && ec.suit === trumpSuit) anyTrump = 1;
        }
      }
      const avgR = rankSum / (extraCards.length * 10);
      v[30] = avgR;
      v[31] = (!anyPremium && !anySeq && !anyTrump) ? (1 - avgR) : 0;
      v[34] = anyPremium;
      v[26] = anySeq;
    }

    if (kindIdx === 3 && (p.abilityUsed || mods.usedAbil) && !p.actingDone && (v[22] > 0.5 || (isLeading && v[30] >= 0.7))) {
      v[37] = 1;
    }
  } else if (kindIdx === 5 && card?.type === 'major') {
    // [37..41] Exact 5-bit binary encoding of Major Arcana ID (0..21)
    const cid = card.majorId ?? 0;
    v[37] = (cid & 1) ? 1 : 0;
    v[38] = (cid & 2) ? 1 : 0;
    v[39] = (cid & 4) ? 1 : 0;
    v[40] = (cid & 8) ? 1 : 0;
    v[41] = (cid & 16) ? 1 : 0;
  }

  // [51] Fixed INTERRUPT subtype signal (-1=PASS, 1=Block, 0.75=FIG, 0.5=:z, 0.25=:X)
  if (cat === 'interrupt') {
    v[32] = interruptSub > 0 ? 1 : 0;
    v[51] = interruptSub;
  }

  // [38..41] For non-Chaos actions, carry clean tactical state bits
  if (kindIdx !== 5) {
    v[38] = isLeading ? 1 : 0;
    v[39] = (kindIdx === 8 && mods.luckyTwoSuits) ? 1 : 0;
    v[40] = alreadyCanAscend ? 1 : 0;
    v[41] = (p.hand?.length || 0) <= 3 ? 1 : 0;
  }

  // Extra Medium & Large features [52..55]
  if (dim >= 54 && card && isNumberCard(card)) {
    v[52] = bag.some(bc => bc.type === 'minor' && bc.rank === card.rank) ? 1 : 0;
    v[53] = (p.hand?.length || 0) <= 2 ? 1 : 0;
  }
  if (dim >= 56) {
    v[54] = (state.phase === 'BAG' && kindIdx === 5) ? 1 : 0;
    v[55] = (state.phase === 'TRICK' && kindIdx === 4) ? 1 : 0;
  }

  return v;
}

/** Legacy compatibility wrapper used by older call sites if any. */
export function encodeAction(tier, context = {}) {
  const dim = TIER_DIMS[tier]?.actSize || 52;
  const v = new Float32Array(dim);
  const kind = context.kind || 'play';
  const kMap = { tuck: 0, bag: 0, discard: 9, draft: 2, play: 3, ability: 4, chaos: 5, ascend: 6, pass: 7, gamble: 8 };
  v[kMap[kind] ?? 3] = 1;
  const card = context.card;
  if (card) {
    if (card.type === 'major') { v[11] = 1; v[15] = (card.majorId || 0) / 21; }
    else {
      v[10] = 1;
      const si = suitIdx(card.suit);
      if (si >= 0) v[12 + si] = 1;
      v[15] = Math.min(1, (card.rank || 0) / 10);
      if (card.rank === 10) v[16] = 1;
      if (card.rank === 1) v[17] = 1;
      if (card.rank === 11) v[18] = 1;
      if (card.rank >= 12) v[19] = (card.rank - 11) / 3;
    }
  }
  return v;
}

// Legacy exports kept as no-op/compat stubs so nothing breaks if imported
export function hashState() { return ''; }
export function hashStateSmall() { return ''; }
export function hashStateMedium() { return ''; }
export function hashStateLarge() { return ''; }
export function actionKey(kind, card, targetId = null) {
  return `${kind}:${card ? cardUidId(card) : -1}:t${targetId == null ? -1 : targetId}`;
}
export function memoryActionKey(kind, card, targetId = null) {
  return actionKey(kind, card, targetId);
}
