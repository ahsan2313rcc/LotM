import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Sparkles, Shield, Swords, Flame, Coins, Wine, Eye, Skull, Crown,
  BookOpen, Volume2, VolumeX, RotateCcw, Layers, Zap, CheckCircle2,
  AlertTriangle, ChevronRight, X, Lock, Trophy, Users, Play, ScrollText,
  HelpCircle, Shuffle, Check, History, Pause, SkipBack, SkipForward, ChevronLeft, Trash2
} from 'lucide-react';

import { sfx } from './audio/sfx.js';
import {
  SUITS, SUIT_META, getCardSuit, RANK_LABELS, ROMAN,
  TARGETED_ABILITY_TAGS, COPY_ABILITY_TAGS, TARGETED_CHAOS_TAGS, PATHWAYS
} from './data/constants.js';
import {
  mulberry32, shuffle, buildMinorDeck, buildMajorCard, cardCode, suitCode,
  cardShortName, isNumberCard, isFaceCard
} from './utils/cards.js';
import {
  pCode, pzCode, instantCastCode, abilityCastCode, digestionCode, boardState,
  mergeActionCode, fogPrivateOps, fogNetlistAction, fogNetlistText,
  formatSpentBagCodes, parseCardCode, splitTopLevelActions, parseNetlistToFrames,
  SAMPLE_REPLAY_NETLIST
} from './utils/netlist.js';
import {
  checkAscensionMath, findValidAscensionSubset, evaluateTrickWinner, getUndigestedCost, getHandLimit
} from './utils/rules.js';
import {
  extractBoardFeatures, extractCardIdFeatures, getCardUniqueId, buildCardKeySigns
} from './ai/features.js';
import {
  pickDiscardCardIdx, discardSmart, applyHeadlessAbility, applyHeadlessChaos
} from './ai/headless.js';
import {
  executeChaosEvent as unifiedChaosEvent,
  executeSequenceAbility as unifiedSequenceAbility,
  resolveSuitAction as unifiedSuitAction,
  face_king as unifiedFaceKing,
  step as unifiedEngineStep,
  getLegalCommands as unifiedLegalCommands,
  stateToNetlist,
  netlistToState,
  parseAnyNetlistToReplayFrames,
  chooseNetlistAICommand,
  runUnifiedSimGame
} from './engine/index.js';
import { evaluatePlayerActing, evaluateEndOfRoundActing } from './engine/acting.js';
import { applyBagAttack as unifiedApplyBagAttack } from './engine/suits.js';
import { makePolicyNet, isPolicyNet } from './ai/PolicyNet.js';
import { policyPick } from './ai/ppoBridge.js';
import { makeBrowserRLNet, isBrowserRLNet } from './ai/browserRL/BrowserRLNet.js';
import { TIER_DIMS } from './ai/browserRL/featuresRL.js';
import { SuitIcon } from './components/SuitIcon.jsx';
import { TarotCard } from './components/TarotCard.jsx';
import { RulebookModal } from './components/RulebookModal.jsx';
import { GameOverScreen } from './components/GameOverScreen.jsx';
import { SetupScreen } from './components/SetupScreen.jsx';
import { ReplayScreen } from './components/ReplayScreen.jsx';
import { TrainScreen } from './components/TrainScreen.jsx';
import { SimScreen } from './components/SimScreen.jsx';
import { LabScreen } from './components/LabScreen.jsx';
import { PlayingScreen } from './components/PlayingScreen.jsx';


