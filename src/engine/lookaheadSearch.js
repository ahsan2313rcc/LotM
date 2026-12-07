/**
 * Single-Engine Information-Set Lookahead Search (src/engine/lookaheadSearch.js)
 *
 * Powers BOTH:
 *   1. Heuristic D7 (`searchHeuristicD7`): Fog-legal determinized 1-round lookahead on top D6
 *      candidates using the exact same Unified Netlist Engine (`step()`). Serves as an even
 *      stronger tactical opponent AND training teacher base for the NN!
 *   2. NN Discovery Search (`searchNNDiscovery`): 100% zero-heuristic-crutch Neural Policy +
 *      Value Critic (`V(s')`) lookahead that explicitly probes diverse unexplored categories
 *      (Instant Chaos, Digested Abilities, alternative Suits/Holds/Passes) to DISCOVER winning
 *      multi-turn lines that D6/D7's static rules miss!
 *
 * Strictly fog-of-war legal: hidden opponent hands & deck order are sampled ONLY from the
 * unseen card pool consistent with public Grave, Trump, Center Draft, Trick Plays, and Revealed cards.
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
 * Create a strictly fog-legal determinized clone of `state` from `viewerSeat`'s POV:
 *  - Keeps viewer's exact Hand & Bag, public Grave, Trump, Center Draft, Trick Plays, and revealed cards.
 *  - Pools all unrevealed opponent Hand/Bag cards + Deck cards, shuffles them deterministically
 *    using `detSeed`, and re-deals exact zone sizes so search NEVER peeks at real hidden cards!
 */
export function determinizeState(state, viewerSeat, detSeed) {
  const det = cloneState(state);
  det.rngState = (detSeed >>> 0) || 1;

  // Collect card codes explicitly revealed to viewerSeat (e.g. Clairvoyant / Detective / Telepathist)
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

  // Gather unseen cards (deck + unrevealed opponent hands + opponent bags)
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
    // Clear exiled/trap refs that pointed to swapped-out uids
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
  // 1. Sequence progression race (primary win condition!)
  score += (9 - me.seq) * 48;
  if (bestOpp) score -= (9 - bestOpp.seq) * 44;

  // 2. Ascension readiness & next-sequence Bag pipeline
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
    // Reward useful bag ingredients toward current seq
    for (const bc of me.bag) {
      if (isNumberCard(bc) && bc.rank <= me.seq) score += 5;
      else if (bc.type === 'minor' && bc.rank === 10) score += 8;
      else score -= 4;
    }
  }

  // 3. Digestion & Mental Break discipline
  if (me.actingDone) score += 11;
  else score += (3 - getUndigestedCost(me)) * 2.5;
  if (me.skipNextTurn || me.skippedThisRound) score -= 38;
  if (me.hand.length === 0 && !me.skippedThisRound) score -= 30;
  else if (me.hand.length === 1) score -= 10;
  else score += Math.min(7, me.hand.length) * 3.8;

  // 4. High-value Hand assets (10s, exact seq key, late-game Aces/Twos, Knights when Bag ready, Pentacles)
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

  // 5. Opponent board state penalty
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
 * Measures only concrete rule outcomes (win/loss, sequence lead, ascension readiness, digestion, mental break).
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
  // Objective sequence race & readiness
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
 * Heuristic D7 Lookahead Search:
 * Evaluates top D6 candidates across determinized fog-consistent worlds through the end of the round
 * using the exact Unified Netlist Engine (`step()`).
 */
