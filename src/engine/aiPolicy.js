/**
 * Unified Netlist AI Policy, Lean Batch Simulator & Trace Runner (src/engine/aiPolicy.js)
 *
 * Bridges ALL AI brains (NN Small / Medium / Large & Heuristic Depth 1-6) directly onto
 * the Unified Netlist Command Engine:
 *   state -> getLegalCommands(state) -> AI scores legal netlist commands -> step(state, cmd)
 *
 * Provides:
 *   - chooseNetlistAICommand(state, brainId, nnBank)
 *   - runUnifiedSimGame(opts)   : Lean single-engine simulator (initialSnapshot + commands + scraped stats)
 *   - runNetlistAIMatch(opts)   : Full step-by-step trace for NetlistSimViewer (with per-step snapshots)
 */
import { PATHWAYS, SUITS, getCardSuit } from '../data/constants.js';
import { cardCode, isFaceCard } from '../utils/cards.js';
import { checkAscensionMath, findValidAscensionSubset, evaluateTrickWinner } from '../utils/rules.js';
import { NN_HIGH_VAL_ABILITY_TAGS } from '../ai/features.js';
import { scoreDraftCard, scoreTuckCard, scoreTrickCard } from '../ai/browserRL/heuristicScore.js';
import { createInitialState, stateToNetlist, getActiveOpponents } from './state.js';
import { getLegalCommands } from './protocol.js';
import { step } from './engine.js';

/**
 * Pure deterministic pseudo-random [0, 1) derived from current state + salt.
 * Guarantees even Depth 1 (Random Novice) is 100% Option A bit-for-bit reproducible!
 */
function detUnit(state, seat, salt = 0) {
  let x = ((state.rngState || 1) ^ ((state.round || 1) * 2654435761) ^ ((seat + 1) * 1597334677) ^ ((state.netlistLog?.length || 0) * 2246822519) ^ (salt * 3266489917)) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 1 | x);
  x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

export function formatBrainLabel(brainId) {
  if (!brainId) return 'Heuristic D6';
  if (brainId === 'nn_small' || brainId === 'nn_easy') return 'NN Small';
  if (brainId === 'nn_medium' || brainId === 'nn_tabula') return 'NN Medium';
  if (brainId === 'nn_large' || brainId === 'nn_hard' || brainId === 'nn_ascent') return 'NN Large';
  if (brainId.startsWith('heuristic_')) return `Heuristic D${brainId.split('_')[1] || 5}`;
  return String(brainId);
}

function getBrainDepth(brainId) {
  if (!brainId) return 6;
  if (brainId.startsWith('heuristic_')) return Math.max(1, Math.min(6, Number(brainId.split('_')[1]) || 5));
  return 6; // All NN tiers use Grandmaster D6 as their netlist teacher prior
}

function getNNForBrain(brainId, nnBank) {
  if (!nnBank || !brainId) return null;
  if (brainId === 'nn_ref') return nnBank.refNN || nnBank.nn || null;
  if (brainId === 'nn_small' || brainId === 'nn_easy') return nnBank.nnSmall || nnBank.nnEasy || nnBank.nn || null;
  if (brainId === 'nn_medium' || brainId === 'nn_tabula') return nnBank.nnMedium || nnBank.nnTabula || nnBank.nn || null;
  if (brainId === 'nn_large' || brainId === 'nn_hard' || brainId === 'nn_ascent') return nnBank.nnLarge || nnBank.nnHard || nnBank.nnAscent || nnBank.nn || null;
  if (brainId === 'nn') return nnBank.nn || nnBank.nnLarge || nnBank.nnMedium || nnBank.nnSmall || null;
  return null;
}

function findCardByCode(list, code) {
  return (list || []).find(c => cardCode(c) === code) || null;
}

function leaderSeat(state, actorId) {
  const opps = getActiveOpponents(state, actorId);
  if (opps.length === 0) return null;
  return [...opps].sort((a, b) => (a.seq - b.seq) || (b.bag.length - a.bag.length) || (b.hand.length - a.hand.length))[0].id;
}

// Abilities that remove/swap the caster's own Bag cards — NEVER cast when Bag is already Ascension-ready!
const BAG_RISKY_ABILITY_TAGS = new Set([
  'z3q3_unaging',
  'z6q8_swindler',
  'z11q5_dreamwalker',
  'z14q9_prisoner',
  'z18q9_apothecary',
  'z18q4_shaman_king'
]);

// Abilities that force discarding a Hand card as part of their own effect — avoid when Hand <= 2
const HAND_COST_ABILITY_TAGS = new Set([
  'z1q9_apprentice',
  'z4q7_briber',
  'z6q9_marauder',
  'z6q2_trojan_horse_of_destiny',
  'z9q5_mysticism_magister',
  'z9q1_omniscient_eye',
  'z11q1_author',
  'z13q8_gravedigger',
  'z14q1_abomination',
  'z15q1_filthy_monarch',
  'z18q6_potions_professor',
  'z21q2_desolate_matriarch'
]);

// High-velocity draw-2 / direct-Bag-tuck / free-Ascension abilities worth Sanity Recasting even after digestion!
const RECAST_VELOCITY_ABILITY_TAGS = new Set([
  'z0q1_attendant_of_mysteries',
  'z4q7_briber',
  'z4q2_duke_of_entropy',
  'z5q7_seafarer',
  'z8q3_silver_knight',
  'z9q5_mysticism_magister',
  'z9q1_omniscient_eye',
  'z10q1_snake_of_mercury',
  'z11q1_author',
  'z12q9_secrets_suppliant',
  'z12q6_rose_bishop',
  'z12q1_dark_angel',
  'z13q1_pale_emperor',
  'z14q9_prisoner',
  'z14q1_abomination',
  'z15q1_filthy_monarch',
  'z18q6_potions_professor',
  'z18q3_high_summoner',
  'z19q1_white_angel',
  'z21q3_pallbearer',
  'z21q2_desolate_matriarch'
]);

// Major Arcana that disrupt the caster's own Bag (never cast or play into Trick if Bag is Ascension-ready!)
const BAG_DISRUPTIVE_MAJORS = new Set([1, 12, 13, 18]);

// Major Arcana that generate cards / tuck with net-0 or positive card economy (cast BEFORE >D in BAG phase!)
const BAG_VELOCITY_MAJORS = new Set([9, 10, 11, 17, 19]);

/**
 * Check if winning the current Trick (optionally with `card`) directly digests `pl`'s Acting Condition!
 */
function trickWinDigests(pl, card) {
  if (!pl || pl.actingDone) return false;
  const p = pl.pathwayId;
  const q = pl.seq;
  if (p === 2 && q === 8) return !!card && (card.suit === 'wands' || card.suit === 'cups');
  if (p === 4 && q === 6) return !!card && card.type === 'minor' && card.rank <= 4;
  if (p === 18 && q === 5) return !!card && card.suit === 'cups';
  return (
    (p === 0 && (q === 7 || q === 3 || q === 2 || q === 1)) ||
    (p === 1 && (q === 4 || q === 3 || q === 1)) ||
    (p === 2 && q === 3) ||
    (p === 3 && (q === 9 || q === 1)) ||
    (p === 4 && (q === 3 || q === 1)) ||
    (p === 5 && (q === 9 || q === 8 || q === 6 || q === 2 || q === 1)) ||
    (p === 6 && q === 3) ||
    (p === 7 && (q === 5 || q === 4 || q === 3 || q === 2)) ||
    (p === 8 && (q === 2 || q === 1)) ||
    (p === 9 && (q === 4 || (q === 1 && !!pl.mods?.addedDeckToBag))) ||
    (p === 10 && (q === 7 || q === 1)) ||
    (p === 11 && q === 3) ||
    (p === 12 && q === 2 && !!pl.mods?.degenerateTen) ||
    (p === 13 && q === 2) ||
    (p === 14 && (q === 7 || q === 3 || q === 2)) ||
    (p === 16 && (q === 4 || q === 1)) ||
    (p === 17 && (q === 6 || q === 4 || q === 2 || q === 1)) ||
    (p === 19 && (q === 2 || q === 1)) ||
    (p === 20 && (q === 4 || q === 3 || q === 1)) ||
    (p === 21 && (q === 6 || q === 1))
  );
}

/**
 * Find the best combined Bag+Hand subset that completes Ascension for `targetSeq`
 * and fits within `maxSlots`, conserving 10 wildcards and late-game Aces (1) / Twos (2)!
 */
function findBestBagAscensionPlan(pl, allowEmptyHand = false, targetSeq = pl.seq, bagOverride = null, maxSlotsOverride = null) {
  const maxP = maxSlotsOverride != null ? maxSlotsOverride : (pl.mods?.maxBag || 3);
  if (maxP <= 0 || targetSeq < 1) return null;
  const bagList = bagOverride != null ? bagOverride : pl.bag;
  const hNums = pl.hand.filter(c => c.type === 'minor' && c.rank <= 10);
  const bNums = bagList.filter(c => c.type === 'minor' && c.rank <= 10);
  // Put Bag cards first, then Hand cards sorted so non-10 & higher ranks are explored first
  const pool = [...bNums, ...hNums.sort((a, b) => (a.rank === 10 ? 1 : b.rank === 10 ? -1 : b.rank - a.rank))];
  const n = Math.min(pool.length, 12);
  const bSet = new Set(bagList.map(c => c.uid));

  let best = null;
  for (let mask = 1; mask < (1 << n); mask++) {
    let cnt = 0;
    for (let x = mask; x; x &= x - 1) cnt++;
    if (cnt > maxP) continue;

    const sub = [];
    for (let bit = 0; bit < n; bit++) if (mask & (1 << bit)) sub.push(pool[bit]);
    if (!checkAscensionMath(sub, targetSeq, pl.mods).valid) continue;

    const fromH = sub.filter(c => !bSet.has(c.uid));
    const fromB = sub.filter(c => bSet.has(c.uid));
    const minHandLeft = (allowEmptyHand || targetSeq === 1 || pl.actingDone) ? 0 : 1;
    if (pl.hand.length - fromH.length < minHandLeft) continue;

    const tens = sub.filter(c => c.rank === 10).length;
    // Strongly conserve Aces (rank 1) for Seq 1, and Twos (rank 2) when Seq >= 3!
    const acePenalty = targetSeq >= 2 ? sub.filter(c => c.rank === 1).length * 14 : 0;
    const twoPenalty = targetSeq >= 3 ? sub.filter(c => c.rank === 2).length * 6 : 0;
    const cost = fromH.length * 8 + tens * 24 + acePenalty + twoPenalty + sub.length * 2;
    if (!best || cost < best.cost) {
      best = { sub, fromH, fromB, cost };
    }
  }
  return best;
}

