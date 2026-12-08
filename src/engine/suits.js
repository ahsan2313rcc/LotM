/**
 * Unified LoTM Game Engine — The 4 Suit Functions:
 *   - suit_swords    : Destroy 1 Bag card from target opponent
 *   - suit_wands     : Force target opponent to discard 1 Hand card
 *   - suit_pentacles : Draw 1 card from Deck
 *   - suit_cups      : Take top card of Grave into Hand
 *
 * Also exports unified applyBagAttack() and applyHandDiscard() used by abilities & chaos
 * so Knight/Queen/Figurine/Page-Trap/Grafting/Counter-Punch/Immunity rules are 100% unified!
 */
import { cardCode } from '../utils/cards.js';
import { pCode } from '../utils/netlist.js';
import {
  drawForPlayer,
  pickWorstCardIdx,
  randInt,
  removeCardFromZone,
  isCardExiled,
  isCardPageTrap
} from './state.js';
import { face_page, face_knight, face_queen } from './faces.js';
import { evaluatePlayerActing } from './acting.js';

/**
 * Checks if Knights/Queens are legally usable by `defender` against `attacker`.
 */
export function canDefenderUseFaceBlock(state, attacker, defender, { ignoreKnight = false, ignoreQueen = false, attackType = 'sword' } = {}) {
  if (!defender) return false;
  if (attackType === 'sword' && ignoreKnight) return false;
  if (attackType === 'wand' && ignoreQueen) return false;
  if (attacker?.mods?.unblockable || attacker?.mods?.meleeIgnoreFace) return false;
  if (state.roundMods.spatialLock) return false;
  if (state.roundMods.apocalypse && state.roundMods.apocalypseOwner !== defender.id) return false;
  if (state.roundMods.paladinLockOwner != null && defender.id !== state.roundMods.paladinLockOwner) return false;
  return true;
}

/**
 * Unified Bag destruction (used by Swords suit action AND ability Bag hits).
 * Respects: globalImmunity, bribedBy, grafting, dawnPaladin, zombieShield, shieldOnce + counterPunch,
 *           bagImmune, exiledBagUids, Knight block (optional interactive/auto), Clown Figurine, Page Traps.
 */