export default function App() {
  // Screens: 'setup' | 'playing' | 'gameover'
  const [screen, setScreen] = useState('setup');
  const [playerCount, setPlayerCount] = useState(2);
  const [roundLimit, setRoundLimit] = useState(75);
  const [handLimitMode, setHandLimitMode] = useState('10-7');
  const [aiBrainMode, setAiBrainMode] = useState('heuristic_6');
  const [draftOptions, setDraftOptions] = useState([]);
  const [pickAnyMode, setPickAnyMode] = useState(false);

  // Browser RL tiers: small (16→8) | medium (40→20) | large (100→40)
  const [nnDifficulty, setNnDifficulty] = useState('small');
  const nnSmallRef = useRef(null);
  const nnMediumRef = useRef(null);
  const nnLargeRef = useRef(null);
  const loadSavedTier = (tier, storageKey) => {
    let saved = null;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) saved = JSON.parse(raw);
    } catch (_) {}
    try {
      const memRaw = localStorage.getItem(`${storageKey}_mem`);
      if (memRaw && saved) saved.memoryExtra = JSON.parse(memRaw);
    } catch (_) {}
    return makeBrowserRLNet(tier, saved);
  };
  if (!nnSmallRef.current) nnSmallRef.current = loadSavedTier('small', 'lotm_nn_rl_small_v3');
  if (!nnMediumRef.current) nnMediumRef.current = loadSavedTier('medium', 'lotm_nn_rl_medium_v3');
  if (!nnLargeRef.current) nnLargeRef.current = loadSavedTier('large', 'lotm_nn_rl_large_v3');
  const nnEasyRef = nnSmallRef;
  const getActiveNN = () => {
    if (nnDifficulty === 'large') return nnLargeRef.current;
    if (nnDifficulty === 'medium') return nnMediumRef.current;
    return nnSmallRef.current;
  };
  const getActiveStorageKey = () => {
    if (nnDifficulty === 'large') return 'lotm_nn_rl_large_v3';
    if (nnDifficulty === 'medium') return 'lotm_nn_rl_medium_v3';
    return 'lotm_nn_rl_small_v3';
  };
  const brainForTier = (tier = nnDifficulty) => (
    tier === 'large' ? 'nn_large' : tier === 'medium' ? 'nn_medium' : 'nn_small'
  );
  const selectCardLivePolicy = (net, state, pId, candidates, phaseTag = 'trick') => {
    if (!net || !candidates?.length) return candidates?.[0] || null;
    if (isBrowserRLNet(net)) {
      return net.selectCard(state, pId, candidates, phaseTag, { training: false, exploreRate: 0 }) || candidates[0];
    }
    if (!isPolicyNet(net)) return candidates[0];
    const tier = net.tier === 'medium' ? 'medium' : 'small';
    const ctx = phaseTag === 'draft' ? 'draft' : phaseTag === 'bag' ? 'bag' : 'trick';
    const pick = policyPick(net, state, pId, ctx, { candidates }, tier);
    if (pick?.card) {
      const match = candidates.find(c => c === pick.card || c?.uid === pick.card?.uid);
      if (match) return match;
    }
    return candidates[0];
  };
  const queryPolicyYesNo = (net, state, pId, context = 'meta_yesno') => {
    if (!net) return false;
    if (isBrowserRLNet(net)) {
      const kind = context === 'ascend' ? 'ascend' : 'play';
      return net.decideYesNo(state, pId, kind, { training: false, exploreRate: 0 });
    }
    if (!isPolicyNet(net)) return false;
    const tier = net.tier === 'medium' ? 'medium' : 'small';
    const pick = policyPick(net, state, pId, context === 'ascend' ? 'ascend' : 'meta_yesno', {}, tier);
    return pick?.type === 'yes' || pick?.type === 'ascend';
  };
  const makeAscentNet = () => getActiveNN();
  const isAscentBrain = (brain) => {
    const base = String(brain || '').replace(/_search(_deep)?$/, '');
    return base === 'nn_small' || base === 'nn_medium' || base === 'nn_large'
      || base === 'nn_easy' || base === 'nn_ascent' || base === 'nn_hard';
  };
  const selectCardLiveAscent = selectCardLivePolicy;
  const queryAscentYesNo = (net, state, pId) => queryPolicyYesNo(net, state, pId, 'meta_yesno');
  const makeCardNet = (brain) => {
    const base = String(brain || '').replace(/_search(_deep)?$/, '');
    if (base === 'nn_large' || base === 'nn_hard' || base === 'nn_ascent') {
      return makeBrowserRLNet('large', nnLargeRef.current?.serialize?.());
    }
    if (base === 'nn_medium' || base === 'nn_tabula') {
      return makeBrowserRLNet('medium', nnMediumRef.current?.serialize?.());
    }
    if (base === 'nn_small' || base === 'nn_easy' || base === 'nn') {
      return makeBrowserRLNet('small', nnSmallRef.current?.serialize?.());
    }
    return null;
  };
  const snapCardNet = (ref) => ref?.current?.serialize?.();


  // Training Studio State (v3 Paired-Seed Actor-Critic + D7 Teacher + NN Discovery Search + #5 Search Distill)
  const [trainMode, setTrainMode] = useState('nn_vs_heuristic'); // 'nn_vs_heuristic' | 'nn_selfplay'
  const [trainDepth, setTrainDepth] = useState(6);
  const [valOpponentDepth, setValOpponentDepth] = useState(6);
  const [valEveryN, setValEveryN] = useState(100); // fixed-interval greedy val; 0 = train-only
  const [valGamesN, setValGamesN] = useState(60);
  const [valNnSearchMode, setValNnSearchMode] = useState('policy'); // 'policy' | 'fast' | 'deep'
  const [selfDistillSearch, setSelfDistillSearch] = useState(true); // #5 AlphaZero Stage-2 Search Distillation
  const [ascentLookaheadDepth, setAscentLookaheadDepth] = useState(1);
  const [ascentTrainBlock, setAscentTrainBlock] = useState(50);
  const [ascentValGames, setAscentValGames] = useState(100);
  const [ascentValOpponent, setAscentValOpponent] = useState('heuristic_6');
  const [ascentCurriculumTarget, setAscentCurriculumTarget] = useState(6);
  const [ascentSelfPlayMix, setAscentSelfPlayMix] = useState(0); // default: pure curriculum vs heuristic
  const [trainAlpha, setTrainAlpha] = useState(0.06);
  const [trainBatchSize, setTrainBatchSize] = useState(20);
  const [valSeed, setValSeed] = useState(133742);
  const [nnBanner, setNnBanner] = useState(null);
  const loadWeightsInputRef = useRef(null);
  const [trainLearnFromAi, setTrainLearnFromAi] = useState(true);
  const [trainRunning, setTrainRunning] = useState(false);
  const [trainLog, setTrainLog] = useState([]); // [{ ep, valWinRate, promotions }]
  const [trainProgress, setTrainProgress] = useState({ done: 0, total: 0, promotions: 0, lastValRate: null });
  const stopTrainRef = useRef(false);

  // Pure Evaluation Simulator State (0% Exploration, Frozen Champion NNs, Any-vs-Any Pairing!)
  const [simAiMode, setSimAiMode] = useState('nn_vs_heuristic');
  const [simPlayerCount, setSimPlayerCount] = useState(2); // Default 2P in AI Simulator!
  const [simSeatBrains, setSimSeatBrains] = useState(['nn_small', 'heuristic_6', 'heuristic_6', 'heuristic_6']);
  const simP1Brain = simSeatBrains[0];
  const simP2Brain = simSeatBrains[1];
  const setSimP1Brain = (val) => setSimSeatBrains(prev => [val, prev[1], prev[2], prev[3]]);
  const setSimP2Brain = (val) => setSimSeatBrains(prev => [prev[0], val, prev[2], prev[3]]);
  const [simDepth, setSimDepth] = useState(6);
  const [simBatchSize, setSimBatchSize] = useState(1000);
  const [simRunning, setSimRunning] = useState(false);
  const [simProgress, setSimProgress] = useState({ done: 0, total: 0 });
  const stopSimRef = useRef(false);
  const makeEmptyMatrix = () => Array.from({ length: 22 }, () => Array.from({ length: 22 }, () => ({ w: 0, g: 0 })));
  const makeEmptyPathwayStats = () => Object.fromEntries(PATHWAYS.map(p => [p.id, {
    games: 0, wins: 0, draws: 0, losses: 0, seq0Wins: 0, comebacks: 0, lostTurns: 0, tricksWon: 0,
    abilitiesUsed: 0, chaosUsed: 0, seqSum: 0, handSum: 0,
    K: 0, Q: 0, N: 0, P: 0, swords: 0, pentacles: 0, cups: 0, wands: 0
  }]));

  // Sorting & Pathway Filtering (shared by AI Simulator & 22x22 Round Robin)
  const [tableSortKey, setTableSortKey] = useState('wr');
  const [tableSortDir, setTableSortDir] = useState('desc');
  const [selectedPathwayFilter, setSelectedPathwayFilter] = useState(() => new Set(PATHWAYS.map(p => p.id)));
  const [showPathwayFilter, setShowPathwayFilter] = useState(false);

  // 22x22 Round Robin State (506 games/seed, same seed deck twice alternating P1/P2!)
  const [simSubTab, setSimSubTab] = useState('sim'); // 'sim' | 'rr'
  const [rrSeedsCount, setRrSeedsCount] = useState(10);
  const [rrRunning, setRrRunning] = useState(false);
  const [rrProgress, setRrProgress] = useState({ done: 0, total: 0 });
  const stopRrRef = useRef(false);
  const [rrStats, setRrStats] = useState(() => ({
    seedsDone: 0, games: 0, p1Wins: 0, p2Wins: 0, draws: 0, seq0Wins: 0, totalRounds: 0, comebacks: 0, records: [],
    matrix: makeEmptyMatrix(),
    pathwayStats: Object.fromEntries(PATHWAYS.map(p => [p.id, {
      games: 0, wins: 0, draws: 0, losses: 0, seq0Wins: 0, comebacks: 0, lostTurns: 0, tricksWon: 0,
      abilitiesUsed: 0, chaosUsed: 0, seqSum: 0, handSum: 0,
      K: 0, Q: 0, N: 0, P: 0, swords: 0, pentacles: 0, cups: 0, wands: 0
    }]))
  }));

  const [simStats, setSimStats] = useState(() => ({
    games: 0,
    nnWins: 0,
    draws: 0,
    records: [],
    seq0Wins: 0,
    comebacks: 0,
    totalRounds: 0,
    digested: 0,
    undigested: 0,
    mentalBreaks: 0,
    handSum: 0,
    bagSum: 0,
    graveSum: 0,
    deckSum: 0,
    suitCounts: { swords: 0, wands: 0, pentacles: 0, cups: 0 },
    chaosCounts: {},
    pathwayStats: makeEmptyPathwayStats(),
    history: [] // [{ game, nnWinRate, avgRounds }]
  }));
  const [muted, setMuted] = useState(false);

  // Modals
  const [showCodex, setShowCodex] = useState(false);
  const [codexTab, setCodexTab] = useState('rules');
  const [codexPathwayId, setCodexPathwayId] = useState(0);
  const [codexSearch, setCodexSearch] = useState('');
  const [inspectPathwayId, setInspectPathwayId] = useState(null);
  const [showGrave, setShowGrave] = useState(false);
  const [showAscendModal, setShowAscendModal] = useState(false);
  const [ascendSelectedUids, setAscendSelectedUids] = useState([]);
  const [selectedHandUid, setSelectedHandUid] = useState(null);
  const [interruptSecLeft, setInterruptSecLeft] = useState(5);
  const [boardInspect, setBoardInspect] = useState(null); // { type: 'opp', oppId } | { type: 'card', card, label }
  const [logViewMode, setLogViewMode] = useState('both'); // 'both' | 'netlist' | 'detailed'
  const [netlistCopied, setNetlistCopied] = useState(false);
  const [gameHistory, setGameHistory] = useState(() => {
    try {
      const raw = localStorage.getItem('lotm_game_history_v1');
      return raw ? JSON.parse(raw) : [];
    } catch (_) { return []; }
  });
  const [replayInput, setReplayInput] = useState(SAMPLE_REPLAY_NETLIST);
  const [replayFrames, setReplayFrames] = useState(() => parseNetlistToFrames(SAMPLE_REPLAY_NETLIST));
  const [replayStep, setReplayStep] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeedMs, setReplaySpeedMs] = useState(950);
  const [replayTitle, setReplayTitle] = useState('Sample Verified Match (Fool vs Magician vs Empress)');
  const [historySavedToast, setHistorySavedToast] = useState(false);
  const lastSavedGameRef = useRef(null);

  // Setup netlist page: G= pathways, then separate opening-hand draws (#1: +…, #2: +…)
  const buildGameInitLogs = (players, detailText, startId = 1) => {
    const gLine = `G= ${players.map(pl => `${pCode(pl.id)}: z${pl.pathwayId}`).join(', ')};`;
    const dealLines = players.map(pl =>
      `${pCode(pl.id)}: ${pl.hand.map(c => '+' + cardCode(c)).join(',')}`
    );
    const dealDetails = players.map(pl => ({
      text: `${pl.name} opening hand (${pl.hand.length}): ${pl.hand.map(cardShortName).join(', ')}`,
      tone: 'info'
    }));
    const gEntry = {
      id: startId,
      headerCode: gLine,
      actions: [],
      details: [{ text: detailText, tone: 'gold' }],
      text: detailText,
      tone: 'gold',
      code: gLine
    };
    // Newest-first log stack: deal entry above G= so chronological export is G= then draws
    const dealEntry = {
      id: startId + 1,
      headerCode: dealLines.join('\n'),
      actions: [],
      details: dealDetails,
      text: `Initial draw — ${players.length} opening hands dealt.`,
      tone: 'info',
      code: dealLines.join('\n')
    };
    return [dealEntry, gEntry];
  };

  const exportLogsToNetlist = useCallback((logs, { fog = false, viewerSeat = 1 } = {}) => {
    // Chronological blocks; blank line after G= / before each Round (R{n}=)
    const blocks = [...(logs || [])].reverse().map(e => {
      if (e.headerCode !== undefined) {
        const actLine = (e.actions && e.actions.length > 0)
          ? `\n${e.actions.join(',\n')}`
          : '';
        return `${e.headerCode}${actLine}`;
      }
      return e.code || '';
    }).filter(Boolean);
    const paged = [];
    for (const block of blocks) {
      const firstLine = String(block).split(/\r?\n/)[0].trim();
      const prev = paged.length ? String(paged[paged.length - 1]).split(/\r?\n/)[0].trim() : '';
      if (/^R\d+=/.test(firstLine) && paged.length > 0) paged.push('');
      else if (paged.length > 0 && /^G=/.test(prev)) paged.push(''); // separate init draws from G=
      paged.push(block);
    }
    const raw = paged.join('\n');
    return fog ? fogNetlistText(raw, viewerSeat) : raw;
  }, []);

  const saveGameToHistory = useCallback((gState, customLabel = null) => {
    if (!gState || !gState.logs || gState.logs.length === 0) return;
    const netlist = exportLogsToNetlist(gState.logs);
    const wPl = gState.winnerId !== null ? gState.players[gState.winnerId] : null;
    const entry = {
      id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      date: new Date().toLocaleString(),
      title: customLabel || (wPl ? `${wPl.name} (${PATHWAYS[wPl.pathwayId]?.arcana}) Won — ${gState.round} Rnds` : `In-Progress Match (Round ${gState.round})`),
      winnerSeat: wPl ? `#${wPl.id + 1}` : '—',
      rounds: gState.round,
      players: gState.players.map(p => `#${p.id + 1}: ${PATHWAYS[p.pathwayId]?.arcana} (z${p.pathwayId})`).join(' · '),
      netlist
    };
    setGameHistory(prev => {
      const next = [entry, ...prev].slice(0, 25);
      try { localStorage.setItem('lotm_game_history_v1', JSON.stringify(next)); } catch (_) {}
      return next;
    });
    setHistorySavedToast(true);
    setTimeout(() => setHistorySavedToast(false), 1800);
  }, [exportLogsToNetlist]);

  const openReplayWithNetlist = useCallback((netlistText, title = 'Custom Netlist Replay') => {
    const frames = parseAnyNetlistToReplayFrames(netlistText);
    setReplayInput(netlistText);
    setReplayFrames(frames);
    setReplayStep(0);
    setReplayPlaying(false);
    setReplayTitle(title);
    setScreen('replay');
  }, []);
  // Ability & Mechanics Lab State
  const [labPathwayId, setLabPathwayId] = useState(0);
  const [labSeq, setLabSeq] = useState(9);
  const [labAudit, setLabAudit] = useState(null);
  const [labAuditTab, setLabAuditTab] = useState('all');
  const [labAuditSearch, setLabAuditSearch] = useState('');
  const [labChaosId, setLabChaosId] = useState(0);
  const [labState, setLabState] = useState(null);

  const buildLabSandbox = useCallback((pId = 0, seqNum = 9) => {
    const minors = buildMinorDeck();
    const pick = (suit, rank) => {
      const idx = minors.findIndex(c => c.suit === suit && c.rank === rank);
      return idx !== -1 ? minors.splice(idx, 1)[0] : minors.shift();
    };
    const humanHand = [
      pick('swords', 7),
      pick('wands', 6),
      pick('pentacles', 8),
      pick('cups', 10),
      pick('swords', 12), // Knight
      pick('wands', 13),  // Queen
      pick('pentacles', 14), // King
      buildMajorCard(2) // High Priestess
    ];
    const humanBag = [
      pick('cups', 4),
      pick('pentacles', 5),
      pick('swords', 11) // Page Trap
    ];
    const opp1Hand = [pick('pentacles', 9), pick('swords', 8), pick('cups', 3), pick('wands', 5), pick('pentacles', 2)];
    const opp1Bag = [pick('wands', 4), pick('swords', 5)];
    const opp2Hand = [pick('cups', 7), pick('swords', 4), pick('wands', 2), pick('pentacles', 6)];
    const opp2Bag = [pick('cups', 3), pick('pentacles', 6)];
    const grave = [pick('swords', 9), pick('cups', 2), pick('wands', 11), pick('pentacles', 1), pick('swords', 3), pick('cups', 8)];
    const trumpCard = pick('cups', 6);
    const allMajors = PATHWAYS.map(p => p.id).filter(id => id !== 2 && id !== 4).map(id => buildMajorCard(id));
    const deck = [pick('wands', 9), pick('pentacles', 7), pick('swords', 1), buildMajorCard(4), ...shuffle([...minors, ...allMajors])];

    const players = [
      {
        id: 0, name: 'Tester (You)', isHuman: true, pathwayId: pId, seq: seqNum,
        actingDone: false, abilityUsed: false, abilityCastsThisSeq: 0, skipNextTurn: false, skippedThisRound: false,
        hand: humanHand, bag: humanBag, bagLostThisRound: false, targetedThisRound: false, lostCardThisRound: false, mods: {}
      },
      {
        id: 1, name: 'Dummy A (Audrey)', isHuman: false, pathwayId: (pId + 1) % 22, seq: 8,
        actingDone: false, abilityUsed: false, abilityCastsThisSeq: 0, skipNextTurn: false, skippedThisRound: false,
        hand: opp1Hand, bag: opp1Bag, bagLostThisRound: false, targetedThisRound: false, lostCardThisRound: false, mods: {}
      },
      {
        id: 2, name: 'Dummy B (Alger)', isHuman: false, pathwayId: (pId + 2) % 22, seq: 7,
        actingDone: false, abilityUsed: false, abilityCastsThisSeq: 0, skipNextTurn: false, skippedThisRound: false,
        hand: opp2Hand, bag: opp2Bag, bagLostThisRound: false, targetedThisRound: false, lostCardThisRound: false, mods: {}
      }
    ];

    const initLogs = [
      {
        id: 3,
        headerCode: `T1= ${cardCode(trumpCard)}`,
        actions: [],
        details: [{ text: `Trick Phase ready (Trump: ${cardShortName(trumpCard)}). Use the Phase Stepper to run full Bag → Draft → Trick → Ascend flow.`, tone: 'gold' }],
        text: `Trick Phase ready (Trump: ${cardShortName(trumpCard)}).`,
        tone: 'gold',
        code: `T1= ${cardCode(trumpCard)}`
      },
      ...buildGameInitLogs(
        players,
        `Lab initialized with ${ROMAN[pId]}. ${PATHWAYS[pId].arcana} (Seq ${seqNum} ${PATHWAYS[pId].seqs[seqNum].name}) — Full 78-card Deck.`,
        1
      )
    ];
    return {
      round: 1, dealerIdx: 0, players, deck, grave, centerDraft: [], trumpCard,
      draftOrder: [0, 1, 2], draftTurnIdx: 0, trickOrder: [0, 1, 2], trickTurnIdx: 0,
      trickPlays: [], trickWinnerId: null, phase: 'TRICK', roundMods: {}, pendingInteraction: null,
      logs: initLogs,
      winnerId: null
    };
  }, []);

  const openAbilityLab = () => {
    const fresh = buildLabSandbox(labPathwayId, labSeq);
    setLabState(fresh);
    setScreen('lab');
  };

  // Core Game State
  const [game, setGame] = useState(null);
  const aiTimerRef = useRef(null);

  // Initialize 3 random Major Arcana options for Setup
  const rollDraftOptions = useCallback(() => {
    const ids = shuffle(PATHWAYS.map(p => p.id)).slice(0, 3);
    setDraftOptions(ids);
  }, []);

  useEffect(() => {
    rollDraftOptions();
    return () => {
      if (aiTimerRef.current) clearTimeout(aiTimerRef.current);
    };
  }, [rollDraftOptions]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    sfx.muted = next;
  };

  // Start a new game with human choosing `humanPathwayId`
  const startGame = (humanPathwayId) => {
    sfx.ascend();
    const remainingIds = shuffle(PATHWAYS.map(p => p.id).filter(id => id !== humanPathwayId));
    const aiNames = ['Audrey', 'Alger', 'Derrick'];
    const players = [];

    players.push({
      id: 0,
      name: 'You',
      isHuman: true,
      pathwayId: humanPathwayId,
      seq: 9,
      actingDone: false,
      abilityUsed: false,
      abilityCastsThisSeq: 0,
      skipNextTurn: false,
      hand: [],
      bag: [],
      bagLostThisRound: false,
      targetedThisRound: false,
      lostCardThisRound: false,
      mods: {},
      brain: 'human'
    });

    for (let i = 1; i < playerCount; i++) {
      const pid = remainingIds.shift();
      players.push({
        id: i,
        name: aiNames[i - 1],
        isHuman: false,
        pathwayId: pid,
        seq: 9,
        actingDone: false,
        abilityUsed: false,
        skipNextTurn: false,
        hand: [],
        bag: [],
        bagLostThisRound: false,
        targetedThisRound: false,
        lostCardThisRound: false,
        mods: {},
        brain: aiBrainMode
      });
    }

    // Build Full 78-Card Deck: 56 Minor + all 22 Major Arcana (keep all 78 cards in play)
    const majorCards = PATHWAYS.map(p => buildMajorCard(p.id));
    let deck = shuffle([...buildMinorDeck(), ...majorCards]);

    // Deal 7 cards each (logged separately after G= as #n: +card,+card,…)
    for (const p of players) {
      p.hand = deck.splice(0, 7);
    }

    const initialState = {
      round: 1,
      dealerIdx: 0,
      players,
      deck,
      grave: [],
      centerDraft: [],
      trumpCard: null,
      draftOrder: [],
      draftTurnIdx: 0,
      trickOrder: [],
      trickTurnIdx: 0,
      trickPlays: [],
      trickWinnerId: null,
      phase: 'BAG_ADD', // BAG_ADD -> DRAFT -> TRICK -> TRICK_REWARD -> ASCEND
      roundMods: {},
      pendingInteraction: null, // { type: 'TARGET' | 'INTERRUPT' | 'GAMBLE_SUIT' | 'BAG_SWAP', ... }
      spectatorMode: false,
      logs: buildGameInitLogs(
        players,
        `Game started! You walk the ${PATHWAYS[humanPathwayId].arcana} (${PATHWAYS[humanPathwayId].lotm}) Pathway (Full 78-card Deck).`
      ),
      winnerId: null
    };

    // Start Round 1: draw 1 card for everyone, AI tucks 1 card into Bag, human picks Bag card
    const started = beginRoundDraw(initialState);
    setGame(started);
    setScreen('playing');
  };

  // Watch AI vs AI / NN vs Heuristic on the live board; netlist is saved for Replay
  const startWatchMatch = (p1Brain = 'nn_tabula', p2Brain = 'heuristic_6', p1PathwayId = null, p2PathwayId = null) => {
    sfx.ascend();
    const ids = shuffle(PATHWAYS.map(p => p.id));
    const pid1 = p1PathwayId ?? ids[0];
    const pid2 = p2PathwayId ?? ids.find(id => id !== pid1) ?? ((pid1 + 1) % 22);
    const brainLabel = (b) => b.startsWith('nn') ? b.toUpperCase() : b.replace('heuristic_', 'D');
    const players = [
      {
        id: 0, name: `P1 (${brainLabel(p1Brain)})`, isHuman: false, pathwayId: pid1, seq: 9,
        actingDone: false, abilityUsed: false, abilityCastsThisSeq: 0, skipNextTurn: false,
        hand: [], bag: [], bagLostThisRound: false, targetedThisRound: false, lostCardThisRound: false,
        mods: {}, brain: p1Brain
      },
      {
        id: 1, name: `P2 (${brainLabel(p2Brain)})`, isHuman: false, pathwayId: pid2, seq: 9,
        actingDone: false, abilityUsed: false, abilityCastsThisSeq: 0, skipNextTurn: false,
        hand: [], bag: [], bagLostThisRound: false, targetedThisRound: false, lostCardThisRound: false,
        mods: {}, brain: p2Brain
      }
    ];
    const majorCards = PATHWAYS.map(p => buildMajorCard(p.id));
    let deck = shuffle([...buildMinorDeck(), ...majorCards]);
    for (const p of players) p.hand = deck.splice(0, 7);

    const initialState = {
      round: 1, dealerIdx: 0, players, deck, grave: [], centerDraft: [], trumpCard: null,
      draftOrder: [], draftTurnIdx: 0, trickOrder: [], trickTurnIdx: 0, trickPlays: [], trickWinnerId: null,
      phase: 'BAG_ADD', roundMods: {}, pendingInteraction: null, spectatorMode: true,
      seatBrains: [p1Brain, p2Brain],
      logs: buildGameInitLogs(
        players,
        `SPECTATE: ${players[0].name} (${PATHWAYS[pid1].arcana}) vs ${players[1].name} (${PATHWAYS[pid2].arcana})`
      ),
      winnerId: null
    };
    const started = beginRoundDraw(initialState);
    setGame(started);
    setScreen('playing');
  };

  // Helper: Draw from deck (auto-reshuffle grave if completely empty)
  function drawCardsFromDeck(state, count) {
    const drawn = [];
    let deck = [...state.deck];
    let grave = [...state.grave];
    for (let i = 0; i < count; i++) {
      if (deck.length === 0 && grave.length > 0) {
        deck = shuffle(grave);
        grave = [];
      }
      if (deck.length > 0) drawn.push(deck.shift());
    }
    return { drawn, deck, grave };
  }

  function addLog(logs, text, tone = 'normal', code = null, opts = {}) {
    const nextId = (logs[0]?.id || 0) + 1;
    if (opts.newPhase) {
      return [{
        id: nextId,
        headerCode: code || '',
        actions: [],
        details: [{ text, tone }],
        text,
        tone,
        code
      }, ...logs].slice(0, 300);
    }
    if (opts.appendEffect && logs.length > 0 && logs[0].actions && logs[0].actions.length > 0) {
      const head = logs[0];
      const acts = [...head.actions];
      // Skip trailing digestion board-state tokens {#1: q8$} (and legacy forms)
      let targetIdx = acts.length - 1;
      while (targetIdx > 0 && /^(?:\{#\d+:\s*q\d+\$\}|#\d+:\s*(?:\{q\d+\}|q\d+>))$/.test(acts[targetIdx])) targetIdx--;
      const last = acts[targetIdx];
      if (code) {
        acts[targetIdx] = mergeActionCode(last, code);
      }
      const nextDetails = [...(head.details || [{ text: head.text, tone: head.tone }]), { text, tone }];
      return [{ ...head, actions: acts, details: nextDetails }, ...logs.slice(1)];
    }
    // Digestion completes as a board-state sibling on the same line as the triggering action
    if (opts.appendDigest && logs.length > 0 && logs[0].actions && logs[0].actions.length > 0 && code) {
      const head = logs[0];
      const acts = [...head.actions];
      acts[acts.length - 1] = `${acts[acts.length - 1]}, ${code}`;
      const nextDetails = [...(head.details || [{ text: head.text, tone: head.tone }]), { text, tone }];
      return [{ ...head, actions: acts, details: nextDetails }, ...logs.slice(1)];
    }
    if (logs.length > 0 && logs[0].headerCode !== undefined && !opts.standalone) {
      const head = logs[0];
      const nextActions = code ? [...(head.actions || []), code] : (head.actions || []);
      const nextDetails = [...(head.details || [{ text: head.text, tone: head.tone }]), { text, tone }];
      return [{ ...head, actions: nextActions, details: nextDetails }, ...logs.slice(1)];
    }
    return [{ id: nextId, text, tone, code, details: [{ text, tone }] }, ...logs].slice(0, 300);
  }

  // Live card selector — PolicyNet candidate scorer
  function selectCardLiveHard(net, state, pId, candidates, phaseTag = 'trick') {
    return selectCardLivePolicy(net, state, pId, candidates, phaseTag);
  }

  // Unified Netlist AI bridge for Live UI Matches & Spectator Mode (NN Small/Medium/Large + Heuristic D1-D6)
  function buildLiveNNBank() {
    return {
      nnSmall: nnSmallRef.current,
      nnMedium: nnMediumRef.current,
      nnLarge: nnLargeRef.current
    };
  }

  function decideLiveNetlistCommand(s, seatId, phaseOverride = null) {
    const pl = s.players?.[seatId];
    const brainId = pl?.brain || aiBrainMode || 'heuristic_6';
    const uState = {
      ...s,
      phase: phaseOverride || s.phase,
      activeSeat: seatId,
      pending: null,
      handLimitMode: s.handLimitMode || handLimitMode || '10-7',
      bagDoneSeats: s.bagDoneSeats || [],
      ascendDoneSeats: s.ascendDoneSeats || [],
      rngState: s.rngState || ((((s.round || 1) * 2654435761) ^ ((s.logs?.length || 0) * 1013904223) ^ ((seatId + 1) * 1597334677)) >>> 0) || 1,
      netlistLog: s.netlistLog || []
    };
    return chooseNetlistAICommand(uState, brainId, buildLiveNNBank());
  }

  // Activate the Suit Action of a Knight or Queen whenever played as an Instant Interrupt!
  function applyInstantFaceSuitAction(s, blocker, attacker, faceCard) {
    if (!faceCard || s.roundMods?.cancelSuitActions) return;
    const tokens = [];
    const res = unifiedSuitAction(s, faceCard.suit, {
      actor: blocker,
      target: attacker,
      sourceCard: faceCard,
      isInstantFace: true,
      allowInterrupt: false,
      autoResolveInterrupts: false,
      allowHumanChoose: !!attacker?.isHuman,
      tokens
    });
    if (res?.needsChoice) {
      s.pending = res.needsChoice;
      s.pendingInteraction = { type: 'UNIFIED_PENDING', pending: res.needsChoice };
    }
    if (tokens.length > 0) {
      s.logs = addLog(s.logs, `INSTANT ${SUIT_META[faceCard.suit]?.name?.toUpperCase() || ''}! ${blocker.name}'s ${cardShortName(faceCard)}: ${tokens.join(', ')}`, 'emerald', tokens.join(', '), { appendEffect: true });
    }
  }

  function beginRoundDraw(state) {
    let s = {
      ...state,
      players: state.players.map(p => ({
        ...p,
        abilityUsed: false,
        ascendedThisRound: false,
        bagLostThisRound: false,
        targetedThisRound: false,
        lostCardThisRound: false,
        mods: {}
      })),
      roundMods: {},
      trickPlays: [],
      trickWinnerId: null,
      pendingInteraction: null
    };

    // Emit Round/Bag header FIRST so Mental Break recoveries & AI Bag tucks stay cleanly inside R{n}=
    const preInactive = s.players.filter(pl => pl.skipNextTurn).map(pl => `${pCode(pl.id)}x`);
    const roundHeaderTop = preInactive.length > 0 ? `R${s.round}= (${preInactive.join(', ')})` : `R${s.round}=`;
    s.logs = addLog(s.logs, `Round ${s.round} — Phase 1: Bag Management${preInactive.length > 0 ? ` (Inactive this round: ${s.players.filter(pl => pl.skipNextTurn).map(pl => pl.name).join(', ')})` : ''}.`, 'info', roundHeaderTop, { newPhase: true });

    // Start-of-turn: NO initial draw! Players who ended last round at 0 cards skip this round & draw 2 to recover.
    for (let i = 0; i < s.players.length; i++) {
      const p = s.players[i];
      if (p.skipNextTurn) {
        p.skippedThisRound = true;
        const rec = drawCardsFromDeck(s, 2);
        s.deck = rec.deck;
        s.grave = rec.grave;
        p.hand = [...p.hand, ...rec.drawn];
        s.logs = addLog(s.logs, `MENTAL BREAK: ${p.name} is inactive this round and draws 2 recovery cards (${rec.drawn.map(cardShortName).join(', ')}).`, 'danger', `${pCode(p.id)}x (${rec.drawn.map(c => '+' + cardCode(c)).join(',')})`);
        continue;
      }

      // AI Phase 1 Bag Phase — Unified Netlist AI (NN Small/Medium/Large & Heuristic D1-D6)
      if (!p.isHuman) {
        const maxP = p.mods.maxBag || 3;
        for (let iter = 0; iter < 8; iter++) {
          const curP = s.players[p.id];
          if (!curP || curP.skippedThisRound) break;
          const dec = decideLiveNetlistCommand(s, p.id, 'BAG');
          const opt = dec?.chosenOption;
          if (!opt || opt.category === 'phase') break;
          if (opt.category === 'bag' && opt.cmd.includes('+/')) {
            const code = opt.meta?.cardCode;
            const hc = curP.hand.find(c => cardCode(c) === code);
            if (!hc || curP.bag.length >= maxP) break;
            curP.hand = curP.hand.filter(c => c.uid !== hc.uid);
            curP.bag.push(hc);
            curP.mods.tuckedThisRound = (curP.mods.tuckedThisRound || 0) + 1;
            const aiTuckToks = [];
            evaluatePlayerActing(s, curP, 'BAG_TUCK', { card: hc }, aiTuckToks);
            const tuckDesc = s.spectatorMode ? cardShortName(hc) : '1 face-down card';
            const tuckSuf = aiTuckToks.length > 0 ? ` (${aiTuckToks.join(', ')})` : '';
            s.logs = addLog(s.logs, `${curP.name} tucked ${tuckDesc} into Bag.`, 'muted', `${pCode(p.id)}: +/${cardCode(hc)}${tuckSuf}`);
          } else if (opt.category === 'bag' && opt.cmd.includes('-/')) {
            const code = opt.meta?.cardCode;
            const bIdx = curP.bag.findIndex(c => cardCode(c) === code);
            if (bIdx === -1) break;
            const droppedP = curP.bag.splice(bIdx, 1)[0];
            s.grave.unshift(droppedP);
            s.logs = addLog(s.logs, `${curP.name} discarded ${cardShortName(droppedP)} from Bag.`, 'muted', `${pCode(p.id)}: -/${cardCode(droppedP)}`);
          } else if (opt.category === 'chaos') {
            const m = opt.cmd.match(/!X(\d+)(?:\(#(\d+)\))?/);
            const cid = m ? Number(m[1]) : null;
            const tid = m && m[2] ? Number(m[2]) - 1 : null;
            const maj = cid != null ? curP.hand.find(c => c.type === 'major' && c.majorId === cid) : null;
            if (!maj) break;
            s = resolveChaosEvent(s, p.id, maj, tid);
            if (s.pendingInteraction || s.winnerId !== null) break;
          } else {
            break;
          }
        }
      }
    }

    const human = s.players.find(p => p.isHuman);
    // Spectator / all-AI: skip interactive Bag phase (AI already tucked above)
    if (!human || human.skipNextTurn || (human.hand.length === 0 && human.bag.length === 0) || s.spectatorMode) {
      return startDraftPhase(s);
    }
    s.phase = 'BAG_ADD';
    return s;
  }

  function startDraftPhase(state) {
    let s = { ...state };
    const n = s.players.length;
    const res = drawCardsFromDeck(s, n + 1);
    s.deck = res.deck;
    s.grave = res.grave;
    s.centerDraft = res.drawn;

    // Draft order: active (non-skipped) players only; lowest rank (highest seq number) picks first
    const activeForDraft = s.players.filter(p => !p.skippedThisRound);
    const resAdj = drawCardsFromDeck({ ...s, deck: [...s.deck], grave: [...s.grave] }, 0);
    if (activeForDraft.length < s.players.length) {
      // Trim centerDraft to active + 1
      const extra = s.centerDraft.splice(activeForDraft.length + 1);
      s.deck = [...extra, ...s.deck];
    }
    const order = [...activeForDraft]
      .sort((a, b) => {
        if (b.seq !== a.seq) return b.seq - a.seq;
        const da = (a.id - s.dealerIdx + n) % n;
        const db = (b.id - s.dealerIdx + n) % n;
        return da - db;
      })
      .map(p => p.id);

    s.draftOrder = order;
    s.draftTurnIdx = 0;
    s.phase = 'DRAFT';
    s.logs = addLog(s.logs, `Center revealed ${s.centerDraft.length} cards (${s.centerDraft.map(cardShortName).join(', ')}). Lowest Sequence drafts first.`, 'info', `D${s.round}= ${s.centerDraft.map(cardCode).join(', ')}`, { newPhase: true });
    return s;
  }

  function startTrickPhase(state) {
    let s = { ...state };
    // Remaining card becomes Trump Card
    s.trumpCard = s.centerDraft[0] || null;
    s.centerDraft = [];
    // Trick order: reverse of draftOrder (last drafter / highest Sequence leads!)
    s.trickOrder = [...s.draftOrder].reverse();
    s.trickTurnIdx = 0;
    s.trickPlays = [];
    s.phase = 'TRICK';
    s.logs = addLog(
      s.logs,
      `Trump Card set: ${cardShortName(s.trumpCard)}. ${s.players[s.trickOrder[0]].name} leads the trick!`,
      'gold',
      `T${s.round}= ${cardCode(s.trumpCard)}`,
      { newPhase: true }
    );
    return s;
  }

  // Mark Acting Condition done if player hasn't completed it yet
  function markActed(player, logs, reason) {
    if (!player.actingDone) {
      player.actingDone = true;
      if (player.isHuman) sfx.digest();
      return addLog(logs, `${player.name} digested Sequence ${player.seq} (${PATHWAYS[player.pathwayId].seqs[player.seq]?.name}): ${reason}`, 'emerald', digestionCode(player), { appendDigest: true });
    }
    return logs;
  }

  // Helper: normalize a live React game state into a unified-engine-compatible state clone
  function toUnifiedState(state) {
    const mappedPhase = state.phase === 'BAG_ADD' ? 'BAG' : state.phase;
    let activeSeat = state.activeSeat;
    if (activeSeat == null) {
      if (mappedPhase === 'DRAFT') activeSeat = state.draftOrder?.[state.draftTurnIdx ?? 0] ?? 0;
      else if (mappedPhase === 'TRICK') activeSeat = state.trickOrder?.[state.trickTurnIdx ?? 0] ?? 0;
      else if (mappedPhase === 'TRICK_REWARD') activeSeat = state.trickWinnerId ?? 0;
      else activeSeat = 0;
    }
    const rawPending = state.pending || (state.pendingInteraction?.type === 'UNIFIED_PENDING' ? state.pendingInteraction.pending : null);
    return {
      ...state,
      version: 2,
      phase: mappedPhase,
      activeSeat,
      rngState: state.rngState || ((Math.floor(Math.random() * 0xffffffff) >>> 0) || 1),
      bagDoneSeats: [...(state.bagDoneSeats || [])],
      ascendDoneSeats: [...(state.ascendDoneSeats || [])],
      players: state.players.map(p => ({
        ...p,
        hand: [...(p.hand || [])],
        bag: [...(p.bag || [])],
        exiledBagUids: [...(p.exiledBagUids || [])],
        pageTrapUids: [...(p.pageTrapUids || [])],
        mods: { ...(p.mods || {}) },
        faceCounts: { ...(p.faceCounts || { K: 0, Q: 0, N: 0, P: 0 }) }
      })),
      deck: [...(state.deck || [])],
      grave: [...(state.grave || [])],
      centerDraft: [...(state.centerDraft || [])],
      trickPlays: (state.trickPlays || []).map(tp => ({ ...tp })),
      roundMods: { ...(state.roundMods || {}) },
      revealed: { ...(state.revealed || {}) },
      pending: rawPending ? JSON.parse(JSON.stringify(rawPending)) : null,
      pendingQueue: (state.pendingQueue || []).map(x => JSON.parse(JSON.stringify(x))),
      netlistLog: [...(state.netlistLog || [])],
      logs: [...(state.logs || [])]
    };
  }

  // Dispatch a Netlist Command directly against a live or Lab state (used by UnifiedPendingModal & Lab Console!)
  function dispatchNetlistCommand(state, cmdStr) {
    const resumeInt = state.pendingInteraction?.resumeInterrupt || null;
    const uState = toUnifiedState(state);
    const res = unifiedEngineStep(uState, cmdStr, { interactive: true, enforceTiming: false });
    if (!res.ok) {
      return {
        ...state,
        logs: addLog(state.logs, `Command rejected (${cmdStr}): ${res.error}`, 'danger')
      };
    }
    const next = res.state;
    if (next.phase === 'BAG') next.phase = 'BAG_ADD';
    const outCode = res.outNetlist.join(', ');
    next.logs = addLog(next.logs, `NETLIST: ${outCode || cmdStr}`, 'gold', outCode || cmdStr);
    if (next.pending) {
      next.pendingInteraction = { type: 'UNIFIED_PENDING', pending: next.pending, ...(resumeInt ? { resumeInterrupt: resumeInt } : {}) };
      return next;
    }
    next.pendingInteraction = null;
    if (resumeInt) {
      if (resumeInt.source === 'chaos_discard') {
        const cnt = Math.min(resumeInt.discardCount || 1, next.players[0].hand.length);
        if (cnt > 0 && !next.players[0].mods.handImmune && !next.roundMods.cancelSuitActions) {
          next.pendingInteraction = {
            type: 'CHOOSE_DISCARD',
            count: cnt,
            destination: 'grave',
            selectedUids: [],
            appendEffect: true,
            effectPrefix: '#1: ',
            reason: resumeInt.reason || `Choose ${cnt} card(s) to discard.`
          };
        }
        return next;
      }
      if (resumeInt.card && resumeInt.attackerId != null) {
        return playTrickCard(next, resumeInt.attackerId, resumeInt.card, 0, true);
      }
    }
    return next;
  }

  // Resolve a Major Arcana Chaos Event (ANYTIME!) via Unified Engine + Grave Recycle X
  // opts.asTrick: Major was played into the trick — do NOT log as instant cast
  function resolveChaosEvent(state, playerId, majorCard, targetOppId = null, opts = {}) {
    sfx.chaosEvent();
    const s = toUnifiedState(state);
    const actor = s.players[playerId];
    if (!actor || !majorCard) return state;

    const others = s.players.filter(p => p.id !== playerId && !p.skippedThisRound);
    const target = (targetOppId !== null && s.players[targetOppId] && !s.players[targetOppId].skippedThisRound)
      ? s.players[targetOppId]
      : (others[0] || null);
    const id = majorCard.majorId;
    const pw = PATHWAYS[id];

    const isTargetedChaos = TARGETED_CHAOS_TAGS.has(pw?.chaosTag);
    if (!opts.asTrick) {
      const tgt = (isTargetedChaos && target) ? pCode(target.id) : null;
      s.logs = addLog(
        s.logs,
        `CHAOS EVENT! ${actor.name} invokes ${majorCard.roman}. ${majorCard.name} (Recycles ${id} from Grave).`,
        'chaos',
        instantCastCode(actor, `X${id}`, tgt)
      );
    }

    const hasHuman = s.players.some(p => p.isHuman) && !s.spectatorMode;
    const res = unifiedChaosEvent(s, {
      actorId: playerId,
      majorCard,
      targetId: target ? target.id : null,
      asTrick: !!opts.asTrick,
      interactive: hasHuman,
      enforceTiming: false
    });

    if (res.tokens && res.tokens.length > 0) {
      s.logs = addLog(
        s.logs,
        `${pw?.arcana || 'Chaos'} resolved: ${res.tokens.join(', ')}`,
        'chaos',
        res.tokens.join(', '),
        { appendEffect: true }
      );
    }
    if (s.phase === 'BAG') s.phase = 'BAG_ADD';
    if (s.pending) {
      s.pendingInteraction = { type: 'UNIFIED_PENDING', pending: s.pending };
    }
    return s;
  }

  // Resolve a Sequence Ability (1/turn) for ALL 22 Pathways × 9 Sequences = 198 unique tags via Unified Engine
  function executeSequenceAbility(state, playerId, targetOppId = null, overrideTag = null, copyDepth = 0, opts = {}) {
    const s = toUnifiedState(state);
    const actor = s.players[playerId];
    if (!actor || (!overrideTag && (actor.abilityUsed || actor.seq === 0))) return state;

    const pathway = PATHWAYS[actor.pathwayId];
    const seqData = pathway?.seqs[actor.seq];
    if (!overrideTag && !seqData) return state;

    const others = s.players.filter(p => p.id !== playerId && !p.skippedThisRound);
    const target = (targetOppId !== null && s.players[targetOppId] && !s.players[targetOppId].skippedThisRound)
      ? s.players[targetOppId]
      : (others[0] || null);
    const tag = overrideTag || seqData.tag;

    const paySanity = !overrideTag && !!actor.actingDone && !actor._recastPrepaid;
    if (actor._recastPrepaid) actor._recastPrepaid = false;
    if (paySanity && actor.hand.length === 0) {
      if (actor.isHuman) sfx.error();
      s.logs = addLog(s.logs, `${actor.name} needs 1 Hand card to pay the Sanity Recast cost!`, 'danger');
      return state;
    }

    if (!overrideTag) {
      if (actor.isHuman) sfx.cardPlay();
      const isCopy = COPY_ABILITY_TAGS.has(tag) && target;
      let abCode = abilityCastCode(actor, target, { copy: isCopy, targeted: !isCopy && TARGETED_ABILITY_TAGS.has(tag) });
      if (opts.asInstant) {
        const inner = abCode.replace(/^#\d+:\s*/, '');
        abCode = instantCastCode(actor, inner);
      }
      const abLabel = isCopy
        ? `${actor.name} copies ${target.name}'s Seq ${target.seq} ${PATHWAYS[target.pathwayId]?.seqs[target.seq]?.name || ''}!`
        : `ABILITY: ${actor.name} ${actor.name === 'You' ? 'use' : 'uses'} Seq ${actor.seq} ${seqData.name}${opts.asInstant ? ' (Interrupt)' : ''}!`;
      s.logs = addLog(s.logs, abLabel, 'gold', abCode);
    }

    const hasHuman = s.players.some(p => p.isHuman) && !s.spectatorMode;
    const res = unifiedSequenceAbility(s, {
      actorId: playerId,
      targetId: target ? target.id : null,
      overrideTag,
      copyDepth,
      interactive: hasHuman,
      paySanity
    });

    if (!res.ok) {
      if (actor.isHuman) sfx.error();
      s.logs = addLog(s.logs, res.error || 'Ability could not be executed.', 'danger');
      return state;
    }

    if (res.tokens && res.tokens.length > 0) {
      s.logs = addLog(
        s.logs,
        `${seqData?.name || tag}: ${res.tokens.join(', ')}`,
        'gold',
        res.tokens.join(', '),
        { appendEffect: true }
      );
    }
    if (s.phase === 'BAG') s.phase = 'BAG_ADD';
    if (s.pending) {
      s.pendingInteraction = { type: 'UNIFIED_PENDING', pending: s.pending };
    }
    return s;
  }

  // Play a Minor Arcana card into the trick + immediately resolve its Suit Action (with Interrupt support!)
  function playTrickCard(state, playerId, card, targetOppId = null, skipInterruptCheck = false) {
    let s = {
      ...state,
      players: state.players.map(p => ({ ...p, hand: [...p.hand], bag: [...p.bag], mods: { ...p.mods } })),
      deck: [...state.deck],
      grave: [...state.grave],
      trickPlays: [...state.trickPlays],
      roundMods: { ...state.roundMods }
    };
    const actor = s.players[playerId];
    if (!actor || !card) return state;
    const others = s.players.filter(p => p.id !== playerId && !p.skippedThisRound);
    let target = (targetOppId !== null && s.players[targetOppId] && !s.players[targetOppId].skippedThisRound) ? s.players[targetOppId] : (others[0] || null);

    // Wraith (P14S5) Possession: target must play a random card from Hand!
    if (actor.mods?.possessedRandomPlay && actor.hand.length > 1) {
      actor.mods.possessedRandomPlay = false;
      card = actor.hand[Math.floor(Math.random() * actor.hand.length)];
    }
    if (actor.mods?.forcedTrickCardUid) {
      actor.mods.forcedTrickCardUid = null;
    }

    // Major Arcana played directly into Trick: count as trick play (NOT instant), then resolve Chaos effects onto that play line
    if (card.type === 'major') {
      s.trickPlays.push({
        playerId,
        card,
        effValue: card.majorId,
        effSuit: 'major',
        isTenOverride: false,
        countsAsTrump: s.trumpCard?.type === 'major',
        faceCanWin: false,
        winsTies: !!actor.mods.winsTies,
        absorbed: true
      });
      s.logs = addLog(s.logs, `${actor.name} played Major Arcana ${card.roman}. ${card.name} (Value ${card.majorId}) into the Trick!`, 'chaos', `${pCode(playerId)}: ${cardCode(card)}`);
      s = resolveChaosEvent(s, playerId, card, target ? target.id : null, { asTrick: true });
      s.trickTurnIdx++;
      while (s.trickTurnIdx < s.trickOrder.length && s.players[s.trickOrder[s.trickTurnIdx]]?.skipNextTurn) s.trickTurnIdx++;
      if (s.trickTurnIdx >= s.trickOrder.length) {
        const winPlay = evaluateTrickWinner(s.trickPlays, s.trumpCard, s.roundMods);
        s.trickWinnerId = winPlay ? winPlay.playerId : 0;
        const winP = s.players[s.trickWinnerId];
        if (winP) winP.mods.wonTrick = true;
        s.logs = addLog(s.logs, `TRICK WINNER: ${winP?.name || 'Player'} ${winP?.isHuman ? 'win' : 'wins'} with ${winPlay ? cardShortName(winPlay.card) : 'the trick'}!`, 'gold');
        const twToks = [];
        for (const pl of s.players) evaluatePlayerActing(s, pl, 'TRICK_WIN', { winnerId: winP?.id, card: winPlay?.card }, twToks);
        if (twToks.length > 0) s.logs = addLog(s.logs, `ACTING DIGESTED: ${twToks.join(', ')}`, 'emerald', twToks.join(', '));
        s.phase = 'TRICK_REWARD';
      }
      return s;
    }

    // Faceless (P0S6) Disguise & Cognizer (P9S3) Copy Trick Suit
    const disguiseSuit = actor.mods?.disguiseSuit || null;
    const copySuit = !disguiseSuit && actor.mods?.copyTrickSuit ? actor.mods.copyTrickSuit : null;
    const effectiveTrickSuit = disguiseSuit || copySuit || card.suit;
    const effectiveActionSuit = disguiseSuit || card.suit;

    // Interrupt window: human may react with Knight/Queen (only when that face is legal),
    // Paper Figurine (sword + figurine charge), instant Major, or Seq ability
    const isAttackingHuman = !skipInterruptCheck && target && target.isHuman && !actor.isHuman && !s.roundMods.cancelSuitActions && !s.roundMods.globalImmunity && !actor.mods.unblockable && !actor.mods.meleeIgnoreFace && !s.roundMods.spatialLock && !s.roundMods.apocalypse && !(s.roundMods.paladinLockOwner != null && target.id !== s.roundMods.paladinLockOwner);
    if (isAttackingHuman && (effectiveActionSuit === 'swords' || effectiveActionSuit === 'wands')) {
      const canFigurine = effectiveActionSuit === 'swords' && !!target.mods.clownFigurine && target.bag.length > 0 && target.hand.length > 0;
      const swordHit = effectiveActionSuit === 'swords' && target.bag.length > 0 && !target.mods.bagImmune;
      const wandHit = effectiveActionSuit === 'wands' && !target.mods.handImmune;
      if (swordHit || wandHit || canFigurine) {
        // Knight only on swords; Queen only on wands — never cross-offer
        const blockCards = target.hand.filter(c => effectiveActionSuit === 'swords' ? c.rank === 12 : c.rank === 13);
        const instantMajors = target.hand.filter(c => c.type === 'major');
        const canAbility = !target.abilityUsed && target.seq > 0;
        if (blockCards.length > 0 || instantMajors.length > 0 || canAbility || canFigurine) {
          s.pendingInteraction = {
            type: 'INTERRUPT',
            source: 'trick',
            attackType: effectiveActionSuit === 'swords' ? 'sword' : 'wand',
            attackerId: playerId,
            card,
            blockCards,
            blockCard: blockCards[0] || null,
            instantMajors,
            canAbility,
            canFigurine
          };
          return s;
        }
      }
    }

    // Remove card from actor's Hand
    actor.hand = actor.hand.filter(c => c.uid !== card.uid);
    if (actor.isHuman) sfx.cardPlay();

    const playEffects = [];
    const playDetails = [`${actor.name} played ${cardShortName(card)}`];
    let playTone = 'normal';

    if (disguiseSuit) {
      actor.mods.usedDisguiseSuit = true;
      actor.mods.disguiseSuit = null;
      playEffects.push(`as ${suitCode(disguiseSuit)}`);
    } else if (copySuit) {
      actor.mods.usedCopiedSuit = true;
      actor.mods.copyTrickSuit = null;
      playEffects.push(`suit=${suitCode(copySuit)}`);
    }

    // Judge Prohibition check
    if (s.roundMods.forbidSuit && s.roundMods.forbidOwner !== playerId && effectiveTrickSuit === s.roundMods.forbidSuit) {
      const judge = s.players[s.roundMods.forbidOwner];
      if (judge && actor.hand.length > 0) {
        const fine = actor.hand.pop();
        judge.hand.push(fine);
        judge.mods.prohibitionTaxed = true;
        s.logs = addLog(s.logs, `PROHIBITION! ${actor.name} played forbidden ${SUIT_META[effectiveTrickSuit].name} and paid ${cardShortName(fine)} to ${judge.name}!`, 'gold', `${pCode(actor.id)}>${pCode(judge.id)}(${cardCode(fine)})`);
        evaluatePlayerActing(s, judge, 'TRICK_PLAY', {}, playEffects);
      }
    }

    // Calculate effective trick value & suit (100% parity with src/engine/engine.js)
    const isLeadingPlay = s.trickPlays.length === 0;
    const isLastPlay = s.trickPlays.length === s.trickOrder.length - 1;
    const isTrumpCardPlay = !!(s.trumpCard && effectiveTrickSuit === getCardSuit(s.trumpCard) && !s.roundMods.abolishTrump && !s.roundMods.noTrumpChariot);

    let faceWinValue = 0;
    if (actor.mods.ironBloodedKnight && (card.rank === 12 || card.rank === 14)) faceWinValue = 11;
    else if (actor.mods.knowledgeMoorKing && card.rank === 14) faceWinValue = 10;

    let effValue = card.rank <= 10 ? card.rank : (faceWinValue || 0);
    const rawBase = effValue;
    if (actor.mods.degenerateTen) {
      effValue = 10;
    } else if (card.rank <= 9) {
      if (actor.mods.trickBonus) effValue = Math.min(9, effValue + actor.mods.trickBonus);
      if (actor.mods.folkLeadExtra && isLeadingPlay) effValue = Math.min(9, effValue + actor.mods.folkLeadExtra);
      if (actor.mods.barbarianLowBonus && card.rank <= 6) effValue = Math.min(9, effValue + actor.mods.barbarianLowBonus);
      if (actor.mods.nightOwlLastBonus && isLastPlay) {
        const b = typeof actor.mods.nightOwlLastBonus === 'number' ? actor.mods.nightOwlLastBonus : 1;
        effValue = Math.min(9, effValue + b);
      }
      if (actor.mods.wandCupBonus && (effectiveTrickSuit === 'wands' || effectiveTrickSuit === 'cups')) effValue = Math.min(9, effValue + actor.mods.wandCupBonus);
      if (actor.mods.sunBoost && (effectiveTrickSuit === 'cups' || effectiveTrickSuit === 'pentacles')) effValue = Math.min(9, effValue + actor.mods.sunBoost);
      if (actor.mods.corpseTopGraveBonus && s.grave[0] && getCardSuit(s.grave[0]) === effectiveTrickSuit) {
        effValue = Math.min(9, effValue + actor.mods.corpseTopGraveBonus);
        actor.mods.matchedTopGraveSuit = true;
      }
      if (actor.mods.biologistBagBonus && actor.bag.length > 0) {
        effValue = Math.min(9, effValue + Math.min(4, actor.bag.length));
      }
    }
    if (actor.mods.worldTrickBonus && card.rank <= 10) {
      effValue = Math.min(10, effValue + actor.mods.worldTrickBonus);
    }
    if (actor.mods.jackpotBoost && s.trumpCard && (effectiveTrickSuit === getCardSuit(s.trumpCard) || (card.rank && card.rank === s.trumpCard.rank))) {
      effValue = Math.min(10, effValue + 4);
      actor.mods.hitJackpot = true;
    }
    if (actor.mods.nonTrumpPenalty && !isTrumpCardPlay && effValue > 1) {
      effValue = Math.max(1, effValue - actor.mods.nonTrumpPenalty);
    }
    if (actor.mods.trickPenalty && effValue > 1) {
      effValue = Math.max(1, effValue - actor.mods.trickPenalty);
    }
    if (actor.mods.entropyHalve && card.rank <= 10 && effValue > 1) {
      effValue = Math.max(1, Math.floor(effValue / 2));
    }
    if (actor.mods.sailorLeadDraw && isLeadingPlay) {
      const r = drawCardsFromDeck(s, 1);
      s.deck = r.deck; s.grave = r.grave;
      actor.hand.push(...r.drawn);
      if (r.drawn.length) playEffects.push(`${pCode(actor.id)}: +${cardCode(r.drawn[0])}`);
    }
    if (actor.mods.arbiterTrumpDraw && isTrumpCardPlay) {
      const r = drawCardsFromDeck(s, 1);
      s.deck = r.deck; s.grave = r.grave;
      actor.hand.push(...r.drawn);
      if (r.drawn.length) playEffects.push(`${pCode(actor.id)}: +${cardCode(r.drawn[0])}`);
    }
    if (actor.mods.concealLastDraw && isLastPlay) {
      const r = drawCardsFromDeck(s, 1);
      s.deck = r.deck; s.grave = r.grave;
      actor.hand.push(...r.drawn);
      if (r.drawn.length) playEffects.push(`${pCode(actor.id)}: +${cardCode(r.drawn[0])}`);
    }

    const countsAsTrump = !!actor.mods.countsAsTrump
      || (!!actor.mods.cupsAreTrump && effectiveTrickSuit === 'cups')
      || (!!actor.mods.seafarerLeadTrump && isLeadingPlay);
    const countsAsLead = !!actor.mods.countsAsLead;
    const isTenOverride = card.rank === 10 || !!actor.mods.degenerateTen;

    const playEntry = {
      playerId,
      card,
      effValue,
      effSuit: effectiveTrickSuit,
      isTenOverride,
      countsAsTrump,
      countsAsLead,
      faceCanWin: faceWinValue > 0,
      faceWinValue,
      astronomerTenAsAce: !!actor.mods.astronomerWild,
      winsTies: !!actor.mods.winsTies,
      absorbed: false
    };
    s.trickPlays.push(playEntry);

    // Unified King + 4 Suit Action Resolution (single source of truth via src/engine/)
    const hasHuman = s.players.some(p => p.isHuman) && !s.spectatorMode;
    if (!s.roundMods.cancelSuitActions && !actor.mods.silenced) {
      if (!s.rngState) s.rngState = (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
      if (!s.revealed) s.revealed = {};
      if (!s.pendingQueue) s.pendingQueue = [];
      for (const pl of s.players) {
        if (!pl.faceCounts) pl.faceCounts = { K: 0, Q: 0, N: 0, P: 0 };
        if (!pl.exiledBagUids) pl.exiledBagUids = [];
        if (!pl.pageTrapUids) pl.pageTrapUids = [];
      }

      if (card.rank === 14 && target) {
        const kRes = unifiedFaceKing(s, { actor, target, kingCard: card, tokens: playEffects });
        if (kRes.stolen) {
          playDetails.push(`revealed ${target.name}'s Hand and stole ${cardShortName(kRes.stolen)}`);
          playTone = 'gold';
        }
      }

      const suitRes = unifiedSuitAction(s, effectiveActionSuit, {
        actor,
        target,
        sourceCard: card,
        interactive: hasHuman,
        allowInterrupt: false,
        autoResolveInterrupts: !skipInterruptCheck && !(target && target.isHuman),
        allowHumanChoose: !!(target && target.isHuman && hasHuman),
        tokens: playEffects
      });
      if (suitRes?.absorbedByPaladin) {
        playEntry.absorbed = true;
        sfx.shieldBlock();
      }
      if (suitRes?.hits > 0) {
        sfx.swordHit();
        playTone = 'danger';
      } else if (suitRes?.blockedByKnight || suitRes?.blockedByQueen || suitRes?.blockedByFigurine || suitRes?.shielded || suitRes?.grafted || suitRes?.triggeredPageTrap) {
        sfx.shieldBlock();
        playTone = 'emerald';
      }
      if (suitRes?.needsChoice) {
        s.pending = suitRes.needsChoice;
        s.pendingInteraction = { type: 'UNIFIED_PENDING', pending: suitRes.needsChoice };
      }
      if (playEffects.length > 0) {
        playDetails.push(playEffects.join(', '));
      }
    }

    // Track play flags & run Centralized Acting evaluation (100% parity with src/engine/acting.js!)
    actor.mods.ledTrick = actor.mods.ledTrick || isLeadingPlay;
    actor.mods.playedLast = actor.mods.playedLast || isLastPlay;
    actor.mods.playedSuit = effectiveTrickSuit;
    actor.mods.playedRank = card.rank || 0;
    actor.mods.playedFace = actor.mods.playedFace || isFaceCard(card);
    actor.mods.playedTen = actor.mods.playedTen || (card.rank === 10);
    actor.mods.playedBoosted = actor.mods.playedBoosted || (effValue > rawBase) || countsAsTrump;
    actor.mods.playedTrump = actor.mods.playedTrump || isTrumpCardPlay || countsAsTrump;
    actor.mods.playedLeadSuit = actor.mods.playedLeadSuit || (s.trickPlays[0] && effectiveTrickSuit === s.trickPlays[0].effSuit);
    evaluatePlayerActing(s, actor, 'TRICK_PLAY', { card }, playEffects);

    const baseTrickVal = card.rank <= 10 ? card.rank : 0;
    const tvDelta = (card.type === 'minor' && card.rank <= 10) ? (effValue - baseTrickVal) : 0;
    const tvTag = tvDelta !== 0 ? `(${tvDelta > 0 ? '+' : ''}${tvDelta}=${effValue})` : '';
    const unifiedCode = `${pCode(playerId)}: ${cardCode(card)}${tvTag}${playEffects.length > 0 ? ` (${playEffects.join(', ')})` : ''}`;
    s.logs = addLog(s.logs, playDetails.join(' — ') + '.', playTone, unifiedCode);

    // Advance trick turn
    s.trickTurnIdx++;
    while (s.trickTurnIdx < s.trickOrder.length && s.players[s.trickOrder[s.trickTurnIdx]].skipNextTurn) {
      s.trickTurnIdx++;
    }

    if (s.trickTurnIdx >= s.trickOrder.length) {
      const winTokens = [];
      // Frenzied Mage (P4S3) Distort Values: swap numeric trick value between actor and target!
      for (const pl of s.players) {
        if (pl.mods?.distortSwapTargetId != null) {
          const myPlay = s.trickPlays.find(tp => tp.playerId === pl.id);
          const tgtPlay = s.trickPlays.find(tp => tp.playerId === pl.mods.distortSwapTargetId);
          if (myPlay && tgtPlay) {
            const tmp = myPlay.effValue;
            myPlay.effValue = tgtPlay.effValue;
            tgtPlay.effValue = tmp;
            winTokens.push(`${pCode(pl.id)}↔${pCode(tgtPlay.playerId)}(val:${myPlay.effValue}↔${tgtPlay.effValue})`);
          }
        }
      }
      // Wisdom Angel (P9S2) Omniscient Insight: predicted opponent suit wins trick!
      for (const pl of s.players) {
        if (pl.mods?.wisdomPredictSuit && pl.mods?.wisdomTargetId != null) {
          const tgtPlay = s.trickPlays.find(tp => tp.playerId === pl.mods.wisdomTargetId);
          if (tgtPlay && (tgtPlay.effSuit === pl.mods.wisdomPredictSuit || getCardSuit(tgtPlay.card) === pl.mods.wisdomPredictSuit)) {
            s.roundMods.wisdomWinnerId = pl.id;
            winTokens.push(`${pCode(pl.id)}: wisdomWin(${pl.mods.wisdomPredictSuit})`);
          }
        }
      }

      // Evaluate Trick Winner!
      const winPlay = evaluateTrickWinner(s.trickPlays, s.trumpCard, s.roundMods);
      s.trickWinnerId = winPlay ? winPlay.playerId : 0;
      const winner = s.players[s.trickWinnerId];
      if (winner) winner.mods.wonTrick = true;
      s.logs = addLog(s.logs, `TRICK WINNER: ${winner.name} ${winner.isHuman ? 'win' : 'wins'} with ${winPlay ? cardShortName(winPlay.card) : 'the trick'}!`, 'gold', winTokens.length ? winTokens.join(', ') : null);

      // War Bishop War penalty on trick losers
      if (s.roundMods.warDeclared) {
        const warDropped = [];
        for (const p of s.players) {
          if (p.id !== winner.id && p.hand.length > 0 && !p.mods.handImmune) {
            if (p.isHuman && hasHuman) {
              s.pendingInteraction = { type: 'CHOOSE_DISCARD', count: 1, destination: 'grave', selectedUids: [], appendEffect: true, effectPrefix: '#1: ', reason: 'War Penalty: You lost the trick — choose 1 Hand card to discard.' };
              p.lostCardThisRound = true;
            } else {
              const dIdx = pickDiscardCardIdx(p.hand, p.seq);
              const dc = p.hand.splice(dIdx, 1)[0];
              s.grave.unshift(dc);
              warDropped.push(`${pCode(p.id)}: -${cardCode(dc)}`);
              p.lostCardThisRound = true;
            }
          }
        }
        s.logs = addLog(s.logs, `WAR PENALTY: Trick losers discard 1 card!`, 'danger', warDropped.length > 0 ? `WAR(${warDropped.join(', ')})` : null);
      }

      // Unified Trick-Win Ability Payoffs (Eternal Night, Folk, Parasite, Entropy, Warrior, Werewolf, Sea King)
      const drawBonus = (pl, n, label) => {
        const r = drawCardsFromDeck(s, n);
        s.deck = r.deck; s.grave = r.grave;
        pl.hand.push(...r.drawn);
        if (r.drawn.length > 0) {
          s.logs = addLog(s.logs, `${label}! ${pl.name} drew ${r.drawn.map(cardShortName).join(', ')}.`, 'emerald', `${pCode(pl.id)}: ${r.drawn.map(c => '+' + cardCode(c)).join(',')}`);
        }
      };
      if (winner?.mods?.eternalNight) drawBonus(winner, 2, 'ETERNAL NIGHT');
      if (winner?.mods?.folkWinDraw) drawBonus(winner, 1, 'FOLK OF RAGE');
      if (winner?.mods?.parasiteWinDraw) drawBonus(winner, 1, 'PARASITE');
      if (winner?.mods?.entropyWinDraw) drawBonus(winner, 1, 'DUKE OF ENTROPY');
      if (winner?.mods?.warriorWinDraw) drawBonus(winner, 1, 'WARRIOR');
      if (winner?.mods?.werewolfWinDraw) drawBonus(winner, 1, 'WEREWOLF');

      if (winner?.mods?.seaKingWinDestroyBag) {
        const opp = s.players.filter(o => o.id !== winner.id && !o.skippedThisRound).find(o => o.bag.length > 0)
          || s.players.find(o => o.id !== winner.id && !o.skippedThisRound);
        if (opp) {
          const skToks = [];
          unifiedApplyBagAttack(s, { actor: winner, target: opp, count: 1, autoResolveInterrupts: true, tokens: skToks });
          if (skToks.length) s.logs = addLog(s.logs, `SEA KING! Destroyed rival Bag card: ${skToks.join(', ')}`, 'gold', skToks.join(', '));
        }
      }

      // Dream Weaver (P11S3) & Wraith (P14S5) loser triggers
      for (const pl of s.players) {
        if (pl.mods?.dreamWeaverTargetId != null && winner && pl.mods.dreamWeaverTargetId !== winner.id) {
          pl.mods.dreamWeaverLostTarget = true;
        }
        if (pl.mods?.wraithTargetId != null && winner && pl.mods.wraithTargetId !== winner.id) {
          pl.mods.wraithTargetLost = true;
          drawBonus(pl, 1, 'WRAITH');
        }
      }

      // Author (P11S1) Reasonable Development: predicted winner tucks Trump Card into Bag!
      for (const pl of s.players) {
        if (pl.mods?.authorPredictedWinnerId != null && winner && pl.mods.authorPredictedWinnerId === winner.id) {
          pl.mods.authorScriptTrue = true;
          if (s.trumpCard) {
            const tc = s.trumpCard;
            const maxP = pl.mods?.maxBag || 3;
            if (pl.bag.length < maxP) {
              pl.bag.push(tc);
              s.logs = addLog(s.logs, `AUTHOR! Script came true — ${pl.name} tucked ${cardShortName(tc)} into Bag!`, 'gold', `${pCode(pl.id)}: authorTuck(+/${cardCode(tc)})`);
            } else {
              pl.hand.push(tc);
              s.logs = addLog(s.logs, `AUTHOR! Script came true — ${pl.name} claimed ${cardShortName(tc)}!`, 'gold', `${pCode(pl.id)}: authorTake(+${cardCode(tc)})`);
            }
            const r = drawCardsFromDeck(s, 1);
            s.deck = r.deck; s.grave = r.grave;
            s.trumpCard = r.drawn[0] || null;
          }
        }
      }

      // Strength S9 Warrior: if you lose a trick, take the winning card into Hand!
      let winTaken = false;
      for (const pl of s.players) {
        if (pl.id !== winner.id && pl.mods.warriorTakeWinner && !winPlay.absorbed && !winTaken) {
          pl.hand.push(winPlay.card);
          winPlay.absorbed = true;
          winTaken = true;
          s.logs = addLog(s.logs, `WARRIOR! ${pl.name} lost the trick and claimed ${cardShortName(winPlay.card)} into Hand!`, 'emerald', `${pCode(pl.id)}: (+${cardCode(winPlay.card)})`);
        }
      }
      // Emperor S6 Baron of Corruption: take 1 played trick card into Bag!
      for (const pl of s.players) {
        if (pl.mods.baronBag && pl.bag.length < (pl.mods.maxBag || 3)) {
          const avail = s.trickPlays.filter(tp => !tp.absorbed);
          const pickTp = avail.find(tp => tp.card.type === 'minor' && (tp.card.rank === 10 || tp.card.rank <= pl.seq)) || avail[0];
          if (pickTp) {
            pl.bag.push(pickTp.card);
            pickTp.absorbed = true;
            s.logs = addLog(s.logs, `BARON OF CORRUPTION! ${pl.name} tucked ${cardShortName(pickTp.card)} from the trick into Bag!`, 'gold', `${pCode(pl.id)}: (+/${cardCode(pickTp.card)})`);
          }
        }
      }

      // Centralized Trick-Win Acting Evaluation (all 198 sequences via src/engine/acting.js!)
      const twDigToks = [];
      for (const pl of s.players) {
        evaluatePlayerActing(s, pl, 'TRICK_WIN', { winnerId: winner?.id, card: winPlay?.card }, twDigToks);
      }
      if (twDigToks.length > 0) {
        s.logs = addLog(s.logs, `DIGESTED: ${twDigToks.join(', ')}`, 'emerald', twDigToks.join(', '));
      }

      s.phase = 'TRICK_REWARD';
    }

    return s;
  }

  // Trick Winner Reward: Option 1 (Take Trump) or Option 2 (Suit-Guess Gamble)
  function resolveTrickReward(state, choice, guessedSuits = []) {
    let s = {
      ...state,
      players: state.players.map(p => ({ ...p, hand: [...p.hand], bag: [...p.bag], mods: { ...(p.mods || {}) } })),
      deck: [...state.deck],
      grave: [...state.grave]
    };
    const winner = s.players[s.trickWinnerId];

    if (choice === 'take_trump') {
      if (s.trumpCard) {
        winner.hand.push(s.trumpCard);
        s.logs = addLog(s.logs, `${winner.name} claimed the Trump Card (${cardShortName(s.trumpCard)}).`, 'emerald', `T${s.round}& ${pCode(winner.id)}: ?0 (+${cardCode(s.trumpCard)})`);
        s.trumpCard = null;
      }
    } else if (choice === 'gamble') {
      const revealed = [];
      let foundMinor = null;
      while (s.deck.length > 0 && !foundMinor) {
        const top = s.deck.shift();
        revealed.push(top);
        if (top.type === 'minor') foundMinor = top;
      }
      const success = foundMinor && guessedSuits.includes(foundMinor.suit);
      if (success) {
        sfx.ascend();
        const claimedTrump = s.trumpCard;
        winner.hand.push(...revealed);
        if (claimedTrump) winner.hand.push(claimedTrump);
        s.trumpCard = null;
        const wonCodes = [...revealed, ...(claimedTrump ? [claimedTrump] : [])].map(c => '+' + cardCode(c)).join(',');
        winner.mods.wonGamble = true;
        const gToks = [];
        evaluatePlayerActing(s, winner, 'GAMBLE', {}, gToks);
        const digSuffix = gToks.length > 0 ? `, ${gToks.join(', ')}` : '';
        s.logs = addLog(
          s.logs,
          `SEER GAMBLE WON! ${winner.name} guessed ${guessedSuits.map(x => SUIT_META[x].name).join('/')} and scooped ${revealed.length} revealed card(s) + Trump!${gToks.length > 0 ? ' DIGESTED ✓!' : ''}`,
          'emerald',
          `T${s.round}& ${pCode(winner.id)}: ?${guessedSuits.map(suitCode).join('/')} (${wonCodes})${digSuffix}`
        );
      } else {
        sfx.error();
        s.grave.unshift(...revealed);
        if (s.trumpCard) s.grave.unshift(s.trumpCard);
        s.trumpCard = null;
        s.logs = addLog(
          s.logs,
          `SEER GAMBLE MISSED! Revealed ${foundMinor ? cardShortName(foundMinor) : 'nothing'} — all cards sent to Grave.`,
          'danger',
          `T${s.round}& ${pCode(winner.id)}: ?${guessedSuits.map(suitCode).join('/')} ()`
        );
      }
    }

    // Move remaining played trick cards to Grave (skip cards claimed by Warrior/Baron/Paladin)
    for (const p of s.trickPlays) {
      if (!p.absorbed) s.grave.unshift(p.card);
    }
    s.trickPlays = [];

    // Canonical End-of-Round Acting Evaluation (all 198 sequences via src/engine/acting.js!)
    const eorToks = [];
    evaluateEndOfRoundActing(s, eorToks);
    if (eorToks.length > 0) {
      if (s.players[0]?.actingDone) sfx.digest();
      s.logs = addLog(s.logs, `END-OF-ROUND DIGESTED: ${eorToks.join(', ')}`, 'emerald', `E${s.round}: ${eorToks.join(', ')}`);
    }

    s.phase = 'ASCEND';
    s.logs = addLog(s.logs, `Phase 5: Ascension Phase — spend Bag ingredients to Ascend, or proceed to next round.`, 'info', `A${s.round}=`, { newPhase: true });

    // AI Ascension check — Unified Netlist AI (supports Ascend Chaos + remaining-Bag-aware subset selection!)
    for (const p of s.players) {
      if (!p.isHuman && !p.mods.ascendLocked && !p.ascendedThisRound && p.seq > 0) {
        for (let iter = 0; iter < 3; iter++) {
          const curP = s.players[p.id];
          if (!curP || curP.ascendedThisRound || curP.seq <= 0) break;
          const dec = decideLiveNetlistCommand(s, p.id, 'ASCEND');
          const opt = dec?.chosenOption;
          if (!opt || opt.category === 'phase') break;
          if (opt.category === 'chaos') {
            const m = opt.cmd.match(/!X(\d+)(?:\(#(\d+)\))?/);
            const cid = m ? Number(m[1]) : null;
            const tid = m && m[2] ? Number(m[2]) - 1 : null;
            const maj = cid != null ? curP.hand.find(c => c.type === 'major' && c.majorId === cid) : null;
            if (!maj) break;
            s = resolveChaosEvent(s, p.id, maj, tid);
            if (s.pendingInteraction || s.winnerId !== null) return s;
          } else if (opt.category === 'ascend') {
            const codes = opt.meta?.cards || [];
            const pool = curP.mods.handAscend ? [...curP.bag, ...curP.hand] : curP.bag;
            const pickedUids = [];
            const used = new Set();
            for (const code of codes) {
              const hit = pool.find(c => cardCode(c) === code && !used.has(c.uid));
              if (hit) { used.add(hit.uid); pickedUids.push(hit.uid); }
            }
            if (pickedUids.length === codes.length && pickedUids.length > 0) {
              s = performAscension(s, p.id, pickedUids);
              if (s.winnerId !== null) return s;
            }
            break;
          } else {
            break;
          }
        }
      }
    }
    return s;
  }

  function performAscension(state, playerId, cardUids) {
    let s = {
      ...state,
      players: state.players.map(p => ({ ...p, hand: [...p.hand], bag: [...p.bag], mods: { ...p.mods }, exiledBagUids: [...(p.exiledBagUids || [])], pageTrapUids: [...(p.pageTrapUids || [])] })),
      deck: [...state.deck],
      grave: [...state.grave]
    };
    const p = s.players[playerId];
    // Rule: ascend only once per turn/round
    if (p.ascendedThisRound) {
      if (p.isHuman) sfx.error();
      s.logs = addLog(s.logs, `${p.name} already ascended this turn — only one Ascension per turn.`, 'danger');
      return s;
    }
    const pool = p.mods.handAscend ? [...p.bag, ...p.hand] : p.bag;
    const chosen = pool.filter(c => cardUids.includes(c.uid));
    const check = checkAscensionMath(chosen, p.seq, p.mods);
    if (!check.valid) return s;

    // Emperor S9 Lawyer keep-1 loophole & Shepherd S5 ascendedLeeway acting check (exact parity with engine.js!)
    const exactCheck = checkAscensionMath(chosen, p.seq, { ...p.mods, mathLeeway: 0, planterPerCardLeeway: 0 });
    const usedLeeway = !exactCheck.valid && !!p.mods.lawyerKeepOne;
    if (!exactCheck.valid && ((p.mods.mathLeeway || 0) > 0 || (p.mods.planterPerCardLeeway || 0) > 0)) {
      p.mods.ascendedLeeway = true;
      evaluatePlayerActing(s, p, 'ASCEND', {}, []);
    }
    const keepCard = usedLeeway && chosen.length > 0 ? chosen[0] : null;
    const spentCards = keepCard ? chosen.filter(c => c.uid !== keepCard.uid) : chosen;
    const spentSet = new Set(spentCards.map(c => c.uid));
    const spentCodes = new Set(spentCards.map(cardCode));
    p.bag = p.bag.filter(c => !spentSet.has(c.uid));
    p.hand = p.hand.filter(c => !spentSet.has(c.uid));
    p.exiledBagUids = (p.exiledBagUids || []).filter(u => !spentSet.has(u) && !spentCodes.has(u));
    p.pageTrapUids = (p.pageTrapUids || []).filter(u => !spentSet.has(u) && !spentCodes.has(u));
    s.grave.unshift(...spentCards);
    if (keepCard) s.logs = addLog(s.logs, `LAWYER LOOPHOLE! ${p.name} kept ${cardShortName(keepCard)} in their Bag!`, 'gold');

    const digested = p.actingDone;
    const undigestedCost = getUndigestedCost(p); // 4-round decay: 3 -> 2 -> 1 -> 0 (Free!)
    const oldSeq = p.seq;
    p.seq = oldSeq - 1;
    p.seqRounds = 0;
    p.actingDone = false;
    p.safeRoundsCount = 0;
    p.ascendedThisRound = true;
    // Rule: sequence ability once per turn — do NOT refresh abilityUsed on ascend
    p.abilityCastsThisSeq = 0;

    sfx.ascend();

    if (p.seq === 0) {
      s.winnerId = p.id;
      s.logs = addLog(s.logs, `APOTHEOSIS! ${p.name} ascended to SEQUENCE 0 (${PATHWAYS[p.pathwayId].arcana}) and WON THE GAME!`, 'gold', `${pCode(p.id)}: @q0 (WIN)`);
      return s;
    }

    if (digested) {
      const r = drawCardsFromDeck(s, 1);
      s.deck = r.deck; s.grave = r.grave;
      p.hand.push(...r.drawn);
      const spentStr = formatSpentBagCodes(spentCards, oldSeq, p.mods);
      const drawStr = r.drawn.map(c => '+' + cardCode(c)).join(',');
      s.logs = addLog(s.logs, `SAFE ASCENSION! ${p.name} digested Seq ${oldSeq} → Seq ${p.seq} (${PATHWAYS[p.pathwayId].seqs[p.seq].name}) and drew +1 card!`, 'emerald', `${pCode(p.id)}: @q${p.seq} (${spentStr}${drawStr ? ', ' + drawStr : ''})`);
    } else if (undigestedCost === 0) {
      const spentStrF = formatSpentBagCodes(spentCards, oldSeq, p.mods);
      s.logs = addLog(s.logs, `GRADUAL ASCENSION! ${p.name} advanced to Seq ${p.seq} for FREE (4th round at Seq ${oldSeq})!`, 'info', `${pCode(p.id)}: @q${p.seq}* (${spentStrF}, free)`);
    } else {
      if (p.isHuman && p.hand.length > 0) {
        const cnt = Math.min(undigestedCost, p.hand.length);
        if (p.hand.length < undigestedCost) p.skipNextTurn = true;
        s.pendingInteraction = { type: 'CHOOSE_DISCARD', count: cnt, destination: 'grave', selectedUids: [], appendEffect: true, effectPrefix: '', reason: `Reckless (Undigested) Ascension to Seq ${p.seq} (cost ${undigestedCost}) — choose ${cnt} Hand card(s) to discard.` };
        const spentStrH = formatSpentBagCodes(spentCards, oldSeq, p.mods);
        s.logs = addLog(s.logs, `RECKLESS ASCENSION! ${p.name} advanced Undigested to Seq ${p.seq} (cost ${undigestedCost}) — choose ${cnt} Hand card(s) to discard.`, 'danger', `${pCode(p.id)}: @q${p.seq}* (${spentStrH})`);
      } else {
        let dropped = 0;
        for (let i = 0; i < undigestedCost; i++) {
          if (p.hand.length === 0) {
            p.skipNextTurn = true;
            break;
          }
          const dIdx = p.isHuman ? p.hand.length - 1 : pickDiscardCardIdx(p.hand, p.seq);
          s.grave.unshift(p.hand.splice(dIdx, 1)[0]);
          dropped++;
        }
        const spentStrU = formatSpentBagCodes(spentCards, oldSeq, p.mods);
        s.logs = addLog(
          s.logs,
          `RECKLESS ASCENSION! ${p.name} advanced Undigested to Seq ${p.seq} (cost ${undigestedCost}) and lost ${dropped} Hand card(s)${p.skipNextTurn ? ' (LOSES NEXT TURN!)' : ''}!`,
          'danger',
          `${pCode(p.id)}: @q${p.seq}* (${spentStrU}, -${dropped}H)`
        );
      }
    }

    return s;
  }

  function advanceToNextRound(state) {
    const humanP = state.players[0];
    const humanCap = getHandLimit(humanP.seq, handLimitMode);
    if (humanP && humanP.isHuman && humanP.hand.length > humanCap) {
      const excess = humanP.hand.length - humanCap;
      return {
        ...state,
        pendingInteraction: {
          type: 'CHOOSE_DISCARD',
          count: excess,
          destination: 'grave',
          selectedUids: [],
          afterAction: 'NEXT_ROUND',
          reason: `End-of-Round Hand Limit (${humanCap}): choose ${excess} excess card(s) to discard.`
        }
      };
    }
    let deck = [...state.deck];
    let grave = [...state.grave];
    let logs = [...state.logs];
    const nextPlayers = state.players.map(p => {
      const hand = [...p.hand];
      const cap = getHandLimit(p.seq, handLimitMode);
      let trimmed = 0;
      while (hand.length > cap) {
        grave.unshift(hand.pop());
        trimmed++;
      }
      if (trimmed > 0) {
        logs = addLog(logs, `HAND LIMIT (${cap}): ${p.name} discarded ${trimmed} excess card(s) to Grave.`, 'muted', `${pCode(p.id)}: (-${trimmed}H cap)`);
      }
      // End-of-round deferred draws (Shadow Ascetic P12S7, Guardian P8S5, Dawn Paladin P8S6)
      const deferredDraws =
        (p.mods?.shadowAsceticEndDraw ? 1 : 0) +
        (p.mods?.guardianEndDraw && !p.bagLostThisRound && !p.lostCardThisRound ? 1 : 0) +
        (p.mods?.paladinEndDraw && !p.bagLostThisRound ? 1 : 0);
      if (deferredDraws > 0) {
        const r = drawCardsFromDeck({ deck, grave }, deferredDraws);
        deck = r.deck; grave = r.grave;
        hand.push(...r.drawn);
        if (r.drawn.length > 0) {
          logs = addLog(logs, `END-OF-ROUND DRAW: ${p.name} drew ${r.drawn.length} card(s)!`, 'emerald', `${pCode(p.id)}: (${r.drawn.map(c => '+' + cardCode(c)).join(',')})`);
        }
      }
      const mentalBreak = !p.skippedThisRound && hand.length === 0;
      if (mentalBreak) {
        logs = addLog(logs, `${p.name} ended the round with 0 cards — loses next turn (draws 2)!`, 'danger');
      }
      return {
        ...p,
        hand,
        seqRounds: (!p.ascendedThisRound && p.seq > 0) ? (p.seqRounds || 0) + 1 : (p.seqRounds || 0),
        skipNextTurn: p.skippedThisRound ? false : (p.skipNextTurn || mentalBreak),
        skippedThisRound: false
      };
    });
    const s = {
      ...state,
      round: state.round + 1,
      dealerIdx: (state.dealerIdx + 1) % state.players.length,
      players: nextPlayers,
      deck,
      grave,
      revealed: {},
      logs: addLog(logs, `--- Round ${state.round + 1} Begins ---`, 'info', `A${state.round}&`)
    };
    return beginRoundDraw(s);
  }

  // ============================================================================
  // 6. AI TURN AUTOMATION EFFECT
  // ============================================================================
  useEffect(() => {
    if (screen !== 'playing' || !game || game.winnerId !== null) return;
    if (game.pendingInteraction) return;

    // Draft Phase AI
    if (game.phase === 'DRAFT') {
      const currentDrafterId = game.draftOrder[game.draftTurnIdx];
      const drafter = game.players[currentDrafterId];
      if (!drafter) return;

      if (!drafter.isHuman) {
        aiTimerRef.current = setTimeout(() => {
          setGame(prev => {
            if (!prev || prev.phase !== 'DRAFT') return prev;
            const dId = prev.draftOrder[prev.draftTurnIdx];
            const p = prev.players[dId];
            if (!p || p.isHuman) return prev;
            let s = {
              ...prev,
              players: prev.players.map(x => ({ ...x, hand: [...x.hand], mods: { ...(x.mods || {}) } })),
              centerDraft: [...prev.centerDraft]
            };
            // Draft via Unified Netlist AI (NN Small/Medium/Large & Heuristic D1-D6)
            const dec = decideLiveNetlistCommand(s, dId, 'DRAFT');
            const pickCode = dec?.chosenOption?.meta?.cardCode;
            const pick = (pickCode && s.centerDraft.find(c => cardCode(c) === pickCode)) || s.centerDraft[0];
            s.centerDraft = s.centerDraft.filter(c => c.uid !== pick.uid);
            s.players[dId].hand.push(pick);
            const pendingTrump = s.centerDraft[s.centerDraft.length - 1];
            if (pendingTrump && getCardSuit(pick) === getCardSuit(pendingTrump)) s.players[dId].mods.draftedTrump = true;
            const dToks = [];
            evaluatePlayerActing(s, s.players[dId], 'DRAFT', { card: pick }, dToks);
            const dSuf = dToks.length > 0 ? ` (${dToks.join(', ')})` : '';
            s.logs = addLog(s.logs, `${p.name} drafted ${cardShortName(pick)}.`, 'muted', `${pCode(dId)}: D+${cardCode(pick)}${dSuf}`);
            s.draftTurnIdx++;
            if (s.draftTurnIdx >= s.draftOrder.length) {
              return startTrickPhase(s);
            }
            return s;
          });
        }, 420);
      }
      return;
    }

    // Trick Phase AI
    if (game.phase === 'TRICK') {
      const activeId = game.trickOrder[game.trickTurnIdx];
      const active = game.players[activeId];
      if (!active) return;

      if (active.skipNextTurn) {
        aiTimerRef.current = setTimeout(() => {
          setGame(prev => {
            if (!prev || prev.phase !== 'TRICK') return prev;
            let s = { ...prev, trickTurnIdx: prev.trickTurnIdx + 1 };
            if (s.trickTurnIdx >= s.trickOrder.length) {
              const winPlay = evaluateTrickWinner(s.trickPlays, s.trumpCard, s.roundMods);
              s.trickWinnerId = winPlay ? winPlay.playerId : 0;
              s.phase = 'TRICK_REWARD';
            }
            return s;
          });
        }, 300);
        return;
      }

      if (!active.isHuman) {
        aiTimerRef.current = setTimeout(() => {
          setGame(prev => {
            if (!prev || prev.phase !== 'TRICK') return prev;
            const aId = prev.trickOrder[prev.trickTurnIdx];
            const p = prev.players[aId];
            if (!p || p.isHuman) return prev;
            let s = prev;

            // Execute up to 4 pre-play Netlist commands (Ability / Instant Chaos) followed by Trick Card Play
            for (let iter = 0; iter < 5; iter++) {
              const currP = s.players[aId];
              if (!currP || currP.hand.length === 0) {
                const nextIdx = s.trickTurnIdx + 1;
                let nextS = { ...s, trickTurnIdx: nextIdx };
                if (nextS.trickTurnIdx >= nextS.trickOrder.length) {
                  const winPlay = evaluateTrickWinner(nextS.trickPlays, nextS.trumpCard, nextS.roundMods);
                  nextS.trickWinnerId = winPlay ? winPlay.playerId : 0;
                  nextS.phase = 'TRICK_REWARD';
                }
                return nextS;
              }

              const dec = decideLiveNetlistCommand(s, aId, 'TRICK');
              const opt = dec?.chosenOption;
              if (!opt) break;

              if (opt.category === 'ability') {
                const targetId = opt.meta?.targetId ?? null;
                s = executeSequenceAbility(s, aId, targetId);
                if (s.pendingInteraction || s.phase !== 'TRICK' || s.winnerId !== null || s.trickOrder[s.trickTurnIdx] !== aId) return s;
                continue;
              }
              if (opt.category === 'chaos') {
                const m = opt.cmd.match(/!X(\d+)(?:\(#(\d+)\))?/);
                const cid = m ? Number(m[1]) : null;
                const tid = m && m[2] ? Number(m[2]) - 1 : null;
                const maj = cid != null ? currP.hand.find(c => c.type === 'major' && c.majorId === cid) : null;
                if (!maj) break;
                s = resolveChaosEvent(s, aId, maj, tid);
                if (s.pendingInteraction || s.phase !== 'TRICK' || s.winnerId !== null) return s;
                continue;
              }
              if (opt.category === 'play') {
                const chosenCard = currP.hand.find(c => cardCode(c) === opt.meta?.cardCode) || currP.hand[0];
                const oppsLive = s.players.filter(x => x.id !== aId && !x.skippedThisRound);
                const bestTargetId = opt.meta?.targetId != null
                  ? opt.meta.targetId
                  : (oppsLive.length > 0 ? oppsLive.sort((a, b) => a.seq - b.seq)[0].id : null);
                return playTrickCard(s, aId, chosenCard, bestTargetId);
              }
              break;
            }

            const fallbackP = s.players[aId];
            if (!fallbackP || fallbackP.hand.length === 0) return s;
            const oppsLive = s.players.filter(x => x.id !== aId && !x.skippedThisRound);
            const bestTarget = oppsLive.length === 0 ? null : oppsLive.sort((a, b) => a.seq - b.seq)[0];
            return playTrickCard(s, aId, fallbackP.hand[0], bestTarget ? bestTarget.id : null);
          });
        }, 620);
      }
      return;
    }

    // Trick Reward AI — Unified Netlist AI (NN Small/Medium/Large & Heuristic D1-D6)
    if (game.phase === 'TRICK_REWARD') {
      const winner = game.players[game.trickWinnerId];
      if (winner && !winner.isHuman) {
        aiTimerRef.current = setTimeout(() => {
          setGame(prev => {
            if (!prev || prev.phase !== 'TRICK_REWARD') return prev;
            const w = prev.players[prev.trickWinnerId];
            if (!w || w.isHuman) return prev;
            const dec = decideLiveNetlistCommand(prev, w.id, 'TRICK_REWARD');
            const cmd = dec?.cmd || '';
            if (cmd && !cmd.endsWith('?0') && cmd.includes('?')) {
              const suitMap = { S: 'swords', W: 'wands', P: 'pentacles', C: 'cups' };
              const guessed = cmd.split('?')[1].split('/').map(k => suitMap[k]).filter(Boolean);
              if (guessed.length > 0) return resolveTrickReward(prev, 'gamble', guessed);
            }
            return resolveTrickReward(prev, 'take_trump');
          });
        }, 650);
      }
    }

    // Spectator: auto-advance Ascension window (AI already attempted ascends in resolveTrickReward)
    if (game.phase === 'ASCEND' && game.spectatorMode) {
      aiTimerRef.current = setTimeout(() => {
        setGame(prev => {
          if (!prev || prev.phase !== 'ASCEND' || !prev.spectatorMode) return prev;
          return advanceToNextRound(prev);
        });
      }, 700);
    }
  }, [game, screen, aiBrainMode, ascentLookaheadDepth, handLimitMode]);

  // 5-Second Auto-Pass Countdown for Human Interrupt Window
  useEffect(() => {
    if (screen !== 'playing' || !game || game.pendingInteraction?.type !== 'INTERRUPT') return;
    setInterruptSecLeft(5);
    const interval = setInterval(() => {
      setInterruptSecLeft(prev => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [screen, game?.pendingInteraction?.type, game?.pendingInteraction?.card?.uid]);

  useEffect(() => {
    if (screen === 'playing' && game?.pendingInteraction?.type === 'INTERRUPT' && interruptSecLeft === 0) {
      handleInterruptDecision(false);
    }
  }, [interruptSecLeft, screen, game?.pendingInteraction?.type]);

  // Check for winner transition & auto-save completed match to Past Game History
  // Only auto-jump from the live/spectate table — never bounce back from sim/setup/replay
  useEffect(() => {
    if (game && game.winnerId !== null && screen === 'playing') {
      const sig = `${game.round}_${game.winnerId}_${game.logs.length}`;
      if (lastSavedGameRef.current !== sig) {
        lastSavedGameRef.current = sig;
        saveGameToHistory(game);
      }
      setScreen('gameover');
    }
  }, [game, screen, saveGameToHistory]);

  // Netlist Replay auto-play timer
  useEffect(() => {
    if (screen !== 'replay' || !replayPlaying) return;
    if (replayStep >= replayFrames.length - 1) {
      setReplayPlaying(false);
      return;
    }
    const t = setTimeout(() => setReplayStep(s => Math.min(replayFrames.length - 1, s + 1)), replaySpeedMs);
    return () => clearTimeout(t);
  }, [screen, replayPlaying, replayStep, replayFrames.length, replaySpeedMs]);

  // ============================================================================
  // 7. HUMAN INTERACTION HANDLERS
  // ============================================================================
  const human = game?.players[0];
  const humanPathway = human ? PATHWAYS[human.pathwayId] : null;
  const humanSeqData = human && human.seq > 0 ? humanPathway.seqs[human.seq] : null;

  const isHumanDraftTurn = !!human?.isHuman && game?.phase === 'DRAFT' && game.draftOrder[game.draftTurnIdx] === 0;
  const isHumanTrickTurn = !!human?.isHuman && game?.phase === 'TRICK' && game.trickOrder[game.trickTurnIdx] === 0 && !game.pendingInteraction;
  const isHumanRewardTurn = !!human?.isHuman && game?.phase === 'TRICK_REWARD' && game.trickWinnerId === 0;

  const leadSuit = game?.trickPlays[0]?.effSuit || null;
  const humanHasLeadSuit = useMemo(() => {
    if (!human || !leadSuit) return false;
    if (human.mods.countsAsTrump) return false;
    return human.hand.some(c => getCardSuit(c) === leadSuit);
  }, [human, leadSuit]);

  const handleHumanBagAdd = (card) => {
    if (!game || game.phase !== 'BAG_ADD') return;
    const maxP = human.mods.maxBag || 3;
    if (human.bag.length >= maxP) return;
    sfx.cardFlip();
    setGame(prev => {
      let s = {
        ...prev,
        players: prev.players.map(p => ({ ...p, hand: [...p.hand], bag: [...p.bag], mods: { ...(p.mods || {}) } }))
      };
      const h = s.players[0];
      if (h.bag.length >= (h.mods.maxBag || 3)) return prev;
      h.hand = h.hand.filter(c => c.uid !== card.uid);
      h.bag.push(card);
      h.mods.tuckedThisRound = (h.mods.tuckedThisRound || 0) + 1;
      const tuckToks = [];
      evaluatePlayerActing(s, h, 'BAG_TUCK', { card }, tuckToks);
      if (tuckToks.length > 0) sfx.digest();
      const tSuf = tuckToks.length > 0 ? ` (${tuckToks.join(', ')})` : '';
      s.logs = addLog(s.logs, `You tucked ${cardShortName(card)} into your Bag (${h.bag.length}/${h.mods.maxBag || 3}).${tuckToks.length > 0 ? ' DIGESTED ✓!' : ''}`, tuckToks.length > 0 ? 'emerald' : 'info', `#1: +/${cardCode(card)}${tSuf}`);
      return s;
    });
  };

  const handleHumanBagDiscard = (card) => {
    if (!game || game.phase !== 'BAG_ADD') return;
    sfx.cardFlip();
    setGame(prev => {
      let s = {
        ...prev,
        players: prev.players.map(p => ({ ...p, bag: [...p.bag] })),
        grave: [card, ...prev.grave]
      };
      s.players[0].bag = s.players[0].bag.filter(c => c.uid !== card.uid);
      s.logs = addLog(s.logs, `Discarded ${cardShortName(card)} from your Bag to the Grave.`, 'muted', `#1: -/${cardCode(card)}`);
      return s;
    });
  };

  const handleHumanDraft = (card) => {
    if (!isHumanDraftTurn) return;
    sfx.cardFlip();
    setGame(prev => {
      let s = {
        ...prev,
        players: prev.players.map(p => ({ ...p, hand: [...p.hand], mods: { ...(p.mods || {}) } })),
        centerDraft: prev.centerDraft.filter(c => c.uid !== card.uid)
      };
      const h = s.players[0];
      h.hand.push(card);
      const pendingTrump = s.centerDraft[s.centerDraft.length - 1];
      if (pendingTrump && getCardSuit(card) === getCardSuit(pendingTrump)) h.mods.draftedTrump = true;
      const draftToks = [];
      evaluatePlayerActing(s, h, 'DRAFT', { card }, draftToks);
      if (draftToks.length > 0) sfx.digest();
      const dSuf = draftToks.length > 0 ? ` (${draftToks.join(', ')})` : '';
      s.logs = addLog(s.logs, `You drafted ${cardShortName(card)}.${draftToks.length > 0 ? ' DIGESTED ✓!' : ''}`, 'emerald', `#1: D+${cardCode(card)}${dSuf}`);
      s.draftTurnIdx++;
      if (s.draftTurnIdx >= s.draftOrder.length) {
        return startTrickPhase(s);
      }
      return s;
    });
  };

  const getCardDescription = (card) => {
    if (!card) return '';
    if (card.type === 'major') {
      const pw = PATHWAYS[card.majorId];
      return `Event: ${pw?.chaosDesc || ''} (Recycle +${card.majorId} Grave→Deck)`;
    }
    const suitAction = card.suit === 'swords' ? 'Destroy 1 opponent Bag card'
      : card.suit === 'wands' ? 'Force 1 opponent discard'
      : card.suit === 'pentacles' ? 'Draw 1 card'
      : 'Take top Grave card';
    let cardAction = '';
    if (card.rank === 14) cardAction = `Reveal opponent Hand & steal 1 ${SUIT_META[card.suit]?.name}`;
    else if (card.rank === 13) cardAction = 'Block an incoming discard (Wand)';
    else if (card.rank === 12) cardAction = 'Block an incoming Bag attack (Sword)';
    else if (card.rank === 11) cardAction = 'Bag Trap — counter-steal 1 card when hit by Sword';
    else if (card.rank === 10) cardAction = 'Overrides Trump Suit; Wildcard (1–9) in Bag';
    else if (card.rank === 1) cardAction = 'Beats 10 of same Suit';
    return cardAction ? `Suit Action: ${suitAction} • Card Action: ${cardAction}` : `Suit Action: ${suitAction}`;
  };

  const handleHumanCardClick = (card) => {
    if (!game || game.spectatorMode || game.pendingInteraction) return;
    setSelectedHandUid(prev => (prev === card.uid ? null : card.uid));
  };

  const executeHumanCardAction = (card, actionType) => {
    if (!game || game.spectatorMode || game.pendingInteraction || !card) return;
    setSelectedHandUid(null);
    const activeOpps = game.players.filter(o => !o.isHuman && !o.skippedThisRound);

    if (actionType === 'bag') {
      handleHumanBagAdd(card);
      return;
    }
    if (actionType === 'instant_chaos' && card.type === 'major') {
      const needsTgt = TARGETED_CHAOS_TAGS.has(PATHWAYS[card.majorId]?.chaosTag);
      if (needsTgt && activeOpps.length >= 1) {
        setGame(prev => ({ ...prev, pendingInteraction: { type: 'TARGET_CHAOS', card } }));
      } else {
        setGame(prev => resolveChaosEvent(prev, 0, card, null));
      }
      return;
    }
    if (actionType === 'instant_face' && (card.rank === 12 || card.rank === 13)) {
      const needsTgt = card.suit === 'swords' || card.suit === 'wands';
      if (needsTgt && activeOpps.length >= 1) {
        setGame(prev => ({ ...prev, pendingInteraction: { type: 'TARGET_INSTANT_FACE', card } }));
      } else {
        setGame(prev => {
          let s = { ...prev, players: prev.players.map(p => ({ ...p, hand: [...p.hand], bag: [...p.bag], mods: { ...p.mods } })), deck: [...prev.deck], grave: [...prev.grave] };
          s.players[0].hand = s.players[0].hand.filter(c => c.uid !== card.uid);
          s.logs = addLog(s.logs, `INSTANT! You cast ${cardShortName(card)}.`, 'emerald', instantCastCode(s.players[0], cardCode(card)));
          applyInstantFaceSuitAction(s, s.players[0], null, card);
          s.grave.unshift(card);
          return s;
        });
      }
      return;
    }
    if (actionType === 'trick' && isHumanTrickTurn) {
      // Ocean Songster (P5S5): enforce forced trick card if present in Hand!
      const forcedUid = human?.mods?.forcedTrickCardUid;
      const forcedCard = forcedUid ? human.hand.find(c => c.uid === forcedUid || cardCode(c) === forcedUid) : null;
      if (forcedCard && card.uid !== forcedCard.uid) {
        sfx.error();
        setGame(prev => ({
          ...prev,
          logs: addLog(prev.logs, `OCEAN SONGSTER COMPULSION! You must play ${cardShortName(forcedCard)} into this trick!`, 'danger')
        }));
        return;
      }
      const needsTgt = card.type === 'major'
        ? TARGETED_CHAOS_TAGS.has(PATHWAYS[card.majorId]?.chaosTag)
        : (card.suit === 'swords' || card.suit === 'wands' || card.rank === 14);
      if (needsTgt && activeOpps.length >= 1) {
        setGame(prev => ({ ...prev, pendingInteraction: { type: 'TARGET_CARD', card } }));
      } else {
        setGame(prev => playTrickCard(prev, 0, card, null));
      }
    }
  };

  const handleHumanAbility = () => {
    if (!game || game.spectatorMode || !human || human.abilityUsed || game.pendingInteraction) return;
    const seqObj = PATHWAYS[human.pathwayId]?.seqs[human.seq];
    const needsTarget = seqObj && TARGETED_ABILITY_TAGS.has(seqObj.tag);
    const activeOpps = game.players.filter(o => !o.isHuman && !o.skippedThisRound);
    const isRecast = !!human.actingDone;
    if (isRecast && human.hand.length > 1) {
      setGame(prev => ({
        ...prev,
        pendingInteraction: {
          type: 'CHOOSE_DISCARD',
          count: 1,
          destination: 'grave',
          selectedUids: [],
          afterAction: needsTarget && activeOpps.length >= 1 ? 'TARGET_ABILITY' : 'CAST_ABILITY',
          needsTarget,
          reason: `Sanity Recast Cost for ${seqObj?.name}: choose 1 Hand card to discard.`
        }
      }));
      return;
    }
    if (needsTarget && activeOpps.length >= 1) {
      setGame(prev => ({ ...prev, pendingInteraction: { type: 'TARGET_ABILITY' } }));
    } else {
      setGame(prev => executeSequenceAbility(prev, 0, null));
    }
  };

  // mode: 'pass' | 'block' | 'major' | 'ability' | 'figurine'
  const handleInterruptDecision = (mode = 'pass', chosen = null) => {
    if (!game?.pendingInteraction || game.pendingInteraction.type !== 'INTERRUPT') return;
    const pi = game.pendingInteraction;
    const { attackerId, card, attackType, source, discardCount, reason } = pi;
    // Back-compat: handleInterruptDecision(true, card) / (false)
    const resolvedMode = mode === true ? 'block' : mode === false ? 'pass' : mode;
    const blockCard = resolvedMode === 'block' ? (chosen || pi.blockCard) : null;
    const majorCard = resolvedMode === 'major' ? chosen : null;
    setGame(prev => {
      let s = {
        ...prev,
        pendingInteraction: null,
        players: prev.players.map(p => ({ ...p, hand: [...p.hand], bag: [...p.bag], mods: { ...p.mods } })),
        deck: [...prev.deck],
        grave: [...prev.grave],
        roundMods: { ...prev.roundMods }
      };
      const resumeAttack = (st) => {
        if (source === 'chaos_discard') {
          const cnt = Math.min(discardCount || 1, st.players[0].hand.length);
          if (cnt > 0 && !st.players[0].mods.handImmune && !st.roundMods.cancelSuitActions) {
            st.pendingInteraction = { type: 'CHOOSE_DISCARD', count: cnt, destination: 'grave', selectedUids: [], appendEffect: true, effectPrefix: '#1: ', reason: reason || `Choose ${cnt} card(s) to discard.` };
          }
          return st;
        }
        return playTrickCard(st, attackerId, card, 0, true);
      };

      if (resolvedMode === 'figurine' && s.players[0].mods.clownFigurine) {
        return {
          ...s,
          pendingInteraction: {
            type: 'FIGURINE_SWAP',
            attackerId,
            card,
            attackType,
            source,
            handUid: null,
            bagUid: null
          }
        };
      }

      if (resolvedMode === 'block' && blockCard) {
        const activeOpps = s.players.filter(o => !o.isHuman && !o.skippedThisRound);
        if ((blockCard.suit === 'swords' || blockCard.suit === 'wands') && activeOpps.length >= 1) {
          return {
            ...s,
            pendingInteraction: {
              type: 'TARGET_INTERRUPT_SUIT',
              attackerId,
              card,
              attackType,
              source,
              blockCard
            }
          };
        }
        sfx.shieldBlock();
        s.players[0].hand = s.players[0].hand.filter(c => c.uid !== blockCard.uid);
        if (attackType === 'sword') s.players[0].mods.bagImmune = true;
        if (attackType === 'wand') s.players[0].mods.handImmune = true;
        s.players[0].mods.blockedAttack = true;
        s.logs = addLog(s.logs, `INTERRUPT! You played ${cardShortName(blockCard)} to cancel ${s.players[attackerId]?.name}'s ${attackType}!`, 'emerald', instantCastCode(s.players[0], cardCode(blockCard), `block ${pCode(attackerId)}`));
        applyInstantFaceSuitAction(s, s.players[0], s.players[attackerId], blockCard);
        s.grave.unshift(blockCard);
        const blkToks = [];
        evaluatePlayerActing(s, s.players[0], 'INTERRUPT', { card: blockCard }, blkToks);
        if (blkToks.length > 0) {
          sfx.digest();
          s.logs = addLog(s.logs, `DIGESTED: ${blkToks.join(', ')}`, 'emerald', blkToks.join(', '), { appendEffect: true });
        }
        return resumeAttack(s);
      }

      if (resolvedMode === 'major' && majorCard) {
        const tgt = s.players.find(o => o.id !== 0 && !o.skippedThisRound);
        s = resolveChaosEvent(s, 0, majorCard, tgt ? tgt.id : null);
        if (s.pendingInteraction) {
          s.pendingInteraction = { ...s.pendingInteraction, resumeInterrupt: { attackerId, card, source, discardCount, reason } };
          return s;
        }
        return resumeAttack(s);
      }

      if (resolvedMode === 'ability' && !s.players[0].abilityUsed) {
        const tgt = s.players.find(o => o.id !== 0 && !o.skippedThisRound);
        s = executeSequenceAbility(s, 0, tgt ? tgt.id : null, null, 0, { asInstant: true });
        if (s.pendingInteraction) {
          // Stash resume so ability modal can continue the attack afterward
          s.pendingInteraction = { ...s.pendingInteraction, resumeInterrupt: { attackerId, card, source, discardCount, reason } };
          return s;
        }
        return resumeAttack(s);
      }

      return resumeAttack(s);
    });
  };

  const openAscendModal = () => {
    if (!game || game.phase !== 'ASCEND') return;
    setAscendSelectedUids([]);
    setShowAscendModal(true);
  };

  const toggleAscendCard = (uid) => {
    setAscendSelectedUids(prev => prev.includes(uid) ? prev.filter(x => x !== uid) : [...prev, uid]);
  };

  const confirmHumanAscension = () => {
    setGame(prev => performAscension(prev, 0, ascendSelectedUids));
    setShowAscendModal(false);
    setAscendSelectedUids([]);
  };


  // GLOSSARY_TERMS imported from ./data/glossary.js

  const renderRulebookModal = () => (
    <RulebookModal
      open={showCodex}
      tab={codexTab}
      search={codexSearch}
      pathwayId={codexPathwayId}
      humanPathway={humanPathway}
      human={human}
      onClose={() => setShowCodex(false)}
      onTabChange={setCodexTab}
      onSearchChange={setCodexSearch}
      onPathwayChange={setCodexPathwayId}
    />
  );

  // ============================================================================
  // 8. RENDER: SETUP SCREEN
  // ============================================================================
  if (screen === 'setup') {
    return (
      <SetupScreen
        pickAnyMode={pickAnyMode}
        draftOptions={draftOptions}
        playerCount={playerCount}
        roundLimit={roundLimit}
        handLimitMode={handLimitMode}
        aiBrainMode={aiBrainMode}
        gameHistoryLength={gameHistory.length}
        inspectPathwayId={inspectPathwayId}
        showCodex={showCodex}
        codexTab={codexTab}
        codexSearch={codexSearch}
        codexPathwayId={codexPathwayId}
        onPlayerCount={setPlayerCount}
        onTogglePickAny={() => setPickAnyMode(!pickAnyMode)}
        onRoundLimit={setRoundLimit}
        onHandLimitMode={setHandLimitMode}
        onAiBrainMode={setAiBrainMode}
        onOpenLab={openAbilityLab}
        onOpenReplay={() => setScreen('replay')}
        onOpenTrain={() => setScreen('train')}
        onOpenSim={() => setScreen('sim')}
        onOpenCodex={() => setShowCodex(true)}
        onCloseCodex={() => setShowCodex(false)}
        onCodexTab={setCodexTab}
        onCodexSearch={setCodexSearch}
        onCodexPathway={setCodexPathwayId}
        onRerollDraft={rollDraftOptions}
        onInspectPathway={setInspectPathwayId}
        onCloseInspect={() => setInspectPathwayId(null)}
        onStartGame={startGame}
        onOpenLabForPathway={(id) => {
          setLabPathwayId(id);
          setLabSeq(9);
          setLabState(buildLabSandbox(id, 9));
          setScreen('lab');
        }}
      />
    );
  }

  // ============================================================================
  // 8A2. RENDER: PAST GAME HISTORY & INTERACTIVE NETLIST REPLAY VIEWER
  // ============================================================================
  if (screen === 'replay') {
    return (
      <ReplayScreen
        game={game}
        gameHistory={gameHistory}
        setGameHistory={setGameHistory}
        replayInput={replayInput}
        setReplayInput={setReplayInput}
        replayFrames={replayFrames}
        replayStep={replayStep}
        setReplayStep={setReplayStep}
        replayPlaying={replayPlaying}
        setReplayPlaying={setReplayPlaying}
        replayTitle={replayTitle}
        replaySpeedMs={replaySpeedMs}
        setReplaySpeedMs={setReplaySpeedMs}
        openReplayWithNetlist={openReplayWithNetlist}
        setScreen={setScreen}
      />
    );
  }

  // ============================================================================
  // 8B. RENDER: PLAYABLE BOARD DEMO LAB (MIRRORS MAIN GAME SCREEN)
  // ============================================================================
  if (screen === 'lab' && labState) {
    return (
      <LabScreen
        labState={labState}
        setLabState={setLabState}
        labPathwayId={labPathwayId}
        setLabPathwayId={setLabPathwayId}
        labSeq={labSeq}
        setLabSeq={setLabSeq}
        labChaosId={labChaosId}
        setLabChaosId={setLabChaosId}
        labAudit={labAudit}
        setLabAudit={setLabAudit}
        labAuditTab={labAuditTab}
        setLabAuditTab={setLabAuditTab}
        labAuditSearch={labAuditSearch}
        setLabAuditSearch={setLabAuditSearch}
        setScreen={setScreen}
        setShowCodex={setShowCodex}
        setCodexTab={setCodexTab}
        setCodexPathwayId={setCodexPathwayId}
        buildLabSandbox={buildLabSandbox}
        executeSequenceAbility={executeSequenceAbility}
        resolveChaosEvent={resolveChaosEvent}
        beginRoundDraw={beginRoundDraw}
        startDraftPhase={startDraftPhase}
        startTrickPhase={startTrickPhase}
        advanceToNextRound={advanceToNextRound}
        playTrickCard={playTrickCard}
        addLog={addLog}
        applyInstantFaceSuitAction={applyInstantFaceSuitAction}
        performAscension={performAscension}
        markActed={markActed}
        exportLogsToNetlist={exportLogsToNetlist}
        dispatchNetlistCommand={dispatchNetlistCommand}
        hasActiveGame={!!game}
      />
    );
  }

  // ============================================================================
  // 8C. NN TRAINING STUDIO (CHALLENGER vs LOCKED REF + 25-GAME VALIDATION / 100)
  // ============================================================================
  // Fresh crypto seed for every train/val deal (pathways, shuffle, chaos all follow seed RNG).
  const freshGameSeed = () => {
    try {
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        const buf = new Uint32Array(2);
        crypto.getRandomValues(buf);
        return ((buf[0] ^ buf[1] ^ (Date.now() >>> 0)) >>> 0) || 1;
      }
    } catch (_) { /* fall through */ }
    return ((Math.floor(Math.random() * 1e9) ^ (Date.now() & 0xffffffff) ^ ((typeof performance !== 'undefined' ? performance.now() * 1000 : 0) | 0)) >>> 0) || 1;
  };

  // N fully random validation games: new seed, random pathways, random dealer, random seat each game.
  const runValSliceAsync = (evalNN, count, _unusedSeed, stageLabel, onDone) => {
    let idx = 0;
    let wins = 0;
    let draws = 0;
    let losses = 0;
    let seq0 = 0;
    let winRounds = 0;
    const tier = nnDifficulty === 'large' ? 'large' : nnDifficulty === 'medium' ? 'medium' : 'small';
    const brain = brainForTier(tier);
    const step = () => {
      const chunk = 40;
      for (let k = 0; k < chunk && idx < count && !stopTrainRef.current; k++, idx++) {
        const nnFirst = Math.random() < 0.5;
        const seatBrains = nnFirst ? [brain, 'heuristic_6'] : ['heuristic_6', brain];
        const res = runUnifiedSimGame({
          playerCount: 2,
          handLimitMode,
          seatBrains,
          nnBank: {
            nn: evalNN,
            nnSmall: tier === 'small' ? evalNN : nnSmallRef.current,
            nnMedium: tier === 'medium' ? evalNN : nnMediumRef.current,
            nnLarge: tier === 'large' ? evalNN : nnLargeRef.current
          },
          training: false,
          seed: freshGameSeed(),
          initialDealerIdx: Math.floor(Math.random() * 2),
          maxRounds: Math.max(10, Number(roundLimit) || 75)
        });
        const nnSeat = nnFirst ? 0 : 1;
        if (res.isDraw) draws++;
        else if (res.winnerId === nnSeat) { wins++; winRounds += res.rounds; }
        else losses++;
        if (res.wonBySeq0) seq0++;
      }
      setTrainProgress(prev => ({ ...prev, validating: true, valStage: stageLabel, valDone: idx, valTotal: count }));
      if (idx < count && !stopTrainRef.current) setTimeout(step, 4);
      else onDone({ games: Math.max(1, idx), wins, draws, losses, seq0, winRounds });
    };
    setTimeout(step, 4);
  };

  // Two-stage validation on fully random deals each game (no fixed pathways / paired seeds).
  const runValidation22x22Async = (championNN, valCount, checkpointIdx, onComplete, seedOverride = null, forceOverwriteWinRate = false) => {
    const evalNN = cloneActiveNN(championNN.championSnapshot || championNN.serialize());

    if (forceOverwriteWinRate) {
      const savedEvalNN = cloneActiveNN(championNN.bestValSnapshot || championNN.championSnapshot || championNN.serialize());
      runValSliceAsync(savedEvalNN, 1000, null, 'Fresh-Random Validation (1000g)', (r) => {
        const rate = r.wins / r.games;
        championNN.bestValRate = rate;
        championNN.championWinRate = rate;
        championNN.lastValSeq0Pct = Math.round((r.seq0 / r.games) * 100);
        championNN.lastValDrawPct = Math.round((r.draws / r.games) * 100);
        championNN.lastValLossPct = Math.round((r.losses / r.games) * 100);
        championNN.lastValAvgRounds = r.wins > 0 ? +(r.winRounds / r.wins).toFixed(1) : null;
        championNN.bestValSnapshot = savedEvalNN.serialize();
        championNN.bestValSnapshot.championWinRate = rate;
        championNN.championSnapshot = championNN.bestValSnapshot;
        try { localStorage.setItem(getActiveStorageKey(), JSON.stringify(championNN.bestValSnapshot)); } catch (_) {}
        onComplete(Math.round(rate * 100), championNN.lastValAvgRounds, 'saved');
      });
      return;
    }

    const prevBest = championNN.bestValRate || 0;
    const margin = prevBest > 0 ? 0.015 : 0;
    runValSliceAsync(evalNN, 100, null, 'Stage 1 Random Screen (100g)', (r1) => {
      const rate1 = r1.wins / r1.games;
      if (rate1 > prevBest && !stopTrainRef.current) {
        runValSliceAsync(evalNN, 900, null, 'Stage 2 Random Confirm (+900g = 1000g)', (r2) => {
          const totG = r1.games + r2.games;
          const totW = r1.wins + r2.wins;
          const totS0 = r1.seq0 + r2.seq0;
          const totWR = r1.winRounds + r2.winRounds;
          const avgRate = totW / totG;
          championNN.lastValSeq0Pct = Math.round((totS0 / totG) * 100);
          championNN.lastValDrawPct = Math.round(((r1.draws + r2.draws) / totG) * 100);
          championNN.lastValLossPct = Math.round(((r1.losses + r2.losses) / totG) * 100);
          championNN.lastValAvgRounds = totW > 0 ? +(totWR / totW).toFixed(1) : null;

          let action = 'keep';
          if (avgRate > prevBest + margin) {
            championNN.bestValRate = avgRate;
            championNN.championWinRate = avgRate;
            championNN.bestValSnapshot = championNN.serialize();
            championNN.championSnapshot = championNN.bestValSnapshot;
            action = 'saved';
            try { localStorage.setItem(getActiveStorageKey(), JSON.stringify(championNN.bestValSnapshot)); } catch (_) {}
          } else if (championNN.bestValSnapshot && avgRate < prevBest - 0.10) {
            championNN.loadSnapshot(championNN.bestValSnapshot);
            championNN.championSnapshot = championNN.bestValSnapshot;
            action = 'rollback';
          }
          onComplete(Math.round(avgRate * 100), championNN.lastValAvgRounds, action);
        });
      } else {
        championNN.lastValSeq0Pct = Math.round((r1.seq0 / r1.games) * 100);
        championNN.lastValDrawPct = Math.round((r1.draws / r1.games) * 100);
        championNN.lastValLossPct = Math.round((r1.losses / r1.games) * 100);
        championNN.lastValAvgRounds = r1.wins > 0 ? +(r1.winRounds / r1.wins).toFixed(1) : null;
        let action = 'keep';
        if (championNN.bestValSnapshot && rate1 < prevBest - 0.10) {
          championNN.loadSnapshot(championNN.bestValSnapshot);
          championNN.championSnapshot = championNN.bestValSnapshot;
          action = 'rollback';
        }
        onComplete(Math.round(rate1 * 100), championNN.lastValAvgRounds, action);
      }
    });
  };

  // Fast & Reliable Paired-Seed CEM Elite Search (zero gradient collapse, 3x faster than backprop!)

  const cloneActiveNN = (snap) => {
    const tier = snap?.tier || (nnDifficulty === 'large' || nnDifficulty === 'medium' ? nnDifficulty : 'small');
    return makeBrowserRLNet(tier, snap);
  };

  const storageKeyForTier = (tier) => {
    if (tier === 'large') return 'lotm_nn_rl_large_v3';
    if (tier === 'medium') return 'lotm_nn_rl_medium_v3';
    return 'lotm_nn_rl_small_v3';
  };

  const persistActiveNN = (nn, { quiet = false, tier = null, includeMemory = true } = {}) => {
    if (!nn || typeof nn.serialize !== 'function') return { ok: false, reason: 'no_net' };
    const key = storageKeyForTier(tier || nn.tier || nnDifficulty);
    const memKey = `${key}_mem`;
    // Mid-train: weights-only is cheap. Full memory JSON grows with mem size and freezes the UI.
    if (!includeMemory) {
      try {
        localStorage.setItem(key, JSON.stringify(nn.serializeWeightsOnly()));
        return { ok: true, mode: 'weights', memorySize: nn.memorySize || nn.memory?.size || 0 };
      } catch (_) {
        return { ok: false, reason: 'quota' };
      }
    }
    try {
      const full = nn.serialize({ includeMemory: true });
      localStorage.setItem(key, JSON.stringify(full));
      try { localStorage.removeItem(memKey); } catch (_) {}
      return { ok: true, mode: 'full', memorySize: nn.memorySize || nn.memory?.size || 0 };
    } catch (_) {
      // Quota: save weights + compact memory separately
      try {
        localStorage.setItem(key, JSON.stringify(nn.serializeWeightsOnly()));
        // Quota fallback only: keep highest-visit states for localStorage, RAM memory stays full
        let memOnly = nn._rankedMemoryEntries?.(Infinity) || [];
        try {
          localStorage.setItem(memKey, JSON.stringify(memOnly));
        } catch (_) {
          memOnly = nn._rankedMemoryEntries?.(100000) || [];
          try {
            localStorage.setItem(memKey, JSON.stringify(memOnly));
          } catch (_) {
            memOnly = nn._rankedMemoryEntries?.(40000) || [];
            localStorage.setItem(memKey, JSON.stringify(memOnly));
          }
        }
        return { ok: true, mode: 'split', memorySize: memOnly.length };
      } catch (e2) {
        try {
          localStorage.setItem(key, JSON.stringify(nn.serializeWeightsOnly()));
          return { ok: true, mode: 'weights', memorySize: 0, warn: 'memory_not_saved' };
        } catch (_) {
          return { ok: false, reason: 'quota' };
        }
      }
    }
  };

  const handleSaveWeights = () => {
    try {
      const nn = getActiveNN();
      const snap = nn.serialize({ includeMemory: true });
      const saved = persistActiveNN(nn, { quiet: true });
      const blob = new Blob([JSON.stringify(snap)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lotm_nn_${nnDifficulty}_${snap.gamesTrained || 0}g.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      const mem = nn.memorySize || nn.memory?.size || 0;
      setNnBanner({
        tone: saved.ok ? 'emerald' : 'danger',
        text: saved.ok
          ? `Exported ${nnDifficulty} · ${snap.gamesTrained || 0} ep · mem ${mem}` + (saved.mode === 'weights' ? ' (localStorage kept weights only)' : '')
          : 'Export downloaded, but localStorage save failed (quota).'
      });
    } catch (_) {
      setNnBanner({ tone: 'danger', text: 'Failed to export NN weights.' });
    }
  };

  const runOnlineLearn = (totalGames) => {
    if (trainRunning) return;
    const count = Math.max(1, Math.min(100000, Number(totalGames) || 200));
    setTrainRunning(true);
    stopTrainRef.current = false;
    const tier = nnDifficulty === 'large' ? 'large' : nnDifficulty === 'medium' ? 'medium' : 'small';
    const nn = getActiveNN(); // continue same in-memory net (loaded / previously trained)
    const depth = Math.max(1, Math.min(7, Number(trainDepth) || 6));
    const vDepth = Math.max(1, Math.min(7, Number(valOpponentDepth) || 6));
    const everyN = Math.max(0, Math.min(100000, Number(valEveryN) || 0));
    const vGames = Math.max(1, Math.min(5000, Number(valGamesN) || 60));
    const brain = brainForTier(tier);
    const valSearchMode = valNnSearchMode === 'deep' ? 'deep' : (valNnSearchMode === 'fast' ? 'fast' : 'policy');
    const valBrain = valSearchMode === 'deep'
      ? `${brain}_search_deep`
      : (valSearchMode === 'fast' ? `${brain}_search` : brain);
    const epStart = nn.gamesTrained || 0;
    const memStart = nn.memorySize || nn.memory?.size || 0;
    // Carry lifetime W/L/D + rounds across runs so the chart does not sawtooth-reset
    let done = 0;
    let blockWins = 0, blockLosses = 0, blockDraws = 0;
    const WIN_WINDOW = 50;
    const recentWins = [];
    const recentRounds = [];
    const pushRecent = (isWin, rds) => {
      recentWins.push(isWin ? 1 : 0);
      recentRounds.push(rds || 0);
      if (recentWins.length > WIN_WINDOW) recentWins.shift();
      if (recentRounds.length > WIN_WINDOW) recentRounds.shift();
    };
    const calcSliding = () => {
      const n = recentWins.length;
      if (n === 0) return { rolling: 0, avgR: 0 };
      let wSum = 0, rSum = 0;
      for (let i = 0; i < n; i++) { wSum += recentWins[i]; rSum += recentRounds[i]; }
      return {
        rolling: Math.round(10000 * (wSum / n)) / 100,
        avgR: Math.round(10 * (rSum / n)) / 10
      };
    };
    let wins = nn.lifetimeWins || 0;
    let losses = nn.lifetimeLosses || 0;
    let draws = nn.lifetimeDraws || 0;
    let roundSum = nn.lifetimeRoundSum || 0;
    if (!(roundSum > 0) && (wins + losses + draws) > 0) {
      const priorAvg = [...trainLog].reverse().find(p => p.avgRounds != null)?.avgRounds;
      if (priorAvg != null) roundSum = priorAvg * (wins + losses + draws);
    }
    let lastValPct = nn.bestValRate != null ? Math.round(100 * nn.bestValRate) : null;
    let lastValSample = null;
    let promotions = nn.updatesCount || 0;
    let lastSeed = null;
    // Two-Stage learning: Stage 1 (CE+Replay+Value) -> Stage 2 (KL-Anchored PPO + #5 Search Distill).
    // Weights promote only from fixed-interval paired-seed greedy val vs D{vDepth}.
    const promoteMargin = vGames >= 60 ? 0.012 : (vGames >= 40 ? 0.015 : 0.025);
    setNnBanner({
      tone: 'sky',
      text: `Continuing ${tier} (${nn.paramCount || 0} params · ${nn.trainingStage}) from ${epStart} ep · fixed opponent D${depth}` +
        (selfDistillSearch ? ' · S2 Search Distill (#5)' : '') +
        (everyN > 0
          ? ` · paired-seed greedy val ${vGames}g vs D${vDepth} every ${everyN} train`
          : ' · train-only (no mid-train val)')
    });
    setTrainProgress({
      done: 0,
      total: count,
      promotions,
      lastValRate: lastValPct,
      rollingWinPct: null,
      ceLoss: nn.lastCeLoss ?? null,
      top1Acc: nn.lastTop1Acc != null ? Math.round(nn.lastTop1Acc * 100) : null,
      stage: nn.trainingStage,
      avgRounds: null,
      memorySize: nn.paramCount || 0
    });

    // Fixed paired-seed validation benchmark: chunked async so UI never freezes & Stop responds immediately!
    const valSeedBase = 910000 + vDepth * 1000;
    const valPairsPerTick = (valSearchMode !== 'policy' || vDepth >= 7) ? 1 : 3;
    const runValBlockAsync = (onComplete) => {
      nn.flushRolloutBuffer?.();
      let vw = 0, vl = 0, vd = 0, vRds = 0;
      const evalNet = nn;
      const pairs = Math.max(1, Math.floor(vGames / 2));
      const totalVGames = pairs * 2;
      let pairIdx = 0;
      const valBank = {
        nn: evalNet,
        nnSmall: tier === 'small' ? evalNet : nnSmallRef.current,
        nnMedium: tier === 'medium' ? evalNet : nnMediumRef.current,
        nnLarge: tier === 'large' ? evalNet : nnLargeRef.current
      };

      const finishVal = () => {
        const played = Math.max(1, vw + vl + vd);
        const rate = vw / played;
        const avgVRds = vRds / played;
        const samplePct = Math.round(100 * rate);
        const prevBest = nn.bestValRate || 0;
        const prevBestRds = nn.bestValAvgRounds ?? 99;
        let action = `VAL ${samplePct}% vs D${vDepth} (${played}g paired)`;

        // Only promote/rollback when full validation block completed (not aborted mid-way by Stop)
        if (!stopTrainRef.current) {
          const clearWin = rate > prevBest + promoteMargin;
          const tieFaster = nn.hasPromotedChampion && Math.abs(rate - prevBest) <= 0.005 && avgVRds < prevBestRds - 0.5;
          const firstBaseline = !nn.hasPromotedChampion;

          if (clearWin || tieFaster || firstBaseline) {
            nn.bestValRate = Math.max(rate, prevBest);
            nn.bestValAvgRounds = avgVRds;
            nn.championWinRate = nn.bestValRate;
            nn.promoteChampion?.(1);
            promotions = nn.updatesCount || promotions;
            action = `VAL PROMOTE ${samplePct}% vs D${vDepth} (avg ${avgVRds.toFixed(1)} rds; prev ${Math.round(100 * prevBest)}%)`;
            persistActiveNN(nn, { quiet: true, includeMemory: false });
          } else if (nn.hasPromotedChampion && rate < prevBest - 0.14) {
            // Only rollback on genuine catastrophic collapse (-14pp for 2 consecutive val blocks)
            nn.consecutiveRegressions = (nn.consecutiveRegressions || 0) + 1;
            if (nn.consecutiveRegressions >= 2) {
              nn.rollbackToBestVal?.({ decayLr: true });
              action = `VAL ${samplePct}% · ROLLBACK to frozen champion ${Math.round(100 * prevBest)}% (lr=${nn.lr.toExponential(1)})`;
            } else {
              action = `VAL ${samplePct}% vs D${vDepth} · dip (${nn.consecutiveRegressions}/2 before rollback) · champ held ${Math.round(100 * prevBest)}%`;
            }
          } else {
            nn.consecutiveRegressions = 0;
            action = `VAL ${samplePct}% vs D${vDepth} · champ held ${Math.round(100 * (nn.bestValRate || prevBest))}%`;
          }
          lastValPct = Math.round(100 * (nn.bestValRate || rate));
          lastValSample = samplePct;
          const { rolling, avgR } = calcSliding();
          setTrainLog(prev => [...prev, {
            ep: epStart + done,
            gamesTrained: nn.gamesTrained || 0,
            ascentScore: rolling,
            rollingWinPct: rolling,
            avgRounds: avgR,
            ceLoss: nn.lastCeLoss ?? null,
            valLoss: nn.lastValLoss ?? null,
            top1Acc: nn.lastTop1Acc != null ? Math.round(nn.lastTop1Acc * 100) : null,
            stage: nn.trainingStage,
            valWinRate: lastValPct,
            valSample: samplePct,
            isVal: true,
            action
          }].slice(-5000));
        }
        setTrainProgress(prev => ({
          ...prev,
          done,
          promotions,
          lastValRate: lastValSample != null ? lastValSample : lastValPct,
          valProgress: null
        }));
        onComplete?.();
      };

      const valTick = () => {
        if (stopTrainRef.current || pairIdx >= pairs) {
          finishVal();
          return;
        }
        for (let k = 0; k < valPairsPerTick && pairIdx < pairs && !stopTrainRef.current; k++, pairIdx++) {
          const seed = valSeedBase + pairIdx * 37;
          lastSeed = seed;
          for (let swap = 0; swap < 2; swap++) {
            const nnFirst = swap === 0;
            const seatBrains = nnFirst ? [valBrain, `heuristic_${vDepth}`] : [`heuristic_${vDepth}`, valBrain];
            const res = runUnifiedSimGame({
              playerCount: 2,
              handLimitMode,
              seatBrains,
              nnBank: valBank,
              training: false,
              evalLive: true, // evaluate LIVE candidate weights against frozen champion best!
              lightEval: true, // skip replay snapshot & regex scraping during fast validation
              maxRounds: Math.max(20, Math.min(75, Number(roundLimit) || 50)),
              seed,
              initialDealerIdx: swap
            });
            const nnSeat = nnFirst ? 0 : 1;
            vRds += res.rounds || 0;
            if (res.isDraw) vd++;
            else if (res.winnerId === nnSeat) vw++;
            else vl++;
          }
        }
        const vDone = vw + vl + vd;
        setTrainProgress(prev => ({
          ...prev,
          done,
          valProgress: {
            done: vDone,
            total: totalVGames,
            wins: vw,
            losses: vl,
            draws: vd,
            vsDepth: vDepth,
            mode: valSearchMode
          }
        }));
        setTimeout(valTick, 0);
      };

      setTrainProgress(prev => ({
        ...prev,
        done,
        valProgress: { done: 0, total: totalVGames, wins: 0, losses: 0, draws: 0, vsDepth: vDepth, mode: valSearchMode }
      }));
      setTimeout(valTick, 0);
    };

    const finishTraining = () => {
      const lifePlayed = Math.max(1, wins + losses + draws);
      const lifeWr = Math.round(100 * wins / lifePlayed);
      const { rolling: roll50 } = calcSliding();
      const ceStr = nn.lastCeLoss != null ? ` · CE ${nn.lastCeLoss.toFixed(2)}` : '';
      const top1Str = nn.lastTop1Acc != null ? ` (${Math.round(nn.lastTop1Acc * 100)}%)` : '';
      persistActiveNN(nn, { quiet: true, includeMemory: false });
      setNnBanner({
        tone: 'emerald',
        text: `Trained ${done}g vs D${depth} · roll50 ${Math.round(roll50)}%${ceStr}${top1Str} · lifetime ${lifeWr}% (W${wins}/L${losses}/D${draws}) · total ep ${nn.gamesTrained || 0}` +
          (lastValPct != null ? ` · frozen champ ${lastValPct}% vs D${vDepth}` : '')
      });
      setTrainRunning(false);
    };

    let lastValAtDone = 0;
    const step = () => {
      if (stopTrainRef.current || done >= count) {
        nn.flushRolloutBuffer?.();
        if (!stopTrainRef.current && everyN > 0 && done > 0 && done !== lastValAtDone) {
          lastValAtDone = done;
          runValBlockAsync(finishTraining);
          return;
        }
        finishTraining();
        return;
      }
      const maxPairsPerTick = (depth >= 7 || selfDistillSearch) ? 1 : (tier === 'large' ? 1 : 2);
      const bankObj = {
        nn,
        nnSmall: tier === 'small' ? nn : nnSmallRef.current,
        nnMedium: tier === 'medium' ? nn : nnMediumRef.current,
        nnLarge: tier === 'large' ? nn : nnLargeRef.current
      };
      let needsValAfterTick = false;
      const recordRes = (res, nnSeat) => {
        done++;
        const rds = res.rounds || 0;
        roundSum += rds;
        if (res.isDraw) {
          draws++;
          blockDraws++;
          pushRecent(false, rds);
          nn.recordMatchOutcome?.({ draw: true, rounds: rds });
        } else if (res.winnerId === nnSeat) {
          wins++;
          blockWins++;
          pushRecent(true, rds);
          nn.recordMatchOutcome?.({ win: true, rounds: rds });
        } else {
          losses++;
          blockLosses++;
          pushRecent(false, rds);
          nn.recordMatchOutcome?.({ loss: true, rounds: rds });
        }
        if (everyN > 0 && done % everyN === 0) needsValAfterTick = true;
      };
      for (let p = 0; p < maxPairsPerTick && done < count && !stopTrainRef.current && !needsValAfterTick; p++) {
        const seed = freshGameSeed();
        lastSeed = seed;
        const canPair = (count - done) >= 2 && typeof nn.trainPairedEpisodes === 'function';
        // #5 AlphaZero Search Distillation: enable on every 2nd paired seed in Stage 2
        // so browser training stays responsive while steadily distilling search moves into the 0.15ms Policy-Only NN!
        const distillThisPair = !!(selfDistillSearch && ((done >> 1) % 2 === 0));
        const rA = runUnifiedSimGame({
          playerCount: 2,
          handLimitMode,
          seatBrains: [brain, `heuristic_${depth}`],
          nnBank: bankObj,
          training: true,
          learnFromHeuristic: true,
          selfDistillSearch: distillThisPair,
          teacherDepth: depth,
          trainSeat: 0,
          deferTrain: canPair,
          lightEval: true,
          maxRounds: Math.max(20, Math.min(75, Number(roundLimit) || 50)),
          seed,
          initialDealerIdx: 0
        });
        if (canPair) {
          const rB = runUnifiedSimGame({
            playerCount: 2,
            handLimitMode,
            seatBrains: [`heuristic_${depth}`, brain],
            nnBank: bankObj,
            training: true,
            learnFromHeuristic: true,
            selfDistillSearch: distillThisPair,
            teacherDepth: depth,
            trainSeat: 1,
            deferTrain: true,
            lightEval: true,
            maxRounds: Math.max(20, Math.min(75, Number(roundLimit) || 50)),
            seed,
            initialDealerIdx: 1
          });
          nn.trainPairedEpisodes(rA.learnerEpisodes?.[0], rB.learnerEpisodes?.[0], { learnFromHeuristic: true });
          recordRes(rA, 0);
          recordRes(rB, 1);
        } else {
          recordRes(rA, 0);
        }
      }
      const { rolling, avgR } = calcSliding();
      const top1Pct = nn.lastTop1Acc != null ? Math.round(nn.lastTop1Acc * 100) : null;
      setTrainProgress({
        done,
        total: count,
        promotions,
        lastValRate: lastValSample != null ? lastValSample : lastValPct,
        rollingWinPct: rolling,
        ceLoss: nn.lastCeLoss ?? null,
        top1Acc: top1Pct,
        stage: nn.trainingStage,
        avgRounds: avgR,
        memorySize: nn.paramCount || 0,
        valProgress: null
      });
      if (done % 10 === 0 || done >= count) {
        setTrainLog(prev => [...prev, {
          ep: epStart + done,
          gamesTrained: nn.gamesTrained || 0,
          ascentScore: rolling,
          rollingWinPct: rolling,
          avgRounds: avgR,
          ceLoss: nn.lastCeLoss ?? null,
          valLoss: nn.lastValLoss ?? null,
          top1Acc: top1Pct,
          stage: nn.trainingStage,
          valWinRate: undefined,
          valSample: lastValSample,
          isVal: false,
          action: `${nn.trainingStage} vs D${depth} · roll50 ${Math.round(rolling)}% · CE ${nn.lastCeLoss != null ? nn.lastCeLoss.toFixed(2) : '—'}${top1Pct != null ? ` (${top1Pct}%)` : ''} · ep ${nn.gamesTrained || 0}`
        }].slice(-5000));
      }
      if (done % 100 === 0) persistActiveNN(nn, { quiet: true, includeMemory: false });
      if (needsValAfterTick && !stopTrainRef.current) {
        lastValAtDone = done;
        runValBlockAsync(() => setTimeout(step, 0));
        return;
      }
      setTimeout(step, 0);
    };
    setTimeout(step, 0);
  };

  const handleLoadWeights = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const parsed = JSON.parse(String(ev.target?.result || '{}'));
        if (parsed.kind === 'browser_rl_v3' || parsed.format === 'browser_rl_v3' || parsed.kind === 'browser_rl_v2' || parsed.format === 'browser_rl_v2' || parsed.kind === 'browser_rl_v1' || parsed.format === 'browser_rl_v1') {
          const tier = parsed.tier === 'large' || parsed.tier === 'medium' ? parsed.tier : 'small';
          const net = makeBrowserRLNet(tier, parsed);
          if (tier === 'large') nnLargeRef.current = net;
          else if (tier === 'medium') nnMediumRef.current = net;
          else nnSmallRef.current = net;
          setNnDifficulty(tier);
          persistActiveNN(net, { quiet: true, tier });
          setNnBanner({
            tone: 'emerald',
            text: `Loaded ${tier} · continuing from ${net.gamesTrained || 0} ep · mem ${net.memorySize || 0} · ${net.inSize}→${net.outSize}`
          });
          // Keep train log so history isn't wiped when resuming
          return;
        }
        if (parsed.format === 'compact_ascent_v1' || parsed.weights) {
          const tier = parsed.tier === 'medium' || (parsed.obsDim || 0) > 300 ? 'medium' : 'small';
          const net = makePolicyNet(tier, parsed);
          if (tier === 'medium') nnMediumRef.current = makeBrowserRLNet('medium');
          else nnSmallRef.current = makeBrowserRLNet('small');
          setNnBanner({ tone: 'amber', text: 'Old PolicyNet JSON ignored — reset to Browser RL. Train in-browser instead.' });
          return;
        }
        setNnBanner({ tone: 'danger', text: 'Need browser_rl_v1 JSON (Save Weights from Train Studio).' });
      } catch (_) {
        setNnBanner({ tone: 'danger', text: 'Could not parse JSON weights file.' });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const randomizeValSeed = () => {
    if (trainRunning) return;
    const next = freshGameSeed();
    setValSeed(next);
    setTrainRunning(true);
    stopTrainRef.current = false;
    setTrainProgress(prev => ({ ...prev, validating: true, valDone: 0, valTotal: 1000 }));
    const champNN = getActiveNN();
    runValidation22x22Async(champNN, 1000, 0, (valPct, valAvgRds) => {
      setTrainLog(prev => [...prev, { ep: champNN.gamesTrained, valWinRate: valPct, valAvgRds, promotions: champNN.updatesCount }].slice(-40));
      setTrainProgress(prev => ({ ...prev, validating: false, lastValRate: valPct }));
      setNnBanner({ tone: 'emerald', text: `Re-validated on fully random deals (fresh seed/pathways/seat each game): ${valPct}% Win Rate!` });
      setTrainRunning(false);
    }, null, true);
  };

  const resetNNWeights = () => {
    const tier = nnDifficulty === 'large' ? 'large' : nnDifficulty === 'medium' ? 'medium' : 'small';
    const fresh = makeBrowserRLNet(tier);
    if (tier === 'large') nnLargeRef.current = fresh;
    else if (tier === 'medium') nnMediumRef.current = fresh;
    else nnSmallRef.current = fresh;
    try {
      localStorage.removeItem(getActiveStorageKey());
      localStorage.removeItem(`${getActiveStorageKey()}_mem`);
    } catch (_) {}
    setTrainLog([]);
    setTrainProgress({ done: 0, total: 0, promotions: 0, lastValRate: null });
    const d = TIER_DIMS[tier];
    setNnBanner({ tone: 'emerald', text: `${tier} Browser RL wiped (${d.inSize}→${d.hidSize}→${d.outSize}) · memory cleared.` });
  };

  if (screen === 'train') {
    return (
      <TrainScreen
        getActiveNN={getActiveNN}
        loadWeightsInputRef={loadWeightsInputRef}
        handleLoadWeights={handleLoadWeights}
        handleSaveWeights={handleSaveWeights}
        resetNNWeights={resetNNWeights}
        trainRunning={trainRunning}
        setScreen={setScreen}
        game={game}
        nnDifficulty={nnDifficulty}
        setNnDifficulty={setNnDifficulty}
        setTrainLog={setTrainLog}
        trainMode={trainMode}
        setTrainMode={setTrainMode}
        trainDepth={trainDepth}
        setTrainDepth={setTrainDepth}
        valOpponentDepth={valOpponentDepth}
        setValOpponentDepth={setValOpponentDepth}
        valEveryN={valEveryN}
        setValEveryN={setValEveryN}
        valGamesN={valGamesN}
        setValGamesN={setValGamesN}
        valNnSearchMode={valNnSearchMode}
        setValNnSearchMode={setValNnSearchMode}
        selfDistillSearch={selfDistillSearch}
        setSelfDistillSearch={setSelfDistillSearch}
        runOnlineLearn={runOnlineLearn}
        stopTrainRef={stopTrainRef}
        nnBanner={nnBanner}
        setNnBanner={setNnBanner}
        trainProgress={trainProgress}
        roundLimit={roundLimit}
        trainLog={trainLog}
        handLimitMode={handLimitMode}
      />
    );
  }

  // ============================================================================
  // 8D. AI EVALUATION SIMULATOR (UNIFIED NETLIST ENGINE • 100% REPRODUCIBLE)
  // ============================================================================
  const runSimBatch = (rawCount) => {
    if (simRunning) return;
    const count = Math.max(1, Math.min(50000, Number(rawCount) || 1000));
    setSimRunning(true);
    stopSimRef.current = false;
    setSimProgress({ done: 0, total: count });
    let done = 0;
    const chunkSize = 10;

    const activeBrains = simSeatBrains.slice(0, simPlayerCount);
    const nnBank = {
      nnSmall: nnSmallRef.current,
      nnMedium: nnMediumRef.current,
      nnLarge: nnLargeRef.current
    };
    const capRounds = Math.max(10, Number(roundLimit) || 75);

    const stepChunk = () => {
      const results = [];
      for (let i = 0; i < chunkSize && done < count && !stopSimRef.current; i++, done++) {
        const gameSeed = freshGameSeed();
        const res = runUnifiedSimGame({
          playerCount: simPlayerCount,
          seatBrains: activeBrains,
          nnBank,
          handLimitMode,
          seed: gameSeed,
          maxRounds: capRounds
        });
        results.push(res);
      }

      setSimStats(prev => {
        const next = {
          ...prev,
          suitCounts: { ...prev.suitCounts },
          chaosCounts: { ...prev.chaosCounts },
          pathwayStats: Object.fromEntries(Object.entries(prev.pathwayStats).map(([k, v]) => [k, { ...v }])),
          history: [...prev.history]
        };
        next.records = [...(prev.records || [])];
        for (const r of results) {
          next.records.push({
            gameIndex: next.games + 1,
            seed: r.seed,
            playerCount: r.playerCount,
            seatBrains: r.seatBrains,
            handLimitMode: r.handLimitMode,
            pathways: r.finalSeqs.map(fs => fs.pathwayId),
            steps: r.steps,
            winnerId: r.winnerId,
            isDraw: !!r.isDraw,
            wonBySeq0: !!r.wonBySeq0,
            comebackWin: !!r.comebackWin,
            rounds: r.rounds,
            digested: r.digestedAscends || 0,
            undigested: r.undigestedAscends || 0,
            handAvg: r.samples > 0 ? r.avgHandSum / r.samples : 0,
            bagAvg: r.samples > 0 ? r.avgBagSum / r.samples : 0,
            graveAvg: r.samples > 0 ? r.avgGraveSum / r.samples : 0,
            players: r.finalSeqs
          });
          next.games++;
          if (r.isDraw) next.draws++;
          else if (r.winnerId === 0) next.nnWins++;
          if (r.wonBySeq0) next.seq0Wins++;
          if (r.comebackWin) next.comebacks++;
          next.totalRounds += r.rounds;
          next.digested += r.digestedAscends;
          next.undigested += r.undigestedAscends;
          next.mentalBreaks += r.mentalBreaks;
          if (r.samples > 0) {
            next.handSum += r.avgHandSum / r.samples;
            next.bagSum += r.avgBagSum / r.samples;
            next.graveSum += r.avgGraveSum / r.samples;
            next.deckSum += r.avgDeckSum / r.samples;
          }
          for (const st of SUITS) next.suitCounts[st] += r.suitCounts[st];
          for (const [cid, cnt] of Object.entries(r.chaosTriggered)) {
            next.chaosCounts[cid] = (next.chaosCounts[cid] || 0) + cnt;
          }
          for (const fs of r.finalSeqs) {
            const ps = next.pathwayStats[fs.pathwayId];
            ps.games++;
            ps.seqSum += fs.seq;
            ps.lostTurns += (fs.lostTurns || 0);
            ps.tricksWon += (fs.tricksWon || 0);
            ps.abilitiesUsed += (fs.abilitiesUsed || 0);
            ps.chaosUsed += (fs.chaosUsed || 0);
            ps.handSum += (fs.avgHand || 0);
            ps.K += (fs.faceCounts?.K || 0);
            ps.Q += (fs.faceCounts?.Q || 0);
            ps.N += (fs.faceCounts?.N || 0);
            ps.P += (fs.faceCounts?.P || 0);
            ps.swords += (fs.suitCounts?.swords || 0);
            ps.pentacles += (fs.suitCounts?.pentacles || 0);
            ps.cups += (fs.suitCounts?.cups || 0);
            ps.wands += (fs.suitCounts?.wands || 0);
            if (r.isDraw) {
              ps.draws++;
            } else if (fs.id === r.winnerId) {
              ps.wins++;
              if (r.wonBySeq0) ps.seq0Wins++;
              if (r.comebackWin) ps.comebacks++;
            } else {
              ps.losses++;
            }
          }
        }
        return next;
      });

      setSimProgress({ done, total: count });
      if (done < count && !stopSimRef.current) setTimeout(stepChunk, 10);
      else setSimRunning(false);
    };
    setTimeout(stepChunk, 10);
  };

  const runRoundRobin = (numSeeds) => {
    if (rrRunning) return;
    const seedsN = Math.max(1, Math.min(20, Number(numSeeds) || 1));
    setRrRunning(true);
    stopRrRef.current = false;

    // Build exact 506-game schedule per seed: all 253 pairs (0 <= i <= j < 22) played twice (P1=i vs P2=j, then P1=j vs P2=i) with SAME deck seed!
    const schedule = [];
    for (let sIdx = 0; sIdx < seedsN; sIdx++) {
      const seedVal = Math.floor(Math.random() * 2147483647) || 1;
      for (let i = 0; i < 22; i++) {
        for (let j = i; j < 22; j++) {
          schedule.push({ p1: i, p2: j, seed: seedVal });
          schedule.push({ p1: j, p2: i, seed: seedVal });
        }
      }
    }

    const rrBrains = [simP1Brain, simP2Brain];
    const nnBank = {
      nnSmall: nnSmallRef.current,
      nnMedium: nnMediumRef.current,
      nnLarge: nnLargeRef.current
    };
    const capRounds = Math.max(10, Number(roundLimit) || 75);

    const total = schedule.length; // 506 * seedsN
    let cursor = 0;
    const chunkSize = 11;
    setRrProgress({ done: 0, total });

    const stepRR = () => {
      const batchRes = [];
      for (let k = 0; k < chunkSize && cursor < total && !stopRrRef.current; k++, cursor++) {
        const match = schedule[cursor];
        const res = runUnifiedSimGame({
          playerCount: 2,
          seatBrains: rrBrains,
          nnBank,
          handLimitMode,
          pathways: [match.p1, match.p2],
          seed: match.seed,
          maxRounds: capRounds
        });
        batchRes.push(res);
      }

      setRrStats(prev => {
        const nextMatrix = prev.matrix ? prev.matrix.map(row => row.map(cell => ({ ...cell }))) : makeEmptyMatrix();
        const next = {
          ...prev,
          matrix: nextMatrix,
          pathwayStats: Object.fromEntries(Object.entries(prev.pathwayStats).map(([k, v]) => [k, { ...v }]))
        };
        next.records = [...(prev.records || [])];
        for (const r of batchRes) {
          next.records.push({
            gameIndex: next.games + 1,
            seed: r.seed,
            playerCount: 2,
            seatBrains: r.seatBrains,
            handLimitMode: r.handLimitMode,
            pathways: r.finalSeqs.map(fs => fs.pathwayId),
            steps: r.steps,
            winnerId: r.winnerId,
            isDraw: !!r.isDraw,
            wonBySeq0: !!r.wonBySeq0,
            comebackWin: !!r.comebackWin,
            rounds: r.rounds,
            digested: r.digestedAscends || 0,
            undigested: r.undigestedAscends || 0,
            handAvg: r.samples > 0 ? r.avgHandSum / r.samples : 0,
            bagAvg: r.samples > 0 ? r.avgBagSum / r.samples : 0,
            graveAvg: r.samples > 0 ? r.avgGraveSum / r.samples : 0,
            players: r.finalSeqs
          });
          next.games++;
          if (r.isDraw) next.draws++;
          else if (r.winnerId === 0) next.p1Wins++;
          else next.p2Wins++;
          const p1Id = r.finalSeqs[0]?.pathwayId;
          const p2Id = r.finalSeqs[1]?.pathwayId;
          if (p1Id != null && p2Id != null) {
            nextMatrix[p1Id][p2Id].g++;
            if (r.winnerId === 0) nextMatrix[p1Id][p2Id].w++;
            if (p1Id !== p2Id) {
              nextMatrix[p2Id][p1Id].g++;
              if (r.winnerId === 1) nextMatrix[p2Id][p1Id].w++;
            }
          }
          if (r.wonBySeq0) next.seq0Wins++;
          if (r.comebackWin) next.comebacks++;
          next.totalRounds += r.rounds;
          for (const fs of r.finalSeqs) {
            const ps = next.pathwayStats[fs.pathwayId];
            ps.games++;
            ps.seqSum += fs.seq;
            ps.lostTurns += (fs.lostTurns || 0);
            ps.tricksWon += (fs.tricksWon || 0);
            ps.abilitiesUsed += (fs.abilitiesUsed || 0);
            ps.chaosUsed += (fs.chaosUsed || 0);
            ps.handSum += (fs.avgHand || 0);
            ps.K += (fs.faceCounts?.K || 0);
            ps.Q += (fs.faceCounts?.Q || 0);
            ps.N += (fs.faceCounts?.N || 0);
            ps.P += (fs.faceCounts?.P || 0);
            ps.swords += (fs.suitCounts?.swords || 0);
            ps.pentacles += (fs.suitCounts?.pentacles || 0);
            ps.cups += (fs.suitCounts?.cups || 0);
            ps.wands += (fs.suitCounts?.wands || 0);
            if (r.isDraw) {
              ps.draws++;
            } else if (fs.id === r.winnerId) {
              ps.wins++;
              if (r.wonBySeq0) ps.seq0Wins++;
              if (r.comebackWin) ps.comebacks++;
            } else {
              ps.losses++;
            }
          }
        }
        next.seedsDone = Math.floor(next.games / 506);
        return next;
      });

      setRrProgress({ done: cursor, total });
      if (cursor < total && !stopRrRef.current) setTimeout(stepRR, 10);
      else setRrRunning(false);
    };
    setTimeout(stepRR, 10);
  };

  const resetRrStats = () => {
    setRrStats({
      seedsDone: 0, games: 0, p1Wins: 0, p2Wins: 0, draws: 0, seq0Wins: 0, totalRounds: 0, comebacks: 0, records: [],
      matrix: makeEmptyMatrix(),
      pathwayStats: makeEmptyPathwayStats()
    });
    setRrProgress({ done: 0, total: 0 });
  };

  const resetSimStatsOnly = () => {
    setSimStats({
      games: 0, nnWins: 0, draws: 0, seq0Wins: 0, comebacks: 0, totalRounds: 0, digested: 0, undigested: 0, records: [],
      mentalBreaks: 0, handSum: 0, bagSum: 0, graveSum: 0, deckSum: 0,
      suitCounts: { swords: 0, wands: 0, pentacles: 0, cups: 0 },
      chaosCounts: {},
      pathwayStats: makeEmptyPathwayStats(),
      history: []
    });
  };

  if (screen === 'sim') {
    return (
      <SimScreen
        getActiveNN={getActiveNN}
        simSubTab={simSubTab}
        setSimSubTab={setSimSubTab}
        simStats={simStats}
        rrStats={rrStats}
        selectedPathwayFilter={selectedPathwayFilter}
        setSelectedPathwayFilter={setSelectedPathwayFilter}
        makeEmptyPathwayStats={makeEmptyPathwayStats}
        makeEmptyMatrix={makeEmptyMatrix}
        setScreen={setScreen}
        game={game}
        simRunning={simRunning}
        rrRunning={rrRunning}
        simProgress={simProgress}
        rrProgress={rrProgress}
        simPlayerCount={simPlayerCount}
        setSimPlayerCount={setSimPlayerCount}
        simSeatBrains={simSeatBrains}
        setSimSeatBrains={setSimSeatBrains}
        simP1Brain={simP1Brain}
        setSimP1Brain={setSimP1Brain}
        simP2Brain={simP2Brain}
        setSimP2Brain={setSimP2Brain}
        roundLimit={roundLimit}
        setRoundLimit={setRoundLimit}
        handLimitMode={handLimitMode}
        setHandLimitMode={setHandLimitMode}
        runSimBatch={runSimBatch}
        runRoundRobin={runRoundRobin}
        resetSimStatsOnly={resetSimStatsOnly}
        resetRrStats={resetRrStats}
        stopSimRef={stopSimRef}
        stopRrRef={stopRrRef}
        nnDifficulty={nnDifficulty}
        tableSortKey={tableSortKey}
        setTableSortKey={setTableSortKey}
        tableSortDir={tableSortDir}
        setTableSortDir={setTableSortDir}
        simBatchSize={simBatchSize}
        setSimBatchSize={setSimBatchSize}
        rrSeedsCount={rrSeedsCount}
        setRrSeedsCount={setRrSeedsCount}
        showPathwayFilter={showPathwayFilter}
        setShowPathwayFilter={setShowPathwayFilter}
        startWatchMatch={startWatchMatch}
        openReplayWithNetlist={openReplayWithNetlist}
        nnBank={{ nnSmall: nnSmallRef.current, nnMedium: nnMediumRef.current, nnLarge: nnLargeRef.current }}
      />
    );
  }

  // ============================================================================
  // 9. RENDER: GAME OVER SCREEN
  // ============================================================================
  if (screen === 'gameover' && game) {
    const netlist = exportLogsToNetlist(game.logs);
    return (
      <GameOverScreen
        game={game}
        onPlayAgain={() => {
          if (game.spectatorMode) {
            setGame(null);
            setScreen('sim');
          } else {
            setGame(null);
            rollDraftOptions();
            setScreen('setup');
          }
        }}
        onOpenReplay={() => openReplayWithNetlist(netlist, `Spectate R${game.round} — ${game.players.map(p => PATHWAYS[p.pathwayId].arcana).join(' vs ')}`)}
        onCopyNetlist={() => {
          try {
            navigator.clipboard.writeText(netlist);
            setNetlistCopied(true);
            setTimeout(() => setNetlistCopied(false), 1500);
          } catch (_) {}
        }}
        netlistCopied={netlistCopied}
      />
    );
  }

  // ============================================================================
  // 10. RENDER: ACTIVE GAME TABLE
  // ============================================================================
  if (!game || !human) return null;

  return (
    <PlayingScreen
      game={game}
      setGame={setGame}
      human={human}
      humanPathway={humanPathway}
      humanSeqData={humanSeqData}
      muted={muted}
      toggleMute={toggleMute}
      setScreen={setScreen}
      setShowCodex={setShowCodex}
      setCodexTab={setCodexTab}
      setCodexPathwayId={setCodexPathwayId}
      showAscendModal={showAscendModal}
      setShowAscendModal={setShowAscendModal}
      ascendSelectedUids={ascendSelectedUids}
      setAscendSelectedUids={setAscendSelectedUids}
      selectedHandUid={selectedHandUid}
      setSelectedHandUid={setSelectedHandUid}
      boardInspect={boardInspect}
      setBoardInspect={setBoardInspect}
      interruptSecLeft={interruptSecLeft}
      isHumanDraftTurn={isHumanDraftTurn}
      isHumanTrickTurn={isHumanTrickTurn}
      isHumanRewardTurn={isHumanRewardTurn}
      openAbilityLab={openAbilityLab}
      confirmHumanAscension={confirmHumanAscension}
      executeHumanCardAction={executeHumanCardAction}
      drawCardsFromDeck={drawCardsFromDeck}
      resolveTrickReward={resolveTrickReward}
      playTrickCard={playTrickCard}
      resolveChaosEvent={resolveChaosEvent}
      executeSequenceAbility={executeSequenceAbility}
      addLog={addLog}
      applyInstantFaceSuitAction={applyInstantFaceSuitAction}
      markActed={markActed}
      exportLogsToNetlist={exportLogsToNetlist}
      openReplayWithNetlist={openReplayWithNetlist}
      saveGameToHistory={saveGameToHistory}
      getCardDescription={getCardDescription}
      renderRulebookModal={renderRulebookModal}
      showGrave={showGrave}
      setShowGrave={setShowGrave}
      handleHumanDraft={handleHumanDraft}
      handleHumanCardClick={handleHumanCardClick}
      handleHumanBagDiscard={handleHumanBagDiscard}
      handleInterruptDecision={handleInterruptDecision}
      toggleAscendCard={toggleAscendCard}
      logViewMode={logViewMode}
      setLogViewMode={setLogViewMode}
      netlistCopied={netlistCopied}
      setNetlistCopied={setNetlistCopied}
      rollDraftOptions={rollDraftOptions}
      startDraftPhase={startDraftPhase}
      advanceToNextRound={advanceToNextRound}
      leadSuit={leadSuit}
      openAscendModal={openAscendModal}
      handleHumanAbility={handleHumanAbility}
      historySavedToast={historySavedToast}
      handLimitMode={handLimitMode}
      dispatchNetlistCommand={dispatchNetlistCommand}
    />
  );
}

