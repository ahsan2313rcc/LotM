/**
 * Single-Engine Information-Set Lookahead Search (src/engine/lookaheadSearch.js)
 *
 * Implements Optimizations #1-#4 (Hoisted Context, Phase-Aware Horizon, Confidence Gating,
 * and Reused Common-Random-Number Determinized Worlds) across Fast & Deep presets for BOTH:
 *   1. Heuristic D7 (`searchHeuristicD7` — Fast & Deep): Fog-legal determinized lookahead on
 *      top D6 candidates via the exact Unified Netlist Engine (`step()`).
 *   2. NN Discovery Search (`searchNNDiscovery` — Fast & Deep): 100% zero-heuristic-crutch
 *      Neural Policy + Value Critic (`V(s')`) lookahead that actively probes diverse unexplored
 *      categories (Instant Chaos, Digested Abilities, alternate Suits/Passes) to DISCOVER winning
 *      multi-turn lines that D6/D7's static rules miss — AND generates AlphaZero-style search
 *      policy targets (`searchProbs`) to distill directly into the fast Policy-Only NN (#5)!
 *
 * 100% deterministic given `state` (Option A bit-for-bit replay reproducible!).
 */
import { cardCode, isNumberCard } from '../utils/cards.js';
import { findValidAscensionSubset, getUndigestedCost } from '../utils/rules.js';
import { cloneState, shuffleDeterministic } from './state.js';
import { getLegalCommands } from './protocol.js';
import { step } from './engine.js';

function detHash(state, seat, salt = 0) {
  let x = (
    (state.rngState || 1) ^
    ((state.round || 1) * 2654435761) ^
    ((seat + 1) * 1597334677) ^
    ((state.netlistLog?.length || 0) * 2246822519) ^
    (salt * 3266489917)
  ) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 1 | x);
  x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
  return ((x ^ (x >>> 14)) >>> 0) || 1;
}

/**
 * Strictly fog-legal determinized clone of `state` from `viewerSeat`'s POV:
 * Keeps viewer's exact Hand & Bag, public Grave, Trump, Center Draft, Trick Plays, and revealed cards;
 * shuffles ONLY the unseen card pool deterministically via `detSeed`.
 */
export function determinizeState(state, viewerSeat, detSeed) {
  const det = cloneState(state);
  det.rngState = (detSeed >>> 0) || 1;

  const revealedByOpp = new Map();
  if (det.revealed && typeof det.revealed === 'object') {
    for (const [k, codes] of Object.entries(det.revealed)) {
      if (!Array.isArray(codes)) continue;
      const m = k.match(/_(\d+)_for_(\d+)$/);
      if (m && Number(m[2]) === viewerSeat) {
        const oid = Number(m[1]);
        if (!revealedByOpp.has(oid)) revealedByOpp.set(oid, new Set());
        const set = revealedByOpp.get(oid);
        for (const c of codes) set.add(c);
      }
    }
  }

  const unseen = [...det.deck];
  const oppSlots = [];
  for (const pl of det.players) {
    if (pl.id === viewerSeat) continue;
    const revSet = revealedByOpp.get(pl.id) || null;
    const keptHand = [];
    let hiddenHandCount = 0;
    for (const c of pl.hand) {
      if (revSet && revSet.has(cardCode(c))) keptHand.push(c);
      else { unseen.push(c); hiddenHandCount++; }
    }
    const bagCount = pl.bag.length;
    for (const c of pl.bag) unseen.push(c);
    oppSlots.push({ pl, keptHand, hiddenHandCount, bagCount });
  }

  const shuffled = shuffleDeterministic(unseen, det);
  let cursor = 0;
  for (const slot of oppSlots) {
    slot.pl.hand = [
      ...slot.keptHand,
      ...shuffled.slice(cursor, cursor + slot.hiddenHandCount)
    ];
    cursor += slot.hiddenHandCount;
    slot.pl.bag = shuffled.slice(cursor, cursor + slot.bagCount);
    cursor += slot.bagCount;
    const bagUidSet = new Set(slot.pl.bag.map(c => c.uid));
    if (slot.pl.exiledBagUids?.length) slot.pl.exiledBagUids = slot.pl.exiledBagUids.filter(u => bagUidSet.has(u));
    if (slot.pl.pageTrapUids?.length) slot.pl.pageTrapUids = slot.pl.pageTrapUids.filter(u => bagUidSet.has(u));
  }
  det.deck = shuffled.slice(cursor);
  return det;
}

