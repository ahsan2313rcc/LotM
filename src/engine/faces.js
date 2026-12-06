/**
 * Unified LoTM Game Engine — The 4 Face Card Functions:
 *   - face_page   (Rank 11): Bag Trap counter-steal on incoming Sword/Bag hit
 *   - face_knight (Rank 12): Instant interrupt blocking Bag attack + fires own Suit Action
 *   - face_queen  (Rank 13): Instant interrupt blocking Hand discard + fires own Suit Action
 *   - face_king   (Rank 14): Reveal target Hand & steal 1 card matching King's Suit
 */
import { cardCode } from '../utils/cards.js';
import { pCode, instantCastCode } from '../utils/netlist.js';
import {
  markDigested,
  removeCardFromZone,
  isCardExiled,
  pickWorstCardIdx,
  randInt
} from './state.js';

/**
 * Face Function 1: Page Trap (rank 11 or Bizarro/Despair trap card in Bag).
 */
export function face_page(state, { defender, attacker, trapCard, tokens = [] }) {
  if (!defender || !trapCard) return { triggered: false };
  removeCardFromZone(defender.bag, trapCard.uid);
  defender.pageTrapUids = (defender.pageTrapUids || []).filter(u => u !== trapCard.uid && u !== cardCode(trapCard));
  state.grave.unshift(trapCard);
  defender.faceCounts.P = (defender.faceCounts.P || 0) + 1;

  // Solar High Priest (P19S7) Purify shields attacker from Page Traps
  if (attacker?.mods?.purifyShield) {
    tokens.push(`${pCode(defender.id)}: -/${cardCode(trapCard)} (TRAP purified)`);
    return { triggered: true, purified: true, stolen: null };
  }

  let stolen = null;
  let fromBag = false;
  if (attacker) {
    const stealableBag = attacker.bag.filter(c => !isCardExiled(attacker, c));
    if (stealableBag.length > 0 && !attacker.mods?.bagImmune) {
      const pick = stealableBag[randInt(state, stealableBag.length)];
      removeCardFromZone(attacker.bag, pick.uid);
      defender.hand.push(pick);
      stolen = pick;
      fromBag = true;
    } else if (attacker.hand.length > 0 && !attacker.mods?.handImmune) {
      const idx = randInt(state, attacker.hand.length);
      stolen = attacker.hand.splice(idx, 1)[0];
      defender.hand.push(stolen);
    }
  }

  if (stolen && attacker) {
    tokens.push(
      `${pCode(defender.id)}: -/${cardCode(trapCard)}`,
      `${pCode(attacker.id)}: ${fromBag ? '-/' : '-'}${cardCode(stolen)}s>${pCode(defender.id)}`
    );
  } else {
    tokens.push(`${pCode(defender.id)}: -/${cardCode(trapCard)} (TRAP)`);
  }

  if ((defender.pathwayId === 0 || defender.pathwayId === 3) && defender.seq === 4) {
    markDigested(state, defender, 'Triggered a Page Trap', tokens);
  }
  return { triggered: true, stolen, fromBag };
}

/**
 * Face Function 2: Knight Block (rank 12) — blocks Bag attack & triggers Knight's Suit Action.
 */
export function face_knight(state, { defender, attacker, knightCard, tokens = [], resolveSuit = null }) {
  if (!defender || !knightCard) return { blocked: false };
  const removed = removeCardFromZone(defender.hand, knightCard.uid) || knightCard;
  defender.faceCounts.N = (defender.faceCounts.N || 0) + 1;

  const subTokens = [`block ${attacker ? pCode(attacker.id) : ''}`.trim()];
  if (resolveSuit && !state.roundMods.cancelSuitActions && !defender.mods?.silenced) {
    resolveSuit(state, removed.suit, {
      actor: defender,
      target: attacker,
      sourceCard: removed,
      isInstantFace: true,
      allowInterrupt: false, // instant counter-suit resolves immediately without infinite chain
      tokens: subTokens
    });
  }
  state.grave.unshift(removed);
  tokens.push(instantCastCode(defender, cardCode(removed), subTokens.join(', ')));

  if (defender.pathwayId === 8 && (defender.seq === 8 || defender.seq === 7)) {
    markDigested(state, defender, 'Blocked a Sword with Knight', tokens);
  }
  return { blocked: true, card: removed };
}