export function applyBagAttack(state, {
  actor,
  target,
  count = 1,
  sourceCard = null,
  isSwordSuit = false,
  ignoreTraps = false,
  ignoreKnight = false,
  allowInterrupt = false,
  autoResolveInterrupts = true,
  tokens = []
}) {
  if (!target || state.roundMods.globalImmunity) return { hits: 0, blocked: true, destroyedCards: [] };
  if (actor && target.mods?.bribedBy === actor.id) {
    tokens.push(`${pCode(target.id)}: bribed (cannot target)`);
    return { hits: 0, blocked: true, destroyedCards: [] };
  }
  target.targetedThisRound = true;

  // Attendant of Mysteries (P0S1) Grafting: convert enemy Sword into draw for defender!
  if (isSwordSuit && target.mods?.graftingActive) {
    const drawn = drawForPlayer(state, target, 1, tokens);
    tokens.push(`${pCode(target.id)}: grafting(${drawn.map(c => '+' + cardCode(c)).join(',')})`);
    target.mods.graftedHit = true;
    target.mods.blockedAttack = true;
    evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
    return { hits: 0, blocked: true, grafted: true, destroyedCards: [] };
  }

  // Zombie (P14S6): Bag immune to Swords valued <= 6
  if (isSwordSuit && target.mods?.zombieShield && sourceCard && sourceCard.type === 'minor' && sourceCard.rank <= 6) {
    tokens.push(`${pCode(target.id)}: Hardened Skin blocked Sword ≤6`);
    target.mods.blockedAttack = true;
    evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
    return { hits: 0, blocked: true, destroyedCards: [] };
  }

  // One-time shield (Pugilist P8S8 / Unwinged Angel P15S8 / Provoker P7S8)
  if (target.mods?.shieldOnce) {
    target.mods.shieldOnce = false;
    target.mods.blockedAttack = true;
    tokens.push(`${pCode(target.id)}: shield blocked attack`);
    if (target.mods.counterPunch && actor && actor.hand.length > 0 && !actor.mods?.handImmune) {
      target.mods.counterPunch = false;
      const idx = pickWorstCardIdx(actor.hand, actor.seq);
      const dropped = actor.hand.splice(idx, 1)[0];
      state.grave.unshift(dropped);
      actor.lostCardThisRound = true;
      tokens.push(`${pCode(actor.id)}: -${cardCode(dropped)} (counter)`);
    }
    evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
    return { hits: 0, blocked: true, shielded: true, destroyedCards: [] };
  }

  // Dawn Paladin (P8S6): attacking Sword enters defender's Bag (or Hand if full)
  if (isSwordSuit && sourceCard && target.mods?.dawnPaladin && !ignoreTraps) {
    const maxP = target.mods.maxBag || 3;
    if (target.bag.length < maxP) {
      target.bag.push(sourceCard);
      tokens.push(`${pCode(target.id)}: +/${cardCode(sourceCard)} (Dawn Paladin)`);
    } else {
      target.hand.push(sourceCard);
      tokens.push(`${pCode(target.id)}: +${cardCode(sourceCard)} (Dawn Paladin)`);
    }
    target.mods.absorbedSword = true;
    target.mods.blockedAttack = true;
    evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
    return { hits: 0, blocked: true, absorbedByPaladin: true, destroyedCards: [] };
  }

  // Check Knight block when allowed
  const canKnight = canDefenderUseFaceBlock(state, actor, target, { ignoreKnight, attackType: 'sword' });
  const knights = canKnight ? target.hand.filter(c => c.type === 'minor' && c.rank === 12) : [];

  if (allowInterrupt && !autoResolveInterrupts && knights.length > 0 && !target.mods?.bagImmune && target.bag.length > 0) {
    return {
      hits: 0,
      needsInterrupt: true,
      interruptInfo: {
        attackType: 'sword',
        attackerId: actor?.id ?? null,
        defenderId: target.id,
        knights: knights.map(cardCode),
        canFigurine: false
      },
      destroyedCards: []
    };
  }

  if (autoResolveInterrupts && !target.mods?.bagImmune && target.bag.length > 0) {
    if (knights.length > 0) {
      face_knight(state, { defender: target, attacker: actor, knightCard: knights[0], tokens, resolveSuit: resolveSuitAction });
      target.mods.blockedAttack = true;
      evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
      return { hits: 0, blocked: true, blockedByKnight: true, destroyedCards: [] };
    }
  }

  if (target.mods?.bagImmune) {
    target.mods.blockedAttack = true;
    evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
    return { hits: 0, blocked: true, immune: true, destroyedCards: [] };
  }

  let hits = 0;
  let triggeredPageTrap = false;
  const destroyedCards = [];
  for (let i = 0; i < count; i++) {
    // Secrets Sorcerer (P1S4) exiled Bag cards & Clown (P0S8) protected Bag card are shielded
    const vulnerable = target.bag.filter(c => !isCardExiled(target, c));
    if (vulnerable.length === 0) break;
    const picked = vulnerable[randInt(state, vulnerable.length)];
    if (!ignoreTraps && isCardPageTrap(target, picked)) {
      face_page(state, { defender: target, attacker: actor, trapCard: picked, tokens });
      target.mods.triggeredPageTrap = true;
      triggeredPageTrap = true;
      evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
      continue;
    }
    removeCardFromZone(target.bag, picked.uid);
    state.grave.unshift(picked);
    target.bagLostThisRound = true;
    destroyedCards.push(picked);
    hits++;
  }

  if (destroyedCards.length > 0) {
    tokens.push(`${pCode(target.id)}: ${destroyedCards.map(c => '-/' + cardCode(c)).join(',')}`);
    if (actor && actor.id !== target.id) {
      actor.mods.landedBagHit = (actor.mods.landedBagHit || 0) + hits;
    }
  }
  return { hits, blocked: false, triggeredPageTrap, destroyedCards };
}