/**
 * Count how many cards of each suit are still unseen (probable Deck composition) for Suit-Guess Gamble.
 */
function bestUnseenSuits(state, actor) {
  const seen = { swords: 0, wands: 0, pentacles: 0, cups: 0 };
  const mark = (c) => { if (c && c.type === 'minor' && seen[c.suit] != null) seen[c.suit]++; };
  for (const c of actor.hand) mark(c);
  for (const c of actor.bag) mark(c);
  for (const c of state.grave) mark(c);
  for (const tp of state.trickPlays) mark(tp.card);
  if (state.trumpCard) mark(state.trumpCard);
  // Each suit has 14 Minor cards total
  return [...SUITS].sort((a, b) => (14 - seen[b]) - (14 - seen[a]));
}

/**
 * Check if a card is a valuable ascension ingredient for `targetSeq` (or a 10 wildcard).
 */
function isKeyForSeq(card, seq, bag, mods) {
  if (!card || card.type !== 'minor' || card.rank > 10) return false;
  if (card.rank === 10 || card.rank === seq) return true;
  if (bag && checkAscensionMath([...bag, card], seq, mods).valid) return true;
  return false;
}

/**
 * Evaluate whether casting a Major Arcana Chaos Event right now is tactically profitable.
 * Key D6 insight: Casting a Major Arcana spends 1 Hand card AND reshuffles Grave into Deck!
 * Therefore D6 only instant-casts card-neutral/positive velocity Chaos (X19/X17/X9/X10/X11),
 * exact-key Fool (X0), Bag-saving Strength/Temperance (X8/X14), or lethal rival disruption (X13/X15/X20),
 * while holding weak -1-card Majors as free Reckless Ascension / Wand discard fodder!
 */
function scoreChaosCommand(state, pl, majorId, targetId, depth) {
  const opps = getActiveOpponents(state, pl.id);
  const tgt = targetId != null ? state.players[targetId] : opps[0];
  const isLeader = tgt && tgt.id === leaderSeat(state, pl.id);
  const base = depth >= 5 ? 16 : depth >= 4 ? 6 : -10;
  const bagReady = findValidAscensionSubset(pl.bag, pl.seq, pl.mods) !== null;
  const nextSeq = Math.max(1, pl.seq - 1);
  const hasUsefulPartialBag = pl.bag.some(c => c.type === 'minor' && (c.rank === 10 || c.rank <= pl.seq || c.rank === 11));
  const rivalUrgent = opps.some(o => o.seq <= 3 && o.bag.length > 0);
  const rivalClose = opps.some(o => o.seq <= pl.seq && o.bag.length > 0);
  const handExcess = pl.hand.length >= 7;

  switch (majorId) {
    case 0: // Fool: swap worst Hand with Trump — worth -1 card ONLY if Trump is an exact key or 10!
      if (!state.trumpCard || pl.hand.length < 2) return -25;
      if (isKeyForSeq(state.trumpCard, pl.seq, pl.bag, pl.mods) || (bagReady && isKeyForSeq(state.trumpCard, nextSeq, [], pl.mods))) {
        return 128 + base;
      }
      return depth >= 6 ? -15 : 12;
    case 1: // Magician: swap 1 Bag card — NEVER if Bag ready or useful; rarely worth -1 card
      if (bagReady || (depth >= 6 && hasUsefulPartialBag)) return -45;
      if (depth >= 6) return (pl.bag.length > 0 && tgt?.bag.length > 0 && rivalUrgent && handExcess) ? 90 : -20;
      return (pl.bag.length > 0 && tgt?.bag.length > 0) ? 70 + (isLeader ? 14 : 0) : -15;
    case 2: // High Priestess: reorder top 3 of Deck — costs -1 card (and AI auto-sorts high-rank first!)
      if (depth >= 6) return -18;
      return state.deck.length >= 3 ? 74 + base : 8;
    case 3: // Empress: inspect rival Bag / discard — costs -1 card; D6 only casts if rival urgent & excess hand
      if (depth >= 6) return (tgt && rivalUrgent && handExcess) ? 92 : -15;
      return (tgt && (tgt.bag.length > 0 || tgt.hand.length > 0)) ? 76 + (isLeader ? 14 : 0) : 10;
    case 4: // Emperor: invert Trick — costs -1 card
      if (state.phase !== 'TRICK') return -15;
      if (depth >= 6) return (handExcess && pl.hand.some(c => c.type === 'minor' && c.rank <= 2)) ? 88 : -18;
      return pl.hand.some(c => c.type === 'minor' && c.rank <= 3) ? 72 + base : 4;
    case 5: // Hierophant: rivals without Trump suit discard — costs -1 card
      if (depth >= 6) return (state.trumpCard && rivalUrgent && handExcess) ? 88 : -18;
      return state.trumpCard ? 68 + base : 5;
    case 6: // Lovers: random Hand swap — costs -1 card and risks giving rival our keys!
      if (depth >= 6) return -25;
      return (tgt && tgt.hand.length > 0 && !bagReady && pl.hand.length <= tgt.hand.length) ? 48 + (isLeader ? 10 : 0) : 4;
    case 7: // Chariot: ignore Trump suit — costs -1 card
      if (state.phase !== 'TRICK' || !state.trumpCard) return -15;
      if (depth >= 6) return -18;
      return !pl.hand.some(c => c.suit === getCardSuit(state.trumpCard)) ? 68 + base : 4;
    case 8: // Strength: global immunity — protects ready Bag from Swords!
      if (state.phase !== 'TRICK') return -15;
      if (bagReady && (depth < 6 || (opps.some(o => o.hand.length >= 2) && pl.hand.length >= 4 && !pl.hand.some(c => c.type === 'minor' && c.rank === 12)))) {
        return 118 + base;
      }
      return depth >= 6 ? -15 : ((pl.bag.length >= 2 && opps.some(o => o.hand.length >= 4)) ? 56 : 8);
    case 9: // Hermit: take top Grave card (NET 0 cards = FREE targeted draw!)
      if (state.grave.length === 0) return -20;
      if (isKeyForSeq(state.grave[0], pl.seq, pl.bag, pl.mods) || state.grave[0].rank <= 3) return 138 + base;
      if (depth >= 6 && state.grave[0].type === 'minor' && state.grave[0].suit === 'pentacles') return 122 + base;
      return (state.phase === 'BAG' ? 116 : 92) + base;
    case 10: // Wheel of Fortune: pass worst + draw 1 (NET 0 cards = FREE cycle, best when Bag not ready!)
      if (depth >= 6) {
        if (!bagReady && pl.hand.length >= 2) return (state.phase === 'BAG' ? 114 : 90) + base;
        return pl.hand.length <= 3 ? 98 + base : -10;
      }
      return (!bagReady || pl.hand.length <= 4) ? 76 + base : 24;
    case 11: // Justice: richest gives 1 to poorest — NET 0 cards for us ONLY if (hand - 1) < rival's hand!
      if (opps.some(o => o.hand.length >= pl.hand.length)) return (state.phase === 'BAG' ? 122 : 102) + base;
      return -20;
    case 12: // Hanged Man: costs -3 Hand cards (-X12 & -2 discards) for 2 random Deck cards — too risky at D6!
      if (bagReady) return -50;
      if (depth >= 6) return (pl.hand.length >= 6 && pl.bag.length === 0 && !bagReady) ? 102 : -30;
      return (pl.hand.length >= 4 && pl.bag.length <= 1) ? 92 + base : -20;
    case 13: // Death: destroys 1 Bag from EVERY player — D6 only casts if own Bag empty/immune & rival close!
      if ((pl.bag.length === 0 || pl.mods?.bagImmune) && opps.some(o => o.bag.length > 0)) {
        if (depth >= 6) return (rivalClose && pl.hand.length >= 4) ? 116 + base : -12;
        return 105 + base;
      }
      return -50;
    case 14: // Temperance: cancel suit actions — costs -1 card; D6 only if Bag ready & no Knight & hand >= 5
      if (state.phase !== 'TRICK') return -15;
      if (depth >= 6) return (bagReady && pl.hand.length >= 5 && !pl.hand.some(c => c.type === 'minor' && c.rank === 12)) ? 104 : -18;
      return bagReady ? 95 + base : 8;
    case 15: // Devil: rivals lose 1 Hand or 1 Bag — costs -1 card; D6 only if rival urgent & hand >= 5
      if (depth >= 6) return (rivalUrgent && pl.hand.length >= 5) ? 108 : -15;
      return opps.some(o => o.hand.length > 0 || o.bag.length > 0) ? 92 + base : 10;
    case 16: // Tower: replace Trump with top Grave — costs -1 card
      if (state.grave.length === 0 || state.phase !== 'TRICK') return -15;
      if (depth >= 6) return -18;
      return isKeyForSeq(state.grave[0], pl.seq, pl.bag, pl.mods) ? 88 + base : 12;
    case 17: // Star: peek target Bag & draw 1 (NET 0 cards = FREE cycle into fresh card!)
      return (state.phase === 'BAG' ? 142 : 118) + base;
    case 18: // Moon: shuffle all Bags — NEVER if own Bag has useful cards; D6 only if rival urgent & own Bag empty
      if (bagReady || (depth >= 6 && hasUsefulPartialBag)) return -50;
      if (depth >= 6) return (pl.bag.length === 0 && rivalUrgent && pl.hand.length >= 5) ? 98 : -25;
      return opps.some(o => o.bag.length >= 2) ? 68 + base : -25;
    case 19: // Sun: draw 1 + tuck 1 to Bag (NET 0 total cards AND FREE extra Bag tuck!)
      return 155 + base;
    case 20: // Judgement: return 1 Bag card to Hand for every rival — D6 only if rival urgent/close & hand >= 5
      if (depth >= 6) return (rivalUrgent && pl.hand.length >= 4) ? 114 + base : (rivalClose && pl.hand.length >= 6 ? 104 : -15);
      return opps.some(o => o.bag.length > 0) ? (96 + base + (opps.some(o => o.bag.length >= 2) ? 16 : 0)) : 4;
    case 21: // World: +3 trick value — costs -1 card; D6 only with excess hand
      if (state.phase !== 'TRICK') return -15;
      if (depth >= 6) return handExcess ? 88 : -18;
      return 84 + base;
    default:
      return 10;
  }
}

