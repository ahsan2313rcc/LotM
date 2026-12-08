/**
 * Unified LoTM Game Engine — Sequence Ability Handlers for Pathways 0–10 (99 unique abilities, v2.2).
 * All free-click auto-digests removed — tactical acting conditions live in src/engine/acting.js!
 */
import { PATHWAYS, getCardSuit, COPY_ABILITY_TAGS } from '../data/constants.js';
import { cardCode, isNumberCard, isFaceCard } from '../utils/cards.js';
import { pCode, boardState } from '../utils/netlist.js';
import {
  drawFromDeck,
  drawForPlayer,
  getActiveOpponents,
  pickWorstCardIdx,
  randInt,
  removeCardFromZone,
  isCardExiled,
  trackGainedCards
} from './state.js';
import { applyBagAttack, applyHandDiscard, resolveSuitAction } from './suits.js';
import { enqueuePending, executeChaosEvent } from './chaos.js';

const ALL_SUITS = Object.freeze(['swords', 'wands', 'pentacles', 'cups']);

function applyTrickPenaltyNow(state, target, amount, nonTrumpOnly = false) {
  if (!target) return;
  if (nonTrumpOnly) target.mods.nonTrumpPenalty = (target.mods.nonTrumpPenalty || 0) + amount;
  else target.mods.trickPenalty = (target.mods.trickPenalty || 0) + amount;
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

function abilityBagAttack(state, { actor, target, count = 1, ignoreTraps = false, drawOnHit = false, interactive = false, tokens }) {
  const res = applyBagAttack(state, {
    actor,
    target,
    count,
    ignoreTraps,
    allowInterrupt: !!(interactive && target?.isHuman),
    autoResolveInterrupts: !interactive || !target?.isHuman,
    tokens
  });
  if (res.needsInterrupt) {
    enqueuePending(state, {
      type: 'INTERRUPT',
      source: 'ability_bag',
      seat: target.id,
      attackerId: actor.id,
      attackType: 'sword',
      hitCount: count,
      ignoreTraps: !!ignoreTraps,
      drawOnHit: !!drawOnHit,
      ...res.interruptInfo
    });
  } else if (drawOnHit && res.hits > 0) {
    drawForPlayer(state, actor, 1, tokens);
  }
  return res;
}

function abilityRandomDiscard(state, { actor, target, count = 1, interactive = false, tokens }) {
  const res = applyHandDiscard(state, {
    actor,
    target,
    count,
    isRandom: true,
    allowInterrupt: !!(interactive && target?.isHuman),
    autoResolveInterrupts: !interactive || !target?.isHuman,
    tokens
  });
  if (res.needsInterrupt) {
    enqueuePending(state, {
      type: 'INTERRUPT',
      source: 'ability_discard',
      seat: target.id,
      attackerId: actor.id,
      attackType: 'wand',
      discardCount: count,
      isRandom: true,
      ...res.interruptInfo
    });
  }
  return res;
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
    actor.mods.selfDiscarded = true;
    tokens.push(`${pCode(actor.id)}: ${dropped.map(c => '-' + cardCode(c)).join(',')}`);
  }
  return false;
}

function pickBestBagTuckIdx(player) {
  let bestIdx = -1;
  let bestSc = -999;
  for (let i = 0; i < player.hand.length; i++) {
    const c = player.hand[i];
    if (c.type !== 'minor') continue;
    const sc = c.rank === player.seq ? 30 : c.rank === 10 ? 25 : c.rank <= player.seq ? 15 + c.rank : (c.rank === 11 ? 8 : -5);
    if (sc > bestSc) { bestSc = sc; bestIdx = i; }
  }
  return bestIdx !== -1 ? bestIdx : (player.hand.length > 0 ? player.hand.length - 1 : -1);
}

function hasPairOrRunInHand(hand) {
  const ranks = new Set();
  const counts = {};
  for (const c of hand || []) {
    if (isNumberCard(c)) {
      ranks.add(c.rank);
      counts[c.rank] = (counts[c.rank] || 0) + 1;
      if (counts[c.rank] >= 2) return true;
    }
  }
  for (const r of ranks) if (ranks.has(r + 1)) return true;
  return false;
}