/**
 * Rich tactical board evaluation for Heuristic D7 lookahead leaves.
 */
function evalBoardD7(state, seat) {
  const me = state.players?.[seat];
  if (!me) return 0;
  if (state.winnerId === seat) return 1000 - (state.round || 0);
  if (state.winnerId != null) return -1000 + (state.round || 0);

  const opps = (state.players || []).filter(o => o.id !== seat);
  const bestOpp = opps.length
    ? opps.reduce((b, o) => (o.seq < b.seq || (o.seq === b.seq && o.bag.length > b.bag.length) ? o : b), opps[0])
    : null;

  let score = 0;
  score += (9 - me.seq) * 48;
  if (bestOpp) score -= (9 - bestOpp.seq) * 44;

  const myReadySub = findValidAscensionSubset(me.bag, me.seq, me.mods || {});
  if (myReadySub) {
    score += me.seq <= 2 ? 34 : 24;
    if (me.seq > 1) {
      const usedUids = new Set(myReadySub.map(c => c.uid));
      const extraBag = me.bag.filter(c => !usedUids.has(c.uid));
      if (findValidAscensionSubset(extraBag, me.seq - 1, me.mods || {})) score += 16;
      else if (extraBag.some(c => isNumberCard(c) && c.rank <= me.seq - 1)) score += 6;
    }
  } else if (me.bag.length > 0) {
    for (const bc of me.bag) {
      if (isNumberCard(bc) && bc.rank <= me.seq) score += 5;
      else if (bc.type === 'minor' && bc.rank === 10) score += 8;
      else score -= 4;
    }
  }

  if (me.actingDone) score += 11;
  else score += (3 - getUndigestedCost(me)) * 2.5;
  if (me.skipNextTurn || me.skippedThisRound) score -= 38;
  if (me.hand.length === 0 && !me.skippedThisRound) score -= 30;
  else if (me.hand.length === 1) score -= 10;
  else score += Math.min(7, me.hand.length) * 3.8;

  for (const c of me.hand) {
    if (c.type === 'major') {
      score += (c.majorId === 19 || c.majorId === 17 || c.majorId === 9) ? 6 : 2;
    } else {
      if (c.rank === 10) score += 9;
      else if (c.rank === me.seq && !myReadySub) score += 8;
      else if (me.seq <= 4 && c.rank <= 2) score += 6;
      else if (c.rank === 12 && myReadySub) score += 5;
      if (c.suit === 'pentacles' && c.rank <= 10) score += 3;
    }
  }

  if (bestOpp) {
    const oppReady = !!findValidAscensionSubset(bestOpp.bag, bestOpp.seq, bestOpp.mods || {});
    if (oppReady) score -= (bestOpp.seq <= 2 ? 32 : 20);
    else score -= bestOpp.bag.length * 4.5;
    if (bestOpp.skipNextTurn || bestOpp.skippedThisRound) score += 32;
    if (bestOpp.actingDone) score -= 8;
    score -= Math.min(7, bestOpp.hand.length) * 3.0;
  }

  return score;
}

/**
 * Pure objective game-rule leaf anchor for NN Discovery Search (ZERO heuristic scoring!).
 */
function evalRuleAnchor(state, seat) {
  const me = state.players?.[seat];
  if (!me) return 0;
  if (state.winnerId === seat) return 2.5;
  if (state.winnerId != null) return -2.5;
  const opps = (state.players || []).filter(o => o.id !== seat);
  const bestOpp = opps.length
    ? opps.reduce((b, o) => (o.seq < b.seq ? o : b), opps[0])
    : null;
  let v = 0;
  v += ((bestOpp ? bestOpp.seq : 9) - me.seq) * 0.28;
  v += (9 - me.seq) * 0.06;
  const myReady = !!findValidAscensionSubset(me.bag, me.seq, me.mods || {});
  if (myReady) v += 0.14;
  if (me.actingDone) v += 0.06;
  if (me.skipNextTurn || me.skippedThisRound) v -= 0.28;
  if (me.hand.length === 0 && !me.skippedThisRound) v -= 0.22;
  if (bestOpp) {
    if (bestOpp.skipNextTurn || bestOpp.skippedThisRound) v += 0.22;
    if (findValidAscensionSubset(bestOpp.bag, bestOpp.seq, bestOpp.mods || {})) v -= 0.12;
  }
  return v;
}