export function searchHeuristicD7(state, seat, d6Scored, choosePolicyFn, {
  maxCandidates = 4,
  determinizations = 2,
  maxPlies = 10
} = {}) {
  if (!d6Scored || d6Scored.length < 2) return { chosen: d6Scored?.[0] || null, scored: d6Scored || [] };

  // Fast-skip obvious forced decisions (massive score margin and not a multi-turn trick/bag pivot)
  const topGap = (d6Scored[0]?.score ?? 0) - (d6Scored[1]?.score ?? 0);
  if (state.pending || state.phase === 'TRIM' || (topGap >= 95 && state.phase !== 'TRICK')) {
    return { chosen: d6Scored[0], scored: d6Scored };
  }

  const kLim = Math.min(maxCandidates, d6Scored.length);
  // Shortlist top candidates + ensure at least one phase/play diversity if close
  const candidates = d6Scored.slice(0, kLim);
  const startRound = state.round || 1;
  const results = [];

  for (let ci = 0; ci < candidates.length; ci++) {
    const opt = candidates[ci];
    let valSum = 0;
    let validRuns = 0;

    for (let d = 0; d < determinizations; d++) {
      const detSeed = detHash(state, seat, 7001 + d * 977);
      const detState = determinizeState(state, seat, detSeed);
      const r0 = step(detState, opt.cmd, { interactive: false, mutate: true, computeLegal: false });
      if (!r0.ok) continue;

      let cur = r0.state;
      let plies = 0;
      // Roll forward through end of current round (or maxPlies) using fast D6 policy
      while (
        cur.phase !== 'GAME_OVER' &&
        cur.winnerId == null &&
        cur.round <= startRound &&
        plies < maxPlies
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
    // Combine lookahead outcome with tiny D6 tie-breaker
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
 * NN Discovery Lookahead Search (100% ZERO Heuristic Crutch!):
 * Explicitly searches BOTH the NN's top policy moves AND diverse unexplored strategic categories
 * (Instant Chaos, Digested Abilities, alternative Suits/Holds/Passes) to DISCOVER winning multi-turn
 * moves that D6/D7's static rules miss!
 *
 * All forward rollout steps use the NN's own policy (never D6/D7!) and evaluate leaf states using
 * the NN's trained Value Critic `V(s')` + pure game-rule terminal/race anchors.
 */
export function searchNNDiscovery(state, seat, nn, legalCommands, {
  evalLive = false,
  handLimitMode = '10-7',
  maxCandidates = 5,
  determinizations = 3,
  maxPlies = 10
} = {}) {
  if (!legalCommands?.length) return null;
  if (legalCommands.length === 1) {
    return {
      chosenOpt: legalCommands[0],
      scoredOptions: [{ ...legalCommands[0], score: 0 }],
      discoveredNovel: false
    };
  }

  const { scoredOptions: policyRanked } = nn.scoreNetlistOptions(state, seat, legalCommands, { evalLive, handLimitMode });
  if (policyRanked.length < 2) {
    return { chosenOpt: policyRanked[0] || legalCommands[0], scoredOptions: policyRanked, discoveredNovel: false };
  }

  // Fast-skip trivial single-purpose phases (TRIM / pending / overwhelmingly confident single option)
  const p0 = policyRanked[0]?.prob ?? 0;
  if (state.pending || state.phase === 'TRIM' || (p0 >= 0.96 && state.phase !== 'TRICK' && state.phase !== 'BAG')) {
    return { chosenOpt: policyRanked[0], scoredOptions: policyRanked, discoveredNovel: false };
  }

  // Build Discovery Candidate Pool:
  //  1) Top 3 moves from NN Policy
  //  2) Up to 2 DIVERSE unexplored strategic probes (Instant Chaos, Sequence Ability, Phase Pass, or alternate Suit)
  //     so the NN actively tests tactical ideas that D6/D7's static rules overlook!
  const chosenSet = new Set();
  const candidates = [];
  const addCand = (opt, isProbe = false) => {
    if (!opt || chosenSet.has(opt.cmd) || candidates.length >= maxCandidates) return;
    chosenSet.add(opt.cmd);
    candidates.push({ opt, isProbe });
  };

  for (let i = 0; i < Math.min(3, policyRanked.length); i++) addCand(policyRanked[i], false);

  // Probe slot A: highest-logit Instant Chaos or Sequence Ability not yet in top 3
  const chaosProbe = policyRanked.find(o => o.category === 'chaos' && !chosenSet.has(o.cmd));
  const abilProbe = policyRanked.find(o => o.category === 'ability' && !chosenSet.has(o.cmd));
  if (abilProbe && chaosProbe) {
    addCand(abilProbe.logit >= chaosProbe.logit ? abilProbe : chaosProbe, true);
  } else if (abilProbe) {
    addCand(abilProbe, true);
  } else if (chaosProbe) {
    addCand(chaosProbe, true);
  }

  // Probe slot B: diverse category (e.g., passing BAG instead of tucking, or different Suit play in TRICK)
  if (candidates.length < maxCandidates) {
    const topCat = policyRanked[0].category;
    const topSuit = policyRanked[0].meta?.cardCode?.[0] || null;
    const altProbe = policyRanked.find(o =>
      !chosenSet.has(o.cmd) && (
        o.category !== topCat ||
        (topSuit && o.meta?.cardCode && o.meta.cardCode[0] !== topSuit)
      )
    );
    if (altProbe) addCand(altProbe, true);
    else if (policyRanked[candidates.length]) addCand(policyRanked[candidates.length], true);
  }

  const startRound = state.round || 1;
  const results = [];

  for (let ci = 0; ci < candidates.length; ci++) {
    const { opt, isProbe } = candidates[ci];
    let valSum = 0;
    let validRuns = 0;

    for (let d = 0; d < determinizations; d++) {
      const detSeed = detHash(state, seat, 9001 + d * 1237);
      const detState = determinizeState(state, seat, detSeed);
      const r0 = step(detState, opt.cmd, { interactive: false, mutate: true, computeLegal: false });
      if (!r0.ok) continue;

      let cur = r0.state;
      let plies = 0;
      // Roll forward through end of current round using pure NN self-play (ZERO heuristic crutch!)
      while (
        cur.phase !== 'GAME_OVER' &&
        cur.winnerId == null &&
        cur.round <= startRound &&
        plies < maxPlies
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

      // Evaluate leaf using NN's own Value Critic V(s') + objective game-rule progress anchor!
      const nnV = nn.evaluateStateValue(cur, seat, { evalLive, handLimitMode });
      const ruleV = evalRuleAnchor(cur, seat);
      valSum += (0.55 * nnV + 0.45 * ruleV);
      validRuns++;
    }

    const avgVal = validRuns > 0 ? valSum / validRuns : -99;
    // Light policy prior so equal-value moves stay crisp without overriding true search discoveries
    const combined = avgVal + (opt.logit || 0) * 0.06;
    results.push({
      ...opt,
      score: Number((combined * 100).toFixed(2)),
      searchVal: Number(avgVal.toFixed(3)),
      isProbe
    });
  }

  results.sort((a, b) => b.score - a.score);
  const best = results[0] || policyRanked[0];
  const discoveredNovel = !!(best && policyRanked[0] && best.cmd !== policyRanked[0].cmd);
  return {
    chosenOpt: best,
    scoredOptions: results,
    discoveredNovel
  };
}