/**
 * Unified Hand discard (used by Wands suit action AND ability/chaos Hand discards).
 * Respects: globalImmunity, bribedBy, grafting, shieldOnce/handShieldOnce + counterPunch,
 *           handImmune, Queen block, sunFloor (min 3 Hand), Mental Break (skipNextTurn at 0 cards).
 */
export function applyHandDiscard(state, {
  actor = null,
  target,
  count = 1,
  isWandSuit = false,
  isRandom = false,
  ignoreQueen = false,
  allowInterrupt = false,
  autoResolveInterrupts = true,
  allowHumanChoose = false,
  chosenCodes = null,
  tokens = []
}) {
  if (!target || state.roundMods.globalImmunity) return { dropped: 0, blocked: true, droppedCards: [] };
  if (actor && target.mods?.bribedBy === actor.id) {
    tokens.push(`${pCode(target.id)}: bribed (cannot target)`);
    return { dropped: 0, blocked: true, droppedCards: [] };
  }
  if (actor && actor.id !== target.id) target.targetedThisRound = true;

  // Attendant of Mysteries (P0S1) Grafting: convert enemy Wand into draw for defender!
  if (isWandSuit && target.mods?.graftingActive) {
    const drawn = drawForPlayer(state, target, 1, tokens);
    tokens.push(`${pCode(target.id)}: grafting(${drawn.map(c => '+' + cardCode(c)).join(',')})`);
    target.mods.graftedHit = true;
    target.mods.blockedAttack = true;
    evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
    return { dropped: 0, blocked: true, grafted: true, droppedCards: [] };
  }

  // One-time shield (Pugilist / Unwinged Angel / Provoker / Doctor)
  if (actor && actor.id !== target.id && (target.mods?.shieldOnce || target.mods?.handShieldOnce)) {
    if (target.mods.shieldOnce) target.mods.shieldOnce = false;
    else target.mods.handShieldOnce = false;
    target.mods.blockedAttack = true;
    tokens.push(`${pCode(target.id)}: shield blocked discard`);
    if (target.mods.counterPunch && actor.hand.length > 0 && !actor.mods?.handImmune) {
      target.mods.counterPunch = false;
      const idx = pickWorstCardIdx(actor.hand, actor.seq);
      const dropped = actor.hand.splice(idx, 1)[0];
      state.grave.unshift(dropped);
      actor.lostCardThisRound = true;
      tokens.push(`${pCode(actor.id)}: -${cardCode(dropped)} (counter)`);
    }
    evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
    return { dropped: 0, blocked: true, shielded: true, droppedCards: [] };
  }

  // Queen block check
  const canQueen = actor && actor.id !== target.id && canDefenderUseFaceBlock(state, actor, target, { ignoreQueen, attackType: 'wand' });
  const queens = canQueen ? target.hand.filter(c => c.type === 'minor' && c.rank === 13) : [];

  if (allowInterrupt && !autoResolveInterrupts && queens.length > 0 && !target.mods?.handImmune) {
    return {
      dropped: 0,
      needsInterrupt: true,
      interruptInfo: {
        attackType: 'wand',
        attackerId: actor?.id ?? null,
        defenderId: target.id,
        queens: queens.map(cardCode)
      },
      droppedCards: []
    };
  }

  if (allowHumanChoose && target.isHuman && queens.length > 0 && !target.mods?.handImmune) {
    return {
      dropped: 0,
      needsChoice: {
        type: 'INTERRUPT',
        source: 'ability_discard',
        seat: target.id,
        attackerId: actor?.id ?? null,
        attackType: 'wand',
        discardCount: count,
        isRandom: !!isRandom,
        queens: queens.map(cardCode)
      },
      droppedCards: []
    };
  }

  if (autoResolveInterrupts && queens.length > 0 && !target.mods?.handImmune) {
    face_queen(state, { defender: target, attacker: actor, queenCard: queens[0], tokens, resolveSuit: resolveSuitAction });
    target.mods.blockedAttack = true;
    evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
    return { dropped: 0, blocked: true, blockedByQueen: true, droppedCards: [] };
  }

  if (actor && actor.id !== target.id && target.mods?.handImmune) {
    target.mods.blockedAttack = true;
    evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
    return { dropped: 0, blocked: true, immune: true, droppedCards: [] };
  }

  const maxDroppable = target.mods?.sunFloor ? Math.max(0, target.hand.length - 3) : target.hand.length;
  const actualCount = Math.min(count, maxDroppable);

  if (target.hand.length === 0) {
    target.skipNextTurn = true;
    tokens.push(`${pCode(target.id)}: MB()`);
    if (actor && actor.id !== target.id) {
      actor.mods.forcedSkip = true;
      evaluatePlayerActing(state, actor, 'SUIT_ACTION', {}, tokens);
    }
    return { dropped: 0, mentalBreak: true, droppedCards: [] };
  }

  // Interactive human discard choice when non-random & no pre-chosen codes provided
  if (allowHumanChoose && target.isHuman && !isRandom && actualCount > 0 && (!chosenCodes || chosenCodes.length < actualCount)) {
    return {
      dropped: 0,
      needsChoice: {
        type: 'CHOOSE_DISCARD',
        seat: target.id,
        attackerId: actor?.id ?? null,
        count: actualCount,
        reason: `${actor ? actor.name + ' forces you' : 'You must'} to discard ${actualCount} card(s).`
      },
      droppedCards: []
    };
  }

  const droppedCards = [];
  for (let i = 0; i < count; i++) {
    if (target.mods?.sunFloor && target.hand.length <= 3) break;
    if (target.hand.length === 0) {
      target.skipNextTurn = true;
      tokens.push(`${pCode(target.id)}: MB()`);
      if (actor && actor.id !== target.id) {
        actor.mods.forcedSkip = true;
      }
      break;
    }
    let card = null;
    if (chosenCodes && chosenCodes[i]) {
      card = removeCardFromZone(target.hand, chosenCodes[i]);
    }
    if (!card) {
      const idx = isRandom ? randInt(state, target.hand.length) : pickWorstCardIdx(target.hand, target.seq);
      card = target.hand.splice(idx, 1)[0];
    }
    state.grave.unshift(card);
    target.lostCardThisRound = true;
    droppedCards.push(card);
  }

  if (droppedCards.length > 0) {
    tokens.push(`${pCode(target.id)}: ${droppedCards.map(c => '-' + cardCode(c)).join(',')}`);
    if (actor && actor.id !== target.id) {
      actor.mods.landedHandHit = (actor.mods.landedHandHit || 0) + droppedCards.length;
    }
  }
  return { dropped: droppedCards.length, blocked: false, droppedCards };
}