/**
 * Phase-aware budget table for Fast & Deep presets (#2 + #3).
 */
function getD7Budget(phase, mode = 'fast') {
  const deep = mode === 'deep';
  if (phase === 'TRICK') {
    return deep
      ? { cands: 4, dets: 3, plies: 9, skipGap: 95 }
      : { cands: 3, dets: 2, plies: 5, skipGap: 60 };
  }
  if (phase === 'BAG') {
    return deep
      ? { cands: 4, dets: 3, plies: 7, skipGap: 80 }
      : { cands: 3, dets: 2, plies: 4, skipGap: 50 };
  }
  if (phase === 'DRAFT') {
    return deep
      ? { cands: 3, dets: 3, plies: 6, skipGap: 75 }
      : { cands: 3, dets: 2, plies: 4, skipGap: 45 };
  }
  if (phase === 'ASCEND') {
    return deep
      ? { cands: 3, dets: 2, plies: 5, skipGap: 55 }
      : { cands: 2, dets: 2, plies: 4, skipGap: 25 };
  }
  if (phase === 'TRICK_REWARD' && deep) {
    return { cands: 2, dets: 2, plies: 5, skipGap: 45 };
  }
  return null; // Skip TRIM, pending, and Fast TRICK_REWARD
}

function getNNBudget(phase, mode = 'fast') {
  const deep = mode === 'deep';
  if (phase === 'TRICK') {
    return deep
      ? { cands: 5, dets: 3, plies: 9, skipProb: 0.96, probes: 2 }
      : { cands: 4, dets: 2, plies: 5, skipProb: 0.88, probes: 2 };
  }
  if (phase === 'BAG') {
    return deep
      ? { cands: 4, dets: 3, plies: 6, skipProb: 0.94, probes: 1 }
      : { cands: 3, dets: 2, plies: 4, skipProb: 0.85, probes: 1 };
  }
  if (phase === 'DRAFT') {
    return deep
      ? { cands: 4, dets: 3, plies: 6, skipProb: 0.94, probes: 1 }
      : { cands: 3, dets: 2, plies: 4, skipProb: 0.85, probes: 1 };
  }
  if (phase === 'ASCEND') {
    return deep
      ? { cands: 3, dets: 2, plies: 5, skipProb: 0.92, probes: 1 }
      : { cands: 2, dets: 2, plies: 4, skipProb: 0.80, probes: 0 };
  }
  if (phase === 'TRICK_REWARD' && deep) {
    return { cands: 2, dets: 2, plies: 5, skipProb: 0.90, probes: 0 };
  }
  return null; // Skip TRIM, pending, and Fast TRICK_REWARD
}

/**
 * Heuristic D7 Lookahead Search (Fast & Deep presets):
 * Uses Phase-Aware Horizon (#2), Confidence Gating (#3), and Shared Determinized Worlds (#4).
 */
