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
  markDigested,
  pickWorstCardIdx,
  randInt,
  removeCardFromZone,
  isCardExiled,
  isCardPageTrap
} from './state.js';
import { face_page, face_knight, face_queen } from './faces.js';

/**
 * Checks if Knights/Queens are legally usable by `defender` against `attacker`.
 */
export function canDefenderUseFaceBlock(state, attacker, defender, { ignoreKnight = false, ignoreQueen = false, attackType = 'sword' } = {}) {
  if (!defender) return false;
  if (attackType === 'sword' && ignoreKnight) return false;
  if (attackType === 'wand' && ignoreQueen) return false;
  if (attacker?.mods?.unblockable) return false;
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
    markDigested(state, target, 'Converted enemy Sword via Grafting', tokens);
    return { hits: 0, blocked: true, grafted: true, destroyedCards: [] };
  }

  // Zombie (P14S6): Bag immune to Swords valued <= 6
  if (isSwordSuit && target.mods?.zombieShield && sourceCard && sourceCard.type === 'minor' && sourceCard.rank <= 6) {
    tokens.push(`${pCode(target.id)}: Hardened Skin blocked Sword ≤6`);
    return { hits: 0, blocked: true, destroyedCards: [] };
  }

  // One-time shield (Pugilist P8S8 / Unwinged Angel P15S8 / Provoker P7S8)
  if (target.mods?.shieldOnce) {
    target.mods.shieldOnce = false;
    tokens.push(`${pCode(target.id)}: shield blocked attack`);
    if (target.mods.counterPunch && actor && actor.hand.length > 0 && !actor.mods?.handImmune) {
      target.mods.counterPunch = false;
      const idx = pickWorstCardIdx(actor.hand, actor.seq);
      const dropped = actor.hand.splice(idx, 1)[0];
      state.grave.unshift(dropped);
      actor.lostCardThisRound = true;
      tokens.push(`${pCode(actor.id)}: -${cardCode(dropped)} (counter)`);
      markDigested(state, target, 'Counter-Punched incoming attack', tokens);
    }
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
    markDigested(state, target, 'Absorbed attacking Sword', tokens);
    return { hits: 0, blocked: true, absorbedByPaladin: true, destroyedCards: [] };
  }

  // Check Knight / Clown Figurine block when allowed
  const canKnight = canDefenderUseFaceBlock(state, actor, target, { ignoreKnight, attackType: 'sword' });
  const knights = canKnight ? target.hand.filter(c => c.type === 'minor' && c.rank === 12) : [];
  const canFigurine = isSwordSuit && !!target.mods?.clownFigurine && target.bag.length > 0 && target.hand.length > 0;

  if (allowInterrupt && !autoResolveInterrupts && (knights.length > 0 || canFigurine) && !target.mods?.bagImmune && target.bag.length > 0) {
    return {
      hits: 0,
      needsInterrupt: true,
      interruptInfo: {
        attackType: 'sword',
        attackerId: actor?.id ?? null,
        defenderId: target.id,
        knights: knights.map(cardCode),
        canFigurine
      },
      destroyedCards: []
    };
  }

  if (autoResolveInterrupts && !target.mods?.bagImmune && target.bag.length > 0) {
    if (knights.length > 0) {
      face_knight(state, { defender: target, attacker: actor, knightCard: knights[0], tokens, resolveSuit: resolveSuitAction });
      return { hits: 0, blocked: true, blockedByKnight: true, destroyedCards: [] };
    }
    if (canFigurine) {
      target.mods.clownFigurine = false;
      const pIdx = randInt(state, target.bag.length);
      const hIdx = randInt(state, target.hand.length);
      const fromP = target.bag[pIdx];
      const fromH = target.hand[hIdx];
      target.bag[pIdx] = fromH;
      target.hand[hIdx] = fromP;
      tokens.push(`${pCode(target.id)}: /B↔H(${cardCode(fromP)}↔${cardCode(fromH)})`);
      if (target.pathwayId === 0 && target.seq === 8) {
        markDigested(state, target, 'Blocked Sword via Paper Figurine', tokens);
      }
      return { hits: 0, blocked: true, blockedByFigurine: true, destroyedCards: [] };
    }
  }

  if (target.mods?.bagImmune) {
    if (target.pathwayId === 12 && target.seq === 7) {
      markDigested(state, target, 'Blocked attack with Shadow Hide', tokens);
    }
    return { hits: 0, blocked: true, immune: true, destroyedCards: [] };
  }

  let hits = 0;
  const destroyedCards = [];
  for (let i = 0; i < count; i++) {
    // Secrets Sorcerer (P1S4): exiled Bag cards are permanently shielded
    const vulnerable = target.bag.filter(c => !isCardExiled(target, c));
    if (vulnerable.length === 0) break;
    const picked = vulnerable[randInt(state, vulnerable.length)];
    if (!ignoreTraps && isCardPageTrap(target, picked)) {
      face_page(state, { defender: target, attacker: actor, trapCard: picked, tokens });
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
  }
  return { hits, blocked: false, destroyedCards };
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
    markDigested(state, target, 'Converted enemy Wand via Grafting', tokens);
    return { dropped: 0, blocked: true, grafted: true, droppedCards: [] };
  }

  // One-time shield (Pugilist / Unwinged Angel / Provoker / Doctor)
  if (actor && actor.id !== target.id && (target.mods?.shieldOnce || target.mods?.handShieldOnce)) {
    if (target.mods.shieldOnce) target.mods.shieldOnce = false;
    else target.mods.handShieldOnce = false;
    tokens.push(`${pCode(target.id)}: shield blocked discard`);
    if (target.mods.counterPunch && actor.hand.length > 0 && !actor.mods?.handImmune) {
      target.mods.counterPunch = false;
      const idx = pickWorstCardIdx(actor.hand, actor.seq);
      const dropped = actor.hand.splice(idx, 1)[0];
      state.grave.unshift(dropped);
      actor.lostCardThisRound = true;
      tokens.push(`${pCode(actor.id)}: -${cardCode(dropped)} (counter)`);
      markDigested(state, target, 'Counter-Punched incoming attack', tokens);
    }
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

  if (autoResolveInterrupts && queens.length > 0 && !target.mods?.handImmune) {
    face_queen(state, { defender: target, attacker: actor, queenCard: queens[0], tokens, resolveSuit: resolveSuitAction });
    return { dropped: 0, blocked: true, blockedByQueen: true, droppedCards: [] };
  }

  if (actor && actor.id !== target.id && target.mods?.handImmune) {
    if (target.pathwayId === 12 && target.seq === 7) {
      markDigested(state, target, 'Blocked attack with Shadow Hide', tokens);
    }
    return { dropped: 0, blocked: true, immune: true, droppedCards: [] };
  }

  const maxDroppable = target.mods?.sunFloor ? Math.max(0, target.hand.length - 3) : target.hand.length;
  const actualCount = Math.min(count, maxDroppable);

  if (target.hand.length === 0) {
    target.skipNextTurn = true;
    tokens.push(`${pCode(target.id)}: MB()`);
    if (actor && actor.pathwayId === 7 && actor.seq === 1) {
      markDigested(state, actor, 'Forced opponent to lose a turn', tokens);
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
      if (actor && actor.pathwayId === 7 && actor.seq === 1) {
        markDigested(state, actor, 'Forced opponent to lose a turn', tokens);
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
    markDigested(state, target, 'Redirected incoming Sword with Instigator', tokens);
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

  if (res.hits > 0) {
    if (actor.mods?.assassinSwordDraw) {
      drawForPlayer(state, actor, 1, tokens);
    }
    if (
      (actor.pathwayId === 7 && actor.seq === 9) ||
      (actor.pathwayId === 3 && (actor.seq === 9 || actor.seq === 7 || actor.seq === 1)) ||
      (actor.pathwayId === 5 && actor.seq === 4) ||
      (actor.pathwayId === 8 && actor.seq === 7) ||
      (actor.pathwayId === 4 && actor.seq === 8)
    ) {
      markDigested(state, actor, 'Destroyed an opponent Bag card', tokens);
    }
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
    markDigested(state, target, 'Redirected incoming Wand with Instigator', tokens);
    target = alt;
  }

  const res = applyHandDiscard(state, {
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

  if (res.dropped > 0 || res.needsChoice) {
    if (
      (actor.pathwayId === 15 && actor.seq === 9) ||
      (actor.pathwayId === 3 && (actor.seq === 8 || actor.seq === 5)) ||
      (actor.pathwayId === 4 && actor.seq === 8)
    ) {
      markDigested(state, actor, 'Forced an opponent to discard with a Wand', tokens);
    }
  }
  return res;
}

/** Suit Function 3: Pentacles — Draw 1 card from Deck */
export function suit_pentacles(state, { actor, times = 1, tokens = [] }) {
  if (!actor) return { ok: true, drawn: [] };
  const drawn = drawForPlayer(state, actor, times, tokens);
  if (
    (actor.pathwayId === 16 && actor.seq === 9) ||
    (actor.pathwayId === 21 && actor.seq === 5) ||
    (actor.pathwayId === 19 && (actor.seq === 8 || actor.seq === 7)) ||
    (actor.pathwayId === 9 && actor.seq === 5)
  ) {
    markDigested(state, actor, 'Triggered Pentacle draw', tokens);
  }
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
    tokens.push(`${pCode(actor.id)}: ${taken.map(c => '+' + cardCode(c) + 'g').join(',')}`);
  }
  if (
    (actor.pathwayId === 18 && actor.seq === 8) ||
    (actor.pathwayId === 21 && actor.seq === 8) ||
    (actor.pathwayId === 13 && actor.seq === 9)
  ) {
    markDigested(state, actor, 'Played a Cup', tokens);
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
 * Handles Trickmaster cancel-to-draw-2-discard-1, Earl/Lunatic single-use doubleSuit, and Barbarian unblockable consumption.
 */
export function resolveSuitAction(state, suit, opts = {}) {
  const { actor, isInstantFace = false, tokens = [] } = opts;
  if (!actor || !suit) return { ok: true };
  if (state.roundMods.cancelSuitActions || actor.mods?.silenced) {
    return { ok: true, cancelled: true };
  }

  // Trickmaster (P1S8): cancel your NEXT Suit Action to instead draw 2 and discard 1!
  if (!isInstantFace && actor.mods?.trickmasterCancelNext) {
    actor.mods.trickmasterCancelNext = false;
    drawForPlayer(state, actor, 2, tokens);
    tokens.push(`${pCode(actor.id)}: Trickmaster(cancelSuit→+2/-1)`);
    const discRes = applyHandDiscard(state, {
      actor,
      target: actor,
      count: 1,
      isRandom: false,
      allowHumanChoose: !!opts.allowHumanChoose,
      tokens
    });
    markDigested(state, actor, 'Triggered Trickmaster suit cancel cycle', tokens);
    return { ok: true, trickmasterReplaced: true, needsChoice: discRes.needsChoice || null };
  }

  // Double Suit calculation (Earl P4S4 = any suit; Lunatic P14S8 = swords/wands only), consumed on use!
  let times = opts.times || 1;
  if (!isInstantFace) {
    if (actor.mods?.doubleSuit) {
      times *= 2;
      actor.mods.doubleSuit = false;
      markDigested(state, actor, 'Resolved a doubled Suit Action', tokens);
    } else if (actor.mods?.doubleAttackSuit && (suit === 'swords' || suit === 'wands')) {
      times *= 2;
      actor.mods.doubleAttackSuit = false;
      markDigested(state, actor, 'Resolved Lunatic Frenzy Burst', tokens);
    }
  }

  if (suit === 'swords' || suit === 'wands') {
    actor.playedAttackThisRound = true;
  }

  const fn = SUIT_HANDLERS[`suit_${suit}`];
  if (!fn) throw new Error(`Unknown suit function: suit_${suit}`);
  const result = fn(state, { ...opts, times, tokens });

  // Barbarian (P4S8): "Your next Sword or Wand this round ignores Knights and Queens" — consume after use!
  if (!isInstantFace && (suit === 'swords' || suit === 'wands') && actor.mods?.unblockable && !result.needsInterrupt) {
    actor.mods.unblockable = false;
  }
  return result;
}