// ============================================================================
// THE 4 UNIFIED SUIT FUNCTIONS
// ============================================================================

/** Suit Function 1: Swords — Destroy 1 opponent Bag card */
export function suit_swords(state, opts) {
  let { actor, target, sourceCard = null, times = 1, allowInterrupt = false, autoResolveInterrupts = true, tokens = [] } = opts;
  if (!actor || !target || state.roundMods.globalImmunity) return { ok: true, hits: 0 };

  // Instigator (P3S8) redirect check
  if (target.mods?.redirectNext) {
    target.mods.redirectNext = false;
    const rDrawn = drawForPlayer(state, target, 1, tokens);
    const alt = state.players.find(o => o.id !== actor.id && o.id !== target.id && !o.skippedThisRound) || actor;
    tokens.push(`${pCode(target.id)}: redirect>${pCode(alt.id)}${rDrawn[0] ? ', +' + cardCode(rDrawn[0]) : ''}`);
    target.mods.redirectedHit = true;
    target.mods.blockedAttack = true;
    evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
    target = alt;
  }

  const apocMult = state.roundMods.apocalypse ? 2 : 1;
  const res = applyBagAttack(state, {
    actor,
    target,
    count: apocMult * times,
    sourceCard,
    isSwordSuit: true,
    allowInterrupt,
    autoResolveInterrupts,
    tokens
  });

  if (res.hits > 0 && actor.mods?.assassinSwordDraw) {
    drawForPlayer(state, actor, 1, tokens);
  }
  return res;
}