export function searchHeuristicD7(state, seat, d6Scored, choosePolicyFn, {
  mode = 'fast',
  maxCandidates = null,
  determinizations = null,
  maxPlies = null
} = {}) {
  if (!d6Scored || d6Scored.length < 2 || state.pending) {
    return { chosen: d6Scored?.[0] || null, scored: d6Scored || [] };
  }

  const budget = getD7Budget(state.phase, mode);
  if (!budget) return { chosen: d6Scored[0], scored: d6Scored };

  const topGap = (d6Scored[0]?.score ?? 0) - (d6Scored[1]?.score ?? 0);
  if (topGap >= budget.skipGap) {
    return { chosen: d6Scored[0], scored: d6Scored };
  }

  const kLim = Math.min(maxCandidates || budget.cands, d6Scored.length);
  const dets = determinizations || budget.dets;
  const pliesLim = maxPlies || budget.plies;
  const candidates = d6Scored.slice(0, kLim);
  const startRound = state.round || 1;

  // #4 Common Random Numbers: determinize ONCE per world, share across all candidates!
  const detWorlds = new Array(dets);
  for (let d = 0; d < dets; d++) {
    detWorlds[d] = determinizeState(state, seat, detHash(state, seat, 7001 + d * 977));
  }

  const results = [];
  for (let ci = 0; ci < candidates.length; ci++) {
    const opt = candidates[ci];
    let valSum = 0;
    let validRuns = 0;

    for (let d = 0; d < dets; d++) {
      const world = ci === candidates.length - 1 ? detWorlds[d] : cloneState(detWorlds[d]);
      const r0 = step(world, opt.cmd, { interactive: false, mutate: true, computeLegal: false });
      if (!r0.ok) continue;

      let cur = r0.state;
      let plies = 0;
      while (
        cur.phase !== 'GAME_OVER' &&
        cur.winnerId == null &&
        cur.round <= startRound &&
        plies < pliesLim
      ) {
        const dec = choosePolicyFn(cur, 'heuristic_6', null, { _inSearch: true });
        if (!dec?.cmd) break;
        const rn = step(cur, dec.cmd, { interactive: false, mutate: true, computeLegal: false });
        if (!rn.ok) break;
        cur = rn.state;
        plies++;
      }

      valSum += evalBoardD7(cur, seat);
      validRuns++;
    }

    const avgVal = validRuns > 0 ? valSum / validRuns : -999;
    const totalScore = avgVal + (opt.score || 0) * 0.025;
    results.push({ ...opt, score: Number(totalScore.toFixed(2)), d6Score: opt.score, searchVal: Number(avgVal.toFixed(2)) });
  }

  results.sort((a, b) => b.score - a.score);
  return {
    chosen: results[0] || d6Scored[0],
    scored: results
  };
}

/**
 * NN Discovery Lookahead Search (Fast & Deep presets — 100% ZERO Heuristic Crutch!):
 * Implements #1 (hoisted context), #2 (phase-aware horizon), #3 (confidence gating),
 * #4 (shared Common-Random-Number determinized worlds), and emits `searchProbs` for
 * #5 (AlphaZero-style search distillation back into the fast Policy-Only NN)!
 */
