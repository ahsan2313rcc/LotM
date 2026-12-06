/**
 * Ascent / NN Self-Play & Curriculum Runner — 100% Unified Netlist Engine (`runUnifiedSimGame`).
 */
import { runUnifiedSimGame } from '../../engine/aiPolicy.js';

function summarize(res, net) {
  const seqs = (res.finalSeqs || []).map(f => (typeof f === 'object' ? f.seq : f));
  const ascendedSteps = seqs.reduce((a, s) => a + Math.max(0, 9 - (s ?? 9)), 0);
  return {
    winnerId: res.winnerId,
    rounds: res.rounds,
    finalSeqs: seqs,
    ascendedSteps,
    ascentScore: net.ascentScore || 0,
    isDraw: !!res.isDraw,
    nnWon: !res.isDraw && res.winnerId === 0,
    initialSnapshot: res.initialSnapshot,
    commands: res.commands
  };
}

/**
 * One 2P self-play game on the Unified Netlist Engine.
 * Seat 0 = live training net, Seat 1 = frozen opponent copy.
 */
export function runAscentSelfPlayGame(net, {
  seed = null,
  maxRounds = 75,
  handLimitMode = '10-7'
} = {}) {
  const frozen = new (net.constructor)(net.serialize());
  const res = runUnifiedSimGame({
    playerCount: 2,
    handLimitMode,
    seatBrains: ['nn_large', 'nn_ref'],
    nnBank: { nn: net, nnLarge: net, refNN: frozen },
    training: true,
    trainSeat: 0,
    learnFromHeuristic: false,
    maxRounds: Math.max(15, Math.min(75, maxRounds || 75)),
    seed: seed != null ? seed : Math.floor(Math.random() * 1e9) + 1
  });
  return summarize(res, net);
}

/**
 * One 2P curriculum game on the Unified Netlist Engine: NN (seat 0) vs Heuristic D1-D6 (seat 1).
 */
export function runAscentVsHeuristicGame(net, {
  heuristicDepth = 6,
  seed = null,
  maxRounds = 75,
  handLimitMode = '10-7'
} = {}) {
  const depth = Math.max(1, Math.min(6, Number(heuristicDepth) || 6));
  const res = runUnifiedSimGame({
    playerCount: 2,
    handLimitMode,
    seatBrains: ['nn_large', `heuristic_${depth}`],
    nnBank: { nn: net, nnLarge: net },
    training: true,
    trainSeat: 0,
    learnFromHeuristic: true,
    maxRounds: Math.max(15, Math.min(75, maxRounds || 75)),
    seed: seed != null ? seed : Math.floor(Math.random() * 1e9) + 1
  });
  return { ...summarize(res, net), sparDepth: depth };
}

export { applyHeadlessChaos, applyHeadlessAbility } from '../headless.js';