/** Suit Function 2: Wands — Force target opponent to discard 1 Hand card */
export function suit_wands(state, opts) {
  let { actor, target, times = 1, allowInterrupt = false, autoResolveInterrupts = true, allowHumanChoose = false, tokens = [] } = opts;
  if (!actor || !target || state.roundMods.globalImmunity) return { ok: true, dropped: 0 };

  // Instigator (P3S8) redirect check
  if (target.mods?.redirectNext) {
    target.mods.redirectNext = false;
    const rDrawn = drawForPlayer(state, target, 1, tokens);
    const alt = state.players.find(o => o.id !== actor.id && o.id !== target.id && !o.skippedThisRound) || actor;
    tokens.push(`${pCode(target.id)}: redirect>${pCode(alt.id)}${rDrawn[0] ? ', +' + cardCode(rDrawn[0]) : ''}`);
    target.mods.redirectedHit = true;
    target.mods.blockedAttack = true;
    evaluatePlayerActing(state, target, 'BLOCK', {}, tokens);
    target = alt;
  }

  return applyHandDiscard(state, {
    actor,
    target,
    count: times,
    isWandSuit: true,
    isRandom: false,
    allowInterrupt,
    autoResolveInterrupts,
    allowHumanChoose,
    tokens
  });
}

/** Suit Function 3: Pentacles — Draw 1 card from Deck */
export function suit_pentacles(state, { actor, times = 1, tokens = [] }) {
  if (!actor) return { ok: true, drawn: [] };
  const drawn = drawForPlayer(state, actor, times, tokens);
  return { ok: true, drawn };
}

/** Suit Function 4: Cups — Take top card of Grave into Hand */
export function suit_cups(state, { actor, times = 1, tokens = [] }) {
  if (!actor) return { ok: true, taken: [] };
  const taken = [];
  for (let i = 0; i < times && state.grave.length > 0; i++) {
    const c = state.grave.shift();
    actor.hand.push(c);
    taken.push(c);
  }
  if (taken.length > 0) {
    actor.mods.pulledFromGrave = true;
    tokens.push(`${pCode(actor.id)}: ${taken.map(c => '+' + cardCode(c) + 'g').join(',')}`);
  }
  return { ok: true, taken };
}

export const SUIT_HANDLERS = {
  suit_swords,
  suit_wands,
  suit_pentacles,
  suit_cups
};

/**
 * Unified dispatcher for all 4 Suit Actions.
 * Handles Soul Assurer pacify, Prometheus hijack, Trickmaster cancel, Prisoner restraint,
 * Earl/Lunatic doubleSuit, and Barbarian unblockable consumption.
 */
