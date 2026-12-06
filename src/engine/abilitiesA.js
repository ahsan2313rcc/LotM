/**
 * Unified LoTM Game Engine — Sequence Ability Handlers for Pathways 0–10 (99 unique abilities).
 */
import { PATHWAYS, getCardSuit, COPY_ABILITY_TAGS } from '../data/constants.js';
import { cardCode, isNumberCard, isFaceCard } from '../utils/cards.js';
import { pCode, boardState } from '../utils/netlist.js';
import {
  drawFromDeck,
  drawForPlayer,
  markDigested,
  getActiveOpponents,
  pickWorstCardIdx,
  randInt,
  removeCardFromZone,
  isCardExiled
} from './state.js';
import { applyBagAttack, applyHandDiscard, resolveSuitAction } from './suits.js';
import { enqueuePending } from './chaos.js';

function applyTrickPenaltyNow(state, target, amount, nonTrumpOnly = false) {
  if (!target) return;
  if (nonTrumpOnly) target.mods.nonTrumpPenalty = (target.mods.nonTrumpPenalty || 0) + amount;
  else target.mods.trickPenalty = (target.mods.trickPenalty || 0) + amount;
  // Also retroactively update if target already played a card in the current trick!
  const trumpSuit = state.trumpCard && !state.roundMods.abolishTrump && !state.roundMods.noTrumpChariot
    ? getCardSuit(state.trumpCard)
    : null;
  for (const tp of state.trickPlays || []) {
    if (tp.playerId === target.id && tp.card?.type === 'minor' && tp.card.rank <= 10) {
      const isTrump = trumpSuit && (tp.effSuit === trumpSuit || tp.countsAsTrump);
      if (nonTrumpOnly && isTrump) continue;
      if (tp.effValue > 1) tp.effValue = Math.max(1, tp.effValue - amount);
    }
  }
}

function selfDiscardHelper(state, actor, count, interactive, tokens, reason, afterEffect = null) {
  if (actor.hand.length === 0) return false;
  const actual = Math.min(count, actor.hand.length);
  if (interactive && actor.isHuman) {
    enqueuePending(state, {
      type: 'CHOOSE_DISCARD',
      seat: actor.id,
      count: actual,
      reason,
      afterEffect
    });
    return true; // deferred
  }
  const dropped = [];
  for (let i = 0; i < actual && actor.hand.length > 0; i++) {
    const idx = pickWorstCardIdx(actor.hand, actor.seq);
    const c = actor.hand.splice(idx, 1)[0];
    state.grave.unshift(c);
    dropped.push(c);
  }
  if (dropped.length > 0) {
    actor.lostCardThisRound = true;
    tokens.push(`${pCode(actor.id)}: ${dropped.map(c => '-' + cardCode(c)).join(',')}`);
  }
  return false;
}

