/**
 * Unified LoTM Game Engine — Complete 198-Ability Registry & Dispatcher.
 * Zero shared tags, zero silent default fallbacks — unknown tags throw explicitly.
 */
import { PATHWAYS, ABILITY_TAGS, ABILITY_META_BY_TAG } from '../data/constants.js';
import { cardCode } from '../utils/cards.js';
import { pCode } from '../utils/netlist.js';
import { pickWorstCardIdx, resolveTarget } from './state.js';
import { evaluatePlayerActing } from './acting.js';
import { ABILITIES_A } from './abilitiesA.js';
import { ABILITIES_B } from './abilitiesB.js';

export const ABILITY_HANDLERS = {
  ...ABILITIES_A,
  ...ABILITIES_B
};

/**
 * Validate 1-to-1 coverage of all 198 sequence ability tags at import/test time.
 */
export function verifyAbilityRegistry() {
  const missing = ABILITY_TAGS.filter(t => typeof ABILITY_HANDLERS[t] !== 'function');
  const extra = Object.keys(ABILITY_HANDLERS).filter(t => !ABILITY_META_BY_TAG[t]);
  return {
    totalExpected: ABILITY_TAGS.length,
    totalHandlers: Object.keys(ABILITY_HANDLERS).length,
    missing,
    extra,
    ok: missing.length === 0 && extra.length === 0 && ABILITY_TAGS.length === 198
  };
}

/**
 * Resolve an ability by canonical tag (used internally for Faceless/Dream Stealer/Polymath copies too).
 */
export function executeAbilityByTag(state, actorId, tag, targetId = null, copyDepth = 0, interactive = true, tokens = []) {
  const actor = state.players[actorId];
  if (!actor) return { ok: false, error: 'Missing actor', tokens };
  const handler = ABILITY_HANDLERS[tag];
  if (!handler) {
    throw new Error(`No handler registered for sequence ability tag: ${tag}`);
  }
  const target = resolveTarget(state, actorId, targetId);
  handler(state, {
    actor,
    target,
    interactive,
    copyDepth,
    executeAbilityByTag,
    tokens
  });
  return { ok: true, tag, tokens };
}

/**
 * Public Sequence Ability activation (handles once-per-turn guard & Sanity Recast cost).
 */
export function executeSequenceAbility(state, {
  actorId,
  targetId = null,
  overrideTag = null,
  copyDepth = 0,
  interactive = true,
  paySanity = true
}) {
  const actor = state.players[actorId];
  if (!actor) return { ok: false, error: 'Missing actor', tokens: [] };
  if (!overrideTag && (actor.abilityUsed || actor.seq === 0)) {
    return { ok: false, error: 'Sequence ability already used or at Sequence 0.', tokens: [] };
  }

  const seqObj = PATHWAYS[actor.pathwayId]?.seqs[actor.seq];
  const tag = overrideTag || seqObj?.tag;
  if (!tag) return { ok: false, error: 'No sequence ability available.', tokens: [] };

  const tokens = [];
  if (!overrideTag) {
    if (paySanity && actor.actingDone) {
      if (actor.hand.length === 0) {
        return { ok: false, error: 'Need 1 Hand card to pay Sanity Recast cost.', tokens: [] };
      }
      const paidIdx = pickWorstCardIdx(actor.hand, actor.seq);
      const paid = actor.hand.splice(paidIdx, 1)[0];
      state.grave.unshift(paid);
      tokens.push(`${pCode(actor.id)}: -${cardCode(paid)} (sanity)`);
    }
    actor.abilityUsed = true;
    actor.mods.usedAbil = true;
    actor.abilityCastsThisSeq = (actor.abilityCastsThisSeq || 0) + 1;
  }

  executeAbilityByTag(state, actorId, tag, targetId, copyDepth, interactive, tokens);
  if (!overrideTag && !state.pending) {
    evaluatePlayerActing(state, actor, 'ABILITY', {}, tokens);
  }
  return { ok: true, tag, meta: ABILITY_META_BY_TAG[tag], tokens };
}