export function resolveSuitAction(state, suit, opts = {}) {
  let { actor, target, isInstantFace = false, tokens = [] } = opts;
  if (!actor || !suit) return { ok: true };
  if (state.roundMods.cancelSuitActions || actor.mods?.silenced) {
    return { ok: true, cancelled: true };
  }

  // Soul Assurer (P17S6): Pacify target opponent's next Suit Action (turns it into a neutral play)
  if (!isInstantFace && actor.mods?.pacifiedNextSuit) {
    const ownerId = actor.mods.pacifiedBy;
    actor.mods.pacifiedNextSuit = false;
    actor.mods.pacifiedBy = null;
    tokens.push(`${pCode(actor.id)}: pacified(${suit})`);
    if (ownerId != null && state.players[ownerId]) {
      state.players[ownerId].mods.pacifiedTriggered = true;
      evaluatePlayerActing(state, state.players[ownerId], 'SUIT_ACTION', {}, tokens);
    }
    return { ok: true, pacified: true };
  }

  // Prometheus (P6S6): Theft of Fire — Opponent's next Suit Action triggers for Prometheus instead!
  if (!isInstantFace && actor.mods?.hijackNextSuitBy != null && actor.mods.hijackNextSuitBy !== actor.id) {
    const prom = state.players[actor.mods.hijackNextSuitBy];
    actor.mods.hijackNextSuitBy = null;
    if (prom && !prom.skippedThisRound) {
      tokens.push(`${pCode(prom.id)}: hijack(${suit})`);
      prom.mods.prometheusTriggered = true;
      const origActor = actor;
      actor = prom;
      target = origActor; // Swords/Wands bounce right back onto the original caster!
      opts = { ...opts, actor, target };
    }
  }

  // Prisoner (P14S9) Restraint: vowed not to attack (Swords/Wands) this round
  if (!isInstantFace && actor.mods?.prisonerRestraint && (suit === 'swords' || suit === 'wands')) {
    tokens.push(`${pCode(actor.id)}: Restraint(no ${suit})`);
    return { ok: true, restrained: true };
  }

  // Trickmaster (P1S8): cancel your NEXT Suit Action to instead draw 2 and discard 1!
  if (!isInstantFace && actor.mods?.trickmasterCancelNext) {
    actor.mods.trickmasterCancelNext = false;
    actor.mods.trickmasterReplaced = true;
    drawForPlayer(state, actor, 2, tokens);
    tokens.push(`${pCode(actor.id)}: Trickmaster(cancelSuit→+2/-1)`);
    const discRes = applyHandDiscard(state, {
      actor,
      target: actor,
      count: 1,
      isRandom: false,
      allowHumanChoose: !!(actor.isHuman && (opts.interactive || opts.allowHumanChoose)),
      tokens
    });
    evaluatePlayerActing(state, actor, 'SUIT_ACTION', {}, tokens);
    return { ok: true, trickmasterReplaced: true, needsChoice: discRes.needsChoice || null };
  }

  // Double Suit calculation (Earl P4S4 = any suit; Lunatic P14S8 = swords/wands only), consumed on use!
  let times = opts.times || 1;
  if (!isInstantFace) {
    if (actor.mods?.doubleSuit) {
      times *= 2;
      actor.mods.doubleSuit = false;
      actor.mods.doubledSuitResolved = true;
    } else if (actor.mods?.doubleAttackSuit && (suit === 'swords' || suit === 'wands')) {
      times *= 2;
      actor.mods.doubleAttackSuit = false;
      actor.mods.doubledAttackResolved = true;
    }
  }

  if (suit === 'swords' || suit === 'wands') {
    actor.playedAttackThisRound = true;
  }

  const fn = SUIT_HANDLERS[`suit_${suit}`];
  if (!fn) throw new Error(`Unknown suit function: suit_${suit}`);
  const result = fn(state, { ...opts, actor, target, times, tokens });

  actor.mods.suitActions = (actor.mods.suitActions || 0) + 1;
  evaluatePlayerActing(state, actor, 'SUIT_ACTION', { suit }, tokens);

  // Consume single-use unblockable (not meleeIgnoreFace which lasts the round)
  if (!isInstantFace && (suit === 'swords' || suit === 'wands') && actor.mods?.unblockable && !result.needsInterrupt) {
    actor.mods.unblockable = false;
  }
  return result;
}