export const ABILITIES_A = {
  // ======================= PATHWAY 0: THE FOOL (SEER) =======================
  z0q9_seer(state, { actor, interactive, tokens }) {
    if (state.deck.length < 2) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'DECK_REORDER',
        seat: actor.id,
        count: 2,
        cards: state.deck.slice(0, 2).map(cardCode),
        title: 'Seer Divination — Reorder Top 2 Deck Cards'
      });
      return;
    }
    const before = state.deck.slice(0, 2).map(cardCode).join(',');
    const top2 = state.deck.splice(0, 2).sort((a, b) => (b.rank || 10) - (a.rank || 10));
    state.deck.unshift(...top2);
    const after = top2.map(cardCode).join(',');
    tokens.push(before !== after ? `k^${boardState(`${before}>${after}`)}` : `k^: V(${after})`);
  },

  z0q8_clown(state, { actor, tokens }) {
    actor.mods.clownFigurine = true;
    tokens.push('figurine');
  },

  z0q7_magician(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 3;
    actor.mods.countsAsTrump = true;
    tokens.push('+3, countsAsTrump');
  },

  z0q6_faceless(state, { actor, target, interactive, copyDepth, executeAbilityByTag, tokens }) {
    if (!target) return;
    const oppSeq = PATHWAYS[target.pathwayId]?.seqs[target.seq];
    markDigested(state, actor, `Copied ${oppSeq?.name || 'ability'}`, tokens);
    if (oppSeq && !COPY_ABILITY_TAGS.has(oppSeq.tag) && copyDepth < 1) {
      executeAbilityByTag(state, actor.id, oppSeq.tag, target.id, copyDepth + 1, interactive, tokens);
    } else {
      actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 1;
      tokens.push('+1');
    }
  },

  z0q5_marionettist(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    const res = applyHandDiscard(state, {
      actor,
      target,
      count: 1,
      isRandom: true,
      allowInterrupt: interactive && target.isHuman,
      autoResolveInterrupts: !interactive || !target.isHuman,
      tokens
    });
    if (res.needsInterrupt) {
      enqueuePending(state, { type: 'INTERRUPT', source: 'ability_discard', seat: target.id, attackerId: actor.id, attackType: 'wand', discardCount: 1, isRandom: true, ...res.interruptInfo });
    }
    applyTrickPenaltyNow(state, target, 2);
    target.mods.forcedWeakPlay = true;
    tokens.push(`${pCode(target.id)}: -2`);
    markDigested(state, actor, `Controlled ${target.name} as a Marionette`, tokens);
  },

  z0q4_bizarro_sorcerer(state, { actor, tokens }) {
    const maxP = actor.mods?.maxBag || 3;
    if (state.grave.length > 0 && actor.bag.length < maxP) {
      const c = state.grave.shift();
      actor.bag.push(c);
      actor.pageTrapUids = [...(actor.pageTrapUids || []), c.uid];
      tokens.push(`${pCode(actor.id)}: +/${cardCode(c)}g (TRAP)`);
      if (actor.bag.length >= 3) markDigested(state, actor, 'Held 3 Bag cards', tokens);
    }
  },

  z0q3_scholar_of_yore(state, { actor, interactive, tokens }) {
    const minors = state.grave.filter(c => c.type === 'minor');
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    tokens.push('+2');
    if (minors.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'GRAVE_TO_HAND',
        seat: actor.id,
        count: 1,
        zone: 'grave',
        candidates: minors.map(cardCode),
        title: 'Scholar of Yore — Choose Any Minor Arcana from Grave'
      });
      return;
    }
    const best = [...minors].sort((a, b) => (b.rank === 10 ? 20 : b.rank) - (a.rank === 10 ? 20 : a.rank))[0];
    removeCardFromZone(state.grave, best.uid);
    actor.hand.push(best);
    tokens.push(`${pCode(actor.id)}: +${cardCode(best)}g`);
  },

  z0q2_miracle_invoker(state, { tokens }) {
    const drawn = drawFromDeck(state, 1);
    if (drawn[0]) {
      if (state.trumpCard) state.deck.push(state.trumpCard);
      state.trumpCard = drawn[0];
      state.roundMods.trumpChanged = true;
      tokens.push(`T=${cardCode(drawn[0])}`);
    }
  },

  z0q1_attendant_of_mysteries(state, { actor, tokens }) {
    drawForPlayer(state, actor, 2, tokens);
    actor.mods.graftingActive = true;
    tokens.push('grafting');
  },

  // ======================= PATHWAY 1: THE MAGICIAN (DOOR) =======================
  z1q9_apprentice(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const hasTrump = !!state.trumpCard;
    const hasDraft = (state.centerDraft || []).length > 0;
    if (!hasTrump && !hasDraft) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: hasTrump ? 'HAND_SWAP_TRUMP' : 'HAND_SWAP_DRAFT',
        seat: actor.id,
        count: 1,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        markAct: true,
        title: hasTrump ? 'Apprentice — Swap 1 Hand Card with Trump Card' : 'Apprentice — Swap 1 Hand Card with Draft Card'
      });
      return;
    }
    const idx = pickWorstCardIdx(actor.hand, actor.seq);
    const out = actor.hand.splice(idx, 1)[0];
    if (hasTrump) {
      const oldT = state.trumpCard;
      actor.hand.push(oldT);
      state.trumpCard = out;
      state.roundMods.trumpChanged = true;
      tokens.push(`${pCode(actor.id)}: -${cardCode(out)}, +${cardCode(oldT)}, T=${cardCode(out)}`);
    } else {
      const taken = state.centerDraft.shift();
      actor.hand.push(taken);
      state.centerDraft.push(out);
      tokens.push(`${pCode(actor.id)}: -${cardCode(out)}, +${cardCode(taken)}`);
    }
    markDigested(state, actor, 'Swapped card via Door Opening', tokens);
  },

  z1q8_trickmaster(state, { actor, tokens }) {
    actor.mods.trickmasterCancelNext = true;
    tokens.push('trickmaster');
  },

  z1q7_astrologer(state, { actor, interactive, tokens }) {
    if (state.deck.length === 0) {
      drawForPlayer(state, actor, 1, tokens);
      markDigested(state, actor, 'Divined the Deck', tokens);
      return;
    }
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'DECK_TOP_OR_BOTTOM',
        seat: actor.id,
        card: cardCode(state.deck[0]),
        drawAfter: 1,
        title: 'Astrologer — Keep Top Card or Send to Bottom (Then Draw 1)'
      });
      markDigested(state, actor, 'Divined the Deck', tokens);
      return;
    }
    const top = state.deck[0];
    const useful = top.type === 'minor' && (top.rank === 10 || top.rank <= actor.seq);
    if (!useful && state.deck.length > 1) {
      state.deck.push(state.deck.shift());
      tokens.push(`k^: V(${cardCode(top)}>k_)`);
    } else {
      tokens.push(`k^: V(${cardCode(top)})`);
    }
    drawForPlayer(state, actor, 1, tokens);
    markDigested(state, actor, 'Divined the Deck', tokens);
  },

  z1q6_scribe(state, { actor, target, interactive, tokens }) {
    const topG = state.grave[0];
    if (topG && topG.type === 'minor') {
      resolveSuitAction(state, topG.suit, {
        actor,
        target,
        sourceCard: topG,
        allowInterrupt: interactive && target?.isHuman,
        autoResolveInterrupts: !interactive || !target?.isHuman,
        allowHumanChoose: interactive && target?.isHuman,
        tokens
      });
      markDigested(state, actor, `Recorded ${topG.suit} action from Grave`, tokens);
    } else {
      drawForPlayer(state, actor, 1, tokens);
    }
  },

  z1q5_traveler(state, { actor, tokens }) {
    actor.mods.handImmune = true;
    actor.mods.bagImmune = true;
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('imm');
  },

  z1q4_secrets_sorcerer(state, { actor, interactive, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
    const unexiled = actor.bag.filter(c => !isCardExiled(actor, c));
    if (unexiled.length > 0) {
      if (interactive && actor.isHuman && unexiled.length > 1) {
        enqueuePending(state, {
          type: 'CHOOSE_CARD',
          subtype: 'EXILE_BAG_CARD',
          seat: actor.id,
          count: 1,
          zone: 'bag',
          candidates: unexiled.map(cardCode),
          title: 'Secrets Sorcerer — Permanently Shield 1 Bag Card'
        });
        return;
      }
      const chosen = unexiled[0];
      actor.exiledBagUids = [...(actor.exiledBagUids || []), chosen.uid];
      tokens.push(`${pCode(actor.id)}: exile(${cardCode(chosen)})`);
      markDigested(state, actor, 'Exiled a Bag card permanently', tokens);
    }
  },

  z1q3_wanderer(state, { tokens }) {
    const idx = state.grave.findIndex(c => c.type === 'minor');
    if (idx !== -1 && state.trumpCard) {
      const gCard = state.grave.splice(idx, 1)[0];
      state.grave.unshift(state.trumpCard);
      state.trumpCard = gCard;
      state.roundMods.trumpChanged = true;
      tokens.push(`T=${cardCode(gCard)}`);
    }
  },

  z1q2_planeswalker(state, { actor, tokens }) {
    // Strictly highest NUMBERED Minor Arcana (ranks 1..10), NOT Face Cards!
    const nums = state.grave.filter(isNumberCard).sort((a, b) => b.rank - a.rank);
    if (nums[0]) {
      removeCardFromZone(state.grave, nums[0].uid);
      actor.hand.push(nums[0]);
      tokens.push(`${pCode(actor.id)}: +${cardCode(nums[0])}g`);
      markDigested(state, actor, `Replicated ${cardCode(nums[0])} from Grave`, tokens);
    }
  },

  z1q1_key_of_stars(state, { tokens }) {
    state.roundMods.spatialLock = true;
    tokens.push('spatialLock');
  },

  // ======================= PATHWAY 2: HIGH PRIESTESS (HERMIT) =======================
  z2q9_mystery_pryer(state, { actor, interactive, tokens }) {
    if (state.deck.length === 0) return;
    const topD = state.deck[0];
    const botG = state.grave.length > 0 ? state.grave[state.grave.length - 1] : null;
    if (interactive && actor.isHuman && botG) {
      enqueuePending(state, {
        type: 'MODE_CHOICE',
        subtype: 'MYSTERY_PRYER_SWAP',
        seat: actor.id,
        topDeck: cardCode(topD),
        botGrave: cardCode(botG),
        options: [
          { key: 'swap', label: `Swap Deck Top (${cardCode(topD)}) ↔ Grave Bottom (${cardCode(botG)})` },
          { key: 'keep', label: `Keep Deck Top (${cardCode(topD)})` }
        ],
        title: 'Mystery Pryer — Swap Deck Top with Grave Bottom?'
      });
      markDigested(state, actor, 'Peeked at Deck & Grave', tokens);
      return;
    }
    if (botG) {
      const usefulG = botG.type === 'minor' && (botG.rank === 10 || botG.rank <= actor.seq);
      const usefulD = topD.type === 'minor' && (topD.rank === 10 || topD.rank <= actor.seq);
      if (usefulG && !usefulD) {
        state.deck[0] = botG;
        state.grave[state.grave.length - 1] = topD;
        tokens.push(`k^${cardCode(topD)}↔g_${cardCode(botG)}`);
      } else {
        tokens.push(`k^: V(${cardCode(topD)})`);
      }
    } else {
      tokens.push(`k^: V(${cardCode(topD)})`);
    }
    markDigested(state, actor, 'Peeked at hidden Deck/Grave card', tokens);
  },

  z2q8_melee_scholar(state, { actor, tokens }) {
    actor.mods.wandCupBonus = 2;
    tokens.push('+2 W/C');
  },

  z2q7_warlock(state, { actor, target, interactive, tokens }) {
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Warlock: Discard 1 Hand card to trigger Pentacle + Sword.', {
      type: 'WARLOCK_RESOLVE',
      actorId: actor.id,
      targetId: target?.id ?? null
    });
    if (deferred) return;
    resolveSuitAction(state, 'pentacles', { actor, target, tokens });
    if (target) resolveSuitAction(state, 'swords', { actor, target, tokens });
    markDigested(state, actor, 'Resolved Pentacle + Sword via Warlock', tokens);
  },

  z2q6_scrolls_professor(state, { actor, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 1;
    tokens.push('+1');
    markDigested(state, actor, 'Activated Scrolls Professor', tokens);
  },

  z2q5_constellations_master(state, { actor, tokens }) {
    const idx = state.deck.slice(0, 4).findIndex(c => c.type === 'major');
    if (idx !== -1) {
      const maj = state.deck.splice(idx, 1)[0];
      actor.hand.push(maj);
      tokens.push(`${pCode(actor.id)}: +${cardCode(maj)}`);
      markDigested(state, actor, 'Drew a Major Arcana from top 4 of Deck', tokens);
    } else {
      drawForPlayer(state, actor, 1, tokens);
    }
  },

  z2q4_mysticologist(state, { actor, tokens }) {
    actor.mods.skipRecycle = true;
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('skipRecycle');
  },

  z2q3_clairvoyant(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    actor.mods.peekedOpp = true;
    const others = getActiveOpponents(state, actor.id);
    for (const o of others) {
      if (o.hand.length > 0) {
        const rev = o.hand[randInt(state, o.hand.length)];
        state.revealed[`hand1_${o.id}_for_${actor.id}`] = [cardCode(rev)];
        tokens.push(`${pCode(o.id)}: V(${cardCode(rev)})`);
      }
    }
    tokens.push('+2');
  },

  z2q2_sage(state, { actor, target, tokens }) {
    if (!target || actor.hand.length === 0 || target.hand.length === 0) return;
    const aIdx = randInt(state, actor.hand.length);
    const tIdx = randInt(state, target.hand.length);
    const aC = actor.hand[aIdx];
    const tC = target.hand[tIdx];
    actor.hand[aIdx] = tC;
    target.hand[tIdx] = aC;
    tokens.push(`${pCode(actor.id)}↔${pCode(target.id)} H(${cardCode(aC)}↔${cardCode(tC)})`);
    markDigested(state, actor, `Swapped Hand card with ${target.name}`, tokens);
  },

  z2q1_knowledge_emperor(state, { actor, interactive, tokens }) {
    const majors = state.grave.filter(c => c.type === 'major');
    if (majors.length === 0 || actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Knowledge Emperor: Discard 1 card to pull a Major Arcana from Grave.', {
      type: 'GRAVE_MAJOR_PICK',
      actorId: actor.id,
      fallbackDraw: 0
    });
    if (deferred) return;
    if (interactive && actor.isHuman && majors.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'GRAVE_TO_HAND',
        seat: actor.id,
        count: 1,
        zone: 'grave',
        candidates: majors.map(cardCode),
        title: 'Knowledge Emperor — Choose Any Major Arcana from Grave'
      });
      return;
    }
    const maj = majors[0];
    removeCardFromZone(state.grave, maj.uid);
    actor.hand.push(maj);
    tokens.push(`${pCode(actor.id)}: +${cardCode(maj)}g`);
  },

  // ======================= PATHWAY 3: THE EMPRESS (DEMONESS) =======================
  z3q9_assassin(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    actor.mods.assassinSwordDraw = true;
    tokens.push('+2, assassinSword');
  },

  z3q8_instigator(state, { actor, tokens }) {
    actor.mods.redirectNext = true;
    tokens.push('redirect');
  },

  z3q7_witch(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    const res = applyBagAttack(state, {
      actor,
      target,
      count: 1,
      allowInterrupt: interactive && target.isHuman,
      autoResolveInterrupts: !interactive || !target.isHuman,
      tokens
    });
    if (res.needsInterrupt) {
      enqueuePending(state, {
        type: 'INTERRUPT',
        source: 'witch_burn',
        seat: target.id,
        attackerId: actor.id,
        attackType: 'sword',
        ...res.interruptInfo
      });
      return;
    }
    if (res.hits > 0) {
      drawForPlayer(state, actor, 1, tokens);
      markDigested(state, actor, 'Burned opponent Bag card & drew 1', tokens);
    }
  },

  z3q6_pleasure(state, { actor, target, interactive, tokens }) {
    if (!target || target.hand.length === 0) return;
    if (interactive && target.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'GIVE_TO_PLAYER',
        seat: target.id,
        recipientId: actor.id,
        count: 1,
        zone: 'hand',
        candidates: target.hand.map(cardCode),
        markRecipientAct: true,
        title: `Pleasure (Charm) — Choose 1 Hand Card to Give ${actor.name}`
      });
      return;
    }
    const idx = pickWorstCardIdx(target.hand, target.seq);
    const gifted = target.hand.splice(idx, 1)[0];
    actor.hand.push(gifted);
    tokens.push(`${pCode(target.id)}>${pCode(actor.id)}(${cardCode(gifted)})`);
    markDigested(state, actor, `Received ${cardCode(gifted)} via Charm`, tokens);
  },

  z3q5_affliction(state, { actor, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    const discardedCodes = [];
    let deferredHuman = false;
    for (const o of others) {
      if (o.hand.length >= 3) {
        const res = applyHandDiscard(state, {
          actor,
          target: o,
          count: 1,
          isRandom: false,
          autoResolveInterrupts: true,
          allowHumanChoose: interactive && o.isHuman,
          tokens
        });
        if (res.needsChoice) {
          deferredHuman = true;
          enqueuePending(state, {
            ...res.needsChoice,
            afterEffect: { type: 'PLAGUE_TAKE_FROM_GRAVE', actorId: actor.id }
          });
        } else {
          for (const c of res.droppedCards) discardedCodes.push(cardCode(c));
        }
      }
    }
    if (!deferredHuman && discardedCodes.length > 0) {
      if (interactive && actor.isHuman) {
        enqueuePending(state, {
          type: 'CHOOSE_CARD',
          subtype: 'GRAVE_TO_HAND_OPTIONAL',
          seat: actor.id,
          count: 1,
          zone: 'grave',
          candidates: discardedCodes,
          title: 'Affliction (Plague) — Optionally Take 1 Discarded Card'
        });
      } else {
        const take = removeCardFromZone(state.grave, discardedCodes[0]);
        if (take) {
          actor.hand.push(take);
          tokens.push(`${pCode(actor.id)}: +${cardCode(take)}g`);
        }
      }
    }
    markDigested(state, actor, 'Unleashed Plague', tokens);
  },

  z3q4_despair(state, { actor, tokens }) {
    actor.mods.despairTraps = true;
    tokens.push('despairTraps');
    if (actor.bag.length >= 2) markDigested(state, actor, 'Held 2+ Bag cards as Traps', tokens);
  },

  z3q3_unaging(state, { actor, tokens }) {
    const movable = actor.bag.filter(c => !isCardExiled(actor, c));
    const count = Math.min(movable.length, state.grave.length);
    if (count === 0) return;
    const fromGrave = state.grave.splice(0, count);
    const movedOut = [];
    for (let i = 0; i < count; i++) {
      const c = movable[i];
      removeCardFromZone(actor.bag, c.uid);
      movedOut.push(c);
    }
    actor.bag.push(...fromGrave);
    state.grave.unshift(...movedOut);
    tokens.push(`${pCode(actor.id)}: ${movedOut.map(c => '-/' + cardCode(c)).join(',')}, ${fromGrave.map(c => '+/' + cardCode(c) + 'g').join(',')}`);
    markDigested(state, actor, 'Swapped Bag cards with Grave', tokens);
  },

  z3q2_catastrophe(state, { actor, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    let victims = 0;
    for (const o of others) {
      if (o.bag.length > 0) {
        const res = applyBagAttack(state, { actor, target: o, count: 1, autoResolveInterrupts: true, tokens });
        if (res.hits > 0) victims++;
      } else {
        const res = applyHandDiscard(state, { actor, target: o, count: 2, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
        if (res.dropped > 0 || res.needsChoice) victims++;
      }
    }
    if (victims >= 2 || (others.length === 1 && victims >= 1)) {
      markDigested(state, actor, 'Unleashed Catastrophe', tokens);
    }
  },

  z3q1_apocalypse(state, { actor, tokens }) {
    state.roundMods.apocalypse = true;
    state.roundMods.apocalypseOwner = actor.id;
    tokens.push('apocalypse');
  },

  // ======================= PATHWAY 4: THE EMPEROR (LAWYER) =======================
  z4q9_lawyer(state, { actor, tokens }) {
    actor.mods.mathLeeway = Math.max(actor.mods.mathLeeway || 0, 1);
    actor.mods.lawyerKeepOne = true;
    tokens.push('±1math, keep1');
  },

  z4q8_barbarian(state, { actor, tokens }) {
    actor.mods.unblockable = true;
    tokens.push('unblockable');
  },

  z4q7_briber(state, { actor, target, interactive, tokens }) {
    if (!target || actor.hand.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'BRIBE_GIVE',
        seat: actor.id,
        recipientId: target.id,
        count: 1,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        title: `Briber — Choose 1 Hand Card to Give ${target.name} (+2 Draw & Protection)`
      });
      return;
    }
    const idx = pickWorstCardIdx(actor.hand, actor.seq);
    const gift = actor.hand.splice(idx, 1)[0];
    target.hand.push(gift);
    actor.mods.bribedBy = target.id;
    tokens.push(`${pCode(actor.id)}>${pCode(target.id)}(${cardCode(gift)})`);
    drawForPlayer(state, actor, 2, tokens);
    markDigested(state, actor, `Bribed ${target.name}`, tokens);
  },

  z4q6_baron_of_corruption(state, { actor, tokens }) {
    state.roundMods.invertTrick = true;
    actor.mods.baronBag = true;
    tokens.push('inv, baronBag');
  },

  z4q5_mentor_of_disorder(state, { actor, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    if (others.length === 0) return;
    const passed = others.map(o => {
      if (o.hand.length === 0) return null;
      const idx = randInt(state, o.hand.length);
      return o.hand.splice(idx, 1)[0];
    });
    if (others.length >= 2) {
      others.forEach((o, i) => {
        const dest = others[(i + 1) % others.length];
        if (passed[i]) {
          dest.hand.push(passed[i]);
          tokens.push(`${pCode(o.id)}>${pCode(dest.id)}(${cardCode(passed[i])})`);
        }
      });
    } else {
      // 2-player game: sole opponent passes 1 random card left to the next seat
      const o = others[0];
      const dest = state.players[(o.id + 1) % state.players.length];
      if (passed[0] && dest) {
        dest.hand.push(passed[0]);
        tokens.push(`${pCode(o.id)}>${pCode(dest.id)}(${cardCode(passed[0])})`);
      }
    }
    markDigested(state, actor, 'Triggered Disorder pass', tokens);
  },

  z4q4_earl_of_the_fallen(state, { actor, tokens }) {
    actor.mods.doubleSuit = true;
    tokens.push('doubleSuit');
  },

  z4q3_frenzied_mage(state, { actor, target, tokens }) {
    if (!target) return;
    applyTrickPenaltyNow(state, target, 3);
    actor.mods.weakenedOpp = true;
    tokens.push(`${pCode(target.id)}: -3`);
  },

  z4q2_duke_of_entropy(state, { actor, tokens }) {
    drawForPlayer(state, actor, 2, tokens);
    markDigested(state, actor, 'Drew 2 cards via Exploit', tokens);
  },

  z4q1_prince_of_abolition(state, { tokens }) {
    state.roundMods.abolishTrump = true;
    tokens.push('noT');
  },

  // ======================= PATHWAY 5: THE HIEROPHANT (TYRANT) =======================
  z5q9_sailor(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 1;
    actor.mods.sailorLeadDraw = true;
    tokens.push('+1, leadDraw');
  },

  z5q8_folk_of_rage(state, { actor, interactive, tokens }) {
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Folk of Rage: Discard 1 Hand card for +3 Trick Value (+1 Draw on win).', {
      type: 'SET_MODS',
      actorId: actor.id,
      mods: { trickBonusAdd: 3, folkWinDraw: true }
    });
    if (deferred) return;
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 3;
    actor.mods.folkWinDraw = true;
    tokens.push('+3, winDraw');
  },

  z5q7_seafarer(state, { actor, interactive, tokens }) {
    drawForPlayer(state, actor, 2, tokens);
    selfDiscardHelper(state, actor, 1, interactive, tokens, 'Seafarer: Choose 1 Hand card to discard.');
    markDigested(state, actor, 'Drew 2 cards via Storm Surge', tokens);
  },

  z5q6_wind_blessed(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    actor.mods.countsAsLead = true;
    tokens.push('+2, countsAsLead');
  },

  z5q5_ocean_songster(state, { actor, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    let hits = 0;
    for (const o of others) {
      if (o.hand.length > actor.hand.length) {
        const res = applyHandDiscard(state, { actor, target: o, count: 1, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
        if (res.dropped > 0 || res.needsChoice) hits++;
      }
    }
    if (hits > 0) markDigested(state, actor, 'Forced discard via Siren Song', tokens);
  },

  z5q4_cataclysmic_interrer(state, { actor, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    let hits = 0;
    for (const o of others) {
      const res = applyBagAttack(state, { actor, target: o, count: 1, autoResolveInterrupts: true, tokens });
      if (res.hits > 0) {
        hits++;
        drawForPlayer(state, actor, 1, tokens);
      }
    }
    if (hits > 0) markDigested(state, actor, `Tsunami destroyed ${hits} Bag card(s)`, tokens);
  },

  z5q3_sea_king(state, { actor, tokens }) {
    const drawn = drawFromDeck(state, 1);
    if (drawn[0]) {
      if (state.trumpCard) state.grave.unshift(state.trumpCard);
      state.trumpCard = drawn[0];
      state.roundMods.trumpChanged = true;
      tokens.push(`T=${cardCode(drawn[0])}`);
    }
    drawForPlayer(state, actor, 1, tokens);
    markDigested(state, actor, 'Replaced Trump Card via Lightning Strike', tokens);
  },

  z5q2_thunder_god(state, { actor, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    for (const o of others) {
      applyTrickPenaltyNow(state, o, 3, true);
      tokens.push(`${pCode(o.id)}: -3 non-T`);
    }
  },

  z5q1_tyrant(state, { actor, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    for (const o of others) {
      const cnt = o.hand.length > 2 ? 2 : 1;
      const res = applyHandDiscard(state, { actor, target: o, count: cnt, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
    }
  },

  // ======================= PATHWAY 6: THE LOVERS (ERROR) =======================
  z6q9_marauder(state, { actor, target, interactive, tokens }) {
    if (!target || target.hand.length === 0) return;
    const tIdx = randInt(state, target.hand.length);
    const stolen = target.hand.splice(tIdx, 1)[0];
    actor.hand.push(stolen);
    tokens.push(`${pCode(target.id)}: -${cardCode(stolen)}s>${pCode(actor.id)}`);
    if (actor.hand.length > 0) {
      if (interactive && actor.isHuman) {
        enqueuePending(state, {
          type: 'CHOOSE_CARD',
          subtype: 'GIVE_TO_PLAYER',
          seat: actor.id,
          recipientId: target.id,
          count: 1,
          zone: 'hand',
          candidates: actor.hand.map(cardCode),
          title: `Marauder (Pickpocket) — Choose 1 Card to Give Back to ${target.name}`
        });
      } else {
        const gIdx = pickWorstCardIdx(actor.hand, actor.seq);
        const given = actor.hand.splice(gIdx, 1)[0];
        target.hand.push(given);
        tokens.push(`${pCode(actor.id)}>${pCode(target.id)}(${cardCode(given)})`);
      }
    }
    markDigested(state, actor, `Pickpocketed ${target.name}`, tokens);
  },

  z6q8_swindler(state, { actor, interactive, tokens }) {
    const movable = actor.bag.filter(c => !isCardExiled(actor, c));
    if (movable.length === 0 || state.deck.length === 0) return;
    if (interactive && actor.isHuman && movable.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'BAG_SWAP_DECK',
        seat: actor.id,
        count: 1,
        zone: 'bag',
        candidates: movable.map(cardCode),
        title: 'Swindler — Choose 1 Bag Card to Swap with Top of Deck'
      });
      return;
    }
    const pCard = movable[movable.length - 1];
    removeCardFromZone(actor.bag, pCard.uid);
    const top = drawFromDeck(state, 1)[0];
    if (top) {
      actor.bag.push(top);
      state.deck.push(pCard);
      tokens.push(`${pCode(actor.id)}: -/${cardCode(pCard)}>k_, +/${cardCode(top)}`);
      markDigested(state, actor, 'Swapped Bag card with Deck', tokens);
    } else {
      actor.bag.push(pCard);
    }
  },

  z6q7_cryptologist(state, { actor, target, tokens }) {
    if (!target || target.mods?.bagImmune) return;
    const pool = target.bag.filter(c => !isCardExiled(target, c));
    if (pool.length === 0) return;
    const stolen = pool[randInt(state, pool.length)];
    removeCardFromZone(target.bag, stolen.uid);
    actor.hand.push(stolen);
    target.bagLostThisRound = true;
    tokens.push(`${pCode(target.id)}: -/${cardCode(stolen)}s>${pCode(actor.id)}`);
    markDigested(state, actor, `Stole Bag card from ${target.name}`, tokens);
  },

  z6q6_prometheus(state, { actor, target, interactive, tokens }) {
    const topMinor = state.grave.find(c => c.type === 'minor');
    if (topMinor) {
      resolveSuitAction(state, topMinor.suit, {
        actor,
        target,
        sourceCard: topMinor,
        allowInterrupt: interactive && target?.isHuman,
        autoResolveInterrupts: !interactive || !target?.isHuman,
        allowHumanChoose: interactive && target?.isHuman,
        tokens
      });
      markDigested(state, actor, `Stole ${topMinor.suit} Suit Action from Grave`, tokens);
    } else {
      drawForPlayer(state, actor, 1, tokens);
    }
  },

  z6q5_dream_stealer(state, { actor, target, interactive, copyDepth, executeAbilityByTag, tokens }) {
    if (!target) return;
    target.abilityUsed = true;
    tokens.push(`${pCode(target.id)}: lockAb`);
    const oppSeq = PATHWAYS[target.pathwayId]?.seqs[target.seq];
    markDigested(state, actor, `Stole ${oppSeq?.name || 'ability'}`, tokens);
    if (oppSeq && !COPY_ABILITY_TAGS.has(oppSeq.tag) && copyDepth < 1) {
      executeAbilityByTag(state, actor.id, oppSeq.tag, target.id, copyDepth + 1, interactive, tokens);
    } else {
      actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 1;
      tokens.push('+1');
    }
  },

  z6q4_parasite(state, { actor, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
    actor.mods.parasiteTrickDraw = true;
    tokens.push('parasite(+1 on trick end)');
    markDigested(state, actor, 'Parasitized trick for extra draw', tokens);
  },

  z6q3_mentor_of_deceit(state, { actor, target, tokens }) {
    if (!target || target.hand.length === 0 || actor.hand.length === 0) return;
    const highest = [...target.hand].sort((a, b) => (b.rank || 10) - (a.rank || 10))[0];
    const lowest = [...actor.hand].sort((a, b) => (a.rank || 1) - (b.rank || 1))[0];
    removeCardFromZone(target.hand, highest.uid);
    removeCardFromZone(actor.hand, lowest.uid);
    actor.hand.push(highest);
    target.hand.push(lowest);
    tokens.push(`${pCode(actor.id)}↔${pCode(target.id)} H(${cardCode(lowest)}↔${cardCode(highest)})`);
  },

  z6q2_trojan_horse_of_destiny(state, { actor, interactive, tokens }) {
    if (!state.trumpCard || actor.hand.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'HAND_SWAP_TRUMP',
        seat: actor.id,
        count: 1,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        markAct: true,
        title: 'Trojan Horse of Destiny — Swap 1 Hand Card with Trump Card'
      });
      return;
    }
    const idx = pickWorstCardIdx(actor.hand, actor.seq);
    const out = actor.hand.splice(idx, 1)[0];
    const oldT = state.trumpCard;
    actor.hand.push(oldT);
    state.trumpCard = out;
    state.roundMods.trumpChanged = true;
    tokens.push(`${pCode(actor.id)}: -${cardCode(out)}, +${cardCode(oldT)}, T=${cardCode(out)}`);
    markDigested(state, actor, 'Hijacked the Trump Card', tokens);
  },

  z6q1_worm_of_time(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'MODE_CHOICE',
        subtype: 'WORM_CHOICE',
        seat: actor.id,
        targetId: target.id,
        options: [
          { key: 'disc', label: `Force ${target.name} to Discard 1` },
          { key: 'skip', label: `Force ${target.name} to Skip Next Turn` }
        ],
        title: `Worm of Time — Choose Penalty for ${target.name}`
      });
      return;
    }
    if (target.seq <= actor.seq || target.hand.length <= 2) {
      target.skipNextTurn = true;
      tokens.push(`${pCode(target.id)}x`);
    } else {
      applyHandDiscard(state, { actor, target, count: 1, autoResolveInterrupts: true, tokens });
    }
    markDigested(state, actor, 'Stole Time', tokens);
  },

  // ======================= PATHWAY 7: THE CHARIOT (RED PRIEST) =======================
  z7q9_hunter(state, { actor, target, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 1;
    tokens.push('+1');
    if (target && target.bag.length > 0 && !target.mods?.bagConcealed) {
      state.revealed[`bag_${target.id}_for_${actor.id}`] = target.bag.map(cardCode);
      tokens.push(`${pCode(target.id)}: /V(${target.bag.map(cardCode).join(',')})`);
    }
  },

  z7q8_provoker(state, { actor, target, interactive, tokens }) {
    if (target) {
      const res = applyHandDiscard(state, { actor, target, count: 1, allowHumanChoose: interactive && target.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
    }
    actor.mods.shieldOnce = true;
    tokens.push('shieldOnce');
    markDigested(state, actor, 'Provoked opponent & raised shield', tokens);
  },

  z7q7_pyromaniac(state, { actor, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id).slice(0, 2);
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Pyromaniac: Discard 1 Hand card to scorch 2 opponents.', {
      type: 'PYRO_RESOLVE',
      actorId: actor.id,
      targetIds: others.map(o => o.id)
    });
    if (deferred) return;
    let cnt = 0;
    for (const o of others) {
      const res = applyHandDiscard(state, { actor, target: o, count: 1, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
      if (res.dropped > 0 || res.needsChoice) cnt++;
    }
    if (cnt >= 1) markDigested(state, actor, 'Scorched opponents with Fireball', tokens);
  },

  z7q6_conspirator(state, { actor, target, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    const oppA = target || others[0] || null;
    const oppB = others.find(o => o.id !== oppA?.id) || oppA;
    if (oppA) applyBagAttack(state, { actor, target: oppA, count: 1, autoResolveInterrupts: true, tokens });
    if (oppB) {
      const res = applyHandDiscard(state, { actor, target: oppB, count: 1, allowHumanChoose: interactive && oppB.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
    }
    markDigested(state, actor, 'Executed Conspiracy', tokens);
  },

  z7q5_reaper(state, { actor, target, tokens }) {
    if (!target) return;
    applyBagAttack(state, { actor, target, count: 1, autoResolveInterrupts: true, tokens });
    if (target.hand.length > 0 && !target.mods?.handImmune && !state.roundMods.globalImmunity) {
      const idx = randInt(state, target.hand.length);
      const stolen = target.hand.splice(idx, 1)[0];
      actor.hand.push(stolen);
      target.lostCardThisRound = true;
      tokens.push(`${pCode(target.id)}: -${cardCode(stolen)}s>${pCode(actor.id)}`);
    }
    markDigested(state, actor, 'Executed Fatal Strike', tokens);
  },

  z7q4_iron_blooded_knight(state, { actor, tokens }) {
    actor.mods.ironBloodedKnight = true; // Knights (12) & Kings (14) win tricks at value 11!
    tokens.push('knightKing11');
  },

  z7q3_war_bishop(state, { tokens }) {
    state.roundMods.warDeclared = true;
    tokens.push('WAR');
  },

  z7q2_weather_warlock(state, { actor, tokens }) {
    state.roundMods.weatherSwords = true;
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    tokens.push('T=S, +2');
  },

  z7q1_conqueror(state, { actor, target, interactive, tokens }) {
    state.roundMods.spatialLock = true;
    for (const o of getActiveOpponents(state, actor.id)) o.abilityUsed = true;
    if (target) {
      const res = applyHandDiscard(state, { actor, target, count: 1, allowHumanChoose: interactive && target.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
    }
    tokens.push('conquerorLock');
  },

  // ======================= PATHWAY 8: STRENGTH (TWILIGHT GIANT) =======================
  z8q9_warrior(state, { actor, tokens }) {
    actor.mods.warriorTakeWinner = true;
    tokens.push('warriorTakeWinner');
  },

  z8q8_pugilist(state, { actor, tokens }) {
    actor.mods.shieldOnce = true;
    actor.mods.counterPunch = true;
    tokens.push('shieldOnce, counterPunch');
  },

  z8q7_weapon_master(state, { actor, tokens }) {
    actor.mods.bagImmune = true;
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('bagImm');
  },

  z8q6_dawn_paladin(state, { actor, tokens }) {
    actor.mods.dawnPaladin = true;
    tokens.push('dawnPaladin');
  },

  z8q5_guardian(state, { actor, tokens }) {
    actor.mods.handImmune = true;
    actor.mods.bagImmune = true;
    tokens.push('imm');
  },

  z8q4_demon_hunter(state, { actor, target, tokens }) {
    if (!target) return;
    const res = applyBagAttack(state, { actor, target, count: 1, ignoreTraps: true, ignoreKnight: true, autoResolveInterrupts: true, tokens });
    if (res.hits > 0) markDigested(state, actor, 'Destroyed opponent Bag card with Weakness Strike', tokens);
  },

  z8q3_silver_knight(state, { actor, interactive, tokens }) {
    const defs = state.grave.filter(c => c.type === 'minor' && (c.rank === 12 || c.rank === 13));
    if (defs.length === 0) {
      drawForPlayer(state, actor, 2, tokens);
      return;
    }
    if (interactive && actor.isHuman && defs.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'GRAVE_TO_HAND',
        seat: actor.id,
        count: 1,
        zone: 'grave',
        candidates: defs.map(cardCode),
        title: 'Silver Knight — Pull a Knight or Queen from Grave'
      });
      return;
    }
    const pulled = defs[0];
    removeCardFromZone(state.grave, pulled.uid);
    actor.hand.push(pulled);
    tokens.push(`${pCode(actor.id)}: +${cardCode(pulled)}g`);
  },

  z8q2_glory(state, { actor, tokens }) {
    for (const o of getActiveOpponents(state, actor.id)) {
      applyTrickPenaltyNow(state, o, 2);
      tokens.push(`${pCode(o.id)}: -2`);
    }
  },

  z8q1_hand_of_god(state, { actor, target, tokens }) {
    if (target) applyBagAttack(state, { actor, target, count: 1, ignoreTraps: true, autoResolveInterrupts: true, tokens });
    // Cancel active Laws
    delete state.roundMods.forbidSuit;
    delete state.roundMods.forbidOwner;
    delete state.roundMods.spatialLock;
    delete state.roundMods.paladinLockOwner;
    delete state.roundMods.noTenOverride;
    delete state.roundMods.abolishTrump;
    delete state.roundMods.noTrumpChariot;
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    tokens.push('clearLaws, +2');
  },

  // ======================= PATHWAY 9: THE HERMIT (WHITE TOWER) =======================
  z9q9_reader(state, { actor, interactive, tokens }) {
    if (state.deck.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'DECK_TOP_OR_BOTTOM',
        seat: actor.id,
        card: cardCode(state.deck[0]),
        drawAfter: 0,
        title: 'Reader (Speed Read) — Keep on Top or Move to Bottom'
      });
      markDigested(state, actor, 'Used Reader Speed Read', tokens);
      return;
    }
    const top = state.deck[0];
    const useful = top.type === 'minor' && (top.rank === 10 || top.rank <= actor.seq);
    if (!useful && state.deck.length > 1) {
      state.deck.push(state.deck.shift());
      tokens.push(`k^: V(${cardCode(top)}>k_)`);
    } else {
      tokens.push(`k^: V(${cardCode(top)})`);
    }
    markDigested(state, actor, 'Used Reader Speed Read', tokens);
  },

  z9q8_student_of_ratiocination(state, { actor, target, interactive, tokens }) {
    const topCard = drawFromDeck(state, 1)[0] || null;
    const oppIdx = (target && target.hand.length > 0) ? randInt(state, target.hand.length) : -1;
    const oppCard = oppIdx !== -1 ? target.hand.splice(oppIdx, 1)[0] : null;
    if (topCard && oppCard) {
      if (interactive && actor.isHuman) {
        enqueuePending(state, {
          type: 'MODE_CHOICE',
          subtype: 'STUDENT_PICK',
          seat: actor.id,
          targetId: target.id,
          oppCard: cardCode(oppCard),
          topCard: cardCode(topCard),
          options: [
            { key: 'opp', label: `Take ${target.name}'s ${cardCode(oppCard)} (give ${cardCode(topCard)})` },
            { key: 'top', label: `Take Deck Top ${cardCode(topCard)} (return ${cardCode(oppCard)})` }
          ],
          title: 'Student of Ratiocination — Pick 1 Card (Opponent Gets Other)'
        });
        markDigested(state, actor, 'Revealed opponent Hand card', tokens);
        return;
      }
      const val = (c) => c.type === 'major' ? 7 : (c.rank === 10 ? 22 : c.rank === actor.seq ? 20 : c.rank <= actor.seq ? 12 : c.rank);
      if (val(oppCard) >= val(topCard)) {
        actor.hand.push(oppCard);
        target.hand.push(topCard);
        tokens.push(`${pCode(actor.id)}: +${cardCode(oppCard)}s, ${pCode(target.id)}: +${cardCode(topCard)}`);
      } else {
        actor.hand.push(topCard);
        target.hand.push(oppCard);
        tokens.push(`${pCode(actor.id)}: +${cardCode(topCard)}`);
      }
      markDigested(state, actor, 'Deduced & split cards with opponent', tokens);
    } else if (topCard) {
      actor.hand.push(topCard);
      tokens.push(`${pCode(actor.id)}: +${cardCode(topCard)}`);
    } else if (oppCard) {
      actor.hand.push(oppCard);
      tokens.push(`${pCode(actor.id)}: +${cardCode(oppCard)}s`);
      markDigested(state, actor, 'Revealed opponent Hand card', tokens);
    }
  },

  z9q7_detective(state, { actor, interactive, tokens }) {
    const top3 = state.grave.slice(0, 3);
    if (top3.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'GRAVE_TO_HAND',
        seat: actor.id,
        count: 1,
        zone: 'grave',
        candidates: top3.map(cardCode),
        markAct: true,
        title: 'Detective — Choose 1 Card from Top 3 of Grave'
      });
      return;
    }
    const best = [...top3].sort((a, b) => (b.rank || 10) - (a.rank || 10))[0];
    removeCardFromZone(state.grave, best.uid);
    actor.hand.push(best);
    tokens.push(`${pCode(actor.id)}: +${cardCode(best)}g`);
    markDigested(state, actor, 'Took card from Grave via Inspect Clues', tokens);
  },

  z9q6_polymath(state, { actor, target, interactive, copyDepth, executeAbilityByTag, tokens }) {
    if (!target) return;
    const oppSeq = PATHWAYS[target.pathwayId]?.seqs[target.seq];
    markDigested(state, actor, `Imitated ${oppSeq?.name || 'ability'}`, tokens);
    if (oppSeq && !COPY_ABILITY_TAGS.has(oppSeq.tag) && copyDepth < 1) {
      executeAbilityByTag(state, actor.id, oppSeq.tag, target.id, copyDepth + 1, interactive, tokens);
    } else {
      actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 1;
      tokens.push('+1');
    }
  },

  z9q5_mysticism_magister(state, { actor, interactive, tokens }) {
    drawForPlayer(state, actor, 2, tokens);
    if (actor.hand.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'HAND_TO_DECK_BOTTOM',
        seat: actor.id,
        count: 1,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        markAct: true,
        title: 'Mysticism Magister — Place 1 Hand Card on Bottom of Deck'
      });
      return;
    }
    const idx = pickWorstCardIdx(actor.hand, actor.seq);
    const put = actor.hand.splice(idx, 1)[0];
    state.deck.push(put);
    tokens.push(`${pCode(actor.id)}: ${cardCode(put)}>k_`);
    markDigested(state, actor, 'Completed Spell Analysis', tokens);
  },

  z9q4_prophet(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    const top2 = state.deck.slice(0, 2);
    if (top2.length > 0) {
      state.revealed[`deck_top_for_${actor.id}`] = top2.map(cardCode);
      tokens.push(`k^: V(${top2.map(cardCode).join(',')})`);
    }
    tokens.push('+2');
  },

  z9q3_cognizer(state, { actor, target, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
    if (target && target.hand.length > 0) {
      state.revealed[`hand_${target.id}_for_${actor.id}`] = target.hand.map(cardCode);
      tokens.push(`${pCode(target.id)}: V(${target.hand.map(cardCode).join(',')})`);
      markDigested(state, actor, `Revealed ${target.name}'s entire Hand`, tokens);
    }
  },

  z9q2_wisdom_angel(state, { actor, target, tokens }) {
    if (!target || target.hand.length === 0 || target.mods?.handImmune || state.roundMods.globalImmunity) return;
    const ts = getCardSuit(state.trumpCard);
    let idx = ts ? target.hand.findIndex(c => getCardSuit(c) === ts) : -1;
    const stoleTrump = idx !== -1;
    if (idx === -1) idx = randInt(state, target.hand.length);
    const stolen = target.hand.splice(idx, 1)[0];
    actor.hand.push(stolen);
    target.lostCardThisRound = true;
    tokens.push(`${pCode(target.id)}: -${cardCode(stolen)}s>${pCode(actor.id)}`);
    if (stoleTrump) markDigested(state, actor, 'Stole Trump-suited card', tokens);
  },

  z9q1_omniscient_eye(state, { actor, interactive, tokens }) {
    drawForPlayer(state, actor, 2, tokens);
    const maxP = actor.mods?.maxBag || 3;
    if (actor.bag.length >= maxP || actor.hand.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'TUCK_TO_BAG',
        seat: actor.id,
        count: 1,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        setAddedDeckToBag: true,
        title: 'Omniscient Eye — Choose 1 Hand Card to Tuck into Bag'
      });
      return;
    }
    const tIdx = actor.hand.findIndex(c => c.type === 'minor' && (c.rank === 10 || c.rank <= actor.seq));
    const tucked = actor.hand.splice(tIdx !== -1 ? tIdx : actor.hand.length - 1, 1)[0];
    actor.bag.push(tucked);
    actor.mods.addedDeckToBag = true;
    tokens.push(`${pCode(actor.id)}: +/${cardCode(tucked)}`);
  },

  // ======================= PATHWAY 10: WHEEL OF FORTUNE (MONSTER) =======================
  z10q9_monster(state, { tokens }) {
    const drawn = drawFromDeck(state, 1);
    if (drawn[0]) {
      if (state.trumpCard) state.deck.push(state.trumpCard);
      state.trumpCard = drawn[0];
      state.roundMods.trumpChanged = true;
      tokens.push(`T=${cardCode(drawn[0])}`);
    }
  },

  z10q8_robot(state, { actor, tokens }) {
    const counts = {};
    for (const c of actor.hand) if (isNumberCard(c)) counts[c.rank] = (counts[c.rank] || 0) + 1;
    const hasPair = Object.values(counts).some(v => v >= 2);
    drawForPlayer(state, actor, hasPair ? 2 : 1, tokens);
    if (hasPair) markDigested(state, actor, 'Held a matching Number Pair', tokens);
  },

  z10q7_lucky_one(state, { actor, tokens }) {
    actor.mods.luckyTwoSuits = true;
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('lucky2');
  },

  z10q6_calamity_priest(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    const top = drawFromDeck(state, 1)[0];
    if (top) {
      state.grave.unshift(top);
      tokens.push(`k^>${cardCode(top)}g`);
    }
    const res = applyHandDiscard(state, { actor, target, count: 1, allowHumanChoose: interactive && target.isHuman, autoResolveInterrupts: true, tokens });
    if (res.needsChoice) enqueuePending(state, res.needsChoice);
    if (res.dropped > 0 || res.needsChoice) markDigested(state, actor, 'Inflicted Bad Luck', tokens);
  },

  z10q5_winner(state, { actor, tokens }) {
    actor.mods.jackpotBoost = true;
    tokens.push('+4 Trump');
  },

  z10q4_misfortune_mage(state, { actor, target, tokens }) {
    if (!target || target.hand.length === 0) return;
    const res = applyHandDiscard(state, { actor, target, count: 1, isRandom: true, autoResolveInterrupts: true, tokens });
    if (res.dropped > 0) {
      drawForPlayer(state, target, 1, tokens);
      markDigested(state, actor, 'Jinxed opponent Hand', tokens);
    }
  },

  z10q3_chaoswalker(state, { actor, tokens }) {
    const drawn = drawFromDeck(state, 1);
    if (drawn[0]) {
      if (state.trumpCard) state.grave.unshift(state.trumpCard);
      state.trumpCard = drawn[0];
      state.roundMods.trumpChanged = true;
      tokens.push(`T=${cardCode(drawn[0])}`);
    }
    drawForPlayer(state, actor, 1, tokens);
  },

  z10q2_soothsayer(state, { actor, tokens }) {
    const flipped = drawFromDeck(state, 2);
    const kept = [];
    const trashed = [];
    for (const c of flipped) {
      if (c.type === 'minor' && c.rank <= 10 && c.rank % 2 === 0) kept.push(c);
      else trashed.push(c);
    }
    if (kept.length === 0 && trashed.length > 0) {
      kept.push(trashed.shift());
    }
    actor.hand.push(...kept);
    for (const t of trashed) state.grave.unshift(t);
    if (kept.length > 0) tokens.push(`${pCode(actor.id)}: ${kept.map(c => '+' + cardCode(c)).join(',')}`);
    if (trashed.length > 0) tokens.push(`g+: ${trashed.map(cardCode).join(',')}`);
    markDigested(state, actor, 'Gained card from blind Deck flip', tokens);
  },

  z10q1_snake_of_mercury(state, { actor, tokens }) {
    for (const tp of state.trickPlays || []) {
      const owner = state.players[tp.playerId];
      if (owner && tp.card) owner.hand.push(tp.card);
    }
    state.trickPlays = [];
    state.trickTurnIdx = 0;
    if (state.trickOrder?.length > 0) state.activeSeat = state.trickOrder[0];
    drawForPlayer(state, actor, 2, tokens);
    tokens.push('reboot');
  }
};

export { applyTrickPenaltyNow, selfDiscardHelper };