export const ABILITIES_A = {
  // ======================= PATHWAY 0: THE FOOL (SEER) =======================
  z0q9_seer(state, { actor, interactive, tokens }) {
    if (state.deck.length < 2) {
      drawForPlayer(state, actor, 1, tokens);
      return;
    }
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'DECK_REORDER',
        seat: actor.id,
        count: 2,
        drawAfter: 1,
        cards: state.deck.slice(0, 2).map(cardCode),
        title: 'Seer Divination — Reorder Top 2 Deck Cards (Then Draw Top)'
      });
      return;
    }
    const before = state.deck.slice(0, 2).map(cardCode).join(',');
    const top2 = state.deck.splice(0, 2).sort((a, b) => (b.rank || 10) - (a.rank || 10));
    state.deck.unshift(...top2);
    const after = top2.map(cardCode).join(',');
    tokens.push(before !== after ? `k^${boardState(`${before}>${after}`)}` : `k^: V(${after})`);
    drawForPlayer(state, actor, 1, tokens);
  },

  // P0S8 Clown: Active swap 1 Hand card with 1 Bag card; newly tucked Bag card is protected until end of turn
  z0q8_clown(state, { actor, interactive, tokens }) {
    const movableBag = actor.bag.filter(c => !isCardExiled(actor, c));
    if (movableBag.length === 0 || actor.hand.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'FIGURINE_SWAP',
        subtype: 'CLOWN_PROTECT_SWAP',
        seat: actor.id,
        title: 'Clown (Paper Figurine) — Swap 1 Hand Card with 1 Bag Card (New Bag Card Protected)'
      });
      return;
    }
    const bCard = movableBag[movableBag.length - 1];
    const bIdx = actor.bag.findIndex(c => c.uid === bCard.uid);
    const hIdx = pickBestBagTuckIdx(actor);
    const fromP = actor.bag[bIdx];
    const fromH = actor.hand[hIdx];
    actor.bag[bIdx] = fromH;
    actor.hand[hIdx] = fromP;
    actor.mods.protectedBagUid = fromH.uid;
    trackGainedCards(actor, fromP);
    tokens.push(`${pCode(actor.id)}: /B↔H(${cardCode(fromP)}↔${cardCode(fromH)}, prot)`);
  },

  z0q7_magician(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 3;
    actor.mods.countsAsTrump = true;
    tokens.push('+3, countsAsTrump');
  },

  // P0S6 Faceless: Disguise — declare a false Suit for your next played trick card (Leading/Trump & Suit Action!)
  z0q6_faceless(state, { actor, interactive, tokens }) {
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_SUIT',
        subtype: 'FACELESS_DISGUISE',
        seat: actor.id,
        title: 'Faceless (Disguise) — Choose a False Suit for Your Next Played Trick Card'
      });
      return;
    }
    const ts = getCardSuit(state.trumpCard);
    const suit = (ts && ALL_SUITS.includes(ts)) ? ts : 'pentacles';
    actor.mods.disguiseSuit = suit;
    tokens.push(`disguise(${suit})`);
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
  },

  z0q4_bizarro_sorcerer(state, { actor, tokens }) {
    const maxP = actor.mods?.maxBag || 3;
    if (state.grave.length > 0 && actor.bag.length < maxP) {
      const c = state.grave.shift();
      actor.bag.push(c);
      actor.pageTrapUids = [...(actor.pageTrapUids || []), c.uid];
      actor.mods.pulledFromGrave = true;
      tokens.push(`${pCode(actor.id)}: +/${cardCode(c)}g (TRAP)`);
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
    actor.mods.pulledFromGrave = true;
    trackGainedCards(actor, best);
    tokens.push(`${pCode(actor.id)}: +${cardCode(best)}g`);
  },

  // P0S2 Miracle Invoker: Reveal top 5 cards of Deck, cast any 1 Chaos Event immediately, put rest in Grave!
  z0q2_miracle_invoker(state, { actor, target, interactive, tokens }) {
    const revealed = drawFromDeck(state, 5);
    if (revealed.length === 0) return;
    tokens.push(`k^5: V(${revealed.map(cardCode).join(',')})`);
    const majors = revealed.filter(c => c.type === 'major');
    if (majors.length === 0) {
      // No Major Arcana in top 5: take 1 revealed card into Hand, rest go to Grave
      if (interactive && actor.isHuman && revealed.length > 1) {
        state.grave.unshift(...revealed);
        enqueuePending(state, {
          type: 'CHOOSE_CARD',
          subtype: 'GRAVE_TO_HAND',
          seat: actor.id,
          count: 1,
          zone: 'grave',
          candidates: revealed.map(cardCode),
          title: 'Miracle Invoker — No Major Revealed; Take 1 Card into Hand'
        });
        return;
      }
      const best = [...revealed].sort((a, b) => {
        const sa = a.rank === 10 ? 100 : a.rank === actor.seq ? 80 : (a.rank || 0);
        const sb = b.rank === 10 ? 100 : b.rank === actor.seq ? 80 : (b.rank || 0);
        return sb - sa;
      })[0];
      const rest = revealed.filter(c => c.uid !== best.uid);
      actor.hand.push(best);
      trackGainedCards(actor, best);
      if (rest.length > 0) state.grave.unshift(...rest);
      tokens.push(`${pCode(actor.id)}: +${cardCode(best)}, g+: ${rest.map(cardCode).join(',')}`);
      return;
    }
    if (interactive && actor.isHuman && majors.length > 1) {
      const nonMajors = revealed.filter(c => c.type !== 'major');
      if (nonMajors.length > 0) state.grave.unshift(...nonMajors);
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'MIRACLE_CHAOS',
        seat: actor.id,
        targetId: target?.id ?? null,
        count: 1,
        zone: 'temp',
        cards: majors.map(cardCode),
        candidates: majors.map(cardCode),
        title: 'Miracle Invoker — Cast 1 Revealed Chaos Event Immediately (Rest to Grave)'
      });
      return;
    }
    // AI / single Major: pick best beneficial Major Arcana (Sun/World/Star/HighPriestess/Wheel/Hermit/HangedMan)
    const pref = [19, 21, 17, 9, 10, 2, 12, 11, 15, 20];
    const chosen = [...majors].sort((a, b) => {
      const ia = pref.indexOf(a.majorId);
      const ib = pref.indexOf(b.majorId);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    })[0];
    const rest = revealed.filter(c => c.uid !== chosen.uid);
    if (rest.length > 0) state.grave.unshift(...rest);
    const chRes = executeChaosEvent(state, { actorId: actor.id, majorCard: chosen, targetId: target?.id ?? null, interactive, enforceTiming: false });
    tokens.push(`miracle(X${chosen.majorId})`);
    if (chRes.tokens?.length) tokens.push(...chRes.tokens);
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
        title: hasTrump ? 'Apprentice — Swap 1 Hand Card with Trump Card' : 'Apprentice — Swap 1 Hand Card with Draft Card'
      });
      return;
    }
    const idx = pickWorstCardIdx(actor.hand, actor.seq);
    const out = actor.hand.splice(idx, 1)[0];
    if (hasTrump) {
      const oldT = state.trumpCard;
      actor.hand.push(oldT);
      trackGainedCards(actor, oldT);
      state.trumpCard = out;
      state.roundMods.trumpChanged = true;
      tokens.push(`${pCode(actor.id)}: -${cardCode(out)}, +${cardCode(oldT)}, T=${cardCode(out)}`);
    } else {
      const taken = state.centerDraft.shift();
      actor.hand.push(taken);
      trackGainedCards(actor, taken);
      state.centerDraft.push(out);
      tokens.push(`${pCode(actor.id)}: -${cardCode(out)}, +${cardCode(taken)}`);
    }
  },

  z1q8_trickmaster(state, { actor, tokens }) {
    actor.mods.trickmasterCancelNext = true;
    tokens.push('trickmaster');
  },

  z1q7_astrologer(state, { actor, interactive, tokens }) {
    if (state.deck.length === 0) {
      drawForPlayer(state, actor, 1, tokens);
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
    } else {
      drawForPlayer(state, actor, 1, tokens);
    }
  },

  // P1S5 Traveler (Balance trim: full Hand & Bag immunity without extra free draw)
  z1q5_traveler(state, { actor, tokens }) {
    actor.mods.handImmune = true;
    actor.mods.bagImmune = true;
    tokens.push('imm');
  },

  // P1S4 Secrets Sorcerer (Balance trim: permanent Bag exile without extra free draw)
  z1q4_secrets_sorcerer(state, { actor, interactive, tokens }) {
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
    }
  },

  z1q3_wanderer(state, { actor, tokens }) {
    const idx = state.grave.findIndex(c => c.type === 'minor');
    if (idx !== -1 && state.trumpCard) {
      const gCard = state.grave.splice(idx, 1)[0];
      state.grave.unshift(state.trumpCard);
      state.trumpCard = gCard;
      state.roundMods.trumpChanged = true;
      tokens.push(`T=${cardCode(gCard)}`);
    }
    drawForPlayer(state, actor, 1, tokens);
  },

  z1q2_planeswalker(state, { actor, tokens }) {
    const nums = state.grave.filter(isNumberCard).sort((a, b) => b.rank - a.rank);
    if (nums[0]) {
      removeCardFromZone(state.grave, nums[0].uid);
      actor.hand.push(nums[0]);
      actor.mods.pulledFromGrave = true;
      trackGainedCards(actor, nums[0]);
      tokens.push(`${pCode(actor.id)}: +${cardCode(nums[0])}g`);
    }
  },

  z1q1_key_of_stars(state, { actor, tokens }) {
    state.roundMods.spatialLock = true;
    tokens.push('spatialLock');
    drawForPlayer(state, actor, 2, tokens);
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
          { key: 'swap', label: `Swap Deck Top (${cardCode(topD)}) ↔ Grave Bottom (${cardCode(botG)}), Then Draw 1` },
          { key: 'keep', label: `Keep Deck Top (${cardCode(topD)}) & Draw It` }
        ],
        title: 'Mystery Pryer — Swap Deck Top with Grave Bottom? (Then Draw 1)'
      });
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
    drawForPlayer(state, actor, 1, tokens);
  },

  // P2S8 Melee Scholar: Ignore Knights & Queens and gain +1 trick value (max 9)
  z2q8_melee_scholar(state, { actor, tokens }) {
    actor.mods.meleeIgnoreFace = true;
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 1;
    tokens.push('+1, ignoreKQ');
  },

  z2q7_warlock(state, { actor, target, interactive, tokens }) {
    resolveSuitAction(state, 'pentacles', { actor, target, tokens });
    if (target) {
      resolveSuitAction(state, 'swords', {
        actor,
        target,
        allowInterrupt: interactive && target.isHuman,
        autoResolveInterrupts: !interactive || !target.isHuman,
        allowHumanChoose: interactive && target.isHuman,
        tokens
      });
    }
  },

  // P2S6 Scrolls Professor: Reveal top of Deck & immediately activate its Suit Action or Major Chaos Event!
  z2q6_scrolls_professor(state, { actor, target, interactive, tokens }) {
    const top = drawFromDeck(state, 1)[0];
    if (!top) return;
    tokens.push(`k^: V(${cardCode(top)})`);
    if (top.type === 'major') {
      const chRes = executeChaosEvent(state, { actorId: actor.id, majorCard: top, targetId: target?.id ?? null, interactive, enforceTiming: false });
      if (chRes.tokens?.length) tokens.push(...chRes.tokens);
    } else {
      state.grave.unshift(top);
      resolveSuitAction(state, top.suit, {
        actor,
        target,
        sourceCard: top,
        allowInterrupt: interactive && target?.isHuman,
        autoResolveInterrupts: !interactive || !target?.isHuman,
        allowHumanChoose: interactive && target?.isHuman,
        tokens
      });
    }
  },

  z2q5_constellations_master(state, { actor, tokens }) {
    const idx = state.deck.slice(0, 4).findIndex(c => c.type === 'major');
    if (idx !== -1) {
      const maj = state.deck.splice(idx, 1)[0];
      actor.hand.push(maj);
      trackGainedCards(actor, maj);
      tokens.push(`${pCode(actor.id)}: +${cardCode(maj)}`);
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
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('+2');
  },

  z2q2_sage(state, { actor, target, interactive, tokens }) {
    if (!target || actor.hand.length === 0 || target.hand.length === 0) return;
    if (interactive && actor.isHuman && actor.hand.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'SAGE_SWAP',
        seat: actor.id,
        targetId: target.id,
        count: 1,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        title: `Sage (Information Flood) — Choose 1 Hand Card to Swap with a Random Card from ${target.name}`
      });
      return;
    }
    const aIdx = pickWorstCardIdx(actor.hand, actor.seq);
    const tIdx = randInt(state, target.hand.length);
    const aC = actor.hand[aIdx];
    const tC = target.hand[tIdx];
    actor.hand[aIdx] = tC;
    target.hand[tIdx] = aC;
    trackGainedCards(actor, tC);
    tokens.push(`${pCode(actor.id)}↔${pCode(target.id)} H(${cardCode(aC)}↔${cardCode(tC)})`);
  },

  z2q1_knowledge_emperor(state, { actor, interactive, tokens }) {
    const majors = state.grave.filter(c => c.type === 'major');
    if (majors.length === 0) {
      drawForPlayer(state, actor, 2, tokens);
      return;
    }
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
    actor.mods.pulledFromGrave = true;
    trackGainedCards(actor, maj);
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
        title: `Pleasure (Charm) — Choose 1 Hand Card to Give ${actor.name}`
      });
      return;
    }
    const idx = pickWorstCardIdx(target.hand, target.seq);
    const gifted = target.hand.splice(idx, 1)[0];
    actor.hand.push(gifted);
    trackGainedCards(actor, gifted);
    tokens.push(`${pCode(target.id)}>${pCode(actor.id)}(${cardCode(gifted)})`);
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
          trackGainedCards(actor, take);
          tokens.push(`${pCode(actor.id)}: +${cardCode(take)}g`);
        }
      }
    }
  },

  z3q4_despair(state, { actor, tokens }) {
    actor.mods.despairTraps = true;
    tokens.push('despairTraps');
  },

  // P3S3 Unaging: Take the top Grave card directly into your Bag (if full, swap with 1 non-exiled Bag card)
  z3q3_unaging(state, { actor, tokens }) {
    if (state.grave.length === 0) return;
    const maxP = actor.mods?.maxBag || 3;
    const topG = state.grave.shift();
    if (actor.bag.length < maxP) {
      actor.bag.push(topG);
      actor.mods.pulledFromGrave = true;
      tokens.push(`${pCode(actor.id)}: +/${cardCode(topG)}g`);
    } else {
      const movable = actor.bag.filter(c => !isCardExiled(actor, c));
      if (movable.length > 0) {
        const old = movable[movable.length - 1];
        removeCardFromZone(actor.bag, old.uid);
        actor.bag.push(topG);
        state.grave.unshift(old);
        actor.mods.pulledFromGrave = true;
        tokens.push(`${pCode(actor.id)}: -/${cardCode(old)}, +/${cardCode(topG)}g`);
      } else {
        state.grave.unshift(topG);
      }
    }
  },

  z3q2_catastrophe(state, { actor, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    for (const o of others) {
      if (o.bag.length > 0) {
        abilityBagAttack(state, { actor, target: o, count: 1, interactive, tokens });
      } else {
        const res = applyHandDiscard(state, { actor, target: o, count: 2, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
      }
    }
  },

  // P3S1 Apocalypse: Every opponent loses 1 Bag card & discards 1 Hand card; all opponent trick plays get -1 Plague
  z3q1_apocalypse(state, { actor, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    for (const o of others) {
      abilityBagAttack(state, { actor, target: o, count: 1, interactive, tokens });
      const res = applyHandDiscard(state, { actor, target: o, count: 1, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
      applyTrickPenaltyNow(state, o, 1);
    }
    tokens.push('apocalypse(-1)');
  },

  // ======================= PATHWAY 4: THE EMPEROR (LAWYER) =======================
  z4q9_lawyer(state, { actor, tokens }) {
    actor.mods.mathLeeway = Math.max(actor.mods.mathLeeway || 0, 1);
    actor.mods.lawyerKeepOne = true;
    tokens.push('±1math, keep1');
  },

  // P4S8 Barbarian: Gain +2 trick value when playing a card valued <= 6
  z4q8_barbarian(state, { actor, tokens }) {
    actor.mods.barbarianLowBonus = 2;
    tokens.push('+2(≤6)');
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
      const o = others[0];
      const dest = state.players[(o.id + 1) % state.players.length];
      if (passed[0] && dest) {
        dest.hand.push(passed[0]);
        tokens.push(`${pCode(o.id)}>${pCode(dest.id)}(${cardCode(passed[0])})`);
      }
    }
  },

  z4q4_earl_of_the_fallen(state, { actor, tokens }) {
    actor.mods.doubleSuit = true;
    tokens.push('doubleSuit');
  },

  // P4S3 Frenzied Mage: Distort Values — Swap the numeric trick value of your played card with target opponent's this trick!
  z4q3_frenzied_mage(state, { actor, target, tokens }) {
    if (!target) return;
    actor.mods.distortSwapTargetId = target.id;
    tokens.push(`swapVal(${pCode(target.id)})`);
  },

  // P4S2 Duke of Entropy: Halve target opponent's played trick card value (rounded down) & draw 1 (+1 more if you win trick)
  z4q2_duke_of_entropy(state, { actor, target, tokens }) {
    if (target) {
      target.mods.entropyHalve = true;
      for (const tp of state.trickPlays || []) {
        if (tp.playerId === target.id && tp.card?.type === 'minor' && tp.card.rank <= 10) {
          tp.effValue = Math.max(1, Math.floor(tp.effValue / 2));
        }
      }
      tokens.push(`${pCode(target.id)}: /2`);
    }
    drawForPlayer(state, actor, 1, tokens);
    actor.mods.entropyWinDraw = true;
  },

  // P4S1 Prince of Abolition: Choose 1 — cancel Trump & 10-overrides this trick OR abolish target opponent's Ability & mods this round (no draw 1)
  z4q1_prince_of_abolition(state, { actor, target, interactive, tokens }) {
    if (interactive && actor.isHuman && target) {
      enqueuePending(state, {
        type: 'MODE_CHOICE',
        subtype: 'ABOLISH_MODE',
        seat: actor.id,
        targetId: target.id,
        options: [
          { key: 'trump', label: 'Abolish Trump Suit & 10-Overrides This Trick' },
          { key: 'ability', label: `Abolish ${target.name}'s Sequence Ability & Passive Modifiers This Round` }
        ],
        title: 'Prince of Abolition — Choose What to Abolish'
      });
      return;
    }
    if (target && !target.abilityUsed && Object.keys(target.mods || {}).length >= 1) {
      target.abilityUsed = true;
      target.mods = {};
      tokens.push(`${pCode(target.id)}: abolishAb`);
    } else {
      state.roundMods.abolishTrump = true;
      tokens.push('noT');
    }
  },

  // ======================= PATHWAY 5: THE HIEROPHANT (TYRANT) =======================
  z5q9_sailor(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 1;
    actor.mods.sailorLeadDraw = true;
    tokens.push('+1, leadDraw');
  },

  // P5S8 Folk of Rage: Gain +2 trick value (+3 if leading), draw 1 if you win the trick (no self-discard!)
  z5q8_folk_of_rage(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    actor.mods.folkLeadExtra = 1;
    actor.mods.folkWinDraw = true;
    tokens.push('+2(+3 lead), winDraw');
  },

  // P5S7 Seafarer: You lead this/next trick, and your leading card is considered Trump Suit!
  z5q7_seafarer(state, { actor, tokens }) {
    actor.mods.seafarerLeadTrump = true;
    if (state.trickPlays.length === 0 && Array.isArray(state.trickOrder) && state.trickOrder.includes(actor.id)) {
      state.trickOrder = [actor.id, ...state.trickOrder.filter(id => id !== actor.id)];
      if (state.phase === 'TRICK') state.activeSeat = actor.id;
    }
    tokens.push('leadTrump');
  },

  z5q6_wind_blessed(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    actor.mods.countsAsLead = true;
    tokens.push('+2, countsAsLead');
  },

  // P5S5 Ocean Songster: Force opponent to reveal 2 cards; you pick 1 they must play in trick & discard the other!
  z5q5_ocean_songster(state, { actor, target, interactive, tokens }) {
    if (!target || target.hand.length === 0) return;
    if (target.hand.length === 1) {
      const only = target.hand[0];
      target.mods.forcedTrickCardUid = only.uid;
      tokens.push(`${pCode(target.id)}: force(${cardCode(only)})`);
      return;
    }
    const pool = [...target.hand];
    const i1 = randInt(state, pool.length);
    const c1 = pool.splice(i1, 1)[0];
    const i2 = randInt(state, pool.length);
    const c2 = pool.splice(i2, 1)[0];
    state.revealed[`songster_${target.id}_for_${actor.id}`] = [cardCode(c1), cardCode(c2)];
    tokens.push(`${pCode(target.id)}: V(${cardCode(c1)},${cardCode(c2)})`);
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'SONGSTER_PICK',
        seat: actor.id,
        targetId: target.id,
        count: 1,
        zone: 'temp',
        cards: [cardCode(c1), cardCode(c2)],
        candidates: [cardCode(c1), cardCode(c2)],
        title: `Ocean Songster — Pick 1 Card ${target.name} MUST Play (Other is Discarded)`
      });
      return;
    }
    // AI forces target to play the weaker trick card and discards the stronger one!
    const score = (c) => c.type === 'major' ? 5 : (c.rank === 10 ? 15 : isFaceCard(c) ? 1 : c.rank);
    const forced = score(c1) <= score(c2) ? c1 : c2;
    const discarded = forced === c1 ? c2 : c1;
    removeCardFromZone(target.hand, discarded.uid);
    state.grave.unshift(discarded);
    target.lostCardThisRound = true;
    actor.mods.landedHandHit = (actor.mods.landedHandHit || 0) + 1;
    target.mods.forcedTrickCardUid = forced.uid;
    tokens.push(`${pCode(target.id)}: force(${cardCode(forced)}), -${cardCode(discarded)}`);
  },

  z5q4_cataclysmic_interrer(state, { actor, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    for (const o of others) {
      abilityBagAttack(state, { actor, target: o, count: 1, drawOnHit: true, interactive, tokens });
    }
  },

  // P5S3 Sea King: Destroy center Trump Card (Leading Suit wins this trick); if you win trick, destroy 1 rival Bag card!
  z5q3_sea_king(state, { actor, tokens }) {
    if (state.trumpCard) {
      state.grave.unshift(state.trumpCard);
      tokens.push(`-T(${cardCode(state.trumpCard)})`);
      state.trumpCard = null;
    }
    state.roundMods.noTrumpChariot = true;
    state.roundMods.trumpChanged = true;
    actor.mods.seaKingWinDestroyBag = true;
    tokens.push('leadWins, winBagHit');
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
    trackGainedCards(actor, stolen);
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
    } else {
      actor.bag.push(pCard);
    }
  },

  // P6S7 Cryptologist: Peek & swap 1 Hand card for 1 stolen rival Bag card (fairer 1-for-1 than raw +2 swing)
  z6q7_cryptologist(state, { actor, target, interactive, tokens }) {
    if (!target || target.mods?.bagImmune) return;
    const pool = target.bag.filter(c => !isCardExiled(target, c));
    if (pool.length === 0) return;
    const stolen = pool[randInt(state, pool.length)];
    removeCardFromZone(target.bag, stolen.uid);
    actor.hand.push(stolen);
    trackGainedCards(actor, stolen);
    target.bagLostThisRound = true;
    actor.mods.landedBagHit = (actor.mods.landedBagHit || 0) + 1;
    if (actor.hand.length > 1) {
      const poolH = actor.hand.filter(c => c.uid !== stolen.uid);
      if (interactive && actor.isHuman && poolH.length > 1) {
        tokens.push(`${pCode(target.id)}: -/${cardCode(stolen)}s>${pCode(actor.id)}`);
        enqueuePending(state, {
          type: 'CHOOSE_CARD',
          subtype: 'GIVE_TO_PLAYER',
          seat: actor.id,
          recipientId: target.id,
          count: 1,
          zone: 'hand',
          candidates: poolH.map(cardCode),
          title: `Cryptologist — Stole ${cardCode(stolen)}! Choose 1 Hand Card to Give ${target.name}`
        });
        return;
      }
      const gIdx = pickWorstCardIdx(poolH, actor.seq);
      const given = poolH[gIdx] || poolH[0];
      if (given) {
        removeCardFromZone(actor.hand, given.uid);
        target.hand.push(given);
        tokens.push(`${pCode(target.id)}: -/${cardCode(stolen)}s>${pCode(actor.id)}, +${cardCode(given)}`);
        return;
      }
    }
    tokens.push(`${pCode(target.id)}: -/${cardCode(stolen)}s>${pCode(actor.id)}`);
  },

  // P6S6 Prometheus: Opponent's next Suit Action triggers for YOU instead! (If opponent already played a Suit this trick, copy it!)
  z6q6_prometheus(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    const alreadyPlayed = (state.trickPlays || []).find(tp => tp.playerId === target.id && tp.card?.type === 'minor');
    if (alreadyPlayed) {
      actor.mods.prometheusTriggered = true;
      resolveSuitAction(state, alreadyPlayed.effSuit || alreadyPlayed.card.suit, {
        actor,
        target,
        sourceCard: alreadyPlayed.card,
        allowInterrupt: interactive && target.isHuman,
        autoResolveInterrupts: !interactive || !target.isHuman,
        allowHumanChoose: interactive && target.isHuman,
        tokens
      });
      tokens.push(`hijack(${alreadyPlayed.card.suit})`);
    } else {
      target.mods.hijackNextSuitBy = actor.id;
      tokens.push(`${pCode(target.id)}: hijackNextSuit`);
    }
  },

  z6q5_dream_stealer(state, { actor, target, interactive, copyDepth, executeAbilityByTag, tokens }) {
    if (!target) return;
    target.abilityUsed = true;
    tokens.push(`${pCode(target.id)}: lockAb`);
    const oppSeq = PATHWAYS[target.pathwayId]?.seqs[target.seq];
    if (oppSeq && !COPY_ABILITY_TAGS.has(oppSeq.tag) && copyDepth < 1) {
      executeAbilityByTag(state, actor.id, oppSeq.tag, target.id, copyDepth + 1, interactive, tokens);
    } else {
      actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 1;
      tokens.push('+1');
    }
  },

  // P6S4 Parasite (Balance trim: draw 1 now, +1 extra if you WIN the trick)
  z6q4_parasite(state, { actor, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
    actor.mods.parasiteWinDraw = true;
    tokens.push('parasite(+1 on win)');
  },

  z6q3_mentor_of_deceit(state, { actor, target, tokens }) {
    if (!target || target.hand.length === 0 || actor.hand.length === 0) return;
    const highest = [...target.hand].sort((a, b) => (b.rank || 10) - (a.rank || 10))[0];
    const lowest = [...actor.hand].sort((a, b) => (a.rank || 1) - (b.rank || 1))[0];
    removeCardFromZone(target.hand, highest.uid);
    removeCardFromZone(actor.hand, lowest.uid);
    actor.hand.push(highest);
    target.hand.push(lowest);
    trackGainedCards(actor, highest);
    tokens.push(`${pCode(actor.id)}↔${pCode(target.id)} H(${cardCode(lowest)}↔${cardCode(highest)})`);
  },

  // P6S2 Trojan Horse of Destiny: Plant 1 Hand card face-down into rival Bag, taking 1 random Bag card into your Hand!
  z6q2_trojan_horse_of_destiny(state, { actor, target, interactive, tokens }) {
    if (!target || actor.hand.length === 0 || target.mods?.bagImmune) return;
    const oppPool = target.bag.filter(c => !isCardExiled(target, c));
    if (oppPool.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'TROJAN_PLANT',
        seat: actor.id,
        targetId: target.id,
        count: 1,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        title: `Trojan Horse — Choose 1 Hand Card to Plant in ${target.name}'s Bag (Take 1 Random Bag Card)`
      });
      return;
    }
    const gIdx = pickWorstCardIdx(actor.hand, actor.seq);
    const planted = actor.hand.splice(gIdx, 1)[0];
    const taken = oppPool[randInt(state, oppPool.length)];
    removeCardFromZone(target.bag, taken.uid);
    target.bag.push(planted);
    actor.hand.push(taken);
    trackGainedCards(actor, taken);
    target.bagLostThisRound = true;
    tokens.push(`${pCode(actor.id)}>${pCode(target.id)}/B(${cardCode(planted)}↔${cardCode(taken)})`);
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
      actor.mods.forcedSkip = true;
      tokens.push(`${pCode(target.id)}x`);
    } else {
      const res = applyHandDiscard(state, { actor, target, count: 1, allowHumanChoose: interactive && target.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
    }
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
  },

  z7q7_pyromaniac(state, { actor, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id).slice(0, 2);
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Pyromaniac: Discard 1 Hand card to scorch 2 opponents.', {
      type: 'PYRO_RESOLVE',
      actorId: actor.id,
      targetIds: others.map(o => o.id)
    });
    if (deferred) return;
    for (const o of others) {
      const res = applyHandDiscard(state, { actor, target: o, count: 1, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
    }
  },

  z7q6_conspirator(state, { actor, target, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    const oppA = target || others[0] || null;
    const oppB = others.find(o => o.id !== oppA?.id) || oppA;
    if (oppA) abilityBagAttack(state, { actor, target: oppA, count: 1, interactive, tokens });
    if (oppB) {
      const res = applyHandDiscard(state, { actor, target: oppB, count: 1, allowHumanChoose: interactive && oppB.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
    }
  },

  z7q5_reaper(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    if (target.hand.length > 0 && !target.mods?.handImmune && !state.roundMods.globalImmunity) {
      const idx = randInt(state, target.hand.length);
      const stolen = target.hand.splice(idx, 1)[0];
      actor.hand.push(stolen);
      trackGainedCards(actor, stolen);
      target.lostCardThisRound = true;
      actor.mods.landedHandHit = (actor.mods.landedHandHit || 0) + 1;
      tokens.push(`${pCode(target.id)}: -${cardCode(stolen)}s>${pCode(actor.id)}`);
    }
    abilityBagAttack(state, { actor, target, count: 1, interactive, tokens });
  },

  z7q4_iron_blooded_knight(state, { actor, tokens }) {
    actor.mods.ironBloodedKnight = true;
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
    actor.mods.warriorWinDraw = true;
    tokens.push('warriorCombat');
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

  // P8S4 Demon Hunter: Declare a Suit, reveal all target opponent Bag cards, destroy ALL matching that Suit!
  z8q4_demon_hunter(state, { actor, target, interactive, tokens }) {
    if (!target || target.mods?.bagImmune || target.mods?.bagConcealed) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_SUIT',
        subtype: 'DEMON_HUNTER_SUIT',
        seat: actor.id,
        targetId: target.id,
        title: `Demon Hunter — Declare a Suit to Purge from ${target.name}'s Bag`
      });
      return;
    }
    // AI chooses suit blindly (Trump suit or random suit, no peeking!)
    const ts = getCardSuit(state.trumpCard);
    const chosenSuit = (ts && ALL_SUITS.includes(ts) && randInt(state, 2) === 0) ? ts : ALL_SUITS[randInt(state, 4)];
    state.revealed[`bag_${target.id}_for_${actor.id}`] = target.bag.map(cardCode);
    tokens.push(`${pCode(target.id)}: /V(${target.bag.map(cardCode).join(',')}), hunt(${chosenSuit})`);
    const victims = target.bag.filter(c => !isCardExiled(target, c) && getCardSuit(c) === chosenSuit);
    for (const v of victims) {
      removeCardFromZone(target.bag, v.uid);
      state.grave.unshift(v);
      target.bagLostThisRound = true;
      actor.mods.landedBagHit = (actor.mods.landedBagHit || 0) + 1;
      tokens.push(`${pCode(target.id)}: -/${cardCode(v)}`);
    }
  },

  // P8S3 Silver Knight: Pull 1 Face Card from Grave (pull 2 if you reveal a Knight in Hand; else draw 1 if none)
  z8q3_silver_knight(state, { actor, interactive, tokens }) {
    const hasKnight = actor.hand.some(c => c.type === 'minor' && c.rank === 12);
    const pullCnt = hasKnight ? 2 : 1;
    const faces = state.grave.filter(isFaceCard);
    if (hasKnight) {
      const kn = actor.hand.find(c => c.type === 'minor' && c.rank === 12);
      tokens.push(`${pCode(actor.id)}: V(${cardCode(kn)})`);
    }
    if (faces.length === 0) {
      drawForPlayer(state, actor, 1, tokens);
      return;
    }
    if (interactive && actor.isHuman && faces.length > pullCnt) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'GRAVE_TO_HAND',
        seat: actor.id,
        count: pullCnt,
        zone: 'grave',
        candidates: faces.map(cardCode),
        title: `Silver Knight — Pull ${pullCnt} Face Card(s) from Grave`
      });
      return;
    }
    const pulled = faces.slice(0, pullCnt);
    for (const f of pulled) {
      removeCardFromZone(state.grave, f.uid);
      actor.hand.push(f);
      actor.mods.pulledFromGrave = true;
      trackGainedCards(actor, f);
    }
    tokens.push(`${pCode(actor.id)}: ${pulled.map(f => '+' + cardCode(f) + 'g').join(',')}`);
  },

  z8q2_glory(state, { actor, tokens }) {
    for (const o of getActiveOpponents(state, actor.id)) {
      applyTrickPenaltyNow(state, o, 2);
      tokens.push(`${pCode(o.id)}: -2`);
    }
  },

  z8q1_hand_of_god(state, { actor, target, interactive, tokens }) {
    if (target) abilityBagAttack(state, { actor, target, count: 1, ignoreTraps: true, interactive, tokens });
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
        return;
      }
      const val = (c) => c.type === 'major' ? 7 : (c.rank === 10 ? 22 : c.rank === actor.seq ? 20 : c.rank <= actor.seq ? 12 : c.rank);
      if (val(oppCard) >= val(topCard)) {
        actor.hand.push(oppCard);
        target.hand.push(topCard);
        trackGainedCards(actor, oppCard);
        tokens.push(`${pCode(actor.id)}: +${cardCode(oppCard)}s, ${pCode(target.id)}: +${cardCode(topCard)}`);
      } else {
        actor.hand.push(topCard);
        target.hand.push(oppCard);
        trackGainedCards(actor, topCard);
        tokens.push(`${pCode(actor.id)}: +${cardCode(topCard)}`);
      }
    } else if (topCard) {
      actor.hand.push(topCard);
      trackGainedCards(actor, topCard);
      tokens.push(`${pCode(actor.id)}: +${cardCode(topCard)}`);
    } else if (oppCard) {
      actor.hand.push(oppCard);
      trackGainedCards(actor, oppCard);
      tokens.push(`${pCode(actor.id)}: +${cardCode(oppCard)}s`);
    }
  },

  // P9S7 Detective: Deduce Suit — Name a Suit; reveal 2 random cards from rival Hand — draw 1 if guessed right!
  z9q7_detective(state, { actor, target, interactive, tokens }) {
    if (!target || target.hand.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_SUIT',
        subtype: 'DETECTIVE_SUIT',
        seat: actor.id,
        targetId: target.id,
        title: `Detective — Deduce a Suit in ${target.name}'s Hand (Draw 1 if Correct)`
      });
      return;
    }
    const ts = getCardSuit(state.trumpCard);
    const guess = (ts && ALL_SUITS.includes(ts) && randInt(state, 2) === 0) ? ts : ALL_SUITS[randInt(state, 4)];
    const pool = [...target.hand];
    const rev = [];
    for (let k = 0; k < Math.min(2, pool.length); k++) {
      rev.push(pool.splice(randInt(state, pool.length), 1)[0]);
    }
    state.revealed[`detective_${target.id}_for_${actor.id}`] = rev.map(cardCode);
    tokens.push(`${pCode(target.id)}: V(${rev.map(cardCode).join(',')}), guess(${guess})`);
    if (rev.some(c => getCardSuit(c) === guess)) {
      actor.mods.detectiveGuessedRight = true;
      drawForPlayer(state, actor, 1, tokens);
    }
  },

  z9q6_polymath(state, { actor, target, interactive, copyDepth, executeAbilityByTag, tokens }) {
    if (!target) return;
    const oppSeq = PATHWAYS[target.pathwayId]?.seqs[target.seq];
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
        title: 'Mysticism Magister — Place 1 Hand Card on Bottom of Deck'
      });
      return;
    }
    const idx = pickWorstCardIdx(actor.hand, actor.seq);
    const put = actor.hand.splice(idx, 1)[0];
    state.deck.push(put);
    tokens.push(`${pCode(actor.id)}: ${cardCode(put)}>k_`);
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

  // P9S3 Cognizer: Knowledge Lock — Reveal rival's Hand; copy Suit of any revealed card for this round's trick play!
  z9q3_cognizer(state, { actor, target, interactive, tokens }) {
    if (!target || target.hand.length === 0) return;
    state.revealed[`hand_${target.id}_for_${actor.id}`] = target.hand.map(cardCode);
    tokens.push(`${pCode(target.id)}: V(${target.hand.map(cardCode).join(',')})`);
    const suits = [...new Set(target.hand.map(getCardSuit).filter(s => ALL_SUITS.includes(s)))];
    if (suits.length === 0) return;
    if (interactive && actor.isHuman && suits.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_SUIT',
        subtype: 'COGNIZER_SUIT',
        seat: actor.id,
        targetId: target.id,
        allowedSuits: suits,
        title: 'Cognizer — Choose a Revealed Suit to Copy for This Round\'s Trick Play'
      });
      return;
    }
    const ts = getCardSuit(state.trumpCard);
    const picked = suits.includes(ts) ? ts : suits[0];
    actor.mods.copyTrickSuit = picked;
    tokens.push(`copySuit(${picked})`);
  },

  // P9S2 Wisdom Angel: Reveal opponent's Hand & choose a Suit; if that opponent plays that Suit, YOU WIN THIS TRICK!
  z9q2_wisdom_angel(state, { actor, target, interactive, tokens }) {
    if (!target || target.hand.length === 0) return;
    state.revealed[`hand_${target.id}_for_${actor.id}`] = target.hand.map(cardCode);
    tokens.push(`${pCode(target.id)}: V(${target.hand.map(cardCode).join(',')})`);
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_SUIT',
        subtype: 'WISDOM_SUIT',
        seat: actor.id,
        targetId: target.id,
        title: `Wisdom Angel — Choose a Suit; If ${target.name} Plays It, You Win This Trick!`
      });
      return;
    }
    // If target already played this trick, predict their played suit; else pick suit they hold most of
    const already = (state.trickPlays || []).find(tp => tp.playerId === target.id);
    let chosenSuit = already ? (already.effSuit || getCardSuit(already.card)) : null;
    if (!chosenSuit || !ALL_SUITS.includes(chosenSuit)) {
      const counts = { swords: 0, wands: 0, pentacles: 0, cups: 0 };
      for (const c of target.hand) {
        const s = getCardSuit(c);
        if (counts[s] != null) counts[s]++;
      }
      chosenSuit = [...ALL_SUITS].sort((a, b) => counts[b] - counts[a])[0];
    }
    actor.mods.wisdomPredictSuit = chosenSuit;
    actor.mods.wisdomTargetId = target.id;
    tokens.push(`predict(${pCode(target.id)}:${chosenSuit})`);
    if (already && (already.effSuit === chosenSuit || getCardSuit(already.card) === chosenSuit)) {
      state.roundMods.wisdomWinnerId = actor.id;
    }
  },

  // P9S1 Omniscient Eye: Scry top 3 of Deck — take 1 into Hand, tuck 1 into Bag, discard 1 to Grave!
  z9q1_omniscient_eye(state, { actor, interactive, tokens }) {
    const top3 = drawFromDeck(state, 3);
    if (top3.length === 0) return;
    tokens.push(`k^3: V(${top3.map(cardCode).join(',')})`);
    if (interactive && actor.isHuman && top3.length >= 2) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'OMNISCIENT_HAND_PICK',
        seat: actor.id,
        count: 1,
        zone: 'temp',
        cards: top3.map(cardCode),
        candidates: top3.map(cardCode),
        title: 'Omniscient Eye — Choose 1 of Top 3 for Hand (Next Best Tucks to Bag, 3rd to Grave)'
      });
      return;
    }
    const maxP = actor.mods?.maxBag || 3;
    // Pick best Bag card first, then best Hand card, discard 3rd
    const bagIdx = actor.bag.length < maxP
      ? top3.findIndex(c => c.type === 'minor' && (c.rank === actor.seq || c.rank === 10 || c.rank <= actor.seq))
      : -1;
    let bagCard = null;
    if (bagIdx !== -1) {
      bagCard = top3.splice(bagIdx, 1)[0];
      actor.bag.push(bagCard);
      actor.mods.addedDeckToBag = true;
      tokens.push(`${pCode(actor.id)}: +/${cardCode(bagCard)}`);
    }
    if (top3.length > 0) {
      top3.sort((a, b) => (b.rank || 10) - (a.rank || 10));
      const handCard = top3.shift();
      actor.hand.push(handCard);
      trackGainedCards(actor, handCard);
      tokens.push(`${pCode(actor.id)}: +${cardCode(handCard)}`);
    }
    if (top3.length > 0) {
      state.grave.unshift(...top3);
      tokens.push(`g+: ${top3.map(cardCode).join(',')}`);
    }
  },

  // ======================= PATHWAY 10: WHEEL OF FORTUNE (MONSTER) =======================
  // P10S9 Monster: Peek top 2 of Deck, choose 1 to replace Trump Card (other stays on top)
  z10q9_monster(state, { actor, interactive, tokens }) {
    const peek = drawFromDeck(state, 2);
    if (peek.length === 0) return;
    if (interactive && actor.isHuman && peek.length >= 2) {
      const codes = peek.map(cardCode);
      state.revealed[`deck_top_for_${actor.id}`] = codes;
      tokens.push(`k^2: V(${codes.join(',')})`);
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'MONSTER_TRUMP_PICK',
        seat: actor.id,
        count: 1,
        zone: 'temp',
        cards: codes,
        candidates: codes,
        title: 'Monster (Sixth Sense) — Pick 1 of the Top 2 Deck Cards to Become the New Trump Card'
      });
      return;
    }
    const handSuits = new Set(actor.hand.map(getCardSuit));
    const matchIdx = peek.findIndex(c => handSuits.has(getCardSuit(c)));
    const newT = matchIdx !== -1 ? peek.splice(matchIdx, 1)[0] : peek.shift();
    if (peek.length > 0) state.deck.unshift(...peek);
    if (state.trumpCard) state.deck.push(state.trumpCard);
    state.trumpCard = newT;
    state.roundMods.trumpChanged = true;
    tokens.push(`T=${cardCode(newT)}`);
  },

  // P10S8 Robot: Draw 2 if you hold a Number Pair OR 2 consecutive numbers (else draw 1)
  z10q8_robot(state, { actor, tokens }) {
    const ok = hasPairOrRunInHand(actor.hand);
    drawForPlayer(state, actor, ok ? 2 : 1, tokens);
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
  },

  z10q5_winner(state, { actor, tokens }) {
    actor.mods.jackpotBoost = true;
    tokens.push('+4 Trump');
  },

  // P10S4 Misfortune Mage: Force target opponent to discard their highest non-10 card (no replacement!) & YOU draw 1!
  z10q4_misfortune_mage(state, { actor, target, tokens }) {
    if (!target || target.hand.length === 0) return;
    if (!target.mods?.handImmune && !state.roundMods.globalImmunity && !(target.mods?.sunFloor && target.hand.length <= 3)) {
      const nonTens = target.hand.filter(c => !(c.type === 'minor' && c.rank === 10));
      const pool = nonTens.length > 0 ? nonTens : target.hand;
      const highest = [...pool].sort((a, b) => (b.rank || 10) - (a.rank || 10))[0];
      if (highest) {
        removeCardFromZone(target.hand, highest.uid);
        state.grave.unshift(highest);
        target.lostCardThisRound = true;
        actor.mods.landedHandHit = (actor.mods.landedHandHit || 0) + 1;
        tokens.push(`${pCode(target.id)}: -${cardCode(highest)}`);
      }
    }
    const drawn = drawForPlayer(state, actor, 1, tokens);
    trackGainedCards(actor, drawn);
  },

  // P10S3 Chaoswalker: Swap Trump Card with top of Deck; reveal Hand cards matching new Trump Suit and draw that many!
  z10q3_chaoswalker(state, { actor, tokens }) {
    const drawn = drawFromDeck(state, 1);
    if (drawn[0]) {
      if (state.trumpCard) state.deck.push(state.trumpCard);
      state.trumpCard = drawn[0];
      state.roundMods.trumpChanged = true;
      tokens.push(`T=${cardCode(drawn[0])}`);
    }
    const ts = getCardSuit(state.trumpCard);
    const matching = ts ? actor.hand.filter(c => getCardSuit(c) === ts) : [];
    if (matching.length > 0) {
      tokens.push(`${pCode(actor.id)}: V(${matching.map(cardCode).join(',')})`);
      drawForPlayer(state, actor, matching.length, tokens);
    }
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
    trackGainedCards(actor, kept);
    for (const t of trashed) state.grave.unshift(t);
    if (kept.length > 0) tokens.push(`${pCode(actor.id)}: ${kept.map(c => '+' + cardCode(c)).join(',')}`);
    if (trashed.length > 0) tokens.push(`g+: ${trashed.map(cardCode).join(',')}`);
  },

  z10q1_snake_of_mercury(state, { actor, tokens }) {
    for (const tp of state.trickPlays || []) {
      const owner = state.players[tp.playerId];
      if (owner && tp.card) owner.hand.push(tp.card);
    }
    state.trickPlays = [];
    state.trickTurnIdx = 0;
    if (state.trickOrder?.length > 0) state.activeSeat = state.trickOrder[0];
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('reboot');
  }
};

export { applyTrickPenaltyNow, selfDiscardHelper, abilityBagAttack, abilityRandomDiscard };