/**
 * Face Function 3: Queen Block (rank 13) — blocks Hand discard & triggers Queen's Suit Action.
 */
export function face_queen(state, { defender, attacker, queenCard, tokens = [], resolveSuit = null }) {
  if (!defender || !queenCard) return { blocked: false };
  const removed = removeCardFromZone(defender.hand, queenCard.uid) || queenCard;
  defender.faceCounts.Q = (defender.faceCounts.Q || 0) + 1;

  const subTokens = [`block ${attacker ? pCode(attacker.id) : ''}`.trim()];
  if (resolveSuit && !state.roundMods.cancelSuitActions && !defender.mods?.silenced) {
    resolveSuit(state, removed.suit, {
      actor: defender,
      target: attacker,
      sourceCard: removed,
      isInstantFace: true,
      allowInterrupt: false,
      tokens: subTokens
    });
  }
  state.grave.unshift(removed);
  tokens.push(instantCastCode(defender, cardCode(removed), subTokens.join(', ')));

  if (defender.pathwayId === 8 && (defender.seq === 8 || defender.seq === 7)) {
    markDigested(state, defender, 'Blocked a Wand with Queen', tokens);
  }
  if (defender.pathwayId === 21 && defender.seq === 5) {
    markDigested(state, defender, 'Blocked a Wand with Queen', tokens);
  }
  return { blocked: true, card: removed };
}

/**
 * Face Function 4: King Reveal & Steal (rank 14).
 * Respects handImmune, globalImmunity, bribedBy, shieldOnce/handShieldOnce, counterPunch, and Paladin Face Lock.
 */
export function face_king(state, { actor, target, kingCard, tokens = [] }) {
  if (!actor || !target || !kingCard) return { stolen: null };
  // Disciplinary Paladin (P20S5) forbids Face Cards for opponents
  if (state.roundMods.paladinLockOwner != null && actor.id !== state.roundMods.paladinLockOwner) {
    tokens.push(`${pCode(actor.id)}: King locked by Punishment`);
    return { stolen: null, locked: true };
  }
  if (state.roundMods.globalImmunity || target.mods?.handImmune || target.mods?.bribedBy === actor.id) {
    tokens.push(`${pCode(target.id)}: King blocked (immune)`);
    return { stolen: null, immune: true };
  }
  // One-time shield (Pugilist / Unwinged Angel / Provoker / Doctor)
  if (target.mods?.shieldOnce || target.mods?.handShieldOnce) {
    if (target.mods.shieldOnce) target.mods.shieldOnce = false;
    else target.mods.handShieldOnce = false;
    tokens.push(`${pCode(target.id)}: shield blocked King`);
    if (target.mods.counterPunch && actor.hand.length > 0 && !actor.mods?.handImmune) {
      target.mods.counterPunch = false;
      const idx = pickWorstCardIdx(actor.hand, actor.seq);
      const dropped = actor.hand.splice(idx, 1)[0];
      state.grave.unshift(dropped);
      tokens.push(`${pCode(actor.id)}: -${cardCode(dropped)} (counter)`);
      markDigested(state, target, 'Counter-Punched King attack', tokens);
    }
    return { stolen: null, shielded: true };
  }

  actor.faceCounts.K = (actor.faceCounts.K || 0) + 1;
  const revealedBefore = [...target.hand];
  if (revealedBefore.length > 0) {
    state.revealed[`hand_${target.id}_for_${actor.id}`] = revealedBefore.map(cardCode);
    tokens.push(`${pCode(target.id)}: V(${revealedBefore.map(cardCode).join(',')})`);
  }

  const matchIdx = target.hand.findIndex(c => c.type === 'minor' && c.suit === kingCard.suit);
  let stolen = null;
  if (matchIdx !== -1) {
    stolen = target.hand.splice(matchIdx, 1)[0];
    actor.hand.push(stolen);
    target.lostCardThisRound = true;
    tokens.push(`${pCode(target.id)}: -${cardCode(stolen)}s>${pCode(actor.id)}`);
  }

  if (actor.pathwayId === 16 && actor.seq === 2) {
    markDigested(state, actor, 'Resolved King reveal & steal', tokens);
  }
  return { stolen, revealed: revealedBefore };
}

export const FACE_HANDLERS = {
  face_page,
  face_knight,
  face_queen,
  face_king
};
