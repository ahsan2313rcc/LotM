/**
 * Unified LoTM Game Engine — Sequence Ability Handlers for Pathways 11–21 (99 unique abilities, v2.2).
 * All free-click auto-digests removed — tactical acting conditions live in src/engine/acting.js!
 */
import { getCardSuit } from '../data/constants.js';
import { cardCode, isNumberCard, isFaceCard } from '../utils/cards.js';
import { pCode } from '../utils/netlist.js';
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
import { applyBagAttack, applyHandDiscard } from './suits.js';
import { enqueuePending } from './chaos.js';
import { applyTrickPenaltyNow, selfDiscardHelper, abilityBagAttack, abilityRandomDiscard } from './abilitiesA.js';

function pickBestTuckCard(player) {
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

export const ABILITIES_B = {
  // ======================= PATHWAY 11: JUSTICE (VISIONARY) =======================
  z11q9_spectator(state, { actor, tokens }) {
    if (!actor.playedAttackThisRound) {
      drawForPlayer(state, actor, 1, tokens);
    } else {
      tokens.push('noDraw(attacked)');
    }
  },

  z11q8_telepathist(state, { actor, target, tokens }) {
    if (!target || target.hand.length === 0) return;
    const ts = getCardSuit(state.trumpCard);
    const pool = [...target.hand];
    const revealed = [];
    let matches = 0;
    for (let k = 0; k < Math.min(2, pool.length); k++) {
      const rIdx = randInt(state, pool.length);
      const rev = pool.splice(rIdx, 1)[0];
      revealed.push(rev);
      if (ts && getCardSuit(rev) === ts) matches++;
    }
    state.revealed[`telepath_${target.id}_for_${actor.id}`] = revealed.map(cardCode);
    tokens.push(`${pCode(target.id)}: V(${revealed.map(cardCode).join(',')})`);
    if (matches > 0) {
      actor.mods.telepathRevealedTrump = true;
      drawForPlayer(state, actor, 1, tokens); // Capped at 1 for balance
    }
  },

  z11q7_psychiatrist(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    const res = applyHandDiscard(state, {
      actor,
      target,
      count: 1,
      isRandom: false,
      ignoreQueen: true,
      allowHumanChoose: interactive && target.isHuman,
      autoResolveInterrupts: true,
      tokens
    });
    if (res.needsChoice) enqueuePending(state, res.needsChoice);
  },

  z11q6_hypnotist(state, { actor, target, tokens }) {
    if (target && target.hand.length >= 5 && !target.mods?.handImmune && !state.roundMods.globalImmunity) {
      const idx = randInt(state, target.hand.length);
      const stolen = target.hand.splice(idx, 1)[0];
      actor.hand.push(stolen);
      trackGainedCards(actor, stolen);
      target.lostCardThisRound = true;
      actor.mods.landedHandHit = (actor.mods.landedHandHit || 0) + 1;
      tokens.push(`${pCode(target.id)}: -${cardCode(stolen)}s>${pCode(actor.id)}`);
    } else {
      drawForPlayer(state, actor, 1, tokens);
    }
  },

  z11q5_dreamwalker(state, { actor, target, interactive, tokens }) {
    if (!target || target.mods?.bagImmune || target.mods?.bagConcealed) return;
    const myPool = actor.bag.filter(c => !isCardExiled(actor, c));
    const oppPool = target.bag.filter(c => !isCardExiled(target, c));
    if (myPool.length === 0 || oppPool.length === 0) return;
    if (interactive && actor.isHuman && myPool.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'BAG_SWAP_OPP_BAG',
        seat: actor.id,
        targetId: target.id,
        count: 1,
        zone: 'bag',
        candidates: myPool.map(cardCode),
        title: `Dreamwalker (Dream Swap) — Choose 1 of Your Bag Cards to Swap with ${target.name}'s Bag`
      });
      return;
    }
    const aC = myPool[randInt(state, myPool.length)];
    const tC = oppPool[randInt(state, oppPool.length)];
    removeCardFromZone(actor.bag, aC.uid);
    removeCardFromZone(target.bag, tC.uid);
    actor.bag.push(tC);
    target.bag.push(aC);
    tokens.push(`${pCode(actor.id)}/B(${cardCode(aC)})↔${pCode(target.id)}/B(${cardCode(tC)})`);
  },

  z11q4_manipulator(state, { actor, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    for (const o of others) {
      if (o.hand.length > 0) {
        const rev = o.hand[randInt(state, o.hand.length)];
        state.revealed[`hand1_${o.id}_for_${actor.id}`] = [cardCode(rev)];
        tokens.push(`${pCode(o.id)}: V(${cardCode(rev)})`);
      }
    }
    const richest = [...others].sort((a, b) => b.hand.length - a.hand.length)[0];
    if (richest) {
      const res = applyHandDiscard(state, { actor, target: richest, count: 1, allowHumanChoose: interactive && richest.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
    }
  },

  z11q3_dream_weaver(state, { actor, target, tokens }) {
    if (!target) return;
    applyTrickPenaltyNow(state, target, 3);
    actor.mods.dreamWeaverTargetId = target.id;
    tokens.push(`${pCode(target.id)}: -3`);
  },

  // P11S2 Discerner: Reveal opponent's Hand & SWAP 1 of your Hand cards with their Trump-suited card (or random)
  z11q2_discerner(state, { actor, target, interactive, tokens }) {
    if (!target || target.hand.length === 0) return;
    state.revealed[`hand_${target.id}_for_${actor.id}`] = target.hand.map(cardCode);
    tokens.push(`${pCode(target.id)}: V(${target.hand.map(cardCode).join(',')})`);
    if (actor.hand.length === 0 || target.mods?.handImmune || state.roundMods.globalImmunity) return;
    const ts = getCardSuit(state.trumpCard);
    let idx = ts ? target.hand.findIndex(c => getCardSuit(c) === ts) : -1;
    if (idx === -1) idx = randInt(state, target.hand.length);
    const targetCard = target.hand[idx];
    if (interactive && actor.isHuman && actor.hand.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'DISCERNER_SWAP',
        seat: actor.id,
        targetId: target.id,
        takeCode: cardCode(targetCard),
        revealCards: target.hand.map(cardCode),
        count: 1,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        title: `Discerner — Choose 1 Hand Card to Swap for ${target.name}'s ${cardCode(targetCard)}`
      });
      return;
    }
    const taken = target.hand.splice(idx, 1)[0];
    const gIdx = pickWorstCardIdx(actor.hand, actor.seq);
    const given = actor.hand.splice(gIdx, 1)[0];
    actor.hand.push(taken);
    target.hand.push(given);
    trackGainedCards(actor, taken);
    tokens.push(`${pCode(actor.id)}↔${pCode(target.id)} H(${cardCode(given)}↔${cardCode(taken)})`);
  },

  // P11S1 Author: Declare the winner of the trick before resolution; if it comes true, tuck the Trump Card into your Bag!
  z11q1_author(state, { actor, interactive, tokens }) {
    const active = state.players.filter(p => !p.skippedThisRound);
    if (active.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'MODE_CHOICE',
        subtype: 'AUTHOR_PREDICT',
        seat: actor.id,
        options: active.map(p => ({ key: String(p.id), label: `Predict ${p.name} wins this trick` })),
        title: 'Author (Reasonable Development) — Declare the Trick Winner (Tuck Trump Card into Bag if True)'
      });
      return;
    }
    // AI predicts itself if holding a 10 or high Trump/8+, else predicts opponent
    const ts = getCardSuit(state.trumpCard);
    const strongHand = actor.hand.some(c => c.type === 'minor' && (c.rank === 10 || (c.suit === ts && c.rank >= 6) || c.rank >= 8));
    const opp = active.find(p => p.id !== actor.id) || actor;
    const predId = strongHand ? actor.id : opp.id;
    actor.mods.authorPredictedWinnerId = predId;
    tokens.push(`scriptWin(${pCode(predId)})`);
  },

  // ======================= PATHWAY 12: THE HANGED MAN (SECRETS SUPPLIANT) =======================
  z12q9_secrets_suppliant(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Secrets Suppliant: Discard 1 Hand card to draw 2 from Deck.', {
      type: 'DRAW_N',
      actorId: actor.id,
      count: 2
    });
    if (deferred) return;
    drawForPlayer(state, actor, 2, tokens);
  },

  z12q8_listener(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const top4Before = state.grave.slice(0, 4).map(cardCode);
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Listener: Discard 1 Hand card to take any card from top 4 of Grave (+1 draw if ≤3 Hand).', {
      type: 'LISTENER_GRAVE_PICK',
      actorId: actor.id,
      candidates: top4Before,
      lowHandDraw: 3
    });
    if (deferred) return;
    const pool = top4Before.map(code => state.grave.find(c => cardCode(c) === code)).filter(Boolean);
    if (pool.length > 0) {
      const best = [...pool].sort((a, b) => (b.rank || 10) - (a.rank || 10))[0];
      removeCardFromZone(state.grave, best.uid);
      actor.hand.push(best);
      actor.mods.pulledFromGrave = true;
      trackGainedCards(actor, best);
      tokens.push(`${pCode(actor.id)}: +${cardCode(best)}g`);
    }
    if (actor.hand.length <= 3) drawForPlayer(state, actor, 1, tokens);
  },

  // P12S7 Shadow Ascetic: Discard 1 Hand card to dodge all attacks this round AND draw 1 at round end!
  z12q7_shadow_ascetic(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Shadow Ascetic: Discard 1 Hand card to gain Immunity this round & draw 1 at round end.', {
      type: 'SET_MODS',
      actorId: actor.id,
      mods: { handImmune: true, bagImmune: true, shadowAsceticEndDraw: true }
    });
    if (deferred) return;
    actor.mods.handImmune = true;
    actor.mods.bagImmune = true;
    actor.mods.shadowAsceticEndDraw = true;
    tokens.push('imm, endDraw1');
  },

  // P12S6 Rose Bishop: Discard 1 Hand card to pull ANY 1 numbered card from top 5 of Grave directly into Bag (else draw 1)!
  z12q6_rose_bishop(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const maxP = actor.mods?.maxBag || 3;
    const top5Nums = state.grave.slice(0, 5).filter(isNumberCard).map(cardCode);
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Rose Bishop: Discard 1 Hand card to pull 1 numbered card from top 5 of Grave into Bag (else draw 1).', {
      type: 'ROSE_BISHOP_BAG_PICK',
      actorId: actor.id,
      candidates: top5Nums
    });
    if (deferred) return;
    const pool = actor.bag.length < maxP ? state.grave.slice(0, 5).filter(isNumberCard) : [];
    if (pool.length > 0) {
      const pick = pool.find(c => c.rank === actor.seq || c.rank === 10 || c.rank <= actor.seq) || pool[0];
      removeCardFromZone(state.grave, pick.uid);
      actor.bag.push(pick);
      actor.mods.pulledFromGrave = true;
      tokens.push(`${pCode(actor.id)}: +/${cardCode(pick)}g`);
    } else {
      drawForPlayer(state, actor, 1, tokens);
    }
  },

  z12q5_shepherd(state, { actor, tokens }) {
    if (state.grave.length > 0) {
      const c = state.grave.shift();
      actor.hand.push(c);
      actor.mods.pulledFromGrave = true;
      trackGainedCards(actor, c);
      tokens.push(`${pCode(actor.id)}: +${cardCode(c)}g`);
    }
    if (actor.hand.length <= 3) drawForPlayer(state, actor, 1, tokens);
    actor.mods.mathLeeway = Math.max(actor.mods.mathLeeway || 0, 2);
    tokens.push('±2math');
  },

  z12q4_black_knight(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Black Knight: Discard 1 Hand card (+1 draw if ≤3 Hand) for +2 trick value & Bag Wildcard.', {
      type: 'SET_MODS',
      actorId: actor.id,
      mods: { darkSubBonus: true, trickBonusAdd: 2 },
      lowHandDraw: 3
    });
    if (deferred) return;
    actor.mods.darkSubBonus = true;
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    if (actor.hand.length <= 3) drawForPlayer(state, actor, 1, tokens);
    tokens.push('darkSubWild, +2');
  },

  z12q3_trinity_templar(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Trinity Templar: Discard 1 Hand card so EVERY opponent discards 1 and draw 2.', {
      type: 'BLOOD_RITUAL_RESOLVE',
      actorId: actor.id,
      drawCount: 2
    });
    if (deferred) return;
    for (const o of getActiveOpponents(state, actor.id)) {
      const res = applyHandDiscard(state, { actor, target: o, count: 1, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
    }
    drawForPlayer(state, actor, 2, tokens);
  },

  z12q2_profane_presbyter(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Profane Presbyter: Discard 1 Hand card to draw 1 and turn next trick card into a Trump 10.', {
      type: 'SET_MODS',
      actorId: actor.id,
      mods: { degenerateTen: true },
      drawCount: 1
    });
    if (deferred) return;
    actor.mods.degenerateTen = true;
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('next=T10');
  },

  z12q1_dark_angel(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Dark Angel: Discard 1 Hand card to pull a Major Arcana from Grave (or draw 2).', {
      type: 'GRAVE_MAJOR_PICK',
      actorId: actor.id,
      fallbackDraw: 2
    });
    if (deferred) return;
    const majors = state.grave.filter(c => c.type === 'major');
    if (majors.length > 0) {
      removeCardFromZone(state.grave, majors[0].uid);
      actor.hand.push(majors[0]);
      actor.mods.pulledFromGrave = true;
      trackGainedCards(actor, majors[0]);
      tokens.push(`${pCode(actor.id)}: +${cardCode(majors[0])}g`);
    } else {
      drawForPlayer(state, actor, 2, tokens);
    }
  },

  // ======================= PATHWAY 13: DEATH (CORPSE COLLECTOR) =======================
  // P13S9 Corpse Collector: Reveal top 3 of Deck, put them into Grave in any order, gain +2 trick value when matching top Grave suit!
  z13q9_corpse_collector(state, { actor, interactive, tokens }) {
    const top3 = drawFromDeck(state, 3);
    if (top3.length === 0) return;
    tokens.push(`k^3: V(${top3.map(cardCode).join(',')})`);
    actor.mods.corpseTopGraveBonus = 2;
    if (interactive && actor.isHuman && top3.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'CORPSE_GRAVE_TOP',
        seat: actor.id,
        count: 1,
        zone: 'temp',
        cards: top3.map(cardCode),
        candidates: top3.map(cardCode),
        title: 'Corpse Collector — Choose Which Card Sits on Top of Grave (+2 Trick Value Matching Its Suit)'
      });
      return;
    }
    // AI puts the card whose suit matches one of its Hand cards on TOP of the Grave!
    const handSuits = new Set(actor.hand.map(getCardSuit));
    const bestIdx = top3.findIndex(c => c.type === 'minor' && handSuits.has(c.suit));
    if (bestIdx > 0) {
      const chosen = top3.splice(bestIdx, 1)[0];
      top3.unshift(chosen);
    }
    // Unshift in reverse so top3[0] ends up at state.grave[0]!
    for (let i = top3.length - 1; i >= 0; i--) state.grave.unshift(top3[i]);
    tokens.push(`g+: ${top3.map(cardCode).join(',')}, +2(matchG^)`);
  },

  z13q8_gravedigger(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0 || state.grave.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'EXHUME_SWAP',
        seat: actor.id,
        count: 1,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        title: `Gravedigger — Swap 1 Hand Card with Top of Grave (${cardCode(state.grave[0])})`
      });
      return;
    }
    const idx = pickWorstCardIdx(actor.hand, actor.seq);
    const h = actor.hand.splice(idx, 1)[0];
    const g = state.grave.shift();
    actor.hand.push(g);
    actor.mods.pulledFromGrave = true;
    trackGainedCards(actor, g);
    state.grave.unshift(h);
    tokens.push(`${pCode(actor.id)}: -${cardCode(h)}, +${cardCode(g)}g`);
  },

  z13q7_spirit_medium(state, { actor, interactive, tokens }) {
    const faces = state.grave.filter(isFaceCard);
    if (faces.length > 0) {
      if (interactive && actor.isHuman && faces.length > 1) {
        enqueuePending(state, {
          type: 'CHOOSE_CARD',
          subtype: 'GRAVE_TO_HAND',
          seat: actor.id,
          count: 1,
          zone: 'grave',
          candidates: faces.map(cardCode),
          title: 'Spirit Medium — Pull Any Face Card from Grave'
        });
        return;
      }
      const f = faces[0];
      removeCardFromZone(state.grave, f.uid);
      actor.hand.push(f);
      actor.mods.pulledFromGrave = true;
      trackGainedCards(actor, f);
      tokens.push(`${pCode(actor.id)}: +${cardCode(f)}g`);
    } else if (state.grave.length > 0) {
      const top = state.grave.shift();
      actor.hand.push(top);
      actor.mods.pulledFromGrave = true;
      trackGainedCards(actor, top);
      tokens.push(`${pCode(actor.id)}: +${cardCode(top)}g`);
    }
  },

  z13q6_spirit_guide(state, { actor, tokens }) {
    const hadDeepGrave = state.grave.length >= 4;
    if (hadDeepGrave) actor.mods.spiritGuideDeepGrave = true;
    if (state.grave.length > 0) {
      const c = state.grave.shift();
      actor.hand.push(c);
      actor.mods.pulledFromGrave = true;
      trackGainedCards(actor, c);
      tokens.push(`${pCode(actor.id)}: +${cardCode(c)}g`);
    }
    if (hadDeepGrave) {
      drawForPlayer(state, actor, 1, tokens);
    }
  },

  z13q5_gatekeeper(state, { actor, interactive, tokens }) {
    const ts = getCardSuit(state.trumpCard);
    const matching = state.grave.filter(c => c.type === 'minor' && (!ts || getCardSuit(c) === ts));
    if (matching.length === 0) return;
    if (interactive && actor.isHuman && matching.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'GRAVE_TO_HAND',
        seat: actor.id,
        count: 1,
        zone: 'grave',
        candidates: matching.map(cardCode),
        title: 'Gatekeeper — Pull Any Trump-Suited Minor Arcana from Grave'
      });
      return;
    }
    const best = [...matching].sort((a, b) => (b.rank || 0) - (a.rank || 0))[0];
    removeCardFromZone(state.grave, best.uid);
    actor.hand.push(best);
    actor.mods.pulledFromGrave = true;
    trackGainedCards(actor, best);
    tokens.push(`${pCode(actor.id)}: +${cardCode(best)}g`);
  },

  z13q4_undying(state, { actor, tokens }) {
    const pulled = [];
    for (let i = 0; i < 2 && state.grave.length > 0; i++) {
      const c = state.grave.shift();
      actor.hand.push(c);
      pulled.push(c);
    }
    if (pulled.length > 0) {
      actor.skipNextTurn = false;
      actor.mods.pulledFromGrave = true;
      trackGainedCards(actor, pulled);
      tokens.push(`${pCode(actor.id)}: ${pulled.map(c => '+' + cardCode(c) + 'g').join(',')}`);
    }
  },

  z13q3_ferryman(state, { actor, target, tokens }) {
    if (!target || target.mods?.bagImmune || target.mods?.bagConcealed || state.grave.length === 0) return;
    const pool = target.bag.filter(c => !isCardExiled(target, c));
    if (pool.length === 0) return;
    const tCard = pool[randInt(state, pool.length)];
    removeCardFromZone(target.bag, tCard.uid);
    const gTop = state.grave.shift();
    target.bag.push(gTop);
    state.grave.unshift(tCard);
    tokens.push(`${pCode(target.id)}: -/${cardCode(tCard)}, +/${cardCode(gTop)}g`);
  },

  z13q2_death_consul(state, { actor, tokens }) {
    const bonus = Math.min(3, Math.floor(state.grave.length / 3));
    if (bonus > 0) {
      actor.mods.trickBonus = (actor.mods.trickBonus || 0) + bonus;
      tokens.push(`+${bonus}`);
    } else {
      tokens.push('+0(grave<3)');
    }
  },

  z13q1_pale_emperor(state, { actor, tokens }) {
    const maxP = actor.mods?.maxBag || 3;
    const added = [];
    for (let i = 0; i < 2 && actor.bag.length < maxP; i++) {
      const idx = state.grave.findIndex(isNumberCard);
      if (idx === -1) break;
      const c = state.grave.splice(idx, 1)[0];
      actor.bag.push(c);
      added.push(c);
    }
    if (added.length > 0) {
      actor.mods.pulledFromGrave = true;
      tokens.push(`${pCode(actor.id)}: ${added.map(c => '+/' + cardCode(c) + 'g').join(',')}`);
    }
  },

  // ======================= PATHWAY 14: TEMPERANCE (CHAINED) =======================
  // P14S9 Prisoner (Reworked): Vow Restraint (no Swords/Wands attacks this round) to draw 2 cards immediately!
  z14q9_prisoner(state, { actor, tokens }) {
    actor.mods.prisonerRestraint = true;
    drawForPlayer(state, actor, 2, tokens);
    tokens.push('restraint(noAtk)');
  },

  z14q8_lunatic(state, { actor, tokens }) {
    actor.mods.doubleAttackSuit = true;
    tokens.push('doubleSwordWand');
  },

  z14q7_werewolf(state, { actor, tokens }) {
    const b = actor.hand.length <= 4 ? 3 : 2;
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + b;
    actor.mods.werewolfWinDraw = true;
    tokens.push(`+${b}, winDraw`);
  },

  z14q6_zombie(state, { actor, tokens }) {
    actor.mods.zombieShield = true;
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('zombieShield(≤6)');
  },

  // P14S5 Wraith: Possession — target opponent must play their next trick card randomly (or reveal Hand), draw 1 if they lose trick!
  z14q5_wraith(state, { actor, target, tokens }) {
    if (!target) return;
    if (!target.mods?.purifyShield) {
      target.mods.possessedRandomPlay = true;
      actor.mods.wraithTargetId = target.id;
      if (target.hand.length > 0) {
        state.revealed[`hand_${target.id}_for_${actor.id}`] = target.hand.map(cardCode);
      }
      tokens.push(`${pCode(target.id)}: possessed(randPlay)`);
    }
  },

  // P14S4 Puppet (Balance buff: removed self-discard penalty to fix Chained's 0.96 Mental Breaks!)
  z14q4_puppet(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    abilityBagAttack(state, { actor, target, count: 1, interactive, tokens });
    const res = applyHandDiscard(state, { actor, target, count: 1, allowHumanChoose: interactive && target.isHuman, autoResolveInterrupts: true, tokens });
    if (res.needsChoice) enqueuePending(state, res.needsChoice);
  },

  z14q3_disciple_of_silence(state, { actor, target, tokens }) {
    if (target && !target.mods?.purifyShield) {
      target.abilityUsed = true;
      target.mods.silenced = true;
      tokens.push(`${pCode(target.id)}: silenced`);
    }
    drawForPlayer(state, actor, 1, tokens);
  },

  z14q2_ancient_bane(state, { actor, interactive, tokens }) {
    for (const o of getActiveOpponents(state, actor.id)) {
      if (o.hand.length >= 5) {
        const res = applyHandDiscard(state, { actor, target: o, count: 1, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
      }
    }
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    tokens.push('+2');
  },

  // P14S1 Abomination (Balance buff: draws 1 card before tucking up to 2 into limit-5 Bag)
  z14q1_abomination(state, { actor, interactive, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
    actor.mods.maxBag = 5;
    tokens.push('maxBag=5');
    const canTuck = Math.min(2, actor.hand.length, 5 - actor.bag.length);
    if (canTuck <= 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'TUCK_TO_BAG',
        seat: actor.id,
        count: canTuck,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        title: `Abomination — Tuck ${canTuck} Extra Card(s) into Bag (Limit 5)`
      });
      return;
    }
    const tucked = [];
    for (let i = 0; i < canTuck && actor.hand.length > 0 && actor.bag.length < 5; i++) {
      const idx = pickBestTuckCard(actor);
      const c = actor.hand.splice(idx, 1)[0];
      actor.bag.push(c);
      actor.mods.tuckedThisRound = (actor.mods.tuckedThisRound || 0) + 1;
      tucked.push(c);
    }
    if (tucked.length > 0) tokens.push(`${pCode(actor.id)}: ${tucked.map(c => '+/' + cardCode(c)).join(',')}`);
  },

  // ======================= PATHWAY 15: THE DEVIL (ABYSS) =======================
  z15q9_criminal(state, { actor, target, tokens }) {
    if (!target || target.mods?.handImmune || state.roundMods.globalImmunity) return;
    if (target.mods?.sunFloor && target.hand.length <= 3) return;
    const nums = target.hand.filter(isNumberCard).sort((a, b) => b.rank - a.rank);
    if (nums.length > 0) {
      const highest = nums[0];
      removeCardFromZone(target.hand, highest.uid);
      state.grave.unshift(highest);
      target.lostCardThisRound = true;
      actor.mods.landedHandHit = (actor.mods.landedHandHit || 0) + 1;
      tokens.push(`${pCode(target.id)}: -${cardCode(highest)}`);
    }
  },

  z15q8_unwinged_angel(state, { actor, tokens }) {
    actor.mods.shieldOnce = true;
    tokens.push('shieldOnce');
  },

  z15q7_serial_killer(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    const lowHand = target.hand.length <= 3;
    abilityBagAttack(state, { actor, target, count: lowHand ? 2 : 1, interactive, tokens });
  },

  z15q6_devil(state, { actor, target, interactive, tokens }) {
    if (!target || state.roundMods.globalImmunity) return;
    if (target.hand.length > 0 && !target.mods?.handImmune) {
      const idx = randInt(state, target.hand.length);
      const stolen = target.hand.splice(idx, 1)[0];
      actor.hand.push(stolen);
      trackGainedCards(actor, stolen);
      target.lostCardThisRound = true;
      actor.mods.landedHandHit = (actor.mods.landedHandHit || 0) + 1;
      tokens.push(`${pCode(target.id)}: -${cardCode(stolen)}s>${pCode(actor.id)}`);
    } else {
      abilityBagAttack(state, { actor, target, count: 1, interactive, tokens });
    }
  },

  // P15S5 Desire Apostle: Temptation — Target opponent chooses: discard 1 Hand card OR let you draw 2!
  z15q5_desire_apostle(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    if (interactive && target.isHuman && target.hand.length > 0) {
      enqueuePending(state, {
        type: 'MODE_CHOICE',
        subtype: 'TEMPTATION_CHOICE',
        seat: target.id,
        casterId: actor.id,
        options: [
          { key: 'discard', label: 'Discard 1 Hand card' },
          { key: 'draw2', label: `Let ${actor.name} draw 2 cards` }
        ],
        title: `Desire Apostle (Temptation) — Choose Penalty vs ${actor.name}`
      });
      return;
    }
    if (target.hand.length >= 2 && !target.mods?.handImmune) {
      applyHandDiscard(state, { actor, target, count: 1, autoResolveInterrupts: true, tokens });
    } else {
      drawForPlayer(state, actor, 2, tokens);
      tokens.push('temptation(+2)');
    }
  },

  z15q4_demon(state, { actor, interactive, tokens }) {
    for (const o of getActiveOpponents(state, actor.id)) {
      if (o.hand.length > 5) {
        const diff = o.hand.length - 5;
        const res = applyHandDiscard(state, { actor, target: o, count: diff, ignoreQueen: true, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
      }
    }
  },

  z15q3_blatherer(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    const cnt = target.hand.length >= 5 ? 2 : 1;
    abilityRandomDiscard(state, { actor, target, count: cnt, interactive, tokens });
  },

  z15q2_bloody_archduke(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Bloody Archduke: Discard 1 Hand card to smash Bags of opponents with ≤5 Hand.', {
      type: 'MASSACRE_RESOLVE',
      actorId: actor.id
    });
    if (deferred) return;
    for (const o of getActiveOpponents(state, actor.id)) {
      if (o.hand.length <= 5) {
        abilityBagAttack(state, { actor, target: o, count: 1, interactive, tokens });
      }
    }
  },

  z15q1_filthy_monarch(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    const res = applyHandDiscard(state, { actor, target, count: 2, isRandom: false, allowHumanChoose: interactive && target.isHuman, autoResolveInterrupts: true, tokens });
    if (res.needsChoice) {
      enqueuePending(state, {
        ...res.needsChoice,
        afterEffect: { type: 'FILTHY_MONARCH_CHECK', actorId: actor.id, targetId: target.id }
      });
      return;
    }
    if (target.hand.length === 0) {
      drawForPlayer(state, actor, 2, tokens);
      const maxP = actor.mods?.maxBag || 3;
      if (actor.bag.length < maxP && actor.hand.length > 0) {
        const idx = pickBestTuckCard(actor);
        const tucked = actor.hand.splice(idx, 1)[0];
        actor.bag.push(tucked);
        tokens.push(`${pCode(actor.id)}: +/${cardCode(tucked)}`);
      }
    }
  },

  // ======================= PATHWAY 16: THE TOWER (PARAGON) =======================
  z16q9_savant(state, { actor, tokens }) {
    actor.mods.savantSubtract = true;
    tokens.push('savantSub');
  },

  z16q8_archaeologist(state, { actor, interactive, tokens }) {
    const n = Math.min(3, state.deck.length);
    if (n === 0) {
      drawForPlayer(state, actor, 1, tokens);
      return;
    }
    const bottom = state.deck.splice(state.deck.length - n, n);
    tokens.push(`k_: V(${bottom.map(cardCode).join(',')})`);
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'EXCAVATE_BOTTOM',
        seat: actor.id,
        count: 1,
        zone: 'temp',
        cards: bottom.map(cardCode),
        candidates: bottom.map(cardCode),
        title: 'Archaeologist — Choose 1 of Bottom 3 Deck Cards'
      });
      return;
    }
    bottom.sort((a, b) => (b.rank || 10) - (a.rank || 10));
    const pick = bottom.shift();
    actor.hand.push(pick);
    trackGainedCards(actor, pick);
    state.deck.push(...bottom);
    tokens.push(`${pCode(actor.id)}: +${cardCode(pick)}`);
  },

  z16q7_appraiser(state, { actor, tokens }) {
    const hasFace = actor.hand.some(isFaceCard);
    drawForPlayer(state, actor, hasFace ? 2 : 1, tokens);
  },

  z16q6_artisan(state, { actor, tokens }) {
    const hasFace = actor.hand.some(isFaceCard);
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + (hasFace ? 2 : 1);
    drawForPlayer(state, actor, 1, tokens);
    tokens.push(hasFace ? '+2(face)' : '+1');
  },

  z16q5_astronomer(state, { actor, tokens }) {
    actor.mods.astronomerWild = true;
    tokens.push('astroWild');
  },

  // P16S4 Alchemist: Philosopher's Alloy — Convert 1 Face Card in your Bag into a wildcard Number (1–9) for Ascension this turn!
  z16q4_alchemist(state, { actor, tokens }) {
    actor.mods.alchemistFaceWild = true;
    tokens.push('faceBagWild(1-9)');
  },

  z16q3_arcane_scholar(state, { actor, interactive, tokens }) {
    const faces = state.grave.filter(isFaceCard);
    if (faces.length === 0) {
      drawForPlayer(state, actor, 1, tokens);
      return;
    }
    if (interactive && actor.isHuman && faces.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'GRAVE_TO_HAND',
        seat: actor.id,
        count: 1,
        zone: 'grave',
        candidates: faces.map(cardCode),
        title: 'Arcane Scholar — Pull Any Face Card from Grave'
      });
      return;
    }
    const f = faces[0];
    removeCardFromZone(state.grave, f.uid);
    actor.hand.push(f);
    actor.mods.pulledFromGrave = true;
    trackGainedCards(actor, f);
    tokens.push(`${pCode(actor.id)}: +${cardCode(f)}g`);
  },

  z16q2_knowledge_moor(state, { actor, tokens }) {
    actor.mods.knowledgeMoorKing = true;
    tokens.push('kingWin10');
  },

  z16q1_illuminator(state, { actor, tokens }) {
    actor.mods.handAscend = true;
    tokens.push('handAscend');
  },

  // ======================= PATHWAY 17: THE STAR (DARKNESS) =======================
  z17q9_sleepless(state, { actor, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
    actor.mods.nightOwlLastBonus = (actor.mods.nightOwlLastBonus || 0) + 1;
    tokens.push('nightOwl(+1 last)');
  },

  z17q8_midnight_poet(state, { actor, target, tokens }) {
    if (!target || target.hand.length === 0 || target.mods?.handImmune || state.roundMods.globalImmunity) return;
    if (target.mods?.sunFloor && target.hand.length <= 3) return;
    const highest = [...target.hand].sort((a, b) => (b.rank || 15) - (a.rank || 15))[0];
    removeCardFromZone(target.hand, highest.uid);
    state.grave.unshift(highest);
    target.lostCardThisRound = true;
    actor.mods.landedHandHit = (actor.mods.landedHandHit || 0) + 1;
    tokens.push(`${pCode(target.id)}: -${cardCode(highest)}`);
    drawForPlayer(state, target, 1, tokens);
  },

  z17q7_nightmare(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    abilityRandomDiscard(state, { actor, target, count: 1, interactive, tokens });
  },

  // P17S6 Soul Assurer: Pacify target opponent's next Suit Action (turns it neutral) and gain +1 trick value if playing last!
  z17q6_soul_assurer(state, { actor, target, tokens }) {
    if (target && !target.mods?.purifyShield) {
      target.mods.pacifiedNextSuit = true;
      target.mods.pacifiedBy = actor.id;
      tokens.push(`${pCode(target.id)}: pacifySuit`);
    }
    actor.mods.nightOwlLastBonus = (actor.mods.nightOwlLastBonus || 0) + 1;
    tokens.push('+1(last)');
  },

  z17q5_spirit_warlock(state, { actor, tokens }) {
    actor.mods.bagImmune = true;
    actor.mods.bagConcealed = true;
    tokens.push('bagConcealed');
  },

  z17q4_nightwatcher(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    actor.mods.winsTies = true;
    tokens.push('+2, winsTies');
  },

  z17q3_horror_bishop(state, { actor, target, tokens }) {
    if (!target) return;
    if (!target.mods?.purifyShield) {
      target.mods.ascendLocked = true;
      tokens.push(`${pCode(target.id)}: ascendLock`);
    }
  },

  z17q2_servant_of_concealment(state, { actor, tokens }) {
    actor.mods.countsAsTrump = true;
    actor.mods.concealLastDraw = true;
    tokens.push('countsAsTrump, lastDraw');
  },

  z17q1_knight_of_misfortune(state, { actor, interactive, tokens }) {
    for (const o of getActiveOpponents(state, actor.id)) {
      const res = applyHandDiscard(state, { actor, target: o, count: 1, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
    }
    actor.mods.eternalNight = true;
    tokens.push('eternalNight');
  },

  // ======================= PATHWAY 18: THE MOON (APOTHECARY) =======================
  z18q9_apothecary(state, { actor, interactive, tokens }) {
    if (actor.bag.length === 0 || actor.hand.length === 0) {
      if (actor.hand.length <= 3) drawForPlayer(state, actor, 1, tokens);
      return;
    }
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'FIGURINE_SWAP',
        subtype: 'HERBALISM_SWAP',
        seat: actor.id,
        title: 'Apothecary (Herbalism) — Swap 1 Hand Card with 1 Bag Card'
      });
      return;
    }
    const pIdx = actor.bag.length - 1;
    const hIdx = pickBestTuckCard(actor);
    const fromP = actor.bag[pIdx];
    const fromH = actor.hand[hIdx];
    actor.bag[pIdx] = fromH;
    actor.hand[hIdx] = fromP;
    trackGainedCards(actor, fromP);
    tokens.push(`${pCode(actor.id)}: /B↔H(${cardCode(fromP)}↔${cardCode(fromH)})`);
    if (actor.hand.length <= 3) drawForPlayer(state, actor, 1, tokens);
  },

  // P18S8 Beast Tamer: Pull top of Grave (or draw 1 from Deck); if it's a Cup or Face Card, draw 1 extra card!
  z18q8_beast_tamer(state, { actor, tokens }) {
    let gained = null;
    if (state.grave.length > 0) {
      gained = state.grave.shift();
      actor.hand.push(gained);
      actor.mods.pulledFromGrave = true;
      tokens.push(`${pCode(actor.id)}: +${cardCode(gained)}g`);
    } else {
      gained = drawForPlayer(state, actor, 1, tokens)[0] || null;
    }
    if (gained) {
      trackGainedCards(actor, gained);
      if (gained.type === 'minor' && (gained.suit === 'cups' || isFaceCard(gained))) {
        drawForPlayer(state, actor, 1, tokens);
      }
    }
  },

  // P18S7 Vampire: Sanguine Drain — Force target opponent to reveal 1 Bag card; if Number card, +2 trick & draw 1 (if Cup, draw 2)!
  z18q7_vampire(state, { actor, target, tokens }) {
    if (!target || target.bag.length === 0 || target.mods?.bagConcealed) return;
    const rev = target.bag[randInt(state, target.bag.length)];
    state.revealed[`bag1_${target.id}_for_${actor.id}`] = [cardCode(rev)];
    tokens.push(`${pCode(target.id)}: /V(${cardCode(rev)})`);
    if (rev.type === 'minor' && rev.suit === 'cups') {
      actor.mods.vampireRevealedNum = true;
      actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
      drawForPlayer(state, actor, 2, tokens);
      tokens.push('+2');
    } else if (isNumberCard(rev)) {
      actor.mods.vampireRevealedNum = true;
      actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
      drawForPlayer(state, actor, 1, tokens);
      tokens.push('+2');
    }
  },

  // P18S6 Potions Professor: Discard 1 Cup from Hand to draw 2, then tuck 1 Hand card into Bag!
  z18q6_potions_professor(state, { actor, interactive, tokens }) {
    const maxP = actor.mods?.maxBag || 3;
    const cups = actor.hand.filter(c => c.type === 'minor' && c.suit === 'cups');
    if (interactive && actor.isHuman && cups.length > 0) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'POTIONS_CUP_DISCARD',
        seat: actor.id,
        count: 1,
        zone: 'hand',
        optional: true,
        candidates: cups.map(cardCode),
        title: 'Potions Professor — Discard 1 Cup to Draw 2 (or Skip)'
      });
      return;
    }
    if (cups.length > 0) {
      const sortedCups = [...cups].sort((a, b) => {
        const sa = a.rank === 10 ? 100 : a.rank === actor.seq ? 50 : a.rank;
        const sb = b.rank === 10 ? 100 : b.rank === actor.seq ? 50 : b.rank;
        return sa - sb;
      });
      const cup = sortedCups[0];
      removeCardFromZone(actor.hand, cup.uid);
      state.grave.unshift(cup);
      actor.mods.elixirCupDrawn = true;
      actor.mods.selfDiscarded = true;
      tokens.push(`${pCode(actor.id)}: -${cardCode(cup)}`);
      drawForPlayer(state, actor, 2, tokens);
    }
    if (actor.bag.length >= maxP || actor.hand.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'TUCK_TO_BAG',
        seat: actor.id,
        count: 1,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        title: 'Potions Professor — Tuck 1 Extra Card into Bag'
      });
      return;
    }
    const idx = pickBestTuckCard(actor);
    const c = actor.hand.splice(idx, 1)[0];
    actor.bag.push(c);
    actor.mods.tuckedThisRound = (actor.mods.tuckedThisRound || 0) + 1;
    tokens.push(`${pCode(actor.id)}: +/${cardCode(c)}`);
  },

  z18q5_scarlet_scholar(state, { actor, tokens }) {
    actor.mods.cupsAreTrump = true;
    tokens.push('cupsAreTrump');
  },

  z18q4_shaman_king(state, { actor, interactive, tokens }) {
    const movable = actor.bag.filter(c => !isCardExiled(actor, c));
    if (movable.length === 0 || state.grave.length === 0) return;
    if (interactive && actor.isHuman && movable.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'BAG_SWAP_GRAVE',
        seat: actor.id,
        count: 1,
        zone: 'bag',
        candidates: movable.map(cardCode),
        title: `Shaman King — Swap 1 Bag Card with Top of Grave (${cardCode(state.grave[0])})`
      });
      return;
    }
    const pCard = movable[movable.length - 1];
    removeCardFromZone(actor.bag, pCard.uid);
    const gTop = state.grave.shift();
    actor.bag.push(gTop);
    state.grave.unshift(pCard);
    actor.mods.pulledFromGrave = true;
    tokens.push(`${pCode(actor.id)}: -/${cardCode(pCard)}, +/${cardCode(gTop)}g`);
  },

  // P18S3 High Summoner: Peek top 4 of Deck — take ALL Face Cards into Hand and put rest back on top of Deck in any order!
  z18q3_high_summoner(state, { actor, interactive, tokens }) {
    const top4 = drawFromDeck(state, 4);
    if (top4.length === 0) return;
    state.revealed[`deck_top_for_${actor.id}`] = top4.map(cardCode);
    tokens.push(`k^4: V(${top4.map(cardCode).join(',')})`);
    const faces = top4.filter(isFaceCard);
    const rest = top4.filter(c => !isFaceCard(c));
    if (faces.length > 0) {
      actor.hand.push(...faces);
      trackGainedCards(actor, faces);
      tokens.push(`${pCode(actor.id)}: ${faces.map(f => '+' + cardCode(f)).join(',')}`);
    }
    if (interactive && actor.isHuman && rest.length >= 2) {
      state.deck.unshift(...rest);
      enqueuePending(state, {
        type: 'DECK_REORDER',
        seat: actor.id,
        count: rest.length,
        cards: rest.map(cardCode),
        title: `High Summoner — Reorder Remaining ${rest.length} Deck Cards${faces.length ? ` (Claimed ${faces.map(cardCode).join(', ')})` : ''}`
      });
      return;
    }
    // Put the rest back on top of Deck sorted with most useful on top!
    rest.sort((a, b) => (b.rank || 10) - (a.rank || 10));
    state.deck.unshift(...rest);
    if (faces.length === 0 && rest.length > 0) {
      // Gentle floor so peeking 0 faces still cycles top card cleanly if low hand
      if (actor.hand.length <= 3) drawForPlayer(state, actor, 1, tokens);
    }
  },

  z18q2_life_giver(state, { actor, tokens }) {
    drawForPlayer(state, actor, actor.hand.length <= 3 ? 2 : 1, tokens);
  },

  z18q1_beauty_goddess(state, { actor, target, tokens }) {
    let stole = false;
    if (target && !target.mods?.bagImmune) {
      const pool = target.bag.filter(c => !isCardExiled(target, c));
      if (pool.length > 0) {
        const stolen = pool[randInt(state, pool.length)];
        removeCardFromZone(target.bag, stolen.uid);
        actor.hand.push(stolen);
        trackGainedCards(actor, stolen);
        target.bagLostThisRound = true;
        actor.mods.landedBagHit = (actor.mods.landedBagHit || 0) + 1;
        tokens.push(`${pCode(target.id)}: -/${cardCode(stolen)}s>${pCode(actor.id)}`);
        stole = true;
      }
    }
    if (!stole) drawForPlayer(state, actor, 1, tokens);
  },

  // ======================= PATHWAY 19: THE SUN (BARD) =======================
  z19q9_bard(state, { actor, target, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
    if (target) drawForPlayer(state, target, 1, tokens);
  },

  z19q8_light_suppliant(state, { actor, tokens }) {
    const d = drawForPlayer(state, actor, 1, tokens);
    if (d[0]) {
      tokens.push(`k^: V(${cardCode(d[0])})`);
      if (d[0].type === 'minor' && (d[0].suit === 'cups' || d[0].suit === 'pentacles')) {
        drawForPlayer(state, actor, 1, tokens);
      }
    }
  },

  // P19S7 Solar High Priest (Balance trim: purifyShield without extra free draw)
  z19q7_solar_high_priest(state, { actor, tokens }) {
    actor.mods.purifyShield = true;
    tokens.push('purify');
  },

  z19q6_notary(state, { actor, target, interactive, tokens }) {
    if (!target || actor.hand.length === 0 || target.hand.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'NOTARY_SWAP',
        seat: actor.id,
        recipientId: target.id,
        count: 1,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        title: `Notary — Choose 1 Hand Card to Trade with ${target.name} (+1 Draw Each)`
      });
      return;
    }
    const aIdx = pickWorstCardIdx(actor.hand, actor.seq);
    const tIdx = pickWorstCardIdx(target.hand, target.seq);
    const aC = actor.hand[aIdx];
    const tC = target.hand[tIdx];
    actor.hand[aIdx] = tC;
    target.hand[tIdx] = aC;
    trackGainedCards(actor, tC);
    tokens.push(`${pCode(actor.id)}↔${pCode(target.id)} H(${cardCode(aC)}↔${cardCode(tC)})`);
    drawForPlayer(state, actor, 1, tokens);
    drawForPlayer(state, target, 1, tokens);
  },

  // P19S5 Priest of Light (Balance trim: sunFloor ≥3 without extra free draw)
  z19q5_priest_of_light(state, { actor, tokens }) {
    actor.mods.sunFloor = true;
    if (actor.hand.length <= 4) drawForPlayer(state, actor, 1, tokens);
    tokens.push('sunFloor(≥3)');
  },

  z19q4_unshadowed(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    const res = applyBagAttack(state, {
      actor,
      target,
      count: 1,
      ignoreTraps: true,
      ignoreKnight: false,
      allowInterrupt: interactive && target.isHuman,
      autoResolveInterrupts: !interactive || !target.isHuman,
      tokens
    });
    if (res.needsInterrupt) {
      enqueuePending(state, { type: 'INTERRUPT', source: 'unshadowed_spear', seat: target.id, attackerId: actor.id, attackType: 'sword', ignoreTraps: true, ...res.interruptInfo });
    }
  },

  z19q3_justice_mentor(state, { actor, tokens }) {
    delete actor.mods.ascendLocked;
    delete actor.mods.silenced;
    delete actor.mods.trickPenalty;
    delete actor.mods.nonTrumpPenalty;
    delete actor.mods.forcedWeakPlay;
    delete actor.mods.pacifiedNextSuit;
    delete actor.mods.possessedRandomPlay;
    actor.skipNextTurn = false;
    tokens.push('clearLocks');
    for (const p of state.players) {
      if (!p.skippedThisRound) drawForPlayer(state, p, 1, tokens);
    }
  },

  z19q2_lightseeker(state, { actor, tokens }) {
    actor.mods.sunBoost = 3;
    tokens.push('+3 C/P');
  },

  z19q1_white_angel(state, { actor, tokens }) {
    drawForPlayer(state, actor, 2, tokens);
    for (const o of getActiveOpponents(state, actor.id)) {
      o.mods = {};
    }
    tokens.push('clearOppBuffs');
  },

  // ======================= PATHWAY 20: JUDGEMENT (JUSTICIAR) =======================
  z20q9_arbiter(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 1;
    actor.mods.arbiterTrumpDraw = true;
    tokens.push('+1, trumpDraw');
  },

  z20q8_sheriff(state, { actor, target, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
    if (target && target.hand.length > 0) {
      state.revealed[`hand_${target.id}_for_${actor.id}`] = target.hand.map(cardCode);
      tokens.push(`${pCode(target.id)}: V(${target.hand.map(cardCode).join(',')})`);
    }
  },

  z20q7_interrogator(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    const ts = getCardSuit(state.trumpCard);
    const hasTrump = !!(ts && target.hand.some(c => getCardSuit(c) === ts));
    const res = applyHandDiscard(state, { actor, target, count: hasTrump ? 2 : 1, allowHumanChoose: interactive && target.isHuman, autoResolveInterrupts: true, tokens });
    if (res.needsChoice) enqueuePending(state, res.needsChoice);
  },

  z20q6_judge(state, { actor, interactive, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 1;
    if (actor.hand.length <= 4) drawForPlayer(state, actor, 1, tokens);
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'FORBID_SUIT',
        seat: actor.id,
        title: 'Judge Prohibition — Choose a Suit to Forbid This Trick (+1 Trick Value)'
      });
      return;
    }
    const ts = getCardSuit(state.trumpCard);
    const forbid = (ts && ['swords', 'wands', 'pentacles', 'cups'].includes(ts)) ? ts : 'swords';
    state.roundMods.forbidSuit = forbid;
    state.roundMods.forbidOwner = actor.id;
    tokens.push(`!forbid(${forbid[0].toUpperCase()}), +1`);
  },

  z20q5_disciplinary_paladin(state, { actor, tokens }) {
    state.roundMods.paladinLockOwner = actor.id;
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 1;
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('paladinLock, +1');
  },

  z20q4_imperative_mage(state, { actor, target, tokens }) {
    if (target && !target.mods?.purifyShield) {
      target.abilityUsed = true;
      tokens.push(`${pCode(target.id)}: lockAb`);
    }
    drawForPlayer(state, actor, 1, tokens);
  },

  z20q3_chaos_hunter(state, { actor, tokens }) {
    state.roundMods.noTenOverride = true;
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('no10Override');
  },

  z20q2_balancer(state, { actor, interactive, tokens }) {
    for (const o of getActiveOpponents(state, actor.id)) {
      const diff = Math.min(2, Math.max(0, o.hand.length - actor.hand.length));
      if (diff > 0) {
        const res = applyHandDiscard(state, { actor, target: o, count: diff, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
      }
    }
  },

  z20q1_hand_of_order(state, { actor, tokens }) {
    state.roundMods.abolishTrump = true;
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    tokens.push('noT, +2');
  },

  // ======================= PATHWAY 21: THE WORLD (MOTHER) =======================
  z21q9_planter(state, { actor, tokens }) {
    actor.mods.planterPerCardLeeway = 1;
    tokens.push('planterLeeway(+1/card)');
  },

  z21q8_doctor(state, { actor, tokens }) {
    if (state.grave.length > 0) {
      const c = state.grave.shift();
      actor.hand.push(c);
      actor.mods.pulledFromGrave = true;
      trackGainedCards(actor, c);
      tokens.push(`${pCode(actor.id)}: +${cardCode(c)}g`);
    }
    actor.mods.handShieldOnce = true;
    tokens.push('handShieldOnce');
  },

  z21q7_harvest_priest(state, { actor, tokens }) {
    const full = actor.bag.length >= 3;
    drawForPlayer(state, actor, full ? 2 : 1, tokens);
  },

  // P21S6 Biologist: Increase Bag limit to 4, gain +1 trick value per Bag card (max +4)!
  z21q6_biologist(state, { actor, tokens }) {
    actor.mods.maxBag = Math.max(actor.mods.maxBag || 3, 4);
    actor.mods.biologistBagBonus = true;
    tokens.push(`maxBag=4, +${Math.min(4, actor.bag.length)}`);
  },

  z21q5_druid(state, { actor, tokens }) {
    actor.mods.handImmune = true;
    tokens.push('handImm');
  },

  z21q4_classical_alchemist(state, { actor, tokens }) {
    actor.mods.mathLeeway = Math.max(actor.mods.mathLeeway || 0, 2);
    tokens.push('±2math');
  },

  z21q3_pallbearer(state, { actor, tokens }) {
    const maxP = actor.mods?.maxBag || 3;
    const idx = state.grave.findIndex(c => c.type === 'minor');
    if (idx !== -1 && actor.bag.length < maxP) {
      const c = state.grave.splice(idx, 1)[0];
      actor.bag.push(c);
      actor.mods.pulledFromGrave = true;
      tokens.push(`${pCode(actor.id)}: +/${cardCode(c)}g`);
    }
  },

  z21q2_desolate_matriarch(state, { actor, interactive, tokens }) {
    const maxP = actor.mods?.maxBag || 3;
    if (actor.bag.length < maxP && actor.hand.length > 0) {
      if (interactive && actor.isHuman) {
        enqueuePending(state, {
          type: 'CHOOSE_CARD',
          subtype: 'TUCK_TO_BAG',
          seat: actor.id,
          count: 1,
          zone: 'hand',
          candidates: actor.hand.map(cardCode),
          title: 'Desolate Matriarch — Tuck 1 Extra Card into Bag'
        });
        return;
      }
      const idx = pickBestTuckCard(actor);
      const c = actor.hand.splice(idx, 1)[0];
      actor.bag.push(c);
      actor.mods.tuckedThisRound = (actor.mods.tuckedThisRound || 0) + 1;
      tokens.push(`${pCode(actor.id)}: +/${cardCode(c)}`);
    }
  },

  z21q1_naturewalker(state, { actor, tokens }) {
    actor.mods.bagImmune = true;
    actor.mods.mathLeeway = Math.max(actor.mods.mathLeeway || 0, 2);
    tokens.push('bagImm, ±2math');
  }
};
