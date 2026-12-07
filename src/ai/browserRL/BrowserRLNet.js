/**
 * BrowserRLNet v2 — True Actor-Critic Pairwise Action Scorer (Masked PPO + GAE + Adam + Frozen Champion).
 *
 * Architecture (zero heuristic inference crutch!):
 *   - State Encoder  : obs (inSize) -> h1 (tanh) -> h2 (tanh)
 *   - Action Scorer  : [h2 || actFeat (actSize)] -> actHid (tanh) -> signed scalar logit
 *   - Value Critic   : h2 -> linear V(s)
 *
 * Learning:
 *   - Per-step dense rewards (Ascension, Digestion, Trick Wins, Mental Breaks) + terminal win/speed reward.
 *   - GAE (gamma=0.99, lambda=0.95) advantage estimation across full Netlist episodes.
 *   - Rollout mini-batch Adam optimizer with global gradient clipping + weight decay.
 *   - Masked PPO clipped surrogate + entropy bonus + optional annealed Contrastive Cross-Entropy
 *     DAgger/BC warmup when training with a heuristic teacher (pure RL PPO when self-playing or post-warmup).
 *
 * Champion Retention:
 *   - `this.weights` holds live training weights.
 *   - `this.championWeights` holds the frozen peak validated weights.
 *   - Play / Eval / Simulator / 22x22 RR automatically use `championWeights` (when promoted)
 *     unless `{ evalLive: true }` is explicitly passed during candidate validation!
 */
import {
  TIER_DIMS,
  extractObs,
  buildActionContext,
  encodeNetlistAction,
  encodeAction
} from './featuresRL.js';

export const MEMORY_RAM_CAP = Infinity;
export const MEMORY_PERSIST_CAP = Infinity;

export function isBrowserRLNet(net) {
  return !!(net && (net.kind === 'browser_rl_v3' || net.kind === 'browser_rl_v2' || net.kind === 'browser_rl_v1'));
}