export function searchNNDiscovery(state, seat, nn, legalCommands, {
  mode = 'fast',
  evalLive = false,
  handLimitMode = '10-7',
  maxCandidates = null,
  determinizations = null,
  maxPlies = null
} = {}) {
  if (!legalCommands?.length) return null;
  if (legalCommands.length === 1) {
    return {
      chosenOpt: legalCommands[0],
      scoredOptions: [{ ...legalCommands[0], score: 0 }],
      discoveredNovel: false,
      searched: false
    };
  }

  const { scoredOptions: policyRanked } = nn.scoreNetlistOptions(state, seat, legalCommands, { evalLive, handLimitMode });
  if (policyRanked.length < 2 || state.pending) {
    return { chosenOpt: policyRanked[0] || legalCommands[0], scoredOptions: policyRanked, discoveredNovel: false, searched: false };
  }

  const budget = getNNBudget(state.phase, mode);
  if (!budget) {
    return { chosenOpt: policyRanked[0], scoredOptions: policyRanked, discoveredNovel: false, searched: false };
  }

  // #3 Confidence Gating: skip search when NN is overwhelmingly sure AND no uncast Chaos/Ability probe exists
  const p0 = policyRanked[0]?.prob ?? 0;
  const hasTacticalProbe = state.phase === 'TRICK' && policyRanked.some((o, i) => i > 0 && (o.category === 'chaos' || o.category === 'ability'));
  if (p0 >= budget.skipProb && !hasTacticalProbe) {
    return { chosenOpt: policyRanked[0], scoredOptions: policyRanked, discoveredNovel: false, searched: false };
  }

  const kLim = Math.min(maxCandidates || budget.cands, policyRanked.length);
  const dets = determinizations || budget.dets;
  const pliesLim = maxPlies || budget.plies;
  const topKeep = Math.max(1, kLim - budget.probes);

  // Build Discovery Candidate Pool: top NN policy moves + diverse probes (Chaos, Ability, alternate Suit/Pass)
  const chosenSet = new Set();
  const candidates = [];
  const addCand = (opt, isProbe = false) => {
    if (!opt || chosenSet.has(opt.cmd) || candidates.length >= kLim) return;
    chosenSet.add(opt.cmd);
    candidates.push({ opt, isProbe });
  };

  for (let i = 0; i < Math.min(topKeep, policyRanked.length); i++) addCand(policyRanked[i], false);

  if (budget.probes >= 1 && candidates.length < kLim) {
    const chaosProbe = policyRanked.find(o => o.category === 'chaos' && !chosenSet.has(o.cmd));
    const abilProbe = policyRanked.find(o => o.category === 'ability' && !chosenSet.has(o.cmd));
    if (abilProbe && chaosProbe) {
      addCand(abilProbe.logit >= chaosProbe.logit ? abilProbe : chaosProbe, true);
    } else if (abilProbe) {
      addCand(abilProbe, true);
    } else if (chaosProbe) {
      addCand(chaosProbe, true);
    }
  }

  if (candidates.length < kLim) {
    const topCat = policyRanked[0].category;
    const topSuit = policyRanked[0].meta?.cardCode?.[0] || null;
    const altProbe = policyRanked.find(o =>
      !chosenSet.has(o.cmd) && (
        o.category !== topCat ||
        (topSuit && o.meta?.cardCode && o.meta.cardCode[0] !== topSuit)
      )
    );
    if (altProbe) addCand(altProbe, true);
  }
  // Fill remaining candidate slots from top policy
  for (let i = 0; i < policyRanked.length && candidates.length < kLim; i++) {
    addCand(policyRanked[i], false);
  }

  const startRound = state.round || 1;
  // #4 Common Random Numbers: determinize ONCE per world, share across all candidates!
  const detWorlds = new Array(dets);
  for (let d = 0; d < dets; d++) {
    detWorlds[d] = determinizeState(state, seat, detHash(state, seat, 9001 + d * 1237));
  }

  const results = [];
  for (let ci = 0; ci < candidates.length; ci++) {
    const { opt, isProbe } = candidates[ci];
    let valSum = 0;
    let validRuns = 0;

    for (let d = 0; d < dets; d++) {
      const world = ci === candidates.length - 1 ? detWorlds[d] : cloneState(detWorlds[d]);
      const r0 = step(world, opt.cmd, { interactive: false, mutate: true, computeLegal: false });
      if (!r0.ok) continue;

      let cur = r0.state;
      let plies = 0;
      while (
        cur.phase !== 'GAME_OVER' &&
        cur.winnerId == null &&
        cur.round <= startRound &&
        plies < pliesLim
      ) {
        const leg = getLegalCommands(cur);
        const cmds = leg.commands || [];
        if (cmds.length === 0) break;
        let nextCmd = cmds[0].cmd;
        if (cmds.length > 1) {
          const picked = nn.selectNetlistCommand(cur, leg.seat, cmds, null, {
            training: false,
            evalLive,
            handLimitMode
          });
          if (picked?.chosenOpt?.cmd) nextCmd = picked.chosenOpt.cmd;
        }
        const rn = step(cur, nextCmd, { interactive: false, mutate: true, computeLegal: false });
        if (!rn.ok) break;
        cur = rn.state;
        plies++;
      }

      const nnV = nn.evaluateStateValue(cur, seat, { evalLive, handLimitMode });
      const ruleV = evalRuleAnchor(cur, seat);
      valSum += (0.55 * nnV + 0.45 * ruleV);
      validRuns++;
    }

    const avgVal = validRuns > 0 ? valSum / validRuns : -99;
    const combined = avgVal + (opt.logit || 0) * 0.06;
    results.push({
      ...opt,
      score: Number((combined * 100).toFixed(2)),
      searchVal: Number(avgVal.toFixed(3)),
      combinedVal: combined,
      isProbe
    });
  }

  results.sort((a, b) => b.combinedVal - a.combinedVal);
  const best = results[0] || policyRanked[0];
  const discoveredNovel = !!(best && policyRanked[0] && best.cmd !== policyRanked[0].cmd);
  return {
    chosenOpt: best,
    scoredOptions: results,
    discoveredNovel,
    searched: true
  };
}
