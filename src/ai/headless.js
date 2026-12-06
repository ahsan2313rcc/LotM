import { PATHWAYS, SUITS, getCardSuit, TARGETED_ABILITY_TAGS } from '../data/constants.js';
import { shuffle, mulberry32, buildMinorDeck, buildMajorCard, cardCode, cardShortName, isNumberCard, isFaceCard } from '../utils/cards.js';
import { checkAscensionMath, findValidAscensionSubset, evaluateTrickWinner, getHandLimit } from '../utils/rules.js';
import { extractBoardFeatures, NN_HIGH_VAL_ABILITY_TAGS } from './features.js';
import { isPolicyNet } from './PolicyNet.js';
import { policyPick, AT as PPO_AT } from './ppoBridge.js';
import { isBrowserRLNet } from './browserRL/BrowserRLNet.js';
import { resolveSuitAction } from '../engine/suits.js';
import { face_king } from '../engine/faces.js';
import {
  pickDiscardCardIdx,
  discardSmart,
  applyHeadlessChaos,
  applyHeadlessAbility
} from './engineCore.js';

// Fast headless single-game simulator for Heuristic (Depth 1-3) & Neural Net RL training
function runHeadlessGame({ playerCount = 4, handLimitMode = '10-7', aiMode = 'nn_selfplay', heuristicDepth = 2, lookaheadDepth = 1, nn = null, refNN = null, nnEasy = null, nnSmall = null, nnMedium = null, nnLarge = null, nnHard = null, nnAscent = null, p1Config = null, p2Config = null, seatConfigs = null, training = false, learnFromHeuristic = false, fixedPathways = null, seed = null, maxRounds = 50, initialDealerIdx = 0 }) {
  const rng = seed !== null ? mulberry32(seed) : Math.random;
  const smallNet = nnSmall || nnEasy || (isBrowserRLNet(nn) && nn?.tier === 'small' ? nn : null) || (isPolicyNet(nn) && nn?.tier !== 'medium' && nn?.tier !== 'large' ? nn : null);
  const mediumNet = nnMedium || (isBrowserRLNet(nn) && nn?.tier === 'medium' ? nn : null) || (isPolicyNet(nn) && nn?.tier === 'medium' ? nn : null);
  const largeNet = nnLarge || (isBrowserRLNet(nn) && nn?.tier === 'large' ? nn : null);
  const actualCount = fixedPathways ? fixedPathways.length : playerCount;
  const chosenIds = fixedPathways ? [...fixedPathways] : shuffle(PATHWAYS.map(p => p.id), rng).slice(0, actualCount);
  const allMajor = PATHWAYS.map(p => buildMajorCard(p.id));
  let deck = shuffle([...buildMinorDeck(), ...allMajor], rng);
  let grave = [];

  const players = chosenIds.map((pid, idx) => ({
    id: idx,
    pathwayId: pid,
    seq: 9,
    minSeqLeadGap: 0,
    actingDone: false,
    safeRoundsCount: 0,
    abilityCastsThisSeq: 0,
    abilityUsed: false,
    skipNextTurn: false,
    lostTurns: 0,
    tricksWon: 0,
    abilitiesUsed: 0,
    chaosUsed: 0,
    handSum: 0,
    handSamples: 0,
    faceCounts: { K: 0, Q: 0, N: 0, P: 0 },
    suitCounts: { swords: 0, pentacles: 0, cups: 0, wands: 0 },
    hand: deck.splice(0, 7),
    bag: [],
    mods: {},
    brain: seatConfigs && seatConfigs[idx]
      ? seatConfigs[idx].type
      : (p1Config && p2Config
        ? (idx === 0 ? p1Config.type : p2Config.type)
        : ((training && aiMode === 'nn_selfplay')
          ? (idx === 0 ? 'nn' : 'ref_nn')
          : aiMode === 'heuristic_vs_nn'
            ? (idx === 0 ? 'heuristic' : 'nn')
            : (aiMode === 'nn_vs_heuristic' ? (idx === 0 ? 'nn' : 'heuristic') : (aiMode === 'nn_selfplay' ? 'nn' : 'heuristic')))),
    depth: seatConfigs && seatConfigs[idx]
      ? (seatConfigs[idx].depth || heuristicDepth)
      : (p1Config && p2Config ? (idx === 0 ? (p1Config.depth || heuristicDepth) : (p2Config.depth || heuristicDepth)) : heuristicDepth),
    traj: [],
    stepReward: 0,
    heurMetaLog: []
  }));

  const stats = {
    rounds: 0,
    suitCounts: { swords: 0, wands: 0, pentacles: 0, cups: 0 },
    chaosTriggered: {},
    totalChaos: 0,
    digestedAscends: 0,
    undigestedAscends: 0,
    mentalBreaks: 0,
    avgHandSum: 0,
    avgBagSum: 0,
    avgGraveSum: 0,
    avgDeckSum: 0,
    samples: 0,
    winnerId: null,
    wonBySeq0: false,
    comebackWin: false
  };

  const resolveNet = (p) => {
    if (p.brain === 'nn' || p.brain === 'ref_nn') return nn || smallNet || mediumNet || largeNet;
    if (p.brain === 'nn_small' || p.brain === 'nn_easy') return smallNet || nn;
    if (p.brain === 'nn_medium') return mediumNet || nn;
    if (p.brain === 'nn_large' || p.brain === 'nn_hard' || p.brain === 'nn_ascent') return largeNet || mediumNet || nn;
    if (p.brain === 'nn_tabula') return mediumNet || smallNet || nn;
    return null;
  };
  const isNNBrain = (p) => {
    const b = p.brain;
    return b === 'nn' || b === 'ref_nn' || b === 'nn_small' || b === 'nn_easy' || b === 'nn_medium'
      || b === 'nn_large' || b === 'nn_hard' || b === 'nn_tabula' || b === 'nn_ascent';
  };
  const policyTier = (net) => (net?.tier === 'large' ? 'large' : net?.tier === 'medium' ? 'medium' : 'small');
  const rlOpts = (p) => ({
    training: !!(training && (p.brain === 'nn' || p.brain === 'nn_small' || p.brain === 'nn_medium' || p.brain === 'nn_large' || p.brain === 'nn_easy')),
    exploreRate: training ? 0.12 : 0,
    trajectory: p.traj,
    handLimitMode
  });

  const addStepReward = (p, amount) => {
    if (!p || !training) return;
    p.stepReward = (p.stepReward || 0) + amount;
  };

  const creditRoundAscent = (ascendedIds, couldMap) => {
    if (!training) return;
    const ar = (isBrowserRLNet(nn) ? nn.ascendReward : null) ?? 0.08;
    for (const p of players) {
      if (!isNNBrain(p)) continue;
      if (ascendedIds.has(p.id)) addStepReward(p, ar);
      for (const o of players) {
        if (o.id !== p.id && ascendedIds.has(o.id)) addStepReward(p, -ar);
      }
      // Mild deny when you could ascend but didn't and someone else did
      if (couldMap[p.id] && !ascendedIds.has(p.id) && ascendedIds.size > 0) addStepReward(p, -ar * 0.35);
    }
  };

  const queryBrain = (p, mockState, headIdx, phaseTag = 'trick') => {
    const net = resolveNet(p);
    if (!net) return null;
    if (isBrowserRLNet(net)) {
      const kind =
        headIdx === 5 || phaseTag === 'ascend' ? 'ascend'
          : headIdx === 4 ? 'gamble'
            : headIdx === 3 ? 'chaos'
              : headIdx === 2 ? 'ability'
                : headIdx === 7 ? 'tuck'
                  : headIdx === 6 ? 'draft'
                    : headIdx === 1 ? 'play'
                      : 'play';
      return net.decideYesNo(mockState, p.id, kind, rlOpts(p));
    }
    if (!isPolicyNet(net)) return null;
    const tier = policyTier(net);
    if (headIdx === 5 || phaseTag === 'ascend') {
      const pick = policyPick(net, mockState, p.id, 'ascend', {}, tier);
      return pick?.type === 'ascend';
    }
    const yesKind =
      headIdx === 4 ? PPO_AT.GAMBLE
        : headIdx === 3 ? PPO_AT.PLAY
          : headIdx === 2 ? PPO_AT.PLAY
            : headIdx === 7 ? PPO_AT.TUCK
              : PPO_AT.PLAY;
    const pick = policyPick(net, mockState, p.id, 'meta_yesno', { yesKind }, tier);
    return pick?.type === 'yes';
  };

  const selectCardWithBrain = (p, mockState, candidates, phaseTag = 'trick') => {
    const net = resolveNet(p);
    if (!net || !candidates?.length) return null;
    if (isBrowserRLNet(net)) {
      return net.selectCard(mockState, p.id, candidates, phaseTag, rlOpts(p));
    }
    if (!isPolicyNet(net)) return null;
    const tier = policyTier(net);
    const ctx = phaseTag === 'draft' ? 'draft' : phaseTag === 'bag' ? 'bag' : 'trick';
    const pick = policyPick(net, mockState, p.id, ctx, { candidates }, tier);
    if (pick?.card) {
      const match = candidates.find(c => c === pick.card || c?.uid === pick.card?.uid);
      if (match) return match;
    }
    return candidates[0];
  };

  const drawN = (n) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      if (deck.length === 0 && grave.length > 0) { deck = shuffle(grave, rng); grave = []; }
      if (deck.length > 0) out.push(deck.shift());
    }
    return out;
  };

  let dealerIdx = initialDealerIdx % actualCount;

  for (let round = 1; round <= maxRounds && stats.winnerId === null; round++) {
    stats.rounds = round;
    const roundMods = {};

    // Track comeback deficit (best seq on table vs each player)
    const bestSeqNow = Math.min(...players.map(p => p.seq));
    for (const p of players) {
      p.abilityUsed = false;
      p.ascendedThisRound = false;
      p.skippedThisRound = false;
      p.bagLostThisRound = false;
      p.targetedThisRound = false;
      p.lostCardThisRound = false;
      p.mods = {};
      p._trajRoundAt = p.traj?.length || 0; // ascent dense credit window
      const deficit = p.seq - bestSeqNow;
      if (deficit > p.minSeqLeadGap) p.minSeqLeadGap = deficit;
    }

    // 1. Start of turn: NO initial draw! Skipped players draw 2 & skip everything; others optionally tuck 1 to Bag
    const skippedThisRound = new Set();
    for (const p of players) {
      if (p.skipNextTurn) {
        skippedThisRound.add(p.id);
        p.skippedThisRound = true;
        p.skipNextTurn = false;
        p.hand.push(...drawN(2));
        p.lostTurns++;
        stats.mentalBreaks++;
        addStepReward(p, -0.22);
        continue;
      }
      // Helper: tuck as many cards as desired into Bag (up to maxBag=3) before OR after trick!
      const performMultiTuck = (pl, keepMinHand) => {
        const maxP = pl.mods.maxBag || 3;
        const mockSt = { players, deck, grave, trumpCard: null, trickPlays: [], round };
        // Depth 6 Master / NN Exact Multi-Card Subset Solver: if Hand+Bag has an exact Ascension subset fitting in Bag, tuck all needed cards immediately!
        if (pl.depth >= 6 || isNNBrain(pl)) {
          if (!findValidAscensionSubset(pl.bag, pl.seq, pl.mods)) {
            const handNums = pl.hand.filter(c => c.type === 'minor' && ((c.rank >= 1 && c.rank <= pl.seq) || c.rank === 10));
            const combined = [...pl.bag, ...handNums];
            // Search subsets of size 1..maxP that sum to pl.seq
            let bestSub = null;
            const limit = Math.min(combined.length, 10);
            for (let mask = 1; mask < (1 << limit); mask++) {
              const sub = [];
              for (let b = 0; b < limit; b++) if (mask & (1 << b)) sub.push(combined[b]);
              if (sub.length > maxP) continue;
              if (checkAscensionMath(sub, pl.seq, pl.mods).valid) {
                const fromHand = sub.filter(c => pl.hand.some(h => h.uid === c.uid));
                if (pl.hand.length - fromHand.length >= keepMinHand || pl.seq === 1) {
                  if (!bestSub || fromHand.length < bestSub.fromHand.length) bestSub = { sub, fromHand };
                }
              }
            }
            if (bestSub) {
              const keepBagUids = new Set(bestSub.sub.map(c => c.uid));
              while (pl.bag.length + bestSub.fromHand.length > maxP) {
                const remIdx = pl.bag.findIndex(c => !keepBagUids.has(c.uid));
                if (remIdx === -1) break;
                grave.unshift(pl.bag.splice(remIdx, 1)[0]);
              }
              for (const hc of bestSub.fromHand) {
                if (pl.bag.length < maxP) {
                  pl.hand = pl.hand.filter(c => c.uid !== hc.uid);
                  pl.bag.push(hc);
                }
              }
              return;
            }
          }
        }

        // Otherwise allow tucking up to (maxP - bag.length) cards while keeping >= keepMinHand cards in Hand
        let guard = 0;
        while (pl.hand.length > keepMinHand && guard < 3) {
          guard++;
          const wantTuck = isNNBrain(pl) ? queryBrain(pl, mockSt, 7, 'bag') : true;
          if (!wantTuck) break;
          const numCards = pl.hand.filter(c => c.type === 'minor' && ((c.rank >= 1 && c.rank <= pl.seq) || c.rank === 10));
          let chosenTuck = numCards.find(c => findValidAscensionSubset([...pl.bag, c], pl.seq, pl.mods));
          if (!chosenTuck && pl.depth >= 2) {
            chosenTuck = numCards.find(c => c.rank === pl.seq) ||
              numCards.find(c => pl.bag.some(pc => pc.rank && pc.rank + c.rank === pl.seq)) ||
              numCards.find(c => numCards.some(other => other.uid !== c.uid && other.rank + c.rank === pl.seq));
          }
          if (isNNBrain(pl)) {
            const validTucks = pl.hand.filter(c => c.type === 'minor' && (c.rank <= pl.seq || c.rank === 10 || (pl.bag.length < 2 && c.rank === 11)));
            if (validTucks.length > 0) chosenTuck = selectCardWithBrain(pl, mockSt, validTucks, 'bag');
          }
          const allowUnclog = isNNBrain(pl) ? (queryBrain(pl, mockSt, 8, 'bag') ?? true) : (pl.depth >= 4);
          if (pl.bag.length >= maxP) {
            if (allowUnclog && !findValidAscensionSubset(pl.bag, pl.seq, pl.mods) && chosenTuck) {
              const deadIdx = pl.bag.findIndex(c => !c.rank || c.rank > pl.seq || c.rank >= 11);
              grave.unshift(pl.bag.splice(deadIdx !== -1 ? deadIdx : 0, 1)[0]);
              pl.hand = pl.hand.filter(c => c.uid !== chosenTuck.uid);
              pl.bag.push(chosenTuck);
            }
            break;
          }
          if (!chosenTuck) {
            const nonTenNums = pl.depth >= 6 ? numCards.filter(c => c.rank !== 10) : numCards;
            chosenTuck = nonTenNums.sort((a, b) => b.rank - a.rank)[0] ||
              (pl.bag.length < 2 ? pl.hand.find(c => c.type === 'minor' && c.rank === 11) : null);
          }
          if (!chosenTuck) break;
          pl.hand = pl.hand.filter(c => c.uid !== chosenTuck.uid);
          pl.bag.push(chosenTuck);
          if (findValidAscensionSubset(pl.bag, pl.seq, pl.mods)) break;
        }
      };
      // Before-Trick Multi-Tuck (keep at least 1 card for Trick Play)
      performMultiTuck(p, 1);
    }

    // 2. Center Reveal (N+1) & Draft (lowest rank = highest seq picks first)
    const activePlayers = players.filter(p => !skippedThisRound.has(p.id));
    if (activePlayers.length === 0) continue;

    let centerDraft = drawN(activePlayers.length + 1);
    const draftOrder = [...activePlayers].sort((a, b) => {
      if (b.seq !== a.seq) return b.seq - a.seq;
      return ((a.id - dealerIdx + actualCount) % actualCount) - ((b.id - dealerIdx + actualCount) % actualCount);
    });

    for (const p of draftOrder) {
      if (centerDraft.length === 0) break;
      const mockState = { players, deck, grave, trumpCard: centerDraft[0], trickPlays: [], round };
      let pickIdx = 0;
      if (isNNBrain(p)) {
        const hardPick = selectCardWithBrain(p, { ...mockState, centerDraft }, centerDraft, 'draft');
        if (hardPick) {
          pickIdx = Math.max(0, centerDraft.findIndex(c => c.uid === hardPick.uid));
        } else {
        const preferAsc = queryBrain(p, mockState, 6);
        const ascIdx = preferAsc ? centerDraft.findIndex(c => c.type === 'minor' && c.rank <= p.seq && findValidAscensionSubset([...p.bag, c], p.seq, p.mods)) : -1;
        if (ascIdx !== -1) {
          pickIdx = ascIdx;
        } else {
          const preferMajor = queryBrain(p, mockState, 0);
          const mIdx = centerDraft.findIndex(c => c.type === 'major');
          if (preferMajor && mIdx !== -1) pickIdx = mIdx;
          else {
            let best = 0;
            for (let i = 1; i < centerDraft.length; i++) if ((centerDraft[i].rank || 8) > (centerDraft[best].rank || 8)) best = i;
            pickIdx = best;
          }
        }
        }
      } else {
        // Heuristic Depth 1-5 Drafting Engine
        let bestScore = -999;
        for (let i = 0; i < centerDraft.length; i++) {
          const c = centerDraft[i];
          let sc = c.type === 'major' ? 9 : (c.rank <= 10 ? c.rank : 6);
          if (c.type === 'minor' && (c.rank <= p.seq || c.rank === 10)) {
            if (p.depth >= 2 && findValidAscensionSubset([...p.bag, c], p.seq, p.mods)) sc += 30;
            if (p.depth >= 3 && (c.rank === p.seq || c.rank === 10)) sc += 24;
            if (p.depth >= 4 && p.bag.some(pc => pc.rank && pc.rank + c.rank === p.seq)) sc += 22;
            if (p.depth >= 5 && p.seq > 1 && c.rank <= p.seq - 1) sc += 8; // Next-Seq lookahead!
          }
          if (p.depth >= 3 && (c.suit === 'pentacles' || c.suit === 'cups') && p.hand.length <= 3) sc += 10;
          if (p.depth >= 5 && c.suit === 'swords' && players.some(o => o.id !== p.id && o.seq <= p.seq && o.bag.length >= 2)) sc += 7;
          if (p.depth >= 6 && c.type === 'minor') {
            // Depth 6 Grandmaster: Hoard scarce endgame keys (Aces, 2s, 3s) from Round 1!
            if (c.rank === 10) sc += 32; // Wildcard 10 (any 1..9 in Bag!)
            else if (c.rank === 1 && !p.hand.some(h => h.rank === 1)) sc += 26;
            else if (c.rank === 2 && p.seq >= 2 && !p.hand.some(h => h.rank === 2)) sc += 18;
            else if (c.rank === 3 && p.seq >= 3 && !p.hand.some(h => h.rank === 3)) sc += 12;
            // Fish Aces/2s/3s off the top of the Grave with Cups!
            if (c.suit === 'cups' && grave[0] && grave[0].type === 'minor' && grave[0].rank <= 3) sc += 22;
          }
          if (sc > bestScore) { bestScore = sc; pickIdx = i; }
        }
      }
      p.hand.push(centerDraft.splice(pickIdx, 1)[0]);
    }

    let trumpCard = centerDraft[0] || null;
    const trickOrder = [...draftOrder].reverse();
    const trickPlays = [];

    // 3. Trick Play + Chaos + Recast-Cost Abilities
    for (const p of trickOrder) {
      const mockState = { players, deck, grave, trumpCard, trickPlays, round, roundMods };
      const oppsList = players.filter(o => o.id !== p.id && !skippedThisRound.has(o.id));
      const netForTgt = resolveNet(p);
      let target = oppsList.length === 0 ? null
        : (isPolicyNet(netForTgt) && oppsList.length > 1)
          ? (() => {
            const pick = policyPick(netForTgt, mockState, p.id, 'target', { opps: oppsList }, policyTier(netForTgt));
            if (pick?.opp) return pick.opp;
            return oppsList[0];
          })()
          : oppsList.sort((a, b) => a.seq - b.seq)[0];

      // Decide Chaos Event
      const majorCard = p.hand.find(c => c.type === 'major');
      if (majorCard) {
        const cidCheck = majorCard.majorId;
        const selfHarmChaos = (cidCheck === 13 && p.bag.length >= 2) || (cidCheck === 12 && p.hand.length <= 3) || (cidCheck === 18 && !!findValidAscensionSubset(p.bag, p.seq, p.mods));
        const useChaos = isNNBrain(p)
          ? queryBrain(p, mockState, 3)
          : (p.depth >= 3 ? (!selfHarmChaos && (p.hand.length >= 3 || [9, 17, 19, 21].includes(cidCheck))) : (p.hand.length >= 4 && rng() < 0.35));
        if (false && training && learnFromHeuristic && p.brain === 'heuristic' && p.heurMetaLog.length < 24) {
          /* legacy imitate removed — training is Python PPO */
        }
        if (useChaos) {
          p.hand = p.hand.filter(c => c.uid !== majorCard.uid);
          stats.totalChaos++;
          p.chaosUsed++;
          stats.chaosTriggered[majorCard.majorId] = (stats.chaosTriggered[majorCard.majorId] || 0) + 1;
          trumpCard = applyHeadlessChaos(p, majorCard, target, players, deck, grave, trumpCard, roundMods, drawN, rng);
        }
      }

      // Decide Sequence Ability (FREE while Undigested; Sanity Toll = 1 Hand discard once Digested!)
      const recastCost = p.actingDone ? 1 : 0;
      if (!p.abilityUsed && p.hand.length >= (recastCost > 0 ? 3 : 1)) {
        const curTag = PATHWAYS[p.pathwayId]?.seqs[p.seq]?.tag || '';
        const wantCast = isNNBrain(p)
          ? (recastCost === 0 ? true : queryBrain(p, mockState, 2, 'trick'))
          : (recastCost === 0 ? true : (p.depth >= 2 && (
              (NN_HIGH_VAL_ABILITY_TAGS.has(curTag) && p.hand.length >= 3) ||
              (!p.actingDone && p.hand.length >= 5)
            )));
        if (wantCast) {
          if (recastCost > 0 && p.hand.length > 0) discardSmart(p, grave, 1);
          p.abilityUsed = true;
          p.abilityCastsThisSeq++;
          p.abilitiesUsed++;
          // Execute REAL Sequence Ability via Unified Engine (all 198 unique abilities!)
          const trumpRef = { card: trumpCard };
          applyHeadlessAbility(p, players, target, deck, grave, trumpRef, roundMods, drawN, null, 0, rng, trickPlays);
          trumpCard = trumpRef.card;
        }
      }

      // Play ANY card into Trick (no forced follow-suit; Minor OR Major Arcana allowed!)
      if (p.hand.length === 0) continue;
      const leadSuit = trickPlays[0]?.effSuit;
      const legal = [...p.hand];

      let chosen;
      if (isNNBrain(p)) {
        const hardCard = selectCardWithBrain(p, mockState, legal, 'trick');
        if (hardCard) {
          chosen = hardCard;
        } else {
          const aggro = queryBrain(p, mockState, 1);
          legal.sort((a, b) => (b.rank <= 10 ? b.rank : 6) - (a.rank <= 10 ? a.rank : 6));
          chosen = aggro ? legal[0] : legal[legal.length - 1];
        }
      } else {
        // Depth 3-6: Trump/Lead-aware Trick Play + Ascension Key Preservation
        const tSuit = (!roundMods.abolishTrump && !roundMods.noTrumpChariot && trumpCard) ? getCardSuit(trumpCard) : null;
        const curWinPlay = trickPlays.length > 0 ? evaluateTrickWinner(trickPlays, trumpCard, roundMods) : null;
        const scorePlayCard = (c) => {
          if (c.type === 'major') return (tSuit === 'major' ? 14 : 4) + (c.majorId || 0) * 0.1;
          let sc = c.rank <= 10 ? c.rank : (c.rank === 14 ? 8 : 5);
          if (roundMods.invertTrick && c.rank <= 9) sc = 11 - sc;
          if (p.depth >= 3 && tSuit && getCardSuit(c) === tSuit && c.rank <= 10) sc += 6;
          if (p.depth >= 4 && curWinPlay) {
            const simPlay = { playerId: p.id, card: c, effValue: c.rank <= 10 ? c.rank : 0, effSuit: c.suit, isTenOverride: c.rank === 10, countsAsTrump: !!p.mods.countsAsTrump || (!!p.mods.cupsAreTrump && c.suit === 'cups'), countsAsLead: !!p.mods.countsAsLead, faceCanWin: !!p.mods.faceCanWin, winsTies: !!p.mods.winsTies };
            const wouldWin = evaluateTrickWinner([...trickPlays, simPlay], trumpCard, roundMods)?.playerId === p.id;
            if (wouldWin) sc += 9;
            else if (c.rank <= 9) sc -= c.rank * 0.7; // Dump low card if we can't win!
          }
          if (p.depth >= 3 && c.suit === 'pentacles' && p.hand.length <= 3) sc += 9;
          if (p.depth >= 3 && c.suit === 'cups' && grave.length > 0 && p.hand.length <= 3) sc += 8;
          if (p.depth >= 4 && (c.rank <= p.seq || c.rank === 10) && findValidAscensionSubset([...p.bag, c], p.seq, p.mods)) sc -= 25; // Preserve Ascension key!
          if (p.depth >= 5 && (c.rank === p.seq || c.rank === 10)) sc -= 18;
          if (p.depth >= 5 && (c.rank === 12 || c.rank === 13) && p.hand.length >= 3) sc -= 6; // Save Knights/Queens for interrupts
          if (p.depth >= 6) {
            if (c.rank === 10 && p.seq <= 4) sc -= 34; // Save Wildcard 10 for endgame Ascension!
            else if (c.rank === 1 && p.seq >= 1) sc -= 38; // Sacred Ace hoard for Seq 1 -> 0!
            else if (c.rank === 2 && p.seq >= 2) sc -= 24;
            else if (c.rank === 3 && p.seq >= 3) sc -= 14;
            if (c.suit === 'cups' && grave[0] && grave[0].type === 'minor' && grave[0].rank <= Math.min(3, p.seq)) sc += 32; // Fish endgame key from Grave!
            if (c.suit === 'pentacles' && p.seq <= 3 && !p.hand.some(h => h.rank <= p.seq)) sc += 16; // Dig Deck for Aces/2s/3s!
          }
          return sc;
        };
        legal.sort((a, b) => scorePlayCard(b) - scorePlayCard(a));
        chosen = legal[0];
      }

      p.hand = p.hand.filter(c => c.uid !== chosen.uid);
      if (chosen.type === 'major') {
        stats.totalChaos++;
        p.chaosUsed++;
        stats.chaosTriggered[chosen.majorId] = (stats.chaosTriggered[chosen.majorId] || 0) + 1;
        trickPlays.push({
          playerId: p.id,
          card: chosen,
          effValue: chosen.majorId,
          effSuit: 'major',
          isTenOverride: false,
          countsAsTrump: trumpCard?.type === 'major',
          faceCanWin: false,
          winsTies: !!p.mods.winsTies,
          absorbed: true
        });
        // Execute real Chaos Event via Unified Engine (fixes trick-played Major skipping chaos!)
        trumpCard = applyHeadlessChaos(p, chosen, target, players, deck, grave, trumpCard, roundMods, drawN, rng);
        continue;
      }
      stats.suitCounts[chosen.suit]++;
      p.suitCounts[chosen.suit]++;
      if (chosen.rank === 14) p.faceCounts.K++;
      else if (chosen.rank === 13) p.faceCounts.Q++;
      else if (chosen.rank === 12) p.faceCounts.N++;
      else if (chosen.rank === 11) p.faceCounts.P++;

      const isLeadingPlay = trickPlays.length === 0;
      const isLastPlay = trickPlays.length === trickOrder.length - 1;
      const isTrumpCardPlay = !!(trumpCard && getCardSuit(chosen) === getCardSuit(trumpCard) && !roundMods.abolishTrump && !roundMods.noTrumpChariot);

      let faceWinValue = 0;
      if (p.mods.ironBloodedKnight && (chosen.rank === 12 || chosen.rank === 14)) faceWinValue = 11;
      else if (p.mods.knowledgeMoorKing && chosen.rank === 14) faceWinValue = 10;

      let effVal = chosen.rank <= 10 ? chosen.rank : (faceWinValue || 0);
      if (p.mods.degenerateTen) {
        effVal = 10;
      } else if (chosen.rank <= 9) {
        if (p.mods.trickBonus) effVal = Math.min(9, effVal + p.mods.trickBonus);
        if (p.mods.nightOwlLastBonus && isLastPlay) effVal = Math.min(9, effVal + 1);
        if (p.mods.wandCupBonus && (chosen.suit === 'wands' || chosen.suit === 'cups')) effVal = Math.min(9, effVal + p.mods.wandCupBonus);
        if (p.mods.sunBoost && (chosen.suit === 'cups' || chosen.suit === 'pentacles')) effVal = Math.min(9, effVal + p.mods.sunBoost);
      }
      if (p.mods.worldTrickBonus && chosen.rank <= 10) effVal = Math.min(10, effVal + p.mods.worldTrickBonus);
      if (p.mods.nonTrumpPenalty && !isTrumpCardPlay && effVal > 1) effVal = Math.max(1, effVal - p.mods.nonTrumpPenalty);
      if (p.mods.jackpotBoost && trumpCard && (getCardSuit(chosen) === getCardSuit(trumpCard) || (chosen.rank && chosen.rank === trumpCard.rank))) { effVal = Math.min(10, effVal + 4); p.actingDone = true; }
      if (p.mods.trickPenalty && effVal > 1) effVal = Math.max(1, effVal - p.mods.trickPenalty);
      if (p.mods.sailorLeadDraw && isLeadingPlay) { p.hand.push(...drawN(1)); p.actingDone = true; }
      if (p.mods.arbiterTrumpDraw && isTrumpCardPlay) { p.hand.push(...drawN(1)); p.actingDone = true; }
      if (p.pathwayId === 20 && p.seq === 9 && (isTrumpCardPlay || (leadSuit && chosen.suit === leadSuit))) p.actingDone = true;
      if (roundMods.forbidSuit && roundMods.forbidOwner !== p.id && chosen.suit === roundMods.forbidSuit && !p.mods.handImmune && !roundMods.globalImmunity && p.hand.length > 0) {
        players[roundMods.forbidOwner]?.hand.push(p.hand.pop());
      }
      const playObj = {
        playerId: p.id,
        card: chosen,
        effValue: effVal,
        effSuit: chosen.suit,
        isTenOverride: chosen.rank === 10 || !!p.mods.degenerateTen,
        countsAsTrump: !!p.mods.countsAsTrump || (!!p.mods.cupsAreTrump && chosen.suit === 'cups'),
        countsAsLead: !!p.mods.countsAsLead,
        faceCanWin: faceWinValue > 0,
        faceWinValue,
        astronomerTenAsAce: !!p.mods.astronomerWild,
        winsTies: !!p.mods.winsTies,
        absorbed: false
      };
      trickPlays.push(playObj);

      // Unified Face Card (King) & 4 Suit Actions (100% parity with unified engine!)
      if (!roundMods.cancelSuitActions && !p.mods.silenced) {
        const uState = {
          version: 2,
          rngState: (Math.floor(rng() * 0xffffffff) >>> 0) || 1,
          phase: 'TRICK',
          players,
          deck,
          grave,
          trumpCard,
          trickPlays,
          roundMods,
          revealed: {},
          logs: []
        };
        if (chosen.rank === 14 && target) {
          face_king(uState, { actor: p, target, kingCard: chosen, tokens: [] });
        }
        const sRes = resolveSuitAction(uState, chosen.suit, {
          actor: p,
          target,
          sourceCard: chosen,
          allowInterrupt: false,
          autoResolveInterrupts: true,
          tokens: []
        });
        if (sRes?.absorbedByPaladin) playObj.absorbed = true;
        if (uState.deck !== deck) { deck.length = 0; deck.push(...uState.deck); }
        if (uState.grave !== grave) { grave.length = 0; grave.push(...uState.grave); }
      }

      // Play-based Acting checks (100% parity with live game)
      if (p.pathwayId === 4 && p.seq === 9 && chosen.rank <= 6) p.actingDone = true;
      if (p.pathwayId === 8 && p.seq === 9 && (chosen.suit === 'swords' || chosen.rank === 12)) p.actingDone = true;
      if (p.pathwayId === 8 && p.seq === 8 && chosen.rank <= 10 && chosen.rank >= 5) p.actingDone = true;
      if (p.pathwayId === 8 && p.seq === 3 && isFaceCard(chosen)) p.actingDone = true;
      if (p.pathwayId === 16 && p.seq === 5 && (chosen.rank === 1 || chosen.rank === 10)) p.actingDone = true;
      if (p.pathwayId === 17 && p.seq === 9 && trickPlays.length === activePlayers.length) p.actingDone = true;
    }

    // 4. Trick Winner & Reward
    if (trickPlays.length > 0) {
      const winPlay = evaluateTrickWinner(trickPlays, trumpCard, roundMods);
      const winner = players[winPlay.playerId];
      winner.tricksWon++;
      addStepReward(winner, 0.05);
      if (roundMods.warDeclared) { for (const pl of players) if (pl.id !== winner.id && !skippedThisRound.has(pl.id) && pl.hand.length > 0) discardSmart(pl, grave, 1); }
      if (winner.mods.eternalNight) winner.hand.push(...drawN(2));
      if (winner.mods.folkWinDraw) winner.hand.push(...drawN(1));

      // Strength S9 Warrior: if you lose a trick, take the winning card into your Hand!
      let winCardTaken = false;
      for (const pl of players) {
        if (pl.id !== winner.id && pl.mods.warriorTakeWinner && !winPlay.absorbed && !winCardTaken) {
          pl.hand.push(winPlay.card);
          winPlay.absorbed = true;
          winCardTaken = true;
        }
      }
      // Emperor S6 Baron of Corruption: after trick, take 1 played trick card into your Bag!
      for (const pl of players) {
        if (pl.mods.baronBag && pl.bag.length < (pl.mods.maxBag || 3)) {
          const avail = trickPlays.filter(tp => !tp.absorbed);
          const pickTp = avail.find(tp => tp.card.type === 'minor' && (tp.card.rank === 10 || tp.card.rank <= pl.seq)) || avail[0];
          if (pickTp) {
            pl.bag.push(pickTp.card);
            pickTp.absorbed = true;
          }
        }
      }

      // Win-based Acting checks (100% parity with live game)
      if (winner.pathwayId === 0 && (winner.seq === 7 || winner.seq === 3 || winner.seq === 2 || winner.seq === 1)) winner.actingDone = true;
      if (winner.pathwayId === 1 && (winner.seq === 4 || winner.seq === 3 || winner.seq === 1)) winner.actingDone = true;
      if (winner.pathwayId === 2 && winner.seq === 8 && (winPlay.card.suit === 'wands' || winPlay.card.suit === 'cups')) winner.actingDone = true;
      if (winner.pathwayId === 2 && winner.seq === 3) winner.actingDone = true;
      if (winner.pathwayId === 3 && (winner.seq === 9 || winner.seq === 1)) winner.actingDone = true;
      if (winner.pathwayId === 6 && winner.seq === 3) winner.actingDone = true;
      if (winner.pathwayId === 11 && winner.seq === 3) winner.actingDone = true;
      if (winner.pathwayId === 12 && winner.seq === 2 && winner.mods.degenerateTen) winner.actingDone = true;
      if (winner.pathwayId === 17 && winner.seq === 6) winner.actingDone = true;
      if (winner.pathwayId === 4 && winner.seq === 6 && winPlay.card.rank <= 4) winner.actingDone = true;
      if (winner.pathwayId === 4 && (winner.seq === 3 || winner.seq === 1)) winner.actingDone = true;
      if (winner.pathwayId === 5 && (winner.seq === 9 || winner.seq === 8 || winner.seq === 6 || winner.seq === 2 || winner.seq === 1)) winner.actingDone = true;
      if (winner.pathwayId === 7 && (winner.seq === 5 || winner.seq === 4 || winner.seq === 3 || winner.seq === 2)) winner.actingDone = true;
      if (winner.pathwayId === 8 && (winner.seq === 2 || winner.seq === 1)) winner.actingDone = true;
      if (winner.pathwayId === 9 && (winner.seq === 4 || (winner.seq === 1 && winner.mods.addedDeckToBag))) winner.actingDone = true;
      if (winner.pathwayId === 10 && (winner.seq === 7 || winner.seq === 1)) winner.actingDone = true;
      if (winner.pathwayId === 13 && winner.seq === 2) winner.actingDone = true;
      if (winner.pathwayId === 14 && (winner.seq === 7 || winner.seq === 3 || winner.seq === 2)) winner.actingDone = true;
      if (winner.pathwayId === 16 && (winner.seq === 4 || winner.seq === 1)) winner.actingDone = true;
      if (winner.pathwayId === 17 && (winner.seq === 4 || winner.seq === 2 || winner.seq === 1)) winner.actingDone = true;
      if (winner.pathwayId === 18 && winner.seq === 5 && winPlay.card.suit === 'cups') winner.actingDone = true;
      if (winner.pathwayId === 19 && (winner.seq === 2 || winner.seq === 1)) winner.actingDone = true;
      if (winner.pathwayId === 20 && (winner.seq === 4 || winner.seq === 3 || winner.seq === 1)) winner.actingDone = true;
      if (winner.pathwayId === 21 && (winner.seq === 6 || winner.seq === 1)) winner.actingDone = true;

      const mockState = { players, deck, grave, trumpCard, trickPlays, round };
      const trumpIsKey = trumpCard && trumpCard.type === 'minor' && (trumpCard.rank === 10 || trumpCard.rank === 1 || trumpCard.rank === winner.seq || !!findValidAscensionSubset([...winner.bag, trumpCard], winner.seq, winner.mods));
      const gamble = isNNBrain(winner)
        ? queryBrain(winner, mockState, 4)
        : (winner.mods.luckyTwoSuits ? true : (!trumpIsKey && winner.depth >= 3 ? false : rng() < 0.25));

      if (gamble && deck.length > 0) {
        const g1 = SUITS[Math.floor(rng() * 4)];
        const guesses = winner.mods.luckyTwoSuits ? [g1, SUITS[(SUITS.indexOf(g1) + 1) % 4]] : [g1];
        const rev = [];
        let minor = null;
        while (deck.length > 0 && !minor) {
          const t = deck.shift();
          rev.push(t);
          if (t.type === 'minor') minor = t;
        }
        if (minor && guesses.includes(minor.suit)) {
          winner.hand.push(...rev);
          if (trumpCard) winner.hand.push(trumpCard);
          winner.actingDone = true;
        } else {
          grave.unshift(...rev);
          if (trumpCard) grave.unshift(trumpCard);
        }
      } else if (trumpCard) {
        winner.hand.push(trumpCard);
      }
      for (const tp of trickPlays) if (!tp.absorbed) grave.unshift(tp.card);
    }

    // End-of-round Acting checks (100% parity with live game)
    const maxHandLen = Math.max(...players.map(pl => pl.hand.length));
    for (const p of players) {
      if (!p.bagLostThisRound && !p.lostCardThisRound) p.safeRoundsCount = (p.safeRoundsCount || 0) + 1;
      if (p.pathwayId === 0 && p.seq === 8 && !p.bagLostThisRound) p.actingDone = true;
      if (p.pathwayId === 1 && p.seq === 5 && !p.bagLostThisRound && !p.lostCardThisRound) p.actingDone = true;
      if (p.pathwayId === 3 && p.seq === 4 && p.bag.length >= 2) p.actingDone = true;
      if (p.pathwayId === 8 && p.seq === 6 && !p.bagLostThisRound) p.actingDone = true;
      if (p.pathwayId === 8 && p.seq === 5 && p.safeRoundsCount >= 2) p.actingDone = true;
      if (p.pathwayId === 10 && (p.seq === 9 || p.seq === 8)) {
        const cnts = {};
        for (const c of p.hand) if (c.rank) cnts[c.rank] = (cnts[c.rank] || 0) + 1;
        if (Object.values(cnts).some(v => v >= 2)) p.actingDone = true;
      }
      if (p.pathwayId === 20 && p.seq === 2 && p.hand.length >= maxHandLen) p.actingDone = true;
      if (p.pathwayId === 11 && p.seq === 9 && !p.targetedThisRound) p.actingDone = true;
      if (p.pathwayId === 12 && p.seq === 7 && !p.bagLostThisRound && !p.lostCardThisRound) p.actingDone = true;
      if (p.pathwayId === 11 && p.seq === 1 && (p.hand.length >= 5 || p.bag.length >= 3)) p.actingDone = true;
      if (p.pathwayId === 14 && p.seq === 9 && p.bag.length <= 1) p.actingDone = true;
      if (p.pathwayId === 14 && p.seq === 6 && !p.bagLostThisRound) p.actingDone = true;
      if (p.pathwayId === 17 && p.seq === 5 && !p.bagLostThisRound) p.actingDone = true;
      if (p.pathwayId === 18 && p.seq === 2 && p.hand.length >= 6) p.actingDone = true;
      if (p.pathwayId === 19 && p.seq === 5 && p.hand.length >= 4) p.actingDone = true;
      if (p.pathwayId === 21 && p.seq === 9 && !p.bagLostThisRound && p.bag.length > 0) p.actingDone = true;
    }

    // 5. Phase 3 — Ascend Only (once per turn; strict 3-phase: Bag -> Trick -> Ascend)
    // Snapshot who *can* ascend before choices — used for dense per-round ascent/deny credit.
    const couldAscend = {};
    for (const p of players) {
      if (skippedThisRound.has(p.id) || p.mods.ascendLocked) {
        couldAscend[p.id] = false;
        continue;
      }
      const pool = p.mods.handAscend ? [...p.bag, ...p.hand] : p.bag;
      couldAscend[p.id] = !!findValidAscensionSubset(pool, p.seq, p.mods);
    }

    for (const p of players) {
      if (skippedThisRound.has(p.id) || p.mods.ascendLocked || p.ascendedThisRound) continue;
      const ascPool = p.mods.handAscend ? [...p.bag, ...p.hand] : p.bag;
      const subset = findValidAscensionSubset(ascPool, p.seq, p.mods);
      if (subset) {
        const mockState = { players, deck, grave, trumpCard: null, trickPlays: [], round };
        const doReckless = (p.actingDone || p.seq === 1) ? true : (
          isNNBrain(p)
            ? queryBrain(p, mockState, 5, 'ascend')
            : (p.seq === 1 || p.hand.length >= (p.depth >= 4 ? 2 : 4) || (p.depth >= 3 && p.seq <= 3))
        );
        if (doReckless) {
          // Emperor S9 Lawyer: if ascending using ±1 leeway, keep 1 used ingredient card in Bag!
          const exactCheck = checkAscensionMath(subset, p.seq, { ...p.mods, mathLeeway: 0 });
          const usedLeeway = !exactCheck.valid && !!p.mods.lawyerKeepOne;
          const keepCard = usedLeeway && subset.length > 0 ? subset[0] : null;
          const spentCards = keepCard ? subset.filter(c => c.uid !== keepCard.uid) : subset;
          const setU = new Set(spentCards.map(c => c.uid));
          p.bag = p.bag.filter(c => !setU.has(c.uid));
          if (p.mods.handAscend) p.hand = p.hand.filter(c => !setU.has(c.uid));
          grave.unshift(...spentCards);
          const wasDigested = p.actingDone;
          p.seq--;
          p.actingDone = false;
          p.safeRoundsCount = 0;
          p.ascendedThisRound = true;
          p._ascendDigested = wasDigested;
          p.abilityCastsThisSeq = 0;
          if (p.seq === 0) {
            stats.winnerId = p.id;
            stats.wonBySeq0 = true;
            stats.comebackWin = p.minSeqLeadGap >= 2;
            break;
          }
          if (wasDigested) {
            p.hand.push(...drawN(1));
            stats.digestedAscends++;
          } else {
            discardSmart(p, grave, 3);
            stats.undigestedAscends++;
          }
        }
      }

      // Enforce Shrinking Hand Limit at End of Round (Depth 6 & NN keep Aces/2s/3s & Seq keys instead of blindly popping them!)
      const cap = getHandLimit(p.seq, handLimitMode);
      if (p.hand.length > cap) {
        if (p.depth >= 6 || isNNBrain(p)) {
          p.hand.sort((a, b) => {
            const keepScore = (c) => {
              if (c.type === 'major') return 7;
              if (c.rank === 10) return 22;
              if (c.rank === 1) return 20;
              if (c.rank === 2 && p.seq >= 2) return 16;
              if (c.rank === 3 && p.seq >= 3) return 12;
              if (c.rank === p.seq) return 18;
              if (c.rank === 12 || c.rank === 13) return 9;
              return c.rank <= p.seq ? 6 : 2;
            };
            return keepScore(b) - keepScore(a); // Highest-priority cards kept at front; lowest-value trimmed from back!
          });
        }
        while (p.hand.length > cap) grave.unshift(p.hand.pop());
      }

      // Ending round with 0 cards -> lose next turn (draw 2 on recovery)
      if (p.hand.length === 0) p.skipNextTurn = true;
    }

    // Dense ascend / deny credit for browser RL (once per round)
    {
      const ascendedIds = new Set(players.filter(pl => pl.ascendedThisRound).map(pl => pl.id));
      creditRoundAscent(ascendedIds, couldAscend);
    }

    // Sample board stats
    for (const pl of players) { pl.handSum += pl.hand.length; pl.handSamples++; }
    stats.avgHandSum += players.reduce((a, p) => a + p.hand.length, 0) / players.length;
    stats.avgBagSum += players.reduce((a, p) => a + p.bag.length, 0) / players.length;
    stats.avgGraveSum += grave.length;
    stats.avgDeckSum += deck.length;
    stats.samples++;
    dealerIdx = (dealerIdx + 1) % actualCount;
  }

  // If maxRounds reached with no Sequence 0 -> draw
  stats.isDraw = (stats.winnerId === null);

  let challengerBeatRef = false;
  if (nn && training) {
    const learner = players.find(p =>
      p.brain === 'nn' || p.brain === 'nn_small' || p.brain === 'nn_medium' || p.brain === 'nn_large' || p.brain === 'nn_easy'
    ) || players[0];
    const won = !stats.isDraw && stats.winnerId === learner.id;
    if (won) challengerBeatRef = true;
    const terminal = stats.isDraw ? -0.2 : (won ? 1.0 : -1.0);
    const dense = learner.stepReward || 0;
    const totalReward = terminal + dense;
    if (learner.traj?.length) {
      if (isBrowserRLNet(nn) && typeof nn.trainEpisode === 'function') {
        nn.trainEpisode(learner.traj, totalReward);
      } else if (isPolicyNet(nn) && typeof nn.trainTrajectoryPPO === 'function') {
        nn.trainTrajectoryPPO(learner.traj, totalReward);
      }
    }
  }

  return {
    ...stats,
    winnerPathwayId: stats.winnerId !== null ? players[stats.winnerId].pathwayId : null,
    winnerBrain: stats.winnerId !== null ? players[stats.winnerId].brain : 'draw',
    challengerBeatRef,
    finalSeqs: players.map(p => ({
      id: p.id,
      pathwayId: p.pathwayId,
      seq: p.seq,
      lostTurns: p.lostTurns,
      tricksWon: p.tricksWon,
      abilitiesUsed: p.abilitiesUsed,
      chaosUsed: p.chaosUsed,
      avgHand: p.handSamples > 0 ? p.handSum / p.handSamples : p.hand.length,
      faceCounts: p.faceCounts,
      suitCounts: p.suitCounts,
      comeback: p.id === stats.winnerId && stats.comebackWin
    }))
  };
}

export {
  pickDiscardCardIdx,
  discardSmart,
  applyHeadlessAbility,
  applyHeadlessChaos,
  runHeadlessGame
};