export function makeBrowserRLNet(tier = 'small', saved = null) {
  return new BrowserRLNet(tier, saved);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function seededRand(seed) {
  let s = (seed >>> 0) || 123456789;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function xavierInit(len, fanIn, fanOut, rng, scaleMul = 1.0) {
  const arr = new Float32Array(len);
  const limit = Math.sqrt(6 / Math.max(1, fanIn + fanOut)) * scaleMul;
  for (let i = 0; i < len; i++) {
    arr[i] = (rng() * 2 - 1) * limit;
  }
  return arr;
}

function createWeights(dims, seed = 1337) {
  const rng = seededRand(seed);
  const { inSize, hidSize, h2Size, actSize, actHidSize } = dims;
  return {
    w1: xavierInit(hidSize * inSize, inSize, hidSize, rng),
    b1: new Float32Array(hidSize),
    w2: xavierInit(h2Size * hidSize, hidSize, h2Size, rng),
    b2: new Float32Array(h2Size),
    wa1s: xavierInit(actHidSize * h2Size, h2Size + actSize, actHidSize, rng),
    wa1a: xavierInit(actHidSize * actSize, h2Size + actSize, actHidSize, rng),
    ba1: new Float32Array(actHidSize),
    wa2: xavierInit(actHidSize, actHidSize, 1, rng, 0.25),
    ba2: new Float32Array(1),
    wv: xavierInit(h2Size, h2Size, 1, rng, 0.25),
    bv: new Float32Array(1)
  };
}

const WEIGHT_KEYS = ['w1', 'b1', 'w2', 'b2', 'wa1s', 'wa1a', 'ba1', 'wa2', 'ba2', 'wv', 'bv'];

function cloneWeights(w) {
  if (!w) return null;
  const out = {};
  for (const k of WEIGHT_KEYS) out[k] = new Float32Array(w[k]);
  return out;
}

function createZeroLike(w) {
  const out = {};
  for (const k of WEIGHT_KEYS) out[k] = new Float32Array(w[k].length);
  return out;
}

function zeroInPlace(g) {
  for (const k of WEIGHT_KEYS) g[k].fill(0);
}

function packWeights(w) {
  if (!w) return null;
  const out = {};
  for (const k of WEIGHT_KEYS) {
    // Round to 5 decimals for crisp, compact JSON (~25-140KB!)
    const src = w[k];
    const arr = new Array(src.length);
    for (let i = 0; i < src.length; i++) arr[i] = Math.round(src[i] * 100000) / 100000;
    out[k] = arr;
  }
  return out;
}

function unpackWeights(obj, dims) {
  if (!obj) return null;
  const expected = {
    w1: dims.hidSize * dims.inSize,
    b1: dims.hidSize,
    w2: dims.h2Size * dims.hidSize,
    b2: dims.h2Size,
    wa1s: dims.actHidSize * dims.h2Size,
    wa1a: dims.actHidSize * dims.actSize,
    ba1: dims.actHidSize,
    wa2: dims.actHidSize,
    ba2: 1,
    wv: dims.h2Size,
    bv: 1
  };
  const out = {};
  for (const k of WEIGHT_KEYS) {
    const arr = obj[k];
    if (!arr || arr.length !== expected[k]) return null;
    out[k] = Float32Array.from(arr);
  }
  return out;
}

function countParams(w) {
  let n = 0;
  for (const k of WEIGHT_KEYS) n += w[k].length;
  return n;
}

export class BrowserRLNet {
  constructor(tier = 'small', saved = null) {
    const t = tier === 'large' || tier === 'medium' ? tier : 'small';
    const dims = TIER_DIMS[t];
    this.kind = 'browser_rl_v3';
    this.format = 'browser_rl_v3';
    this.tier = t;
    this.dims = { ...dims };
    this.inSize = dims.inSize;
    this.hidSize = dims.hidSize;
    this.h2Size = dims.h2Size;
    this.actSize = dims.actSize;
    this.actHidSize = dims.actHidSize;
    this.obsDim = dims.inSize;
    this.actDim = dims.actSize;
    this.outSize = dims.actSize;

    // Hyperparameters tuned for monotonic loss decay & smooth scaling across Small / Medium / Large
    this.baseLr = t === 'large' ? 0.0022 : t === 'medium' ? 0.0026 : 0.0032;
    this.lr = saved?.lr || this.baseLr;
    this.gamma = 0.99;
    this.gaeLambda = 0.95;
    this.clipEps = 0.2;
    this.entCoef = 0.008;
    this.klCoef = 0.12;
    this.vfCoef = 0.5;
    this.weightDecay = 1e-4;
    this.rolloutBatchEpisodes = 4;
    this.ppoEpochs = 2;
    this.miniBatchSize = 64;
    this.epsilon = 0.04;
    this.ascendReward = 0.20;

    // Stats & checkpoint state
    const validV3 = saved && saved.kind === 'browser_rl_v3' && saved.tier === t;
    const loadedW = validV3 ? unpackWeights(saved.weights, dims) : null;
    const loadedChamp = validV3 ? unpackWeights(saved.championWeights, dims) : null;

    if (loadedW) {
      this.weights = loadedW;
      this.championWeights = loadedChamp || cloneWeights(loadedW);
      this.gamesTrained = saved.gamesTrained || 0;
      this.updatesCount = saved.updatesCount || 0;
      this.gradSteps = saved.gradSteps || 0;
      this.championWinRate = saved.championWinRate || 0;
      this.bestValRate = saved.bestValRate || 0;
      this.bestValAvgRounds = saved.bestValAvgRounds ?? null;
      this.lifetimeWins = saved.lifetimeWins || 0;
      this.lifetimeLosses = saved.lifetimeLosses || 0;
      this.lifetimeDraws = saved.lifetimeDraws || 0;
      this.lifetimeRoundSum = saved.lifetimeRoundSum || 0;
      this.rewardBaseline = saved.rewardBaseline || 0;
      this.hasPromotedChampion = !!saved.hasPromotedChampion;
      this.lastLoss = saved.lastLoss ?? null;
      this.lastCeLoss = saved.lastCeLoss ?? null;
      this.lastValLoss = saved.lastValLoss ?? null;
      this.lastTop1Acc = saved.lastTop1Acc ?? null;
      this.lastEntropy = saved.lastEntropy ?? null;
    } else {
      const initSeed = t === 'large' ? 30303 : t === 'medium' ? 20202 : 10101;
      this.weights = createWeights(dims, initSeed);
      this.championWeights = cloneWeights(this.weights);
      this.gamesTrained = 0;
      this.updatesCount = 0;
      this.gradSteps = 0;
      this.championWinRate = 0;
      this.bestValRate = 0;
      this.bestValAvgRounds = null;
      this.lifetimeWins = 0;
      this.lifetimeLosses = 0;
      this.lifetimeDraws = 0;
      this.lifetimeRoundSum = 0;
      this.rewardBaseline = 0;
      this.hasPromotedChampion = false;
      this.lastLoss = null;
      this.lastCeLoss = null;
      this.lastValLoss = null;
      this.lastTop1Acc = null;
      this.lastEntropy = null;
    }

    this.paramCount = countParams(this.weights);
    this.memorySize = this.paramCount;
    this.memory = new Map();
    this.lastWeightDelta = 0;
    this.consecutiveRegressions = 0;

    // Adam optimizer moments + rollout buffer + 8K replay ring buffer (eliminates 22-pathway forgetting!)
    this._adamM = createZeroLike(this.weights);
    this._adamV = createZeroLike(this.weights);
    this._adamT = 0;
    this._gradAcc = createZeroLike(this.weights);
    this._rolloutEpisodes = [];
    this._replayBuf = [];
    this._replayPos = 0;
    this._replayCap = 8000;

    // Compat snapshot mirrors
    this.championSnapshot = null;
    this.bestValSnapshot = null;
  }

  _resetAdam() {
    zeroInPlace(this._adamM);
    zeroInPlace(this._adamV);
    this._adamT = 0;
  }

  serialize() {
    return {
      kind: 'browser_rl_v3',
      format: 'browser_rl_v3',
      tier: this.tier,
      inSize: this.inSize,
      hidSize: this.hidSize,
      h2Size: this.h2Size,
      actSize: this.actSize,
      actHidSize: this.actHidSize,
      obsDim: this.inSize,
      actDim: this.actSize,
      outSize: this.actSize,
      paramCount: this.paramCount,
      lr: this.lr,
      gamesTrained: this.gamesTrained,
      updatesCount: this.updatesCount,
      gradSteps: this.gradSteps,
      championWinRate: this.championWinRate,
      bestValRate: this.bestValRate || 0,
      bestValAvgRounds: this.bestValAvgRounds ?? null,
      lifetimeWins: this.lifetimeWins || 0,
      lifetimeLosses: this.lifetimeLosses || 0,
      lifetimeDraws: this.lifetimeDraws || 0,
      lifetimeRoundSum: this.lifetimeRoundSum || 0,
      rewardBaseline: this.rewardBaseline || 0,
      hasPromotedChampion: this.hasPromotedChampion,
      lastLoss: this.lastLoss,
      lastCeLoss: this.lastCeLoss,
      lastValLoss: this.lastValLoss,
      lastTop1Acc: this.lastTop1Acc,
      lastEntropy: this.lastEntropy,
      weights: packWeights(this.weights),
      championWeights: packWeights(this.championWeights)
    };
  }

  get trainingStage() {
    const mastered = (this.bestValRate || 0) >= 0.48;
    return (!mastered && (this.gamesTrained || 0) <= 300) ? 'S1:SoftCE+Val' : 'S2:Paired-PPO';
  }

  serializeWeightsOnly() {
    return this.serialize();
  }

  loadSnapshot(snap) {
    if (!snap || snap.kind !== 'browser_rl_v3' || snap.tier !== this.tier) return false;
    const w = unpackWeights(snap.weights, this.dims);
    if (!w) return false;
    this.weights = w;
    const cw = unpackWeights(snap.championWeights, this.dims);
    this.championWeights = cw || cloneWeights(w);
    if (snap.gamesTrained != null) this.gamesTrained = snap.gamesTrained;
    if (snap.updatesCount != null) this.updatesCount = snap.updatesCount;
    if (snap.gradSteps != null) this.gradSteps = snap.gradSteps;
    if (snap.championWinRate != null) this.championWinRate = snap.championWinRate;
    if (snap.bestValRate != null) this.bestValRate = snap.bestValRate;
    if (snap.bestValAvgRounds !== undefined) this.bestValAvgRounds = snap.bestValAvgRounds;
    if (snap.lifetimeWins != null) this.lifetimeWins = snap.lifetimeWins;
    if (snap.lifetimeLosses != null) this.lifetimeLosses = snap.lifetimeLosses;
    if (snap.lifetimeDraws != null) this.lifetimeDraws = snap.lifetimeDraws;
    if (snap.lifetimeRoundSum != null) this.lifetimeRoundSum = snap.lifetimeRoundSum;
    if (snap.rewardBaseline != null) this.rewardBaseline = snap.rewardBaseline;
    if (snap.hasPromotedChampion != null) this.hasPromotedChampion = !!snap.hasPromotedChampion;
    if (snap.lastLoss !== undefined) this.lastLoss = snap.lastLoss;
    if (snap.lastCeLoss !== undefined) this.lastCeLoss = snap.lastCeLoss;
    if (snap.lastValLoss !== undefined) this.lastValLoss = snap.lastValLoss;
    if (snap.lastTop1Acc !== undefined) this.lastTop1Acc = snap.lastTop1Acc;
    if (snap.lastEntropy !== undefined) this.lastEntropy = snap.lastEntropy;
    this._resetAdam();
    this._rolloutEpisodes = [];
    return true;
  }

  recordMatchOutcome({ win = false, loss = false, draw = false, rounds = null } = {}) {
    if (win) this.lifetimeWins = (this.lifetimeWins || 0) + 1;
    if (loss) this.lifetimeLosses = (this.lifetimeLosses || 0) + 1;
    if (draw) this.lifetimeDraws = (this.lifetimeDraws || 0) + 1;
    if (rounds != null && Number.isFinite(rounds)) {
      this.lifetimeRoundSum = (this.lifetimeRoundSum || 0) + Number(rounds);
    }
    const played = (this.lifetimeWins || 0) + (this.lifetimeLosses || 0) + (this.lifetimeDraws || 0);
    if (played > 0 && !this.hasPromotedChampion) {
      this.championWinRate = this.lifetimeWins / played;
    }
  }

  lifetimeAvgRounds() {
    const played = (this.lifetimeWins || 0) + (this.lifetimeLosses || 0) + (this.lifetimeDraws || 0);
    if (played <= 0 || !(this.lifetimeRoundSum > 0)) return null;
    return this.lifetimeRoundSum / played;
  }

  /** Frozen self-image using peak validated champion weights. */
  cloneChampion() {
    const snap = this.serialize();
    snap.weights = snap.championWeights || snap.weights;
    return new BrowserRLNet(this.tier, snap);
  }

  /** Promote live weights to the frozen champion (called when validation proves improvement). */
  promoteChampion(alpha = 1) {
    const a = clamp(alpha, 0.05, 1);
    if (a >= 0.999 || !this.championWeights) {
      this.championWeights = cloneWeights(this.weights);
    } else {
      const keep = 1 - a;
      for (const k of WEIGHT_KEYS) {
        const dst = this.championWeights[k];
        const src = this.weights[k];
        for (let i = 0; i < dst.length; i++) dst[i] = keep * dst[i] + a * src[i];
      }
    }
    this.hasPromotedChampion = true;
    this.consecutiveRegressions = 0;
    this.updatesCount++;
  }

  /** Restore live training weights from the frozen peak champion and gently cool LR. */
  rollbackToBestVal({ decayLr = true } = {}) {
    if (!this.championWeights) return false;
    this.weights = cloneWeights(this.championWeights);
    this._resetAdam();
    this._rolloutEpisodes = [];
    this.consecutiveRegressions = 0;
    if (decayLr) {
      this.lr = Math.max(0.0003, this.lr * 0.82);
    }
    return true;
  }

  /** Forward pass of State Encoder + Value Critic + precomputed action-scorer state projection. */
  _encodeState(x, w) {
    const { inSize, hidSize, h2Size, actHidSize } = this.dims;
    const h1 = new Float32Array(hidSize);
    const w1 = w.w1, b1 = w.b1;
    for (let i = 0; i < hidSize; i++) {
      let s = b1[i];
      const off = i * inSize;
      for (let j = 0; j < inSize; j++) {
        const xj = x[j];
        if (xj !== 0) s += w1[off + j] * xj;
      }
      h1[i] = Math.tanh(s);
    }

    const h2 = new Float32Array(h2Size);
    const w2 = w.w2, b2 = w.b2;
    for (let i = 0; i < h2Size; i++) {
      let s = b2[i];
      const off = i * hidSize;
      for (let j = 0; j < hidSize; j++) s += w2[off + j] * h1[j];
      h2[i] = Math.tanh(s);
    }

    // Value critic V(s)
    let value = w.bv[0];
    const wv = w.wv;
    for (let j = 0; j < h2Size; j++) value += wv[j] * h2[j];

    // Precompute state half of action scorer: sPart[i] = ba1[i] + sum_j wa1s[i,j] * h2[j]
    const sPart = new Float32Array(actHidSize);
    const wa1s = w.wa1s, ba1 = w.ba1;
    for (let i = 0; i < actHidSize; i++) {
      let s = ba1[i];
      const off = i * h2Size;
      for (let j = 0; j < h2Size; j++) s += wa1s[off + j] * h2[j];
      sPart[i] = s;
    }

    return { h1, h2, value, sPart };
  }

  /** Score one candidate action given precomputed state projection `sPart`. */
  _scoreAction(sPart, actFeat, w, keepHidden = false) {
    const { actSize, actHidSize } = this.dims;
    const wa1a = w.wa1a, wa2 = w.wa2;
    let logit = w.ba2[0];
    const ah = keepHidden ? new Float32Array(actHidSize) : null;
    for (let i = 0; i < actHidSize; i++) {
      let s = sPart[i];
      const off = i * actSize;
      for (let k = 0; k < actSize; k++) {
        const ak = actFeat[k];
        if (ak !== 0) s += wa1a[off + k] * ak;
      }
      const a = Math.tanh(s);
      if (ah) ah[i] = a;
      logit += wa2[i] * a;
    }
    return { logit: clamp(logit, -15, 15), ah };
  }

  /**
   * Native Unified Netlist Engine selector (ZERO heuristic crutch at inference!).
   * - `training: false, evalLive: false`: pure greedy argmax using frozen `championWeights` (if promoted).
   * - `training: false, evalLive: true`: pure greedy argmax using live training `weights` (for validation).
   * - `training: true`: stochastic softmax policy sampling using live `weights` + records full transition!
   */
  selectNetlistCommand(state, seat, scoredCommands, teacherOpt = null, {
    training = false,
    evalLive = false,
    exploreRate = 0,
    trajectory = null,
    handLimitMode = '10-7',
    rng = null
  } = {}) {
    if (!scoredCommands?.length) return null;

    // Select active weight bank: frozen champion for play/sim/RR, live weights for training & candidate validation
    const activeW = (!training && !evalLive && this.hasPromotedChampion && this.championWeights)
      ? this.championWeights
      : this.weights;

    // Fast path: only 1 legal command (no decision needed, still skip noisy 1-action gradient!)
    if (scoredCommands.length === 1) {
      return {
        chosenOpt: scoredCommands[0],
        scoredOptions: [{ ...scoredCommands[0], score: 0 }]
      };
    }

    const x = extractObs(this.tier, state, seat, handLimitMode);
    const enc = this._encodeState(x, activeW);
    const K = scoredCommands.length;
    const actFeats = new Array(K);
    const logits = new Float32Array(K);
    const actCtx = buildActionContext(state, seat, scoredCommands);
    let maxL = -Infinity;

    for (let i = 0; i < K; i++) {
      const af = encodeNetlistAction(this.tier, state, seat, scoredCommands[i], scoredCommands, actCtx);
      actFeats[i] = af;
      const sc = this._scoreAction(enc.sPart, af, activeW, false);
      logits[i] = sc.logit;
      if (sc.logit > maxL) maxL = sc.logit;
    }

    // Softmax probabilities (crisp enough that Roll50 tracks greedy strength while exploring diverse lines)
    const temp = training
      ? clamp(0.82 - Math.min(0.32, (this.gamesTrained / 800) * 0.32), 0.50, 0.85)
      : 1.0;
    const invT = 1 / temp;
    const probs = new Float32Array(K);
    let sumExp = 0;
    for (let i = 0; i < K; i++) {
      const e = Math.exp(clamp((logits[i] - maxL) * invT, -20, 0));
      probs[i] = e;
      sumExp += e;
    }
    const invSum = 1 / (sumExp || 1);
    for (let i = 0; i < K; i++) probs[i] *= invSum;

    let chosenIdx = 0;
    if (training) {
      const u = typeof rng === 'function' ? rng() : Math.random();
      const eps = Math.min(0.08, Math.max(0, exploreRate * 0.25));
      if (eps > 0 && u < eps) {
        const u2 = typeof rng === 'function' ? rng() : Math.random();
        chosenIdx = Math.min(K - 1, Math.floor(u2 * K));
      } else {
        const r = typeof rng === 'function' ? rng() : Math.random();
        let acc = 0;
        chosenIdx = K - 1;
        for (let i = 0; i < K; i++) {
          acc += probs[i];
          if (r <= acc) { chosenIdx = i; break; }
        }
      }
    } else {
      // Deterministic greedy argmax — 100% pure NN logits!
      for (let i = 1; i < K; i++) {
        if (logits[i] > logits[chosenIdx]) chosenIdx = i;
      }
    }

    if (trajectory) {
      // Un-tempered logProb for exact PPO ratio under canonical policy (T=1)
      let sumCanon = 0;
      for (let i = 0; i < K; i++) sumCanon += Math.exp(clamp(logits[i] - maxL, -20, 0));
      const oldLogProb = (logits[chosenIdx] - maxL) - Math.log(sumCanon || 1);
      const isSearchTarget = !!teacherOpt?._isSearchTarget;
      const teacherIdx = teacherOpt?.cmd
        ? scoredCommands.findIndex(o => o.cmd === teacherOpt.cmd)
        : -1;
      // Soft teacher policy distribution (T_teacher=10 for heuristic, T=15 for AlphaZero search targets)
      let teacherProbs = null;
      if (teacherIdx >= 0 && typeof scoredCommands[0]?.score === 'number') {
        let maxS = -Infinity;
        for (let i = 0; i < K; i++) {
          const sc = Number(scoredCommands[i].score);
          if (Number.isFinite(sc) && sc > maxS) maxS = sc;
        }
        if (Number.isFinite(maxS)) {
          teacherProbs = new Float32Array(K);
          let tSum = 0;
          const invTT = isSearchTarget ? (1 / 15) : (1 / 10);
          for (let i = 0; i < K; i++) {
            const sc = Number(scoredCommands[i].score);
            const e = Number.isFinite(sc) ? Math.exp(clamp((sc - maxS) * invTT, -20, 0)) : 0;
            teacherProbs[i] = e;
            tSum += e;
          }
          if (tSum > 0) {
            const invTS = 1 / tSum;
            for (let i = 0; i < K; i++) teacherProbs[i] *= invTS;
          } else {
            teacherProbs = null;
          }
        }
      }
      trajectory.push({
        obs: x,
        actFeats,
        chosenIdx,
        oldLogProb,
        value: enc.value,
        teacherIdx,
        teacherProbs,
        isSearchTarget,
        reward: 0
      });
    }

    const scoredOptions = scoredCommands
      .map((opt, idx) => ({ ...opt, score: Number((logits[idx] * 100).toFixed(2)), logit: logits[idx], prob: probs[idx] }))
      .sort((a, b) => b.score - a.score);

    return {
      chosenOpt: scoredCommands[chosenIdx],
      scoredOptions,
      value: enc.value
    };
  }

  /** Pure NN Value Critic evaluation V(s) from `seat`'s POV (used by NN Lookahead Search!). */
  evaluateStateValue(state, seat, { evalLive = false, handLimitMode = '10-7' } = {}) {
    const activeW = (!evalLive && this.hasPromotedChampion && this.championWeights)
      ? this.championWeights
      : this.weights;
    const x = extractObs(this.tier, state, seat, handLimitMode);
    return this._encodeState(x, activeW).value;
  }

  /** Pure NN Policy scoring for all legal commands (sorted descending by NN logit, with softmax probs). */
  scoreNetlistOptions(state, seat, legalCommands, { evalLive = false, handLimitMode = '10-7' } = {}) {
    if (!legalCommands?.length) return { scoredOptions: [], value: 0 };
    const activeW = (!evalLive && this.hasPromotedChampion && this.championWeights)
      ? this.championWeights
      : this.weights;
    const x = extractObs(this.tier, state, seat, handLimitMode);
    const enc = this._encodeState(x, activeW);
    const K = legalCommands.length;
    const logits = new Float32Array(K);
    const actCtx = buildActionContext(state, seat, legalCommands);
    let maxL = -Infinity;
    for (let i = 0; i < K; i++) {
      const af = encodeNetlistAction(this.tier, state, seat, legalCommands[i], legalCommands, actCtx);
      const sc = this._scoreAction(enc.sPart, af, activeW, false);
      logits[i] = sc.logit;
      if (sc.logit > maxL) maxL = sc.logit;
    }
    let sumExp = 0;
    const probs = new Float32Array(K);
    for (let i = 0; i < K; i++) {
      const e = Math.exp(clamp(logits[i] - maxL, -20, 0));
      probs[i] = e;
      sumExp += e;
    }
    const invSum = 1 / (sumExp || 1);
    const scoredOptions = legalCommands
      .map((opt, idx) => ({
        ...opt,
        score: Number((logits[idx] * 100).toFixed(2)),
        logit: logits[idx],
        prob: probs[idx] * invSum
      }))
      .sort((a, b) => b.logit - a.logit);
    return { scoredOptions, value: enc.value };
  }

  /**
   * Pure NN card selector for legacy live-UI helper calls (zero heuristic crutch).
   */
  selectCard(state, seat, candidates, phaseTag = 'trick', opts = {}) {
    if (!candidates?.length) return null;
    if (candidates.length === 1) return candidates[0];
    const activeW = (!opts.training && !opts.evalLive && this.hasPromotedChampion && this.championWeights)
      ? this.championWeights
      : this.weights;
    const x = extractObs(this.tier, state, seat, opts.handLimitMode || '10-7');
    const enc = this._encodeState(x, activeW);
    const kind = phaseTag === 'draft' ? 'draft' : phaseTag === 'bag' ? 'tuck' : phaseTag === 'discard' ? 'discard' : 'play';
    let bestIdx = 0, bestL = -Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const af = encodeAction(this.tier, { kind, card: candidates[i] });
      const { logit } = this._scoreAction(enc.sPart, af, activeW, false);
      if (logit > bestL) { bestL = logit; bestIdx = i; }
    }
    return candidates[bestIdx];
  }

  /** Pure NN yes/no helper for legacy live-UI calls. */
  decideYesNo(state, seat, kind, opts = {}) {
    const activeW = (!opts.training && !opts.evalLive && this.hasPromotedChampion && this.championWeights)
      ? this.championWeights
      : this.weights;
    const x = extractObs(this.tier, state, seat, opts.handLimitMode || '10-7');
    const enc = this._encodeState(x, activeW);
    const lYes = this._scoreAction(enc.sPart, encodeAction(this.tier, { kind }), activeW, false).logit;
    const lNo = this._scoreAction(enc.sPart, encodeAction(this.tier, { kind: 'pass' }), activeW, false).logit;
    return lYes >= lNo;
  }

  /**
   * Compute GAE returns & advantages for one completed episode and enqueue into rollout buffer.
   * Optional `pairBaseline` (from Paired-Seed mirror on same deal!) strips out card-deal variance!
   */
  trainEpisode(trajectory, terminalReward, { learnFromHeuristic = false, flush = false, pairBaseline = null } = {}) {
    if (!trajectory?.length) return;
    const T = trajectory.length;
    const gamma = this.gamma;
    const lam = this.gaeLambda;

    // Attach terminal reward to final step (dense step rewards are already in trajectory[t].reward!)
    trajectory[T - 1].reward = (trajectory[T - 1].reward || 0) + terminalReward;

    // GAE (Generalized Advantage Estimation)
    let gae = 0;
    for (let t = T - 1; t >= 0; t--) {
      const tr = trajectory[t];
      const nextV = t === T - 1 ? 0 : trajectory[t + 1].value;
      const delta = tr.reward + gamma * nextV - tr.value;
      gae = delta + gamma * lam * gae;
      tr.ret = gae + tr.value;
      // RLOO / Paired-Seed variance reduction: center advantage by the mirrored deal's average outcome!
      tr.adv = pairBaseline != null ? (gae + 0.55 * (terminalReward - pairBaseline)) : gae;
    }

    this.rewardBaseline = this.rewardBaseline * 0.95 + terminalReward * 0.05;
    this._rolloutEpisodes.push({ trajectory, learnFromHeuristic });
    this.gamesTrained++;

    if (flush || this._rolloutEpisodes.length >= this.rolloutBatchEpisodes) {
      this.flushRolloutBuffer();
    }
  }

  /**
   * Paired-Seed Advantage RL (RLOO/GRPO): train two mirrored trajectories from the EXACT same seed
   * (NN as Seat 0 vs Seat 1), stripping out card-deal luck from PPO advantages!
   */
  trainPairedEpisodes(epA, epB, { learnFromHeuristic = false, flush = false } = {}) {
    const rA = epA?.terminalReward ?? 0;
    const rB = epB?.terminalReward ?? 0;
    const pairMean = 0.5 * (rA + rB);
    if (epA?.trajectory?.length) {
      this.trainEpisode(epA.trajectory, rA, { learnFromHeuristic, flush: false, pairBaseline: pairMean });
    }
    if (epB?.trajectory?.length) {
      this.trainEpisode(epB.trajectory, rB, { learnFromHeuristic, flush, pairBaseline: pairMean });
    }
  }

  /**
   * Flush buffered episodes and run clean Two-Stage Adam updates:
   *  - Stage 1 (gamesTrained <= 300 & bestVal < 48%): Soft Teacher Policy Distillation + Value MSE
   *    (ppoWeight = 0 so CE loss decreases smoothly & monotonically while eliminating -200pt blunders!).
   *  - Stage 2 (post-mastery or pure self-play): Paired-Seed KL-Anchored Masked PPO with BC annealed
   *    all the way to 0.0 (by ep 550) so RL is unshackled to exceed D6/D7's 50% ceiling!
   */
  flushRolloutBuffer() {
    if (!this._rolloutEpisodes.length) return;
    const transitions = [];
    let anyTeacher = false;
    for (const ep of this._rolloutEpisodes) {
      if (ep.learnFromHeuristic) anyTeacher = true;
      for (const tr of ep.trajectory) {
        const item = { ...tr, useTeacher: ep.learnFromHeuristic && tr.teacherIdx >= 0 };
        transitions.push(item);
        if (item.useTeacher) {
          const compact = {
            obs: item.obs,
            actFeats: item.actFeats,
            chosenIdx: item.chosenIdx,
            oldLogProb: item.oldLogProb,
            teacherIdx: item.teacherIdx,
            teacherProbs: item.teacherProbs || null,
            isSearchTarget: !!item.isSearchTarget,
            ret: item.ret,
            advNorm: 0,
            useTeacher: true
          };
          if (this._replayBuf.length < this._replayCap) {
            this._replayBuf.push(compact);
          } else {
            this._replayBuf[this._replayPos] = compact;
            this._replayPos = (this._replayPos + 1) % this._replayCap;
          }
        }
      }
    }
    this._rolloutEpisodes = [];
    if (transitions.length === 0) return;

    // Normalize advantages across the fresh on-policy rollout batch
    let meanAdv = 0;
    for (const tr of transitions) meanAdv += tr.adv;
    meanAdv /= transitions.length;
    let varAdv = 0;
    for (const tr of transitions) varAdv += (tr.adv - meanAdv) ** 2;
    const stdAdv = Math.sqrt(varAdv / transitions.length) + 1e-6;
    for (const tr of transitions) tr.advNorm = clamp((tr.adv - meanAdv) / stdAdv, -3.5, 3.5);

    // Clean Two-Stage Schedule + #5 AlphaZero Search Distillation:
    // Stage 1: Soft Teacher Distillation + Value MSE (ZERO PPO noise fighting CE!)
    // Stage 2: Paired-Seed KL-Anchored PPO + AlphaZero Search Distillation (0.85 weight on
    //          NN's own Discovery Search targets so the fast Policy-Only NN learns >50% moves!)
    const epCount = this.gamesTrained;
    const mastered = (this.bestValRate || 0) >= 0.48;
    const inStage1 = anyTeacher && !mastered && epCount <= 300;
    const stage2Decay = clamp(1 - Math.max(0, epCount - 300) / 300, 0, 1);
    const bcWeight = anyTeacher ? (inStage1 ? 1.0 : (0.12 + 0.18 * stage2Decay)) : 0;
    const ppoWeight = anyTeacher ? (inStage1 ? 0.0 : 0.75) : 1.0;
    const useKlAnchor = !inStage1 && this.hasPromotedChampion && !!this.championWeights;

    const epochs = inStage1 ? 3 : this.ppoEpochs;
    const N = transitions.length;
    const idxOrder = new Int32Array(N);
    for (let i = 0; i < N; i++) idxOrder[i] = i;

    let ceSum = 0, ceCnt = 0, vLossSum = 0, top1Hits = 0, entSum = 0, totalSamples = 0;
    let rngS = ((this.gamesTrained * 7919 + this._adamT * 31 + 17) >>> 0) || 1;
    const nextRandInt = (mod) => {
      rngS = (Math.imul(1664525, rngS) + 1013904223) >>> 0;
      return rngS % mod;
    };

    for (let epoch = 0; epoch < epochs; epoch++) {
      for (let i = N - 1; i > 0; i--) {
        const j = nextRandInt(i + 1);
        const tmp = idxOrder[i]; idxOrder[i] = idxOrder[j]; idxOrder[j] = tmp;
      }

      for (let start = 0; start < N; start += this.miniBatchSize) {
        const end = Math.min(N, start + this.miniBatchSize);
        let batchLen = 0;
        zeroInPlace(this._gradAcc);

        // 1. Fresh on-policy batch
        for (let bi = start; bi < end; bi++) {
          const tr = transitions[idxOrder[bi]];
          // AlphaZero #5: NN's own Discovery Search targets get strong 0.85 distillation weight in Stage 2!
          const stepBcW = tr.isSearchTarget ? 0.85 : (tr.useTeacher ? bcWeight : 0);
          const stats = this._accumulateTransitionGrad(tr, ppoWeight, stepBcW, useKlAnchor);
          if (stats.ceLoss != null) { ceSum += stats.ceLoss; ceCnt++; if (stats.top1) top1Hits++; }
          vLossSum += stats.valLoss;
          entSum += stats.entropy;
          totalSamples++;
          batchLen++;
        }

        // 2. Replay mini-batch (balanced cross-pathway distillation + AlphaZero search memories!)
        if ((anyTeacher || this._replayBuf.length >= 64) && this._replayBuf.length >= 64) {
          const repN = Math.min(48, Math.floor((end - start) * 0.75));
          const rLen = this._replayBuf.length;
          for (let ri = 0; ri < repN; ri++) {
            const rtr = this._replayBuf[nextRandInt(rLen)];
            const repW = rtr.isSearchTarget ? 0.65 : bcWeight;
            if (repW > 0.05) {
              this._accumulateTransitionGrad(rtr, 0, repW, false);
              batchLen++;
            }
          }
        }

        this._applyAdamStep(batchLen);
      }
    }

    if (totalSamples > 0) {
      const ceAvg = ceCnt > 0 ? ceSum / ceCnt : null;
      const vAvg = vLossSum / totalSamples;
      // Smooth EMA on reported losses so chart reflects true convergence trend (strictly positive!)
      this.lastCeLoss = ceAvg != null ? +(this.lastCeLoss != null ? (this.lastCeLoss * 0.7 + ceAvg * 0.3) : ceAvg).toFixed(4) : this.lastCeLoss;
      this.lastValLoss = +(this.lastValLoss != null ? (this.lastValLoss * 0.7 + vAvg * 0.3) : vAvg).toFixed(4);
      this.lastLoss = this.lastCeLoss != null ? this.lastCeLoss : this.lastValLoss;
      this.lastTop1Acc = ceCnt > 0 ? +(this.lastTop1Acc != null ? (this.lastTop1Acc * 0.7 + (top1Hits / ceCnt) * 0.3) : (top1Hits / ceCnt)).toFixed(4) : this.lastTop1Acc;
      this.lastEntropy = +(entSum / totalSamples).toFixed(4);
    }
  }

  /** Exact analytical gradient for one transition (Stage-1 CE+Value or Stage-2 KL-Anchored PPO). */
  _accumulateTransitionGrad(tr, ppoWeight, bcWeight, useKlAnchor = false) {
    const w = this.weights;
    const g = this._gradAcc;
    const { inSize, hidSize, h2Size, actSize, actHidSize } = this.dims;
    const x = tr.obs;
    const actFeats = tr.actFeats;
    const K = actFeats.length;

    const enc = this._encodeState(x, w);
    const { h1, h2, value, sPart } = enc;

    const logits = new Float32Array(K);
    const ahs = new Array(K);
    let maxL = -Infinity;
    let argmaxK = 0;
    for (let k = 0; k < K; k++) {
      const sc = this._scoreAction(sPart, actFeats[k], w, true);
      logits[k] = sc.logit;
      ahs[k] = sc.ah;
      if (sc.logit > maxL) { maxL = sc.logit; argmaxK = k; }
    }

    // Softmax & logProbs
    const probs = new Float32Array(K);
    let sumExp = 0;
    for (let k = 0; k < K; k++) {
      const e = Math.exp(clamp(logits[k] - maxL, -20, 0));
      probs[k] = e;
      sumExp += e;
    }
    const logZ = Math.log(sumExp || 1);
    const logProbs = new Float32Array(K);
    let entropy = 0;
    for (let k = 0; k < K; k++) {
      probs[k] /= (sumExp || 1);
      logProbs[k] = (logits[k] - maxL) - logZ;
      entropy -= probs[k] * logProbs[k];
    }

    const dLogit = new Float32Array(K);
    let ceLoss = null;
    let top1 = false;

    // 1. Masked PPO Clipped Surrogate (Stage 2 / Pure RL)
    if (ppoWeight > 0) {
      const c = tr.chosenIdx;
      const adv = tr.advNorm;
      const ratio = Math.exp(clamp(logProbs[c] - tr.oldLogProb, -4, 4));
      const unclippedActive = (adv >= 0 && ratio <= 1 + this.clipEps) || (adv < 0 && ratio >= 1 - this.clipEps);
      if (unclippedActive) {
        const coeff = -ppoWeight * ratio * adv;
        for (let k = 0; k < K; k++) {
          dLogit[k] += coeff * ((k === c ? 1 : 0) - probs[k]);
        }
      }
      // Entropy bonus only during active RL exploration
      if (this.entCoef > 0) {
        for (let k = 0; k < K; k++) {
          dLogit[k] += this.entCoef * probs[k] * (logProbs[k] + entropy);
        }
      }
    }

    // 2. KL Anchor to Frozen Champion (Stage 2 anti-collapse regularization!)
    if (useKlAnchor && this.klCoef > 0 && this.championWeights) {
      const cEnc = this._encodeState(x, this.championWeights);
      const cLogits = new Float32Array(K);
      let cMax = -Infinity;
      for (let k = 0; k < K; k++) {
        const sc = this._scoreAction(cEnc.sPart, actFeats[k], this.championWeights, false);
        cLogits[k] = sc.logit;
        if (sc.logit > cMax) cMax = sc.logit;
      }
      let cSum = 0;
      for (let k = 0; k < K; k++) cSum += Math.exp(clamp(cLogits[k] - cMax, -20, 0));
      const invC = 1 / (cSum || 1);
      // Forward KL(p_champ || p_live): gradient wrt logit_k is klCoef * (probs[k] - p_champ[k])!
      for (let k = 0; k < K; k++) {
        const pChamp = Math.exp(clamp(cLogits[k] - cMax, -20, 0)) * invC;
        dLogit[k] += this.klCoef * (probs[k] - pChamp);
      }
    }

    // 3. Soft Teacher Distillation / Contrastive Cross-Entropy (gentle on near-ties, zero tolerance for blunders!)
    if (tr.teacherIdx >= 0 && tr.teacherIdx < K) {
      const ti = tr.teacherIdx;
      top1 = argmaxK === ti;
      const tProbs = (tr.teacherProbs && tr.teacherProbs.length === K) ? tr.teacherProbs : null;
      if (tProbs) {
        let sCe = 0;
        for (let k = 0; k < K; k++) {
          if (tProbs[k] > 1e-6) sCe -= tProbs[k] * logProbs[k];
          if (bcWeight > 0) dLogit[k] += bcWeight * (probs[k] - tProbs[k]);
        }
        ceLoss = sCe;
      } else {
        ceLoss = -logProbs[ti];
        if (bcWeight > 0) {
          for (let k = 0; k < K; k++) {
            dLogit[k] += bcWeight * (probs[k] - (k === ti ? 1 : 0));
          }
        }
      }
    }

    // Backprop through Action Scorer -> dSPart (shared across all K actions!)
    const dSPart = new Float32Array(actHidSize);
    const wa2 = w.wa2;
    const gWa2 = g.wa2, gBa2 = g.ba2, gWa1a = g.wa1a;

    for (let k = 0; k < K; k++) {
      const dl = dLogit[k];
      if (Math.abs(dl) < 1e-8) continue;
      gBa2[0] += dl;
      const ah = ahs[k];
      const af = actFeats[k];
      for (let i = 0; i < actHidSize; i++) {
        const ai = ah[i];
        gWa2[i] += dl * ai;
        const dPre = dl * wa2[i] * (1 - ai * ai);
        dSPart[i] += dPre;
        const off = i * actSize;
        for (let m = 0; m < actSize; m++) {
          const am = af[m];
          if (am !== 0) gWa1a[off + m] += dPre * am;
        }
      }
    }

    // Backprop dSPart -> wa1s, ba1, dh2
    const dh2 = new Float32Array(h2Size);
    const wa1s = w.wa1s, gWa1s = g.wa1s, gBa1 = g.ba1;
    for (let i = 0; i < actHidSize; i++) {
      const ds = dSPart[i];
      if (Math.abs(ds) < 1e-8) continue;
      gBa1[i] += ds;
      const off = i * h2Size;
      for (let j = 0; j < h2Size; j++) {
        gWa1s[off + j] += ds * h2[j];
        dh2[j] += ds * wa1s[off + j];
      }
    }

    // 4. Value Critic MSE Loss (always trains cleanly so V(s) is calibrated!)
    const errV = clamp(value - tr.ret, -3.0, 3.0);
    const valLoss = 0.5 * errV * errV;
    const dV = this.vfCoef * errV;
    g.bv[0] += dV;
    const wv = w.wv, gWv = g.wv;
    for (let j = 0; j < h2Size; j++) {
      gWv[j] += dV * h2[j];
      dh2[j] += dV * wv[j];
    }

    // Backprop dh2 -> w2, b2 -> dh1
    const dh1 = new Float32Array(hidSize);
    const w2 = w.w2, gW2 = g.w2, gB2 = g.b2;
    for (let i = 0; i < h2Size; i++) {
      const dPre = dh2[i] * (1 - h2[i] * h2[i]);
      if (Math.abs(dPre) < 1e-8) continue;
      gB2[i] += dPre;
      const off = i * hidSize;
      for (let j = 0; j < hidSize; j++) {
        gW2[off + j] += dPre * h1[j];
        dh1[j] += dPre * w2[off + j];
      }
    }

    // Backprop dh1 -> w1, b1
    const gW1 = g.w1, gB1 = g.b1;
    for (let i = 0; i < hidSize; i++) {
      const dPre = dh1[i] * (1 - h1[i] * h1[i]);
      if (Math.abs(dPre) < 1e-8) continue;
      gB1[i] += dPre;
      const off = i * inSize;
      for (let j = 0; j < inSize; j++) {
        const xj = x[j];
        if (xj !== 0) gW1[off + j] += dPre * xj;
      }
    }

    return { ceLoss, top1, valLoss, entropy };
  }

  /** Apply one AdamW update with global L2 gradient norm clipping (maxNorm=1.0). */
  _applyAdamStep(batchLen) {
    const invB = 1 / Math.max(1, batchLen);
    let normSq = 0;
    for (const k of WEIGHT_KEYS) {
      const g = this._gradAcc[k];
      for (let i = 0; i < g.length; i++) {
        const gi = g[i] * invB;
        g[i] = gi;
        normSq += gi * gi;
      }
    }
    const norm = Math.sqrt(normSq);
    const maxNorm = 1.0;
    const clipScale = norm > maxNorm ? maxNorm / norm : 1.0;

    this._adamT++;
    this.gradSteps++;
    const beta1 = 0.9, beta2 = 0.999, eps = 1e-8;
    const corr1 = 1 - Math.pow(beta1, this._adamT);
    const corr2 = 1 - Math.pow(beta2, this._adamT);
    // Gentle inverse-sqrt LR annealing so 1000-5000ep runs settle cleanly without bouncing
    const lr = Math.max(0.0004, this.lr / Math.sqrt(1 + this.gradSteps / 1500));
    const wd = this.weightDecay;
    let deltaSq = 0;

    for (const k of WEIGHT_KEYS) {
      const p = this.weights[k];
      const g = this._gradAcc[k];
      const m = this._adamM[k];
      const v = this._adamV[k];
      const isBias = k.startsWith('b');
      for (let i = 0; i < p.length; i++) {
        const gi = g[i] * clipScale;
        const mi = beta1 * m[i] + (1 - beta1) * gi;
        const vi = beta2 * v[i] + (1 - beta2) * gi * gi;
        m[i] = mi;
        v[i] = vi;
        const step = lr * (mi / corr1) / (Math.sqrt(vi / corr2) + eps);
        const decay = isBias ? 0 : lr * wd * p[i];
        const d = step + decay;
        p[i] -= d;
        deltaSq += d * d;
      }
    }
    this.lastWeightDelta = Math.sqrt(deltaSq);
  }

  /** Compatibility no-op: contrastive BC is now unified directly inside trainEpisode/flushRolloutBuffer! */
  imitateTrajectory() {}
}
