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
import { checkAscensionMath, findValidAscensionSubset } from '../utils/rules.js';
import { NN_HIGH_VAL_ABILITY_TAGS } from '../ai/features.js';
import { scoreDraftCard, scoreTuckCard, scoreTrickCard } from '../ai/browserRL/heuristicScore.js';
import { createInitialState, stateToNetlist, getActiveOpponents } from './state.js';
import { getLegalCommands } from './protocol.js';
import { step } from './engine.js';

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
  if (brainId === 'nn_small' || brainId === 'nn_easy') return 5;
  if (brainId === 'nn_medium' || brainId === 'nn_tabula') return 6;
  return 6;
}

function getNNForBrain(brainId, nnBank) {
  if (!nnBank || !brainId) return null;
  if (brainId === 'nn_small' || brainId === 'nn_easy') return nnBank.nnSmall || null;
  if (brainId === 'nn_medium' || brainId === 'nn_tabula') return nnBank.nnMedium || null;
  if (brainId === 'nn_large' || brainId === 'nn_hard' || brainId === 'nn_ascent') return nnBank.nnLarge || null;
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

/**
 * Find the best combined Bag+Hand subset that completes Ascension for `pl.seq`
 * and fits within `maxBag`, minimizing Hand cards spent and preserving 10 wildcards.
 */
function findBestBagAscensionPlan(pl) {
  const maxP = pl.mods?.maxBag || 3;
  const hNums = pl.hand.filter(c => c.type === 'minor' && c.rank <= 10);
  const bNums = pl.bag.filter(c => c.type === 'minor' && c.rank <= 10);
  const pool = [...bNums, ...hNums];
  const n = Math.min(pool.length, 10);
  const bSet = new Set(pl.bag.map(c => c.uid));

  let best = null;
  for (let mask = 1; mask < (1 << n); mask++) {
    const sub = [];
    for (let bit = 0; bit < n; bit++) if (mask & (1 << bit)) sub.push(pool[bit]);
    if (sub.length > maxP) continue;
    if (!checkAscensionMath(sub, pl.seq, pl.mods).valid) continue;

    const fromH = sub.filter(c => !bSet.has(c.uid));
    const fromB = sub.filter(c => bSet.has(c.uid));
    // Must leave at least 1 card in hand (or 0 only if seq === 1 winning!)
    if (pl.seq > 1 && pl.hand.length - fromH.length < 1) continue;
    const tens = sub.filter(c => c.rank === 10).length;
    const cost = fromH.length * 10 + tens * 4 + sub.length;
    if (!best || cost < best.cost) {
      best = { sub, fromH, fromB, cost };
    }
  }
  return best;
}

/**
 * Evaluate whether casting a Major Arcana Chaos Event right now is tactically profitable.
 */
function scoreChaosCommand(state, pl, majorId, targetId, depth) {
  const opps = getActiveOpponents(state, pl.id);
  const tgt = targetId != null ? state.players[targetId] : opps[0];
  const isLeader = tgt && tgt.id === leaderSeat(state, pl.id);
  const base = depth >= 4 ? 10 : 0;

  switch (majorId) {
    case 0: // Fool: swap Hand with Trump — great if Trump is a key card or 10
      return (state.trumpCard && (state.trumpCard.rank === pl.seq || state.trumpCard.rank === 10)) ? 74 + base : 18;
    case 1: // Magician: swap 1 Bag card with target
      return (pl.bag.length > 0 && tgt?.bag.length > 0 && !findValidAscensionSubset(pl.bag, pl.seq, pl.mods)) ? 62 + (isLeader ? 10 : 0) : 8;
    case 2: // High Priestess: reorder top 3 of Deck
      return state.deck.length >= 3 ? 52 + base : 10;
    case 3: // Empress: inspect Bag (destroy Page or force discard)
      return (tgt && (tgt.bag.length > 0 || tgt.hand.length > 0)) ? 68 + (isLeader ? 12 : 0) : 10;
    case 4: // Emperor: invert Trick — great in TRICK if holding low cards
      if (state.phase !== 'TRICK') return -5;
      return pl.hand.some(c => c.type === 'minor' && c.rank <= 3) ? 66 + base : 8;
    case 5: // Hierophant: rivals without Trump suit discard
      return state.trumpCard ? 60 + base : 5;
    case 6: // Lovers: random Hand swap with target
      return (tgt && tgt.hand.length > 0 && pl.hand.length <= tgt.hand.length) ? 46 + (isLeader ? 8 : 0) : 12;
    case 7: // Chariot: ignore Trump suit — great in TRICK if lacking Trump suit
      if (state.phase !== 'TRICK' || !state.trumpCard) return -5;
      return !pl.hand.some(c => c.suit === getCardSuit(state.trumpCard)) ? 64 + base : 6;
    case 8: // Strength: global immunity — useful if leading and holding Bag cards
      return (pl.bag.length >= 2 && opps.some(o => o.hand.length >= 4)) ? 44 : 12;
    case 9: // Hermit: take top Grave card
      return state.grave.length > 0 ? 66 + base : 5;
    case 10: // Wheel of Fortune: pass 1 left + everyone draws 1
      return pl.hand.length <= 3 ? 58 + base : 22;
    case 11: // Justice: richest gives 1 to poorest
      return opps.some(o => o.hand.length > pl.hand.length) ? 64 + base : 5;
    case 12: // Hanged Man: discard 2, tuck 2 from Deck — only if hand >= 4 and Bag not full
      return (pl.hand.length >= 4 && pl.bag.length <= 1) ? 54 : -15;
    case 13: // Death: everyone loses 1 Bag — awesome if own Bag is empty & rivals have Bags!
      return (pl.bag.length === 0 && opps.some(o => o.bag.length > 0)) ? 82 + base : -20;
    case 14: // Temperance: cancel all suit actions
      return (state.phase === 'TRICK' && pl.bag.length >= 2) ? 48 : 8;
    case 15: // Devil: rivals lose 1 Hand or 1 Bag
      return opps.some(o => o.hand.length > 0 || o.bag.length > 0) ? 78 + base : 10;
    case 16: // Tower: replace Trump with top Grave
      return (state.grave.length > 0 && state.phase === 'TRICK') ? 54 : 10;
    case 17: // Star: peek target Bag & draw 1
      return 70 + base;
    case 18: // Moon: shuffle all Bags
      return (!findValidAscensionSubset(pl.bag, pl.seq, pl.mods) && opps.some(o => o.bag.length >= 2)) ? 58 + base : -10;
    case 19: // Sun: draw 1 + tuck 1 to Bag
      return (pl.bag.length < (pl.mods?.maxBag || 3)) ? 84 + base : 62 + base;
    case 20: // Judgement: return 1 Bag card to Hand for every rival
      return opps.some(o => o.bag.length > 0) ? 76 + base : 8;
    case 21: // World: +3 trick value this round
      return state.phase === 'TRICK' ? 72 + base : 12;
    default:
      return 30;
  }
}

/**
 * Score every legal netlist command for the active/waiting seat and select the best one.
 */
export function chooseNetlistAICommand(state, brainId = 'heuristic_6', nnBank = null) {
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
  const topLeader = leaderSeat(state, seat);
  const opps = getActiveOpponents(state, seat);

  // Ask the neural network (BrowserRLNet) for its preferred card code in this phase!
  let nnPreferredCode = null;
  if (nn && typeof nn.selectCard === 'function' && !legal.pendingType) {
    try {
      const nnOpts = { training: false, exploreRate: 0, handLimitMode: state.handLimitMode || '10-7' };
      if (state.phase === 'BAG' && pl.hand.length > 0) {
        const cands = pl.hand.filter(c => c.type === 'minor' && (c.rank <= pl.seq || c.rank === 10 || (pl.bag.length < 2 && c.rank === 11)));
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

  // Precompute Bag ascension plan once in BAG phase
  let bagAlreadyValid = false;
  let bagPlan = null;
  let bagKeepCodes = null;
  let bagNeedCodes = null;
  if (!legal.pendingType && state.phase === 'BAG') {
    bagAlreadyValid = findValidAscensionSubset(pl.bag, pl.seq, pl.mods) !== null;
    if (!bagAlreadyValid && depth >= 2) {
      bagPlan = findBestBagAscensionPlan(pl);
      if (bagPlan) {
        bagKeepCodes = new Set(bagPlan.fromB.map(cardCode));
        bagNeedCodes = new Set(bagPlan.fromH.map(cardCode));
      }
    }
  }

  const scored = cmds.map((opt, idx) => {
    let score = 0;

    // 1. Pending interaction scoring
    if (legal.pendingType) {
      if (legal.pendingType === 'INTERRUPT') {
        if (/^!\[#\d+:\s*[SWPC][NQ]\]$/.test(opt.cmd)) score = 96;
        else if (opt.cmd.includes('FIG(')) score = 88;
        else if (opt.cmd.includes(': z')) score = 58;
        else if (opt.cmd.includes(': X')) score = 42;
        else score = 10;
      } else if (legal.pendingType === 'CHOOSE_DISCARD') {
        const codes = opt.meta?.cards || [];
        let keepVal = 0;
        for (const c of codes) {
          const card = findCardByCode(pl.hand, c);
          if (!card) continue;
          if (card.type === 'major') keepVal += 14;
          else if (card.rank === pl.seq || card.rank === 10) keepVal += 20;
          else if (card.rank === Math.max(1, pl.seq - 1)) keepVal += 12;
          else if (card.rank === 12 || card.rank === 13) keepVal += 11;
          else keepVal += card.rank;
        }
        score = 60 - keepVal;
      } else if (legal.pendingType === 'FORBID_SUIT') {
        const s = opt.meta?.suit;
        const ownCnt = pl.hand.filter(c => c.suit === s).length;
        score = 50 - ownCnt * 12 + (s === 'swords' || s === 'wands' ? 10 : 0);
      } else if (legal.pendingType === 'DECK_TOP_OR_BOTTOM') {
        const top = state.deck[0];
        const goodTop = top && (top.type === 'major' || top.rank === pl.seq || top.rank === 10 || top.rank === 1);
        score = opt.cmd.includes('TOP(keep)') ? (goodTop ? 85 : 15) : (goodTop ? 15 : 85);
      } else if (legal.pendingType === 'DECK_REORDER') {
        const firstCode = opt.meta?.order?.[0];
        const c = findCardByCode(state.deck, firstCode);
        score = c ? (c.type === 'major' ? 42 : c.rank === pl.seq ? 65 : c.rank === 10 ? 60 : c.rank * 3) : 10;
      } else {
        score = 50 - idx * 0.1;
      }
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    // 2. BAG PHASE (Exact combined Hand+Bag subset planner + scoreTuckCard + NN!)
    if (state.phase === 'BAG') {
      const maxP = pl.mods?.maxBag || 3;
      if (opt.category === 'phase') {
        if (bagAlreadyValid) score = 110;
        else if (bagPlan) score = 15; // keep executing plan!
        else score = pl.bag.length >= 2 || pl.hand.length <= 2 ? 48 : 22;
      } else if (opt.category === 'bag' && opt.cmd.includes('+/')) {
        const code = opt.meta?.cardCode;
        const c = findCardByCode(pl.hand, code);
        if (!c || bagAlreadyValid) {
          score = -30;
        } else if (bagPlan && bagNeedCodes.has(code)) {
          // Exact card needed to complete ascension right now!
          score = 125;
        } else if (bagPlan) {
          score = -10;
        } else if (pl.hand.length <= 2) {
          score = -25;
        } else if (c.type === 'minor') {
          score = scoreTuckCard(c, pl, depth);
          if (pl.bag.length >= 2 && score < 60) score -= 25;
          if (nnPreferredCode && code === nnPreferredCode) score += 28;
        } else {
          score = -25;
        }
      } else if (opt.category === 'bag' && opt.cmd.includes('-/')) {
        const code = opt.meta?.cardCode;
        if (bagPlan && pl.bag.length + bagPlan.fromH.length > maxP && !bagKeepCodes.has(code)) {
          // Evict non-plan card to make room for exact ascension plan!
          score = 130;
        } else {
          const c = findCardByCode(pl.bag, code);
          const dead = c && (c.type === 'major' || (c.rank > pl.seq && c.rank !== 10 && c.rank !== 11));
          score = (!bagAlreadyValid && pl.bag.length >= maxP && dead) ? 72 : -25;
        }
      } else if (opt.category === 'chaos') {
        const m = opt.cmd.match(/!X(\d+)(?:\(#(\d+)\))?/);
        const cid = m ? Number(m[1]) : 0;
        const tid = m && m[2] ? Number(m[2]) - 1 : null;
        // Only play high-tempo non-trick Chaos during BAG phase (e.g., Sun, Death, Star, Judgement)
        const cs = scoreChaosCommand(state, pl, cid, tid, depth);
        score = cs >= 74 ? cs : -10;
      }
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    // 3. DRAFT PHASE (scoreDraftCard + Bag-completion synergy + NN!)
    if (state.phase === 'DRAFT') {
      if (opt.category === 'draft') {
        const code = opt.meta?.cardCode;
        const c = findCardByCode(state.centerDraft, code);
        if (c) {
          score = scoreDraftCard(c, pl, state, depth);
          if (c.type === 'minor' && c.rank <= 10 && checkAscensionMath([...pl.bag, c], pl.seq, pl.mods).valid) {
            score += 36;
          }
          if (nnPreferredCode && code === nnPreferredCode) score += 26;
        }
      } else if (opt.category === 'chaos') {
        score = -15; // Save Chaos for Trick / Bag
      }
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    // 4. TRICK PHASE (Abilities + Strategic Chaos + scoreTrickCard + NN!)
    if (state.phase === 'TRICK') {
      if (opt.category === 'ability') {
        const tag = opt.meta?.tag;
        const tgtBonus = opt.meta?.targetId === topLeader ? 14 : 0;
        if (!pl.actingDone) {
          score = 140 + tgtBonus; // Free undigested ability -> almost always fire before trick play!
        } else if (NN_HIGH_VAL_ABILITY_TAGS.has(tag) && pl.hand.length >= 4 && depth >= 4) {
          score = 88 + tgtBonus;
        } else {
          score = -20;
        }
      } else if (opt.category === 'chaos') {
        const m = opt.cmd.match(/!X(\d+)(?:\(#(\d+)\))?/);
        const cid = m ? Number(m[1]) : 0;
        const tid = m && m[2] ? Number(m[2]) - 1 : null;
        score = pl.hand.length >= 2 ? scoreChaosCommand(state, pl, cid, tid, depth) : -10;
      } else if (opt.category === 'play') {
        const code = opt.meta?.cardCode;
        const c = findCardByCode(pl.hand, code);
        if (c) {
          score = scoreTrickCard(c, pl, state, depth);
          // Protect ascension key cards (exact seq or 10 wildcard) if Bag isn't ready yet!
          const bagReady = findValidAscensionSubset(pl.bag, pl.seq, pl.mods) !== null;
          if (!bagReady && pl.hand.length >= 2 && c.type === 'minor') {
            if (c.rank === pl.seq) score -= (pl.seq <= 2 ? 75 : 35);
            else if (c.rank === 10) score -= (pl.seq <= 2 ? 65 : 28);
            else if (c.rank <= pl.seq && checkAscensionMath([...pl.bag, c], pl.seq, pl.mods).valid) score -= 45;
          }
          // Low-hand sanity protection: strongly prefer Pentacles/Cups to avoid Mental Break (0 cards)!
          if (pl.hand.length <= 2 && c.type === 'minor') {
            if (c.suit === 'pentacles') score += 28;
            if (c.suit === 'cups' && state.grave.length > 0) score += 24;
          }
          // Target quality bonus for Swords, Wands, Kings
          if (opt.meta?.targetId != null) {
            const tgt = state.players[opt.meta.targetId];
            if (tgt) {
              if (tgt.id === topLeader) score += 12;
              if (c.suit === 'swords') {
                score += tgt.bag.length > 0 ? (14 + (tgt.bag.length >= 2 ? 6 : 0)) : -18;
              }
              if (c.suit === 'wands') {
                score += tgt.hand.length > 0 ? (tgt.hand.length <= 2 ? 14 : 6) : -10;
              }
              if (c.rank === 14) {
                score += tgt.hand.length >= 3 ? 10 : -4;
              }
            }
          }
          if (nnPreferredCode && code === nnPreferredCode) score += 26;
        }
      }
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    // 5. TRICK REWARD
    if (state.phase === 'TRICK_REWARD') {
      const t = state.trumpCard;
      const trumpGreat = t && (
        t.type === 'major' ||
        t.rank === pl.seq ||
        t.rank === 10 ||
        (t.type === 'minor' && t.rank <= 10 && checkAscensionMath([...pl.bag, t], pl.seq, pl.mods).valid) ||
        t.rank >= 7 ||
        pl.hand.length <= 3
      );
      if (opt.cmd.endsWith('?0')) {
        score = trumpGreat ? 100 : (pl.mods?.luckyTwoSuits ? 45 : 78);
      } else {
        score = pl.mods?.luckyTwoSuits ? (trumpGreat ? 60 : 95) : 35;
      }
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    // 6. ASCEND PHASE
    if (state.phase === 'ASCEND') {
      if (opt.category === 'ascend') {
        const usedCodes = opt.meta?.cards || [];
        const tensUsed = usedCodes.filter(c => /10$/.test(c)).length;
        const efficiency = -usedCodes.length * 2 - tensUsed * 6;
        if (pl.seq === 1) score = 300 + efficiency;
        else if (pl.actingDone) score = 160 + efficiency;
        else if (pl.hand.length >= 4 || pl.seq <= 3 || opps.some(o => o.seq < pl.seq)) score = 95 + efficiency;
        else if (pl.hand.length >= 3 && depth >= 3) score = 68 + efficiency;
        else score = 20 + efficiency;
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
        if (c.type === 'major') keepVal += 16;
        else if (c.rank === pl.seq || c.rank === 10) keepVal += 24;
        else if (c.rank === Math.max(1, pl.seq - 1)) keepVal += 14;
        else if (c.rank === 12 || c.rank === 13) keepVal += 12;
        else keepVal += c.rank;
      }
      score = 100 - keepVal;
      return { ...opt, score: Number(score.toFixed(2)) };
    }

    return { ...opt, score: 10 - idx * 0.1 };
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

/**
 * LEAN SINGLE-ENGINE SIMULATOR (Option A Reproducible + Full Telemetry Scraping).
 * Used by Matchup Simulator & 22×22 Round Robin so 100% of games run on the EXACT
 * same Unified Netlist Engine! Stores initialSnapshot + commands so ANY simulated
 * game can be opened in Netlist-Only Viewer or Visual Replay Studio.
 */
export function runUnifiedSimGame({
  playerCount = 2,
  seatBrains = ['nn_small', 'heuristic_6', 'heuristic_5', 'heuristic_4'],
  nnBank = null,
  pathways = null,
  seed = 12345,
  handLimitMode = '10-7',
  maxRounds = 75,
  maxSteps = 1600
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
  const commands = [];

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
    const decision = chooseNetlistAICommand(state, brainId, nnBank);
    if (!decision.cmd) break;

    const prevPhase = state.phase;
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

  const comebackWin = winnerId != null && (pStats[winnerId]?.maxDeficit || 0) >= 2;

  return {
    ok: true,
    seed,
    playerCount,
    seatBrains: seatBrains.slice(0, playerCount),
    handLimitMode,
    winnerId,
    isDraw,
    wonBySeq0,
    comebackWin,
    rounds: Math.min(state.round, maxRounds),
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
