/**
 * Shared LoTM ability/chaos adapter — delegates directly to the Unified Netlist Engine (src/engine/).
 * Keeps exact backward-compatible signatures for headless.js and python_train/js_rules_server.mjs
 * while guaranteeing 100% single-source-of-truth parity across all 198 abilities & 22 chaos events!
 */
import { PATHWAYS } from '../data/constants.js';
import { pickWorstCardIdx } from '../engine/state.js';
import { executeChaosEvent } from '../engine/chaos.js';
import { executeSequenceAbility } from '../engine/abilities.js';

function pickDiscardCardIdx(hand, seq) {
  return pickWorstCardIdx(hand, seq);
}

function discardSmart(player, grave, count = 1) {
  let dropped = 0;
  for (let i = 0; i < count && player.hand.length > 0; i++) {
    const idx = pickDiscardCardIdx(player.hand, player.seq);
    grave.unshift(player.hand.splice(idx, 1)[0]);
    dropped++;
  }
  return dropped;
}

/**
 * Bridge helper: wraps legacy mutable arguments (players, deck, grave, trumpCard, roundMods)
 * into a unified engine state object, runs `fn(state)`, and syncs any re-assigned top-level
 * arrays/refs back into the caller's objects.
 */
function withUnifiedState({ players, deck, grave, trumpCard, roundMods, trickPlays = [], rng = Math.random }, fn) {
  const seed = Math.floor((rng ? rng() : Math.random()) * 0xffffffff) >>> 0;
  for (const p of players) {
    if (!p.mods) p.mods = {};
    if (!p.faceCounts) p.faceCounts = { K: 0, Q: 0, N: 0, P: 0 };
    if (!p.exiledBagUids) p.exiledBagUids = [];
    if (!p.pageTrapUids) p.pageTrapUids = [];
  }
  const state = {
    version: 2,
    rngState: seed || 1,
    phase: 'TRICK',
    players,
    deck,
    grave,
    trumpCard: trumpCard || null,
    centerDraft: [],
    trickPlays,
    trickOrder: players.map(p => p.id),
    trickTurnIdx: 0,
    roundMods,
    revealed: {},
    pending: null,
    pendingQueue: [],
    netlistLog: [],
    logs: []
  };
  fn(state);
  // If deck/grave were replaced (e.g. reshuffle), sync back in place
  if (state.deck !== deck) {
    deck.length = 0;
    deck.push(...state.deck);
  }
  if (state.grave !== grave) {
    grave.length = 0;
    grave.push(...state.grave);
  }
  if (state.trickPlays !== trickPlays) {
    trickPlays.length = 0;
    trickPlays.push(...state.trickPlays);
  }
  return state;
}

/**
 * Full Major Arcana Chaos resolution via Unified Engine (all 22 unique chaos tags).
 */
function applyHeadlessChaos(actor, majorCard, target, players, deck, grave, trumpCard, roundMods, drawN, rng = Math.random) {
  const st = withUnifiedState({ players, deck, grave, trumpCard, roundMods, rng }, (state) => {
    executeChaosEvent(state, {
      actorId: actor.id,
      majorCard,
      targetId: target ? target.id : null,
      asTrick: false,
      interactive: false,
      enforceTiming: false
    });
  });
  return st.trumpCard;
}

/**
 * Full Sequence Ability resolution via Unified Engine (all 198 unique ability tags).
 */
function applyHeadlessAbility(actor, players, target, deck, grave, trumpCardRef, roundMods, drawN, overrideTag = null, copyDepth = 0, rng = Math.random, trickPlays = []) {
  const seqObj = PATHWAYS[actor.pathwayId]?.seqs[actor.seq];
  const tag = overrideTag || seqObj?.tag;
  if (!tag) return;
  const st = withUnifiedState({ players, deck, grave, trumpCard: trumpCardRef?.card || null, roundMods, trickPlays, rng }, (state) => {
    executeSequenceAbility(state, {
      actorId: actor.id,
      targetId: target ? target.id : null,
      overrideTag: tag,
      copyDepth,
      interactive: false,
      paySanity: false
    });
  });
  if (trumpCardRef) trumpCardRef.card = st.trumpCard;
}

export { pickDiscardCardIdx, discardSmart, applyHeadlessChaos, applyHeadlessAbility };