/**
 * Score every legal netlist command for the active/waiting seat and select the best one.
 *
 * Heuristic Depth Ladder (monotonically scales from pure random to Grandmaster lookahead):
 *   D1 : Pure deterministic random novice (no tuck/trick/ascend strategy; stops Bag loop cleanly)
 *   D2 : Basic rules beginner (greedy <=seq tuck, plays high cards, ascends when legal, noisy picks)
 *   D3 : Intermediate (understands Trump/Suits via score*Card, casts free abilities, smart discards)
 *   D4 : Tactical (combined Hand+Bag Ascension subset planner + Bag eviction + key-card protection)
 *   D5 : Advanced (leader targeting, low-hand sanity protection, strategic Chaos, 10 conservation)
 *   D6 : Grandmaster (late-game 1/2/3/10 hoarding, Sword-proof Bag shielding + Knight holding,
 *        Grave-aware Cups, Pentacle draw velocity, cheapest-win Trick lookahead, tempo Ascension)
 */
export function chooseNetlistAICommand(state, brainId = 'heuristic_6', nnBank = null, opts = {}) {
  const legal = getLegalCommands(state);
  const cmds = legal.commands || [];
  const brainLabel = formatBrainLabel(brainId);
  if (cmds.length === 0) {
    return {
      cmd: null,
      chosenOption: null,
      scoredOptions: [],
      totalOptions: 0,
      seat: legal.seat,
      phase: state.phase,
      pendingType: legal.pendingType,
      brainLabel
    };
  }

  const seat = legal.seat;
  const pl = state.players[seat];
  const depth = getBrainDepth(brainId);
  const nn = getNNForBrain(brainId, nnBank);
  const hasNativeNetlistNN = !!(nn && typeof nn.selectNetlistCommand === 'function');

  // ==================== DEPTH 1: PURE DETERMINISTIC RANDOM NOVICE ====================
  if (!nn && depth === 1) {
    const scored = cmds.map((opt, idx) => {
      let score = detUnit(state, seat, idx + 1) * 100;
      if (state.phase === 'BAG') {
        if (opt.category === 'bag' && opt.cmd.includes('-/')) score = -50;
        else if (opt.category === 'phase' && (pl.bag.length >= 1 || pl.hand.length <= 3)) score += 55;
      }
      if (state.phase === 'ASCEND' && opt.category === 'ascend' && pl.seq === 1) score += 200;
      return { ...opt, score: Number(score.toFixed(2)) };
    });
    scored.sort((a, b) => b.score - a.score);
    const chosen = scored[0];
    return {
      cmd: chosen.cmd,
      chosenOption: chosen,
      scoredOptions: scored.slice(0, 16),
      totalOptions: scored.length,
      seat,
      phase: state.phase,
      pendingType: legal.pendingType,
      brainLabel
    };
  }

  const topLeader = leaderSeat(state, seat);
  const opps = getActiveOpponents(state, seat);
  const nextSeq = Math.max(1, pl.seq - 1);
  const maxP = pl.mods?.maxBag || 3;

  // Legacy card-only NN fallback (CardIdNeuralNet / TabulaNet / LotmNeuralNet);
  // Native BrowserRLNet uses nn.selectNetlistCommand() across ALL phases at the end of scoring!
  let nnPreferredCode = null;
  if (nn && !hasNativeNetlistNN && typeof nn.selectCard === 'function' && !legal.pendingType) {
    try {
      const nnOpts = {
        training: !!opts.training,
        exploreRate: opts.exploreRate || 0,
        trajectory: opts.trajectory || null,
        handLimitMode: state.handLimitMode || '10-7'
      };
      if (state.phase === 'BAG' && pl.hand.length > 0) {
        const cands = pl.hand.filter(c => c.type === 'minor' && (c.rank <= pl.seq || c.rank === 10));
        const picked = cands.length > 0 ? nn.selectCard(state, seat, cands, 'bag', nnOpts) : null;
        if (picked) nnPreferredCode = cardCode(picked);
      } else if (state.phase === 'DRAFT' && state.centerDraft.length > 0) {
        const picked = nn.selectCard(state, seat, state.centerDraft, 'draft', nnOpts);
        if (picked) nnPreferredCode = cardCode(picked);
      } else if (state.phase === 'TRICK' && pl.hand.length > 0) {
        const picked = nn.selectCard(state, seat, pl.hand, 'trick', nnOpts);
        if (picked) nnPreferredCode = cardCode(picked);
      }
    } catch (_) {
      nnPreferredCode = null;
    }
  }

  // Precompute Bag ascension state & plan (Depth 4+ unlocks full combined Hand+Bag subset planning!)
  const bagReadySub = findValidAscensionSubset(pl.bag, pl.seq, pl.mods);
  const bagAlreadyValid = bagReadySub !== null;
  const bagReadyUids = bagReadySub ? new Set(bagReadySub.map(c => c.uid)) : null;
  const hasKnightInHand = pl.hand.some(c => c.type === 'minor' && c.rank === 12);
  const next2Seq = Math.max(1, pl.seq - 2);

  let bagPlan = null;
  let bagKeepCodes = null;
  let bagNeedCodes = null;
  if (!legal.pendingType && state.phase === 'BAG' && !bagAlreadyValid && depth >= 4) {
    bagPlan = findBestBagAscensionPlan(pl, depth >= 6);
    if (bagPlan) {
      bagKeepCodes = new Set(bagPlan.fromB.map(cardCode));
      bagNeedCodes = new Set(bagPlan.fromH.map(cardCode));
    }
  }

  // D6: Pre-load nextSeq & seq-2 combos into open Bag slots WITHOUT starving Hand into Mental Break!
  const canPreloadBag = depth >= 6 && bagAlreadyValid && pl.bag.length < maxP && (pl.hand.length >= 3 || (pl.hand.length >= 2 && pl.actingDone));
  const wantsBagShield = canPreloadBag && !hasKnightInHand;
  const unseenSuitOrder = (depth >= 6 && state.phase === 'TRICK_REWARD') ? bestUnseenSuits(state, pl) : null;
  const trumpIsKey = state.trumpCard && (
    isKeyForSeq(state.trumpCard, pl.seq, pl.bag, pl.mods) ||
    (bagAlreadyValid && isKeyForSeq(state.trumpCard, nextSeq, [], pl.mods)) ||
    (pl.seq <= 5 && state.trumpCard.type === 'minor' && state.trumpCard.rank <= 3)
  );
  // Count how many 1s, 2s, 3s D6 already holds across Hand + Bag (for endgame key hoarding!)
  const ownRankCounts = [0, 0, 0, 0];
  if (depth >= 6) {
    for (const c of pl.hand) if (c.type === 'minor' && c.rank >= 1 && c.rank <= 3) ownRankCounts[c.rank]++;
    for (const c of pl.bag) if (c.type === 'minor' && c.rank >= 1 && c.rank <= 3) ownRankCounts[c.rank]++;
  }
  const needsHoardRank = (r) => pl.seq <= 5 && r >= 1 && r <= 3 && r <= pl.seq && ownRankCounts[r] === 0;
  const isSoleHoardRank = (r) => pl.seq <= 5 && r >= 1 && r <= 3 && r <= pl.seq && ownRankCounts[r] === 1;

  // Precompute whether D6 has a matching Number Pair in Hand (Pathway 10 Seq 9/8 Acting Condition)
  let pairRankToProtect = null;
  if (depth >= 6 && !pl.actingDone && pl.pathwayId === 10 && (pl.seq === 9 || pl.seq === 8)) {
    const cnts = {};
    for (const c of pl.hand) if (c.type === 'minor' && c.rank <= 10) cnts[c.rank] = (cnts[c.rank] || 0) + 1;
    const hit = Object.entries(cnts).find(([, v]) => v === 2);
    if (hit) pairRankToProtect = Number(hit[0]);
  }
  // Precompute whether Bag+Hand already has a valid plan (for 3-card lookahead in DRAFT)
  const handBagAlreadySolves = (depth >= 6 && state.phase === 'DRAFT' && !bagAlreadyValid)
    ? findValidAscensionSubset([...pl.bag, ...pl.hand], pl.seq, pl.mods) !== null
    : false;
  const remainingBagAfterAscend = (depth >= 6 && bagAlreadyValid)
    ? pl.bag.filter(c => !bagReadyUids?.has(c.uid))
    : [];

  // D6: Exact 1- or 2-card nextSeq pipeline plan into remaining Bag slots (and Hand protection in TRICK!)
  let nextSeqPreloadCodes = null;
  let nextSeqProtectUids = null;
  if (depth >= 6 && bagAlreadyValid && pl.seq > 1 && !legal.pendingType) {
    const nextReadyInBag = findValidAscensionSubset(remainingBagAfterAscend, nextSeq, pl.mods) !== null;
    if (!nextReadyInBag) {
      if (state.phase === 'BAG' && canPreloadBag) {
        const openSlots = maxP - bagReadySub.length;
        const planNext = findBestBagAscensionPlan(pl, false, nextSeq, remainingBagAfterAscend, openSlots);
        if (planNext && planNext.fromH.length > 0 && pl.bag.length + planNext.fromH.length <= maxP && (pl.hand.length - planNext.fromH.length >= (pl.actingDone ? 1 : 2))) {
          nextSeqPreloadCodes = new Set(planNext.fromH.map(cardCode));
        }
      } else if (state.phase === 'TRICK') {
        const planNext = findBestBagAscensionPlan(pl, true, nextSeq, remainingBagAfterAscend, maxP);
        if (planNext && planNext.fromH.length > 0) {
          nextSeqProtectUids = new Set(planNext.fromH.map(c => c.uid));
        }
      }
    }
  }

  // Noise band inversely proportional to depth (D2: ±24, D3: ±10, D4: ±3, D5/D6: 0 pure tactical!)
  const noiseAmp = depth === 2 ? 24 : depth === 3 ? 10 : depth === 4 ? 3 : 0;

  const scored = cmds.map((opt, idx) => {
    let score = 0;

    // 1. Pending interaction scoring
    if (legal.pendingType) {
      if (legal.pendingType === 'INTERRUPT') {
        if (depth >= 6) {
          const pi = state.pending;
          if (/^!\[#\d+:\s*[SWPC][NQ]\]$/.test(opt.cmd)) {
            if (pi?.attackType === 'sword') {
              const bagHasValue = bagAlreadyValid || pl.bag.some(c => c.type === 'minor' && (c.rank <= pl.seq || c.rank === 10 || c.rank === 11));
              score = bagAlreadyValid ? 145 : (bagHasValue ? 115 : 4);
            } else {
              const handHasKey = pl.hand.some(c => isKeyForSeq(c, pl.seq, pl.bag, pl.mods) || c.rank === 10 || isSoleHoardRank(c.rank));
              score = (pl.hand.length <= 3 || handHasKey) ? 132 : 85;
            }
          } else if (opt.cmd.includes('FIG(')) {
            const bCard = findCardByCode(pl.bag, opt.meta?.bagCode);
            const hCard = findCardByCode(pl.hand, opt.meta?.handCode);
            if (bCard && hCard) {
              const bVal = (bagReadyUids?.has(bCard.uid) ? 60 : 0) + (bCard.type === 'minor' && (bCard.rank === 10 || bCard.rank <= pl.seq) ? 30 : -15);
              const hVal = (hCard.type === 'minor' && (hCard.rank === 10 || hCard.rank === pl.seq || isSoleHoardRank(hCard.rank)) ? 45 : hCard.type === 'major' ? 20 : 5);
              score = 80 + bVal - hVal;
            } else {
              score = 75;
            }
          } else if (opt.cmd.includes(': z')) {
            score = bagAlreadyValid ? 68 : 48;
          } else if (opt.cmd.includes(': X')) {
            score = bagAlreadyValid ? 56 : 36;
          } else {
            score = 12;
          }
        } else {
          if (/^!\[#\d+:\s*[SWPC][NQ]\]$/.test(opt.cmd)) score = depth >= 3 ? 98 : 65;
          else if (opt.cmd.includes('FIG(')) score = depth >= 3 ? 90 : 55;
          else if (opt.cmd.includes(': z')) score = depth >= 4 ? 58 : 30;
          else if (opt.cmd.includes(': X')) score = depth >= 4 ? 42 : 20;
          else score = depth === 2 ? 45 : 10;
        }
      } else if (legal.pendingType === 'CHOOSE_DISCARD') {
        const codes = opt.meta?.cards || [];
        let keepVal = 0;
        for (const c of codes) {
          const card = findCardByCode(pl.hand, c);
          if (!card) continue;
          if (depth === 2) {
            keepVal += card.type === 'major' ? 8 : card.rank;
          } else {
            if (card.type === 'major') keepVal += (depth >= 6 && BAG_VELOCITY_MAJORS.has(card.majorId) ? 26 : 14);
            else if (card.rank === 10) keepVal += 42;
            else if (card.rank === pl.seq) keepVal += 36;
            else if (depth >= 6 && isSoleHoardRank(card.rank)) keepVal += 36 - card.rank * 3;
            else if (depth >= 6 && card.rank <= 3 && card.rank <= pl.seq) keepVal += 24;
            else if (depth >= 5 && card.rank === nextSeq) keepVal += 22;
            else if (card.rank === 12) keepVal += (bagAlreadyValid ? 26 : 14);
            else if (card.rank === 13) keepVal += 12;
            else if (depth >= 6 && card.suit === 'pentacles') keepVal += 16;
            else keepVal += card.rank;
          }
        }
        score = 80 - keepVal;
      } else if (legal.pendingType === 'FORBID_SUIT') {
        const s = opt.meta?.suit;
        const ownCnt = pl.hand.filter(c => c.suit === s).length;
        if (depth >= 6 && bagAlreadyValid && s === 'swords') score = 95 - ownCnt * 5;
        else score = depth >= 4 ? (50 - ownCnt * 12 + (s === 'swords' || s === 'wands' ? 12 : 0)) : 30;
      } else if (legal.pendingType === 'DECK_TOP_OR_BOTTOM') {
        const top = state.deck[0];
        const goodTop = top && (
          top.type === 'major' ||
          isKeyForSeq(top, pl.seq, pl.bag, pl.mods) ||
          (depth >= 6 && (top.rank === nextSeq || needsHoardRank(top.rank) || top.suit === 'pentacles'))
        );
        score = depth >= 3 ? (opt.cmd.includes('TOP(keep)') ? (goodTop ? 90 : 10) : (goodTop ? 10 : 90)) : 40;
      } else if (legal.pendingType === 'DECK_REORDER') {
        const firstCode = opt.meta?.order?.[0];
        const c = findCardByCode(state.deck, firstCode);
        if (depth >= 3 && c) {
          score = c.type === 'major' ? (depth >= 6 && BAG_VELOCITY_MAJORS.has(c.majorId) ? 74 : 48)
            : c.rank === 10 ? 96
            : isKeyForSeq(c, pl.seq, pl.bag, pl.mods) ? 94
            : (depth >= 6 && (c.rank === nextSeq || needsHoardRank(c.rank))) ? 82
            : (depth >= 6 && c.suit === 'pentacles') ? 66
            : c.rank * 3;
        } else {
          score = 20;
        }
      } else {
        score = 50 - idx * 0.1;
      }
      if (noiseAmp > 0) score += (detUnit(state, seat, idx + 11) - 0.5) * noiseAmp;
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    // 2. BAG PHASE
    if (state.phase === 'BAG') {
      if (opt.category === 'phase') {
        if (bagAlreadyValid) score = canPreloadBag ? 72 : 135;
        else if (bagPlan) score = 10;
        else if (depth === 2) score = pl.bag.length >= 1 || pl.hand.length <= 3 ? 52 : 25;
        else if (depth === 3) score = pl.bag.length >= 2 || pl.hand.length <= 2 ? 50 : 22;
        else if (depth >= 6) score = pl.bag.length >= maxP - 1 || pl.hand.length <= 2 ? 52 : 18;
        else score = pl.bag.length >= 2 || pl.hand.length <= 2 ? 48 : 20;
      } else if (opt.category === 'bag' && opt.cmd.includes('+/')) {
        const code = opt.meta?.cardCode;
        const c = findCardByCode(pl.hand, code);
        if (!c) {
          score = -40;
        } else if (bagAlreadyValid) {
          if (canPreloadBag && c.type === 'minor') {
            const extraCardsInBag = pl.bag.filter(x => !bagReadyUids?.has(x.uid));
            const nextSeqSub = pl.seq > 1 ? findValidAscensionSubset(extraCardsInBag, nextSeq, pl.mods) : null;
            const nextSeqReady = nextSeqSub !== null;
            const remainAfterNext = nextSeqReady
              ? extraCardsInBag.filter(x => !new Set(nextSeqSub.map(u => u.uid)).has(x.uid))
              : extraCardsInBag;
            // Priority 1: Exact 1- or 2-card nextSeq pipeline into remaining Bag slots!
            if (nextSeqPreloadCodes && nextSeqPreloadCodes.has(code)) score = 122;
            else if (!nextSeqReady && pl.seq > 1 && c.rank === nextSeq) score = 114;
            else if (!nextSeqReady && pl.seq > 1 && c.rank <= nextSeq && extraCardsInBag.length > 0 && checkAscensionMath([...extraCardsInBag, c], nextSeq, pl.mods).valid) score = 112;
            else if (!nextSeqReady && pl.seq > 1 && c.rank === 10 && pl.hand.length >= 3) score = 108;
            // Priority 2: Full 3-slot pipeline (if nextSeq is ALREADY preloaded, preload seq-2 or another 10 into slot 3!)
            else if (nextSeqReady && pl.seq > 2 && (c.rank === next2Seq || c.rank === 10 || (remainAfterNext.length > 0 && checkAscensionMath([...remainAfterNext, c], next2Seq, pl.mods).valid)) && pl.hand.length >= 3) score = 104;
            else if (c.rank === pl.seq && wantsBagShield) score = 96;
            else if (pl.seq <= 4 && c.rank <= 3 && pl.hand.length >= 3) score = 92;
            else if (!nextSeqReady && pl.seq > 2 && c.rank < nextSeq && !(pl.seq >= 6 && c.rank <= 2) && pl.hand.length >= 4) score = 82;
            // Priority 3: Page (rank 11) ONLY as a Sword-trap shield when no nextSeq card is available & Hand >= 4!
            else if (c.rank === 11 && wantsBagShield && pl.hand.length >= 4 && opps.some(o => o.hand.length >= 2)) score = 78;
            else if (wantsBagShield && pl.bag.length === 1 && pl.hand.length >= 4 && c.rank <= 9 && !(pl.seq >= 5 && c.rank <= 2)) score = 75;
            else score = -30;
          } else {
            score = -35;
          }
        } else if (bagPlan && bagNeedCodes.has(code)) {
          score = 155;
        } else if (bagPlan) {
          score = -15;
        } else if (pl.hand.length <= 1) {
          score = -35;
        } else if (pl.hand.length === 2 && depth < 6) {
          score = -30;
        } else if (c.type === 'minor') {
          if (depth === 2) {
            score = c.rank <= pl.seq ? 45 + c.rank * 2 : -20;
          } else if (depth === 3) {
            score = checkAscensionMath([...pl.bag, c], pl.seq, pl.mods).valid
              ? 105
              : (c.rank === pl.seq ? 78 : c.rank === 10 ? 70 : c.rank < pl.seq ? 42 + c.rank * 2 : -20);
          } else if (depth >= 6) {
            const bagSum = pl.bag.reduce((s, x) => s + (x.type === 'minor' && x.rank <= 9 ? x.rank : 0), 0);
            const isLastSlot = pl.bag.length >= maxP - 1;
            const prisonerHold = !pl.actingDone && pl.pathwayId === 14 && pl.seq === 9 && pl.bag.length >= 1;
            if (c.rank === pl.seq) score = 130;
            else if (c.rank === 10) score = 122;
            else if (prisonerHold) score = -25;
            else if (c.rank < pl.seq && !isLastSlot) {
              const newSum = bagSum + c.rank;
              if (newSum < pl.seq) {
                const rem = pl.seq - newSum;
                const flexBonus = rem >= 2 && rem <= 6 ? 14 : 4;
                score = 68 + flexBonus + Math.min(c.rank, rem) * 3;
                if (pl.seq <= 3 && c.rank <= 2) score += 26;
                if (pl.seq >= 6 && isSoleHoardRank(c.rank) && c.rank <= 2) score -= 24;
                if ((c.suit === 'pentacles' || c.suit === 'cups') && pl.bag.length > 0 && pl.hand.length <= 3) score -= 12;
              } else if (pl.bag.length === 0) {
                score = 64 + Math.min(c.rank, pl.seq - c.rank) * 3;
              } else if (pl.bag.length === 1 && pl.hand.length >= 5 && pl.bag[0].rank !== c.rank) {
                // Multi-target Bag coverage when Hand is rich: covers 2 distinct completers + shields against Swords!
                score = 58 + Math.min(c.rank, pl.seq - c.rank) * 2;
              } else {
                score = 12;
              }
            } else {
              // Never clog a non-ready Bag with a Page (11), Knight (12), Queen (13), King (14), or >seq card!
              score = -35;
            }
            if (pl.hand.length === 2 && score < 95) score -= 35;
          } else {
            score = scoreTuckCard(c, pl, depth);
            if (pl.bag.length >= 2 && score < 60) score -= 25;
          }
          if (nnPreferredCode && code === nnPreferredCode) score += 28;
        } else {
          score = -30;
        }
      } else if (opt.category === 'bag' && opt.cmd.includes('-/')) {
        const code = opt.meta?.cardCode;
        if (depth <= 3) {
          score = -35;
        } else if (bagPlan && pl.bag.length + bagPlan.fromH.length > maxP && !bagKeepCodes.has(code)) {
          score = 160;
        } else {
          const c = findCardByCode(pl.bag, code);
          const allowSub = !!pl.mods?.savantSubtract;
          // At D6, Pages (rank 11) contribute 0 ascension math — evict them too when Bag isn't ready so slots stay open!
          const dead = c && (
            c.type === 'major' ||
            (depth >= 6 && c.rank === 11) ||
            (c.rank > pl.seq && c.rank !== 10 && (!allowSub || c.rank > 9))
          );
          const evictThreshold = depth >= 6 ? 1 : maxP;
          score = (!bagAlreadyValid && pl.bag.length >= evictThreshold && dead) ? 100 : -30;
        }
      } else if (opt.category === 'chaos') {
        if (depth < 4) {
          score = -20;
        } else {
          const m = opt.cmd.match(/!X(\d+)(?:\(#(\d+)\))?/);
          const cid = m ? Number(m[1]) : 0;
          const tid = m && m[2] ? Number(m[2]) - 1 : null;
          const cs = scoreChaosCommand(state, pl, cid, tid, depth);
          if (depth >= 6) {
            if (cid === 19 && (pl.bag.length < maxP || !bagAlreadyValid)) score = 175;
            else if (!bagAlreadyValid && BAG_VELOCITY_MAJORS.has(cid) && cs >= 90) score = Math.max(162, cs + 22);
            else if (bagAlreadyValid && (cid === 17 || cid === 9 || cid === 11) && cs >= 100) score = Math.max(145, cs + 10);
            else score = cs >= 102 ? cs : -10;
          } else {
            score = cs >= 74 ? cs : -10;
          }
        }
      }
      if (noiseAmp > 0) score += (detUnit(state, seat, idx + 23) - 0.5) * noiseAmp;
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    // 3. DRAFT PHASE
    if (state.phase === 'DRAFT') {
      if (opt.category === 'draft') {
        const code = opt.meta?.cardCode;
        const c = findCardByCode(state.centerDraft, code);
        if (c) {
          if (depth === 2) {
            score = c.type === 'major' ? 30 : c.rank * 5;
          } else {
            score = scoreDraftCard(c, pl, state, depth);
            if (depth >= 4 && c.type === 'minor' && c.rank <= 10 && checkAscensionMath([...pl.bag, c], pl.seq, pl.mods).valid) {
              score += depth >= 6 ? 108 : 34;
            }
            if (depth >= 6 && c.type === 'minor') {
              // 3-card Bag + Hand + Draft completion lookahead!
              if (!bagAlreadyValid && !handBagAlreadySolves && c.rank <= 10 && findValidAscensionSubset([...pl.bag, ...pl.hand, c], pl.seq, pl.mods)) {
                score += 98;
              }
              if (c.rank === 10) score += 90;
              else if (c.rank === pl.seq && !bagAlreadyValid) score += 84;
              else if (bagAlreadyValid && (c.rank === nextSeq || (c.rank <= 10 && findValidAscensionSubset([...remainingBagAfterAscend, ...pl.hand, c], nextSeq, pl.mods)))) score += 82;
              if (needsHoardRank(c.rank)) {
                score += c.rank === 1 ? 68 : (c.rank === 2 ? 56 : 42);
              } else if (pl.seq <= 4 && c.rank <= 3) {
                score += 48;
              }
              // Card-velocity engine: Pentacle numbers & Grave-aware Cups!
              if (c.suit === 'pentacles') score += (!isFaceCard(c) ? 50 : 26);
              if (c.suit === 'cups' && state.grave.length > 0) {
                const gTop = state.grave[0];
                if (isKeyForSeq(gTop, pl.seq, pl.bag, pl.mods) || gTop.rank === 10) score += 62;
                else if (needsHoardRank(gTop.rank)) score += 48;
                else if (gTop.type === 'minor' && gTop.suit === 'pentacles') score += 34;
                else score += (!isFaceCard(c) ? 14 : 4);
              }
              if (c.rank === 12 && bagAlreadyValid) score += 32;
              if (isFaceCard(c) && c.rank !== 12 && c.suit !== 'pentacles' && c.suit !== 'cups') score -= 24;
            }
            if (depth >= 6 && c.type === 'major') {
              if (c.majorId === 19) score += 78;
              else if (c.majorId === 17) score += 54;
              else if (c.majorId === 9 && state.grave.length > 0 && (isKeyForSeq(state.grave[0], pl.seq, pl.bag, pl.mods) || state.grave[0].rank === 10)) score += 70;
              else if (c.majorId === 9 || c.majorId === 10 || c.majorId === 11) score += 26;
              else score -= 16;
            }
            if (depth >= 5 && c.type === 'minor' && opps.some(o => o.seq <= 3 && (c.rank === o.seq || c.rank === 10))) {
              score += 24;
            }
          }
          if (nnPreferredCode && code === nnPreferredCode) score += 26;
        }
      } else if (opt.category === 'chaos') {
        score = -500;
      }
      if (noiseAmp > 0) score += (detUnit(state, seat, idx + 37) - 0.5) * noiseAmp;
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    // 4. TRICK PHASE
    if (state.phase === 'TRICK') {
      if (opt.category === 'ability') {
        const tag = opt.meta?.tag;
        const tgtBonus = (depth >= 5 && opps.length > 1 && opt.meta?.targetId === topLeader) ? 16 : 0;
        if (depth === 2) {
          score = !pl.actingDone ? 65 : -30;
        } else if (depth >= 6) {
          const riskyBag = BAG_RISKY_ABILITY_TAGS.has(tag) && bagAlreadyValid;
          const badBizarro = tag === 'z0q4_bizarro_sorcerer' && (
            bagAlreadyValid ||
            pl.bag.length >= maxP ||
            state.grave.length === 0 ||
            (!isKeyForSeq(state.grave[0], pl.seq, pl.bag, pl.mods) && !(pl.bag.length === 2 && !pl.actingDone))
          );
          const lowHandCost = HAND_COST_ABILITY_TAGS.has(tag) && pl.hand.length <= 2;
          if (riskyBag || badBizarro || lowHandCost) {
            score = -500;
          } else if (!pl.actingDone) {
            score = 195 + tgtBonus;
          } else if (RECAST_VELOCITY_ABILITY_TAGS.has(tag) && pl.hand.length >= 3) {
            score = 140 + tgtBonus;
          } else if (NN_HIGH_VAL_ABILITY_TAGS.has(tag) && pl.hand.length >= 4) {
            score = 102 + tgtBonus;
          } else {
            score = -500;
          }
        } else if (!pl.actingDone) {
          score = 165 + tgtBonus;
        } else if (depth >= 5 && NN_HIGH_VAL_ABILITY_TAGS.has(tag) && pl.hand.length >= 4) {
          score = 94 + tgtBonus;
        } else {
          score = -25;
        }
      } else if (opt.category === 'chaos') {
        if (depth <= 2) {
          score = 15;
        } else if (depth === 3) {
          score = pl.hand.length >= 3 ? 42 : -5;
        } else {
          const m = opt.cmd.match(/!X(\d+)(?:\(#(\d+)\))?/);
          const cid = m ? Number(m[1]) : 0;
          const tid = m && m[2] ? Number(m[2]) - 1 : null;
          const isCardPositiveChaos = cid === 19 || cid === 17 || cid === 9 || cid === 10 || cid === 11;
          const minHand = (depth >= 6 && !isCardPositiveChaos) ? 3 : 2;
          const rawCs = pl.hand.length >= minHand ? scoreChaosCommand(state, pl, cid, tid, depth) : -500;
          // At D6, negative Chaos score means DO NOT CAST — clamp to -500 so it NEVER beats a forced Trick play!
          score = (depth >= 6 && rawCs < 60) ? -500 : rawCs;
        }
      } else if (opt.category === 'play') {
        const code = opt.meta?.cardCode;
        const c = findCardByCode(pl.hand, code);
        if (c) {
          if (depth === 2) {
            score = c.type === 'major' ? 20 : (c.rank <= 10 ? 20 + c.rank * 4 : 18);
          } else {
            score = scoreTrickCard(c, pl, state, depth);

            // D6: Never throw a Major Arcana as a 0-value Trick play (especially Bag-destroying X13/X18/X1/X12)!
            if (depth >= 6 && c.type === 'major') {
              if (BAG_DISRUPTIVE_MAJORS.has(c.majorId) && (bagAlreadyValid || pl.bag.length > 0)) {
                score -= 180;
              } else if (getCardSuit(state.trumpCard) !== 'major' && pl.hand.some(h => h.type === 'minor')) {
                score -= 72;
              }
            }

            // D4+: Protect ascension key cards (exact seq or 10 wildcard)!
            if (depth >= 4 && pl.hand.length >= 2 && c.type === 'minor') {
              if (!bagAlreadyValid) {
                if (c.rank === pl.seq) score -= (pl.seq <= 3 ? 135 : 68);
                else if (c.rank === 10) score -= (pl.seq <= 3 ? 135 : 84);
                else if (c.rank <= pl.seq && checkAscensionMath([...pl.bag, c], pl.seq, pl.mods).valid) score -= 82;
              } else if (depth >= 6 && c.rank === 10) {
                score -= 78;
              }
            }

            // D6: Protect nextSeq pipeline combo in Hand, sole 1/2/3 keys at Seq <= 5, matching Pairs, & Knights!
            if (depth >= 6 && pl.hand.length >= 2 && c.type === 'minor') {
              if (nextSeqProtectUids && nextSeqProtectUids.has(c.uid)) score -= 74;
              else if (c.rank === nextSeq) score -= (nextSeq <= 3 ? 82 : 46);
              if (isSoleHoardRank(c.rank)) score -= (c.rank === 1 ? 92 : c.rank === 2 ? 72 : 52);
              else if (pl.seq <= 4 && c.rank <= 3) score -= 54;
              if (c.rank === 12 && pl.bag.length > 0) score -= 72;
              if (c.rank === 13 && pl.hand.length <= 4) score -= 28;
              if (pairRankToProtect != null && c.rank === pairRankToProtect) score -= 48;
            }

            // D6: Card-velocity engine — Pentacles (fresh Deck draw!) & smart Grave-aware Cups!
            if (depth >= 6 && c.type === 'minor') {
              const isNum = !isFaceCard(c);
              if (c.suit === 'pentacles' && c.rank !== 10 && c.rank !== pl.seq) {
                score += (!bagAlreadyValid ? (isNum ? 62 : 36) : (isNum ? 38 : 16));
              }
              if (c.suit === 'cups' && state.grave.length > 0) {
                const gTop = state.grave[0];
                if (isKeyForSeq(gTop, pl.seq, pl.bag, pl.mods) || gTop.rank === 10) score += 98;
                else if (bagAlreadyValid && isKeyForSeq(gTop, nextSeq, [], pl.mods)) score += 70;
                else if (needsHoardRank(gTop.rank)) score += 64;
                else if (gTop.type === 'minor' && gTop.suit === 'pentacles') score += 48;
                else if (gTop.type === 'major' && BAG_VELOCITY_MAJORS.has(gTop.majorId)) score += 52;
                else if (pl.hand.length <= 3) score += (isNum ? 28 : 14);
                else score += (isNum ? 10 : -4); // Don't waste a Trick pulling Grave junk when Hand is already full!
              }
            }

            // D5+: Low-hand sanity protection (avoid Mental Break 0-card skip!)
            if (depth >= 5 && pl.hand.length <= 2 && c.type === 'minor') {
              if (c.suit === 'pentacles') score += 52;
              if (c.suit === 'cups' && state.grave.length > 0) score += 42;
            }

            // D6 Grandmaster: Dominant Trick-Winner Lookahead + Exact Acting Condition Digestion Targeting!
            if (depth >= 6 && c.type === 'minor') {
              const trumpSuit = getCardSuit(state.trumpCard);
              const isLeading = state.trickPlays.length === 0;
              const isLastToAct = state.trickTurnIdx >= state.trickOrder.length - 1;
              const winDigests = trickWinDigests(pl, c);
              const digestBonus = winDigests ? 72 : (!pl.actingDone ? 22 : 0);
              const trumpBonus = trumpIsKey ? 68 : 30;

              if (isLeading) {
                const isTrump = c.suit === trumpSuit && !state.roundMods.noTrumpChariot && !state.roundMods.abolishTrump;
                const leadWinProb = isFaceCard(c) ? 0.0
                  : (c.rank === 10 ? 0.92 : isTrump ? (0.55 + c.rank * 0.05) : (c.rank >= 8 ? 0.56 : c.rank >= 6 ? 0.34 : c.rank * 0.04));
                score += leadWinProb * (42 + trumpBonus + digestBonus);
                if (isFaceCard(c) && c.suit !== 'pentacles' && c.suit !== 'cups') score -= 42;
                if (c.rank <= 3) score -= 22;
              } else {
                const simPlay = {
                  playerId: seat,
                  card: c,
                  effValue: isFaceCard(c) ? 0 : c.rank + (pl.mods?.trickBonus || 0),
                  effSuit: c.suit,
                  isTenOverride: c.rank === 10 && !state.roundMods.noTenOverride,
                  countsAsTrump: c.suit === trumpSuit
                };
                const wouldWin = evaluateTrickWinner([...state.trickPlays, simPlay], state.trumpCard, state.roundMods)?.playerId === seat;
                if (wouldWin) {
                  const winBonus = (isLastToAct ? 72 : 42) + trumpBonus + digestBonus;
                  const costPenalty = c.rank <= 3 ? 20 : (c.rank <= 10 ? c.rank * 1.1 : 6);
                  score += winBonus - costPenalty;
                } else if (isLastToAct) {
                  if (c.rank > pl.seq && c.rank <= 9) score += 28;
                  else score -= (c.rank <= 3 ? 34 : c.rank * 1.4);
                  if (c.suit === 'pentacles') score += 46;
                  if (c.suit === 'cups' && state.grave.length > 0 && (isKeyForSeq(state.grave[0], pl.seq, pl.bag, pl.mods) || pl.hand.length <= 3)) score += 32;
                }
              }
            }

            // D4+ target quality (Fixed: topLeader tie-breaker ONLY in 3+ player games, and Swords/Wands scale by rival threat!)
            if (depth >= 4 && opt.meta?.targetId != null) {
              const tgt = state.players[opt.meta.targetId];
              if (tgt) {
                if (depth >= 5 && opps.length > 1 && tgt.id === topLeader) score += (depth >= 6 ? 22 : 12);
                const rivalThreat = tgt.seq <= pl.seq || tgt.seq <= 3;
                if (c.suit === 'swords') {
                  if (depth >= 6) {
                    if (tgt.bag.length === 0) score -= 22;
                    else if (tgt.seq <= 3) score += 24 + (tgt.bag.length >= 2 ? 12 : 0);
                    else if (rivalThreat) score += 10 + (tgt.bag.length >= 2 ? 8 : 0);
                    else score += 2;
                  } else {
                    score += tgt.bag.length > 0 ? (20 + (tgt.bag.length >= 2 ? 16 : 0)) : -24;
                  }
                }
                if (c.suit === 'wands') {
                  if (depth >= 6) {
                    score += tgt.hand.length > 0 ? (rivalThreat && tgt.hand.length <= 2 ? 18 : 2) : -14;
                  } else {
                    score += tgt.hand.length > 0 ? (tgt.hand.length <= 2 ? 22 : 8) : -14;
                  }
                }
                if (c.rank === 14) {
                  score += tgt.hand.length >= 3 ? (depth >= 6 ? 8 : 14) : -6;
                }
              }
            }
          }
          if (nnPreferredCode && code === nnPreferredCode) score += 26;
        }
      }
      if (noiseAmp > 0) score += (detUnit(state, seat, idx + 53) - 0.5) * noiseAmp;
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    // 5. TRICK REWARD
    if (state.phase === 'TRICK_REWARD') {
      const t = state.trumpCard;
      const trumpUseful = t && (
        t.type === 'major' ||
        isKeyForSeq(t, pl.seq, pl.bag, pl.mods) ||
        (depth >= 6 && bagAlreadyValid && isKeyForSeq(t, nextSeq, [], pl.mods)) ||
        (depth >= 6 && needsHoardRank(t.rank)) ||
        t.suit === 'pentacles' ||
        t.rank === 12 ||
        t.rank >= 7 ||
        pl.hand.length <= 3
      );
      const gambleDigests = depth >= 6 && !pl.actingDone && (
        (pl.pathwayId === 0 && pl.seq === 9) ||
        (pl.pathwayId === 9 && (pl.seq === 9 || pl.seq === 2))
      );
      if (opt.cmd.endsWith('?0')) {
        if (depth === 2) score = 60;
        else if (pl.mods?.luckyTwoSuits && !trumpIsKey && t?.type !== 'major' && t?.suit !== 'pentacles') score = 35;
        else score = trumpUseful ? 118 : 88;
      } else {
        let gambleBonus = 0;
        if (unseenSuitOrder) {
          const suitMap = { S: 'swords', W: 'wands', P: 'pentacles', C: 'cups' };
          const guessed = (opt.cmd.split('?')[1] || '').split('/').map(k => suitMap[k]);
          for (const g of guessed) {
            const rankIdx = unseenSuitOrder.indexOf(g);
            if (rankIdx >= 0) gambleBonus += (4 - rankIdx) * 4;
          }
        }
        if (depth === 2) score = 45;
        else if (pl.mods?.luckyTwoSuits) score = (!trumpIsKey && t?.type !== 'major' && t?.suit !== 'pentacles') ? 115 + gambleBonus : 50 + gambleBonus;
        else if (gambleDigests && !trumpIsKey && pl.hand.length >= 4) score = 95 + gambleBonus;
        else score = 25 + gambleBonus;
      }
      if (noiseAmp > 0) score += (detUnit(state, seat, idx + 67) - 0.5) * noiseAmp;
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    // 6. ASCEND PHASE (Remaining-Bag-Aware Subset Selection + Proactive Ascend Chaos + Ace Conservation!)
    if (state.phase === 'ASCEND') {
      if (opt.category === 'ascend') {
        const usedCodes = opt.meta?.cards || [];
        const tensUsed = usedCodes.filter(c => /10$/.test(c)).length;
        const acesUsed = pl.seq >= 2 ? usedCodes.filter(c => /[SWPC]1$/.test(c)).length : 0;
        const lowKeysUsed = pl.seq >= 5 ? usedCodes.filter(c => /[SWPC][23]$/.test(c)).length : 0;
        let remainBonus = 0;
        let nextSeqAlreadyInBag = false;
        if (depth >= 6 && pl.seq > 1) {
          const usedSet = new Set(usedCodes);
          const remainingBag = pl.bag.filter(c => !usedSet.has(cardCode(c)));
          if (remainingBag.length > 0) {
            if (findValidAscensionSubset(remainingBag, nextSeq, pl.mods)) {
              remainBonus += 68;
              nextSeqAlreadyInBag = true;
            }
            for (const rc of remainingBag) {
              if (rc.type === 'minor' && (rc.rank <= nextSeq || rc.rank === 10)) remainBonus += 14;
              else remainBonus -= 12;
            }
          }
        }
        const efficiency = depth >= 5 ? (-usedCodes.length * 2 - tensUsed * 18 - (depth >= 6 ? acesUsed * 16 + lowKeysUsed * 6 : 0) + remainBonus) : 0;
        if (pl.seq === 1) score = 400 + efficiency;
        else if (pl.actingDone) score = 260 + efficiency;
        else if (depth === 2) score = 70;
        else if (depth >= 6) {
          // D6: Always ascend when hand >= 4 (ZERO Mental Break!), OR already skipping next turn (FREE!),
          // OR hand === 0 (already Mental Breaking!), OR nextSeq already preloaded in Bag (2-for-1 tempo!)
          if (pl.hand.length >= 4) score = 190 + efficiency;
          else if (pl.skipNextTurn || pl.hand.length === 0) score = 215 + efficiency;
          else if (nextSeqAlreadyInBag && pl.hand.length <= 2) score = 175 + efficiency;
          else if (pl.hand.length === 1) score = 165 + efficiency;
          else if (opps.some(o => o.seq <= 2)) score = 135 + efficiency;
          else score = 32 + efficiency;
        } else if (pl.hand.length >= 4 || pl.seq <= 3 || opps.some(o => o.seq < pl.seq)) score = 95 + efficiency;
        else if (pl.hand.length >= 3 && depth >= 4) score = 66 + efficiency;
        else score = 18 + efficiency;
      } else if (opt.category === 'chaos' && depth >= 6) {
        const m = opt.cmd.match(/!X(\d+)(?:\(#(\d+)\))?/);
        const cid = m ? Number(m[1]) : 0;
        if (cid === 19 && (!bagAlreadyValid || pl.bag.length < maxP)) score = 290;
        else if (bagAlreadyValid && !pl.actingDone && pl.hand.length === 3 && (cid === 17 || cid === 9 || cid === 10 || (cid === 11 && opps.some(o => o.hand.length >= pl.hand.length)))) score = 280;
        else score = 5;
      } else if (opt.category === 'phase') {
        score = 50;
      } else {
        score = 5;
      }
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    // 7. TRIM PHASE
    if (state.phase === 'TRIM') {
      const inner = opt.cmd.match(/TRIM\(([^)]+)\)/)?.[1] || '';
      const codes = inner.split(',').map(x => x.trim().replace(/^-/, '')).filter(Boolean);
      let keepVal = 0;
      for (const code of codes) {
        const c = findCardByCode(pl.hand, code);
        if (!c) continue;
        if (depth === 2) {
          keepVal += c.type === 'major' ? 8 : c.rank;
        } else {
          if (c.type === 'major') keepVal += (depth >= 6 ? (BAG_VELOCITY_MAJORS.has(c.majorId) ? 26 : 4) : 16);
          else if (c.rank === 10) keepVal += 42;
          else if (c.rank === pl.seq) keepVal += 36;
          else if (depth >= 6 && c.rank <= 3 && pl.seq <= 5) keepVal += 28;
          else if (depth >= 5 && c.rank === nextSeq) keepVal += 22;
          else if (c.rank === 12) keepVal += (bagAlreadyValid ? 26 : 14);
          else if (c.rank === 13) keepVal += 13;
          else if (depth >= 6 && c.suit === 'pentacles') keepVal += 18;
          else keepVal += c.rank;
        }
      }
      score = 120 - keepVal;
      if (noiseAmp > 0) score += (detUnit(state, seat, idx + 79) - 0.5) * noiseAmp;
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    return { ...opt, score: 10 - idx * 0.1 };
  });

  scored.sort((a, b) => b.score - a.score);
  const teacherOpt = scored[0];
  let chosen = teacherOpt;
  let finalScored = scored;

  // Native Unified Netlist NN decision (all phases: BAG, DRAFT, TRICK, Ability, Chaos, REWARD, ASCEND, TRIM, INTERRUPT)
  if (hasNativeNetlistNN) {
    try {
      const nnRes = nn.selectNetlistCommand(state, seat, scored, teacherOpt, {
        training: !!opts.training,
        exploreRate: opts.exploreRate || 0,
        trajectory: opts.trajectory || null,
        teacherTrajectory: opts.teacherTrajectory || null,
        handLimitMode: state.handLimitMode || '10-7',
        rng: opts.rng || null
      });
      if (nnRes?.chosenOpt) {
        chosen = nnRes.chosenOpt;
        if (nnRes.scoredOptions) finalScored = nnRes.scoredOptions;
      }
    } catch (_) {
      chosen = teacherOpt;
    }
  }

  return {
    cmd: chosen.cmd,
    chosenOption: chosen,
    scoredOptions: finalScored.slice(0, 16),
    totalOptions: finalScored.length,
    seat,
    phase: state.phase,
    pendingType: legal.pendingType,
    brainLabel
  };
}

/**
 * LEAN SINGLE-ENGINE SIMULATOR & RL TRAINER (Option A Reproducible + Full Telemetry Scraping).
 * Used by Matchup Simulator, 22×22 Round Robin, AND Browser/CLI NN RL Training so 100% of
 * play, evaluation, and training games run on the EXACT same Unified Netlist Engine!
 * Stores initialSnapshot + commands so ANY simulated or training game can be opened in
 * Netlist-Only Viewer or Visual Replay Studio.
 */
export function runUnifiedSimGame({
  playerCount = 2,
  seatBrains = ['nn_small', 'heuristic_6', 'heuristic_5', 'heuristic_4'],
  nnBank = null,
  nn = null,
  pathways = null,
  seed = 12345,
  handLimitMode = '10-7',
  maxRounds = 75,
  maxSteps = 1600,
  initialDealerIdx = null,
  training = false,
  learnFromHeuristic = false,
  exploreRate = null,
  trainSeat = null
} = {}) {
  const effNNBank = nnBank ? (nn ? { nn, ...nnBank } : nnBank) : (nn ? { nn } : null);

  let state = createInitialState({
    playerCount,
    pathways,
    humanSeats: [],
    seed,
    handLimitMode
  });

  if (initialDealerIdx != null && Number.isFinite(initialDealerIdx)) {
    state.dealerIdx = ((initialDealerIdx % playerCount) + playerCount) % playerCount;
    const active = state.players.map(p => p.id);
    state.activeSeat = active[state.dealerIdx] ?? 0;
  }

  state.players.forEach((p, idx) => {
    const b = seatBrains[idx] || 'heuristic_6';
    p.brain = b;
    p.name = `P${idx + 1} (${formatBrainLabel(b)})`;
  });

  const initialSnapshot = stateToNetlist(state);
  const commands = [];

  // Per-seat RL training trackers (trajectories + dense Ascension rewards)
  const learners = [];
  if (training && effNNBank) {
    for (let i = 0; i < playerCount; i++) {
      if (trainSeat != null && i !== trainSeat) continue;
      const b = seatBrains[i] || 'heuristic_6';
      const seatNN = getNNForBrain(b, effNNBank);
      if (seatNN && typeof seatNN.trainEpisode === 'function') {
        learners.push({
          seat: i,
          nn: seatNN,
          trajectory: [],
          teacherTrajectory: learnFromHeuristic ? [] : null,
          denseReward: 0,
          ascendReward: seatNN.ascendReward || 0.08
        });
      }
    }
  }
  const learnerBySeat = new Map(learners.map(l => [l.seat, l]));

  // Telemetry accumulators scraped directly from unified engine steps & output netlist
  const suitCounts = { swords: 0, wands: 0, pentacles: 0, cups: 0 };
  const chaosTriggered = {};
  const pStats = state.players.map(() => ({
    tricksWon: 0,
    abilitiesUsed: 0,
    chaosUsed: 0,
    lostTurns: 0,
    handSum: 0,
    handSamples: 0,
    suitCounts: { swords: 0, wands: 0, pentacles: 0, cups: 0 },
    maxDeficit: 0
  }));

  let digestedAscends = 0;
  let undigestedAscends = 0;
  let mentalBreaks = 0;
  let avgHandSum = 0;
  let avgBagSum = 0;
  let avgGraveSum = 0;
  let avgDeckSum = 0;
  let samples = 0;
  let lastSampledRound = 0;
  let steps = 0;

  const sampleZones = () => {
    const nP = state.players.length;
    let hSum = 0, bSum = 0;
    const minSeq = Math.min(...state.players.map(pl => pl.seq));
    for (let i = 0; i < nP; i++) {
      const pl = state.players[i];
      hSum += pl.hand.length;
      bSum += pl.bag.length;
      pStats[i].handSum += pl.hand.length;
      pStats[i].handSamples++;
      const def = pl.seq - minSeq;
      if (def > pStats[i].maxDeficit) pStats[i].maxDeficit = def;
    }
    avgHandSum += hSum / nP;
    avgBagSum += bSum / nP;
    avgGraveSum += state.grave.length;
    avgDeckSum += state.deck.length;
    samples++;
  };

  while (state.phase !== 'GAME_OVER' && state.winnerId == null && state.round <= maxRounds && steps < maxSteps) {
    if (state.round !== lastSampledRound) {
      lastSampledRound = state.round;
      sampleZones();
    }

    const actingSeat = state.pending ? state.pending.seat : state.activeSeat;
    const brainId = seatBrains[actingSeat] || 'heuristic_6';
    const learner = learnerBySeat.get(actingSeat) || null;
    const aiOpts = learner ? {
      training: true,
      exploreRate: exploreRate != null ? exploreRate : (learner.nn.epsilon ?? 0.12),
      trajectory: learner.trajectory,
      teacherTrajectory: learner.teacherTrajectory,
      rng: () => detUnit(state, actingSeat, steps + 997)
    } : {};
    const decision = chooseNetlistAICommand(state, brainId, effNNBank, aiOpts);
    if (!decision.cmd) break;

    const prevPhase = state.phase;
    const prevSeqs = learners.length > 0 ? state.players.map(pl => pl.seq) : null;
    const cmd = decision.cmd;

    // Scrape command-level telemetry before executing
    if (prevPhase === 'TRICK' && !state.pending) {
      const cat = decision.chosenOption?.category;
      if (cat === 'ability') {
        pStats[actingSeat].abilitiesUsed++;
      } else if (cat === 'chaos') {
        const m = cmd.match(/!X(\d+)/);
        if (m) {
          const cid = Number(m[1]);
          chaosTriggered[cid] = (chaosTriggered[cid] || 0) + 1;
          pStats[actingSeat].chaosUsed++;
        }
      } else if (cat === 'play') {
        const code = decision.chosenOption?.meta?.cardCode || '';
        if (code.startsWith('X')) {
          const cid = Number(code.slice(1));
          chaosTriggered[cid] = (chaosTriggered[cid] || 0) + 1;
          pStats[actingSeat].chaosUsed++;
        } else {
          const sMap = { S: 'swords', W: 'wands', P: 'pentacles', C: 'cups' };
          const st = sMap[code[0]];
          if (st) {
            suitCounts[st]++;
            pStats[actingSeat].suitCounts[st]++;
          }
        }
      }
    } else if (decision.chosenOption?.category === 'chaos') {
      const m = cmd.match(/!X(\d+)/);
      if (m) {
        const cid = Number(m[1]);
        chaosTriggered[cid] = (chaosTriggered[cid] || 0) + 1;
        pStats[actingSeat].chaosUsed++;
      }
    }

    const res = step(state, cmd, { interactive: false, mutate: true, computeLegal: false });
    if (!res.ok) break;

    commands.push(cmd);
    state = res.state;
    steps++;

    // Dense Ascension reward shaping for RL learners
    if (prevSeqs) {
      for (const l of learners) {
        for (let i = 0; i < state.players.length; i++) {
          const delta = prevSeqs[i] - state.players[i].seq;
          if (delta > 0) {
            l.denseReward += (i === l.seat ? 1 : -1) * l.ascendReward * delta;
          }
        }
      }
    }

    // Scrape output netlist lines for exact events (Ascension, Trick win, Mental Break)
    for (const line of res.outNetlist) {
      if (line.includes('MB()') || /^#\d+x\s*\(/.test(line)) {
        mentalBreaks++;
        const m = line.match(/#(\d+)x/);
        if (m) {
          const sid = Number(m[1]) - 1;
          if (pStats[sid]) pStats[sid].lostTurns++;
        }
      }
      if (/^T\d+&\s*#(\d+):/.test(line)) {
        const m = line.match(/^T\d+&\s*#(\d+):/);
        const sid = Number(m[1]) - 1;
        if (pStats[sid]) pStats[sid].tricksWon++;
      }
      if (/^#\d+:\s*@q\d+\*/.test(line)) {
        undigestedAscends++;
      } else if (/^#\d+:\s*@q\d+/.test(line)) {
        digestedAscends++;
      }
    }
  }

  sampleZones();

  const wonBySeq0 = state.winnerId != null;
  let winnerId = state.winnerId;
  let isDraw = false;
  if (!wonBySeq0) {
    const sorted = [...state.players].sort((a, b) => (a.seq - b.seq) || (b.bag.length - a.bag.length) || (b.hand.length - a.hand.length));
    if (sorted.length >= 2 && sorted[0].seq === sorted[1].seq && sorted[0].bag.length === sorted[1].bag.length) {
      isDraw = true;
      winnerId = null;
    } else {
      winnerId = sorted[0]?.id ?? null;
    }
  }

  const finalRounds = Math.min(state.round, maxRounds);

  // Train RL learner(s) on their full Netlist episode trajectory + dense Ascension rewards!
  if (training && learners.length > 0) {
    for (const l of learners) {
      const won = !isDraw && winnerId === l.seat;
      const lost = !isDraw && winnerId != null && winnerId !== l.seat;
      const speedBonus = won && wonBySeq0 ? Math.max(0, (1 - finalRounds / Math.max(20, maxRounds)) * 0.25) : 0;
      const terminalReward = won ? (1.0 + speedBonus) : lost ? -1.0 : 0.0;
      const totalReward = Math.max(-1.8, Math.min(1.8, terminalReward + l.denseReward));
      try {
        l.nn.trainEpisode(l.trajectory, totalReward);
        if (learnFromHeuristic && l.teacherTrajectory?.length && typeof l.nn.imitateTrajectory === 'function') {
          l.nn.imitateTrajectory(l.teacherTrajectory, 0.25);
        }
      } catch (_) { /* ignore malformed custom net */ }
    }
  }

  const comebackWin = winnerId != null && (pStats[winnerId]?.maxDeficit || 0) >= 2;
  const winSeatBrain = winnerId != null ? (seatBrains[winnerId] || '') : '';
  const winnerBrain = winnerId == null ? null : (winSeatBrain.startsWith('nn') ? 'nn' : 'heuristic');

  return {
    ok: true,
    seed,
    playerCount,
    seatBrains: seatBrains.slice(0, playerCount),
    handLimitMode,
    winnerId,
    winnerBrain,
    isDraw,
    wonBySeq0,
    comebackWin,
    rounds: finalRounds,
    steps,
    digestedAscends,
    undigestedAscends,
    mentalBreaks,
    suitCounts,
    chaosTriggered,
    avgHandSum,
    avgBagSum,
    avgGraveSum,
    avgDeckSum,
    samples,
    initialSnapshot,
    commands,
    finalSeqs: state.players.map((p, idx) => ({
      id: p.id,
      pathwayId: p.pathwayId,
      seq: p.seq,
      lostTurns: pStats[idx].lostTurns,
      tricksWon: pStats[idx].tricksWon,
      abilitiesUsed: pStats[idx].abilitiesUsed,
      chaosUsed: pStats[idx].chaosUsed,
      avgHand: pStats[idx].handSamples > 0 ? pStats[idx].handSum / pStats[idx].handSamples : p.hand.length,
      faceCounts: { ...(p.faceCounts || { K: 0, Q: 0, N: 0, P: 0 }) },
      suitCounts: { ...pStats[idx].suitCounts }
    }))
  };
}

/**
 * Run a complete AI-vs-AI match 100% through the Unified Netlist Engine and return the
 * full step-by-step trace (Phase, Seat, Options, Command, Output Netlist, Board Snapshot).
 */
export function runNetlistAIMatch({
  playerCount = 2,
  seatBrains = ['nn_small', 'heuristic_6', 'heuristic_5', 'heuristic_4'],
  nnBank = null,
  pathways = null,
  seed = 12345,
  handLimitMode = '10-7',
  maxRounds = 45,
  maxSteps = 900
} = {}) {
  let state = createInitialState({
    playerCount,
    pathways,
    humanSeats: [],
    seed,
    handLimitMode
  });

  state.players.forEach((p, idx) => {
    const b = seatBrains[idx] || 'heuristic_6';
    p.brain = b;
    p.name = `P${idx + 1} (${formatBrainLabel(b)})`;
  });

  const initialSnapshot = stateToNetlist(state);
  const frames = [];
  const commands = [];
  let steps = 0;

  while (state.phase !== 'GAME_OVER' && state.winnerId == null && state.round <= maxRounds && steps < maxSteps) {
    const actingSeat = state.pending ? state.pending.seat : state.activeSeat;
    const brainId = seatBrains[actingSeat] || 'heuristic_6';
    const decision = chooseNetlistAICommand(state, brainId, nnBank);
    if (!decision.cmd) break;

    const actor = state.players[decision.seat];
    const pw = PATHWAYS[actor.pathwayId];
    const snapshotBefore = stateToNetlist(state);

    const res = step(state, decision.cmd, { interactive: false, computeLegal: false });
    if (!res.ok) {
      return {
        ok: false,
        error: `Step ${steps + 1} failed (${decision.cmd}): ${res.error}`,
        seed,
        initialSnapshot,
        finalSnapshot: snapshotBefore,
        frames,
        commands,
        fullNetlist: state.netlistLog.join('\n'),
        rounds: state.round,
        winnerId: state.winnerId
      };
    }

    const nextState = res.state;
    const snapshotAfter = stateToNetlist(nextState);

    frames.push({
      stepNum: steps + 1,
      round: state.round,
      phase: state.phase,
      pendingType: decision.pendingType,
      seat: decision.seat,
      actorName: actor.name,
      actorPathway: pw?.arcana || `Pathway ${actor.pathwayId}`,
      actorSeq: actor.seq,
      brainLabel: decision.brainLabel,
      options: decision.scoredOptions,
      totalOptions: decision.totalOptions,
      chosenCmd: decision.cmd,
      chosenLabel: decision.chosenOption?.label || decision.cmd,
      chosenScore: decision.chosenOption?.score ?? 0,
      outNetlist: res.outNetlist,
      snapshotBefore,
      snapshotAfter,
      playersSummary: nextState.players.map(pl => ({
        id: pl.id,
        name: pl.name,
        arcana: PATHWAYS[pl.pathwayId]?.arcana || '',
        seq: pl.seq,
        digested: !!pl.actingDone,
        hand: pl.hand.length,
        bag: pl.bag.length,
        skipped: !!pl.skippedThisRound
      }))
    });

    commands.push(decision.cmd);
    state = nextState;
    steps++;
  }

  return {
    ok: true,
    error: null,
    seed,
    playerCount,
    seatBrains: seatBrains.slice(0, playerCount),
    initialSnapshot,
    finalSnapshot: stateToNetlist(state),
    frames,
    commands,
    steps,
    rounds: state.round,
    winnerId: state.winnerId,
    fullNetlist: state.netlistLog.join('\n'),
    players: state.players.map(pl => ({
      id: pl.id,
      name: pl.name,
      pathwayId: pl.pathwayId,
      arcana: PATHWAYS[pl.pathwayId]?.arcana || '',
      seq: pl.seq
    }))
  };
}
