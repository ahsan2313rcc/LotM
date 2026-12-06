/**
 * Unified Netlist Headless Adapter (src/ai/headless.js)
 *
 * Delegates 100% of headless simulation, RL training, and evaluation directly to
 * the single-source-of-truth Unified Netlist Engine (`runUnifiedSimGame`), preserving
 * full backwards-compatibility for CLI scripts (`train-eval-rr.mjs`, `curriculum-train.mjs`,
 * `train-medium-vs-d6.mjs`, `train-hard-vs-d6.mjs`, `train-tabula.mjs`, `verify-abilities-netlist.mjs`).
 */
import { runUnifiedSimGame } from '../engine/aiPolicy.js';
import {
  pickDiscardCardIdx,
  discardSmart,
  applyHeadlessChaos,
  applyHeadlessAbility
} from './engineCore.js';

function configToBrainId(cfg, fallbackDepth = 6) {
  if (!cfg) return `heuristic_${fallbackDepth}`;
  if (typeof cfg === 'string') return cfg;
  if (cfg.type === 'heuristic') return `heuristic_${Math.max(1, Math.min(6, Number(cfg.depth) || fallbackDepth))}`;
  if (cfg.type && cfg.type.startsWith('nn')) return cfg.type;
  return `heuristic_${fallbackDepth}`;
}

function runHeadlessGame({
  playerCount = 4,
  handLimitMode = '10-7',
  aiMode = 'nn_selfplay',
  heuristicDepth = 6,
  nn = null,
  refNN = null,
  nnEasy = null,
  nnSmall = null,
  nnMedium = null,
  nnLarge = null,
  nnHard = null,
  nnAscent = null,
  p1Config = null,
  p2Config = null,
  seatConfigs = null,
  training = false,
  learnFromHeuristic = false,
  fixedPathways = null,
  seed = null,
  maxRounds = 75,
  initialDealerIdx = 0
} = {}) {
  const actualCount = fixedPathways ? fixedPathways.length : playerCount;
  const hDepth = Math.max(1, Math.min(6, Number(heuristicDepth) || 6));

  let seatBrains;
  let trainSeat = null;
  if (Array.isArray(seatConfigs) && seatConfigs.length >= actualCount) {
    seatBrains = seatConfigs.slice(0, actualCount).map(c => configToBrainId(c, hDepth));
  } else if (p1Config || p2Config) {
    seatBrains = Array.from({ length: actualCount }, (_, i) =>
      i === 0 ? configToBrainId(p1Config, hDepth)
        : i === 1 ? configToBrainId(p2Config, hDepth)
          : `heuristic_${hDepth}`
    );
  } else if (aiMode === 'nn_selfplay') {
    seatBrains = Array.from({ length: actualCount }, (_, i) => (i === 0 ? 'nn' : (refNN ? 'nn_ref' : 'nn')));
    if (training && refNN) trainSeat = 0;
  } else if (aiMode === 'nn_vs_heuristic') {
    seatBrains = Array.from({ length: actualCount }, (_, i) => (i === 0 ? 'nn' : `heuristic_${hDepth}`));
    if (training) trainSeat = 0;
  } else if (aiMode === 'heuristic_vs_nn') {
    seatBrains = Array.from({ length: actualCount }, (_, i) => (i === 1 ? 'nn' : `heuristic_${hDepth}`));
    if (training) trainSeat = 1;
  } else {
    seatBrains = Array.from({ length: actualCount }, () => `heuristic_${hDepth}`);
  }

  const nnBank = {
    nn,
    refNN,
    nnSmall: nnSmall || nnEasy || (nn?.tier === 'small' ? nn : null),
    nnMedium: nnMedium || (nn?.tier === 'medium' ? nn : null),
    nnLarge: nnLarge || nnHard || nnAscent || (nn?.tier === 'large' ? nn : null),
    nnEasy,
    nnHard,
    nnAscent
  };

  const effSeed = seed != null ? seed : Math.floor(Math.random() * 1e9) + 1;
  const res = runUnifiedSimGame({
    playerCount: actualCount,
    seatBrains,
    nnBank,
    nn,
    pathways: fixedPathways ? [...fixedPathways] : null,
    seed: effSeed,
    handLimitMode,
    maxRounds,
    initialDealerIdx,
    training,
    learnFromHeuristic,
    trainSeat
  });

  const winnerInfo = res.winnerId != null ? res.finalSeqs?.[res.winnerId] : null;
  const learnerIdx = trainSeat != null
    ? trainSeat
    : seatBrains.findIndex(b => b.startsWith('nn') && b !== 'nn_ref');
  const challengerBeatRef = !!(training && !res.isDraw && learnerIdx >= 0 && res.winnerId === learnerIdx);

  return {
    ...res,
    winnerPathwayId: winnerInfo?.pathwayId ?? null,
    winnerBrain: res.isDraw || res.winnerId == null ? 'draw' : res.winnerBrain,
    challengerBeatRef,
    finalSeqs: (res.finalSeqs || []).map(f => ({
      ...f,
      comeback: f.id === res.winnerId && res.comebackWin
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
