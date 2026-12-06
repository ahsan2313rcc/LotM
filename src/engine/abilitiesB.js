/**
 * Unified LoTM Game Engine — Sequence Ability Handlers for Pathways 11–21 (99 unique abilities).
 */
import { getCardSuit } from '../data/constants.js';
import { cardCode, isNumberCard, isFaceCard } from '../utils/cards.js';
import { pCode } from '../utils/netlist.js';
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
import { applyBagAttack, applyHandDiscard } from './suits.js';
import { enqueuePending } from './chaos.js';
import { applyTrickPenaltyNow, selfDiscardHelper } from './abilitiesA.js';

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
    if (matches > 0) drawForPlayer(state, actor, matches, tokens);
    markDigested(state, actor, 'Revealed opponent Hand cards via Read Mind', tokens);
  },

  z11q7_psychiatrist(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    const res = applyHandDiscard(state, {
      actor,
      target,
      count: 1,
      isRandom: false,
      ignoreQueen: true, // Frenzy triggers no Queen!
      allowHumanChoose: interactive && target.isHuman,
      autoResolveInterrupts: true,
      tokens
    });
    if (res.needsChoice) enqueuePending(state, res.needsChoice);
    if (res.dropped > 0 || res.needsChoice) markDigested(state, actor, 'Caused discard without Wand', tokens);
  },

  z11q6_hypnotist(state, { actor, target, tokens }) {
    if (target && target.hand.length >= 5 && !target.mods?.handImmune && !state.roundMods.globalImmunity) {
      const idx = randInt(state, target.hand.length);
      const stolen = target.hand.splice(idx, 1)[0];
      actor.hand.push(stolen);
      target.lostCardThisRound = true;
      tokens.push(`${pCode(target.id)}: -${cardCode(stolen)}s>${pCode(actor.id)}`);
    } else {
      drawForPlayer(state, actor, 1, tokens);
    }
    markDigested(state, actor, 'Triggered Hypnotic Cue', tokens);
  },

  z11q5_dreamwalker(state, { actor, target, tokens }) {
    if (!target || target.mods?.bagImmune || target.mods?.bagConcealed) return;
    const myPool = actor.bag.filter(c => !isCardExiled(actor, c));
    const oppPool = target.bag.filter(c => !isCardExiled(target, c));
    if (myPool.length === 0 || oppPool.length === 0) return;
    const aC = myPool[randInt(state, myPool.length)];
    const tC = oppPool[randInt(state, oppPool.length)];
    removeCardFromZone(actor.bag, aC.uid);
    removeCardFromZone(target.bag, tC.uid);
    actor.bag.push(tC);
    target.bag.push(aC);
    tokens.push(`${pCode(actor.id)}/B(${cardCode(aC)})↔${pCode(target.id)}/B(${cardCode(tC)})`);
    markDigested(state, actor, `Swapped Bag card with ${target.name}`, tokens);
  },

  z11q4_manipulator(state, { actor, interactive, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    let revealedOpps = 0;
    for (const o of others) {
      if (o.hand.length > 0) {
        const rev = o.hand[randInt(state, o.hand.length)];
        state.revealed[`hand1_${o.id}_for_${actor.id}`] = [cardCode(rev)];
        tokens.push(`${pCode(o.id)}: V(${cardCode(rev)})`);
        revealedOpps++;
      }
    }
    const richest = [...others].sort((a, b) => b.hand.length - a.hand.length)[0];
    if (richest) {
      const res = applyHandDiscard(state, { actor, target: richest, count: 1, allowHumanChoose: interactive && richest.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
    }
    if (revealedOpps >= 2 || (others.length === 1 && revealedOpps >= 1)) {
      markDigested(state, actor, 'Revealed opponent Hands via Virtual Persona', tokens);
    }
  },

  z11q3_dream_weaver(state, { actor, target, tokens }) {
    if (!target) return;
    applyTrickPenaltyNow(state, target, 3);
    actor.mods.weakenedOpp = true;
    tokens.push(`${pCode(target.id)}: -3`);
  },

  z11q2_discerner(state, { actor, target, tokens }) {
    if (!target || target.hand.length === 0) return;
    state.revealed[`hand_${target.id}_for_${actor.id}`] = target.hand.map(cardCode);
    tokens.push(`${pCode(target.id)}: V(${target.hand.map(cardCode).join(',')})`);
    if (target.mods?.handImmune || state.roundMods.globalImmunity) return;
    const ts = getCardSuit(state.trumpCard);
    let idx = ts ? target.hand.findIndex(c => getCardSuit(c) === ts) : -1;
    const stoleTrump = idx !== -1;
    if (idx === -1) idx = randInt(state, target.hand.length);
    const stolen = target.hand.splice(idx, 1)[0];
    actor.hand.push(stolen);
    target.lostCardThisRound = true;
    tokens.push(`${pCode(target.id)}: -${cardCode(stolen)}s>${pCode(actor.id)}`);
    if (stoleTrump || (ts && state.revealed[`hand_${target.id}_for_${actor.id}`]?.length > 0)) {
      markDigested(state, actor, 'Discerned & stole card from opponent', tokens);
    }
  },

  z11q1_author(state, { actor, interactive, tokens }) {
    drawForPlayer(state, actor, 2, tokens);
    const maxP = actor.mods?.maxBag || 3;
    if (actor.bag.length < maxP && actor.hand.length > 0) {
      if (interactive && actor.isHuman) {
        enqueuePending(state, {
          type: 'CHOOSE_CARD',
          subtype: 'TUCK_TO_BAG_OPTIONAL',
          seat: actor.id,
          count: 1,
          zone: 'hand',
          optional: true,
          candidates: actor.hand.map(cardCode),
          title: 'Author (Coincidence) — Optionally Tuck 1 Card into Bag (or Pass)'
        });
        return;
      }
      if (actor.hand.length > 2) {
        const idx = pickBestTuckCard(actor);
        if (idx !== -1) {
          const tucked = actor.hand.splice(idx, 1)[0];
          actor.bag.push(tucked);
          tokens.push(`${pCode(actor.id)}: +/${cardCode(tucked)}`);
        }
      }
    }
    if (actor.hand.length >= 5 || actor.bag.length >= 3) {
      markDigested(state, actor, 'Author Coincidence (5+ Hand or 3 Bag)', tokens);
    }
  },

  // ======================= PATHWAY 12: THE HANGED MAN (SECRETS SUPPLIANT) =======================
  z12q9_secrets_suppliant(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Secrets Suppliant: Discard 1 Hand card to draw 2 from Deck.', {
      type: 'DRAW_N',
      actorId: actor.id,
      count: 2,
      markAct: 'Voluntarily discarded via Listen'
    });
    if (deferred) return;
    drawForPlayer(state, actor, 2, tokens);
    markDigested(state, actor, 'Voluntarily discarded via Listen', tokens);
  },

  z12q8_listener(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const top3Before = state.grave.slice(0, 3).map(cardCode);
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Listener: Discard 1 Hand card to take any card from top 3 of Grave.', {
      type: 'LISTENER_GRAVE_PICK',
      actorId: actor.id,
      candidates: top3Before
    });
    if (deferred) return;
    const pool = top3Before.map(code => state.grave.find(c => cardCode(c) === code)).filter(Boolean);
    if (pool.length > 0) {
      const best = [...pool].sort((a, b) => (b.rank || 10) - (a.rank || 10))[0];
      removeCardFromZone(state.grave, best.uid);
      actor.hand.push(best);
      tokens.push(`${pCode(actor.id)}: +${cardCode(best)}g`);
      markDigested(state, actor, 'Pulled card from Grave after discarding', tokens);
    }
  },

  z12q7_shadow_ascetic(state, { actor, tokens }) {
    actor.mods.handImmune = true;
    actor.mods.bagImmune = true;
    tokens.push('imm');
  },

  z12q6_rose_bishop(state, { actor, tokens }) {
    if (state.grave.length === 0) return;
    const c = state.grave.shift();
    const maxP = actor.mods?.maxBag || 3;
    if (actor.bag.length < maxP) {
      actor.bag.push(c);
      tokens.push(`${pCode(actor.id)}: +/${cardCode(c)}g`);
    } else {
      actor.hand.push(c);
      tokens.push(`${pCode(actor.id)}: +${cardCode(c)}g`);
    }
    markDigested(state, actor, 'Moved top Grave card via Flesh & Blood', tokens);
  },

  z12q5_shepherd(state, { actor, tokens }) {
    if (state.grave.length > 0) {
      const c = state.grave.shift();
      actor.hand.push(c);
      tokens.push(`${pCode(actor.id)}: +${cardCode(c)}g`);
    }
    actor.mods.mathLeeway = Math.max(actor.mods.mathLeeway || 0, 2);
    tokens.push('±2math');
    markDigested(state, actor, 'Grazed top of Grave with ±2 leeway', tokens);
  },

  z12q4_black_knight(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Black Knight: Discard 1 Hand card for Bag Ascension Wildcard.', {
      type: 'SET_MODS',
      actorId: actor.id,
      mods: { darkSubBonus: true },
      markAct: 'Sacrificed 1 Hand card via Dark Substitution'
    });
    if (deferred) return;
    actor.mods.darkSubBonus = true;
    tokens.push('darkSubWild');
    markDigested(state, actor, 'Sacrificed 1 Hand card via Dark Substitution', tokens);
  },

  z12q3_trinity_templar(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Trinity Templar: Discard 1 Hand card so EVERY opponent discards 1.', {
      type: 'BLOOD_RITUAL_RESOLVE',
      actorId: actor.id
    });
    if (deferred) return;
    let cnt = 0;
    for (const o of getActiveOpponents(state, actor.id)) {
      const res = applyHandDiscard(state, { actor, target: o, count: 1, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
      if (res.dropped > 0 || res.needsChoice) cnt++;
    }
    if (cnt >= 1) markDigested(state, actor, 'Forced opponents to discard via Blood Ritual', tokens);
  },

  z12q2_profane_presbyter(state, { actor, interactive, tokens }) {
    const movable = actor.bag.filter(c => !isCardExiled(actor, c));
    if (movable.length === 0) return;
    if (interactive && actor.isHuman && movable.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'SACRIFICE_BAG_FOR_TEN',
        seat: actor.id,
        count: 1,
        zone: 'bag',
        candidates: movable.map(cardCode),
        title: 'Profane Presbyter — Destroy 1 Bag Card to Make Next Card a Trump 10'
      });
      return;
    }
    const sac = movable[movable.length - 1];
    removeCardFromZone(actor.bag, sac.uid);
    state.grave.unshift(sac);
    actor.mods.degenerateTen = true;
    tokens.push(`${pCode(actor.id)}: -/${cardCode(sac)}, next=T10`);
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
      tokens.push(`${pCode(actor.id)}: +${cardCode(majors[0])}g`);
    } else {
      drawForPlayer(state, actor, 2, tokens);
    }
  },

  // ======================= PATHWAY 13: DEATH (CORPSE COLLECTOR) =======================
  z13q9_corpse_collector(state, { actor, interactive, tokens }) {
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
        title: 'Corpse Collector — Pull 1 Card from Top 3 of Grave'
      });
      return;
    }
    const best = [...top3].sort((a, b) => (b.rank || 10) - (a.rank || 10))[0];
    removeCardFromZone(state.grave, best.uid);
    actor.hand.push(best);
    tokens.push(`${pCode(actor.id)}: +${cardCode(best)}g`);
    markDigested(state, actor, 'Pulled card from Grave', tokens);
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
    state.grave.unshift(h);
    tokens.push(`${pCode(actor.id)}: -${cardCode(h)}, +${cardCode(g)}g`);
    markDigested(state, actor, 'Exhumed card from Grave', tokens);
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
          markAct: true,
          title: 'Spirit Medium — Pull Any Face Card from Grave'
        });
        return;
      }
      const f = faces[0];
      removeCardFromZone(state.grave, f.uid);
      actor.hand.push(f);
      tokens.push(`${pCode(actor.id)}: +${cardCode(f)}g`);
      markDigested(state, actor, 'Pulled Face Card from Grave', tokens);
    } else if (state.grave.length > 0) {
      const top = state.grave.shift();
      actor.hand.push(top);
      tokens.push(`${pCode(actor.id)}: +${cardCode(top)}g`);
      markDigested(state, actor, 'Pulled top card from Grave', tokens);
    }
  },

  z13q6_spirit_guide(state, { actor, tokens }) {
    const hadDeepGrave = state.grave.length >= 4;
    if (state.grave.length > 0) {
      const c = state.grave.shift();
      actor.hand.push(c);
      tokens.push(`${pCode(actor.id)}: +${cardCode(c)}g`);
    }
    if (hadDeepGrave) {
      drawForPlayer(state, actor, 1, tokens);
      markDigested(state, actor, 'Harvested from Grave with 4+ cards', tokens);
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
        markAct: true,
        title: 'Gatekeeper — Pull Any Trump-Suited Minor Arcana from Grave'
      });
      return;
    }
    const best = [...matching].sort((a, b) => (b.rank || 0) - (a.rank || 0))[0];
    removeCardFromZone(state.grave, best.uid);
    actor.hand.push(best);
    tokens.push(`${pCode(actor.id)}: +${cardCode(best)}g`);
    markDigested(state, actor, 'Pulled Trump-suited card from Grave', tokens);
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
      tokens.push(`${pCode(actor.id)}: ${pulled.map(c => '+' + cardCode(c) + 'g').join(',')}`);
      markDigested(state, actor, 'Revived cards from Grave', tokens);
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
    markDigested(state, actor, `Swapped ${target.name}'s Bag with Grave`, tokens);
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
      tokens.push(`${pCode(actor.id)}: ${added.map(c => '+/' + cardCode(c) + 'g').join(',')}`);
      markDigested(state, actor, 'Enslaved Grave cards into Bag', tokens);
    }
  },

  // ======================= PATHWAY 14: TEMPERANCE (CHAINED) =======================
  z14q9_prisoner(state, { actor, interactive, tokens }) {
    if (actor.bag.length === 0) return;
    if (interactive && actor.isHuman && actor.bag.length > 1) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'PRISONER_RETURN_DRAW',
        seat: actor.id,
        count: 1,
        zone: 'bag',
        candidates: actor.bag.map(cardCode),
        title: 'Prisoner — Return 1 Bag Card to Hand to Draw 2 from Deck'
      });
      return;
    }
    const c = actor.bag.pop();
    actor.hand.push(c);
    tokens.push(`${pCode(actor.id)}: -/${cardCode(c)}>+${cardCode(c)}`);
    drawForPlayer(state, actor, 2, tokens);
  },

  z14q8_lunatic(state, { actor, tokens }) {
    actor.mods.doubleAttackSuit = true; // Next Sword or Wand hits TWICE!
    tokens.push('doubleSwordWand');
  },

  z14q7_werewolf(state, { actor, tokens }) {
    const b = actor.hand.length <= 4 ? 3 : 2;
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + b;
    tokens.push(`+${b}`);
  },

  z14q6_zombie(state, { actor, tokens }) {
    actor.mods.zombieShield = true; // Immune to Swords valued <= 6
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('zombieShield(≤6)');
  },

  z14q5_wraith(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    if (!target.mods?.purifyShield) {
      target.mods.ascendLocked = true;
      tokens.push(`${pCode(target.id)}: ascendLock`);
    }
    const res = applyHandDiscard(state, { actor, target, count: 1, allowHumanChoose: interactive && target.isHuman, autoResolveInterrupts: true, tokens });
    if (res.needsChoice) enqueuePending(state, res.needsChoice);
    markDigested(state, actor, `Possessed ${target.name}`, tokens);
  },

  z14q4_puppet(state, { actor, target, interactive, tokens }) {
    if (!target || actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Puppet: Discard 1 Hand card to destroy 1 Bag & 1 Hand card from target.', {
      type: 'PUPPET_RESOLVE',
      actorId: actor.id,
      targetId: target.id
    });
    if (deferred) return;
    applyBagAttack(state, { actor, target, count: 1, autoResolveInterrupts: true, tokens });
    const res = applyHandDiscard(state, { actor, target, count: 1, allowHumanChoose: interactive && target.isHuman, autoResolveInterrupts: true, tokens });
    if (res.needsChoice) enqueuePending(state, res.needsChoice);
    markDigested(state, actor, 'Triggered Puppet Curse Doll', tokens);
  },

  z14q3_disciple_of_silence(state, { actor, target, tokens }) {
    if (!target) return;
    if (!target.mods?.purifyShield) {
      target.abilityUsed = true;
      target.mods.silenced = true;
      tokens.push(`${pCode(target.id)}: silenced`);
    }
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

  z14q1_abomination(state, { actor, interactive, tokens }) {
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
      tucked.push(c);
    }
    if (tucked.length > 0) tokens.push(`${pCode(actor.id)}: ${tucked.map(c => '+/' + cardCode(c)).join(',')}`);
    if (actor.bag.length >= 4) markDigested(state, actor, 'Held 4+ cards in Bag', tokens);
  },

  // ======================= PATHWAY 15: THE DEVIL (ABYSS) =======================
  z15q9_criminal(state, { actor, target, tokens }) {
    if (!target || target.mods?.handImmune || state.roundMods.globalImmunity) return;
    if (target.mods?.sunFloor && target.hand.length <= 3) return;
    // Highest NUMBERED card (1..10), NOT Face Cards!
    const nums = target.hand.filter(isNumberCard).sort((a, b) => b.rank - a.rank);
    if (nums.length > 0) {
      const highest = nums[0];
      removeCardFromZone(target.hand, highest.uid);
      state.grave.unshift(highest);
      target.lostCardThisRound = true;
      tokens.push(`${pCode(target.id)}: -${cardCode(highest)}`);
      markDigested(state, actor, 'Forced highest numbered card discard', tokens);
    }
  },

  z15q8_unwinged_angel(state, { actor, tokens }) {
    actor.mods.shieldOnce = true; // Next attack only, no counter-punch
    tokens.push('shieldOnce');
  },

  z15q7_serial_killer(state, { actor, target, tokens }) {
    if (!target) return;
    const lowHand = target.hand.length <= 4;
    const res = applyBagAttack(state, { actor, target, count: lowHand ? 2 : 1, autoResolveInterrupts: true, tokens });
    if (lowHand || res.hits > 0) markDigested(state, actor, 'Struck target via Blood Trail', tokens);
  },

  z15q6_devil(state, { actor, target, tokens }) {
    if (!target || state.roundMods.globalImmunity) return;
    if (target.hand.length > 0 && !target.mods?.handImmune) {
      const idx = randInt(state, target.hand.length);
      const stolen = target.hand.splice(idx, 1)[0];
      actor.hand.push(stolen);
      target.lostCardThisRound = true;
      tokens.push(`${pCode(target.id)}: -${cardCode(stolen)}s>${pCode(actor.id)}`);
      markDigested(state, actor, 'Stole Hand card via Desire', tokens);
    } else {
      const res = applyBagAttack(state, { actor, target, count: 1, autoResolveInterrupts: true, tokens });
      if (res.hits > 0) markDigested(state, actor, 'Destroyed Bag via Desire', tokens);
    }
  },

  z15q5_desire_apostle(state, { actor, interactive, tokens }) {
    let hits = 0;
    for (const o of getActiveOpponents(state, actor.id)) {
      if (o.hand.length > actor.hand.length) {
        const res = applyHandDiscard(state, { actor, target: o, count: 1, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
        if (res.dropped > 0 || res.needsChoice) hits++;
      }
    }
    if (hits > 0) markDigested(state, actor, 'Triggered Temptation', tokens);
  },

  z15q4_demon(state, { actor, interactive, tokens }) {
    let tot = 0;
    for (const o of getActiveOpponents(state, actor.id)) {
      if (o.hand.length > 5) {
        const diff = o.hand.length - 5;
        const res = applyHandDiscard(state, { actor, target: o, count: diff, ignoreQueen: true, allowHumanChoose: interactive && o.isHuman, autoResolveInterrupts: true, tokens });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
        tot += res.dropped + (res.needsChoice ? diff : 0);
      }
    }
    if (tot > 0) markDigested(state, actor, 'Forced discard via Abyssal Filth', tokens);
  },

  z15q3_blatherer(state, { actor, target, tokens }) {
    if (!target) return;
    applyHandDiscard(state, { actor, target, count: 2, isRandom: true, autoResolveInterrupts: true, tokens });
    if (target.hand.length <= 2 || target.skipNextTurn) {
      markDigested(state, actor, 'Reduced opponent to ≤2 Hand or skip', tokens);
    }
  },

  z15q2_bloody_archduke(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Bloody Archduke: Discard 1 Hand card to smash Bags of opponents with ≤5 Hand.', {
      type: 'MASSACRE_RESOLVE',
      actorId: actor.id
    });
    if (deferred) return;
    let hits = 0;
    for (const o of getActiveOpponents(state, actor.id)) {
      if (o.hand.length <= 5) {
        hits += applyBagAttack(state, { actor, target: o, count: 1, autoResolveInterrupts: true, tokens }).hits;
      }
    }
    if (hits > 0) markDigested(state, actor, 'Destroyed low-hand Bag(es) via Massacre', tokens);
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
      markDigested(state, actor, 'Corrupted opponent to 0 cards', tokens);
    } else if (target.hand.length <= 1 || target.skipNextTurn) {
      markDigested(state, actor, 'Reduced opponent to ≤1 Hand', tokens);
    }
  },

  // ======================= PATHWAY 16: THE TOWER (PARAGON) =======================
  z16q9_savant(state, { actor, tokens }) {
    actor.mods.savantSubtract = true;
    tokens.push('savantSub');
    if (actor.bag.length >= 2) markDigested(state, actor, 'Held 2+ Bag cards with Savant', tokens);
  },

  z16q8_archaeologist(state, { actor, interactive, tokens }) {
    const n = Math.min(3, state.deck.length);
    if (n === 0) {
      drawForPlayer(state, actor, 1, tokens);
      markDigested(state, actor, 'Excavated from Deck', tokens);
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
        markAct: true,
        title: 'Archaeologist — Choose 1 of Bottom 3 Deck Cards'
      });
      return;
    }
    bottom.sort((a, b) => (b.rank || 10) - (a.rank || 10));
    const pick = bottom.shift();
    actor.hand.push(pick);
    state.deck.push(...bottom);
    tokens.push(`${pCode(actor.id)}: +${cardCode(pick)}`);
    markDigested(state, actor, 'Excavated card from Deck bottom', tokens);
  },

  z16q7_appraiser(state, { actor, tokens }) {
    const hasFace = actor.hand.some(isFaceCard);
    drawForPlayer(state, actor, hasFace ? 2 : 1, tokens);
    if (hasFace) markDigested(state, actor, 'Held a Face Card during Appraise', tokens);
  },

  z16q6_artisan(state, { actor, tokens }) {
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 2;
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('+2');
    markDigested(state, actor, 'Activated Forge Artifact', tokens);
  },

  z16q5_astronomer(state, { actor, tokens }) {
    actor.mods.astronomerWild = true; // Aces = 1..9 in Bag AND 10s count as Aces in tricks!
    tokens.push('astroWild');
    if (actor.hand.some(c => c.rank === 1 || c.rank === 10) || actor.bag.some(c => c.rank === 1 || c.rank === 10)) {
      markDigested(state, actor, 'Aligned 10s & Aces', tokens);
    }
  },

  z16q4_alchemist(state, { actor, tokens }) {
    actor.mods.countsAsTrump = true;
    tokens.push('countsAsTrump');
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
    tokens.push(`${pCode(actor.id)}: +${cardCode(f)}g`);
  },

  z16q2_knowledge_moor(state, { actor, tokens }) {
    actor.mods.knowledgeMoorKing = true; // Kings win tricks at value 10 AND reveal/steal!
    tokens.push('kingWin10');
  },

  z16q1_illuminator(state, { actor, tokens }) {
    actor.mods.handAscend = true;
    tokens.push('handAscend');
  },

  // ======================= PATHWAY 17: THE STAR (DARKNESS) =======================
  z17q9_sleepless(state, { actor, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
    actor.mods.nightOwlLastBonus = true; // +1 trick value ONLY if playing last!
    tokens.push('nightOwl(+1 last)');
    markDigested(state, actor, 'Used Night Owl', tokens);
  },

  z17q8_midnight_poet(state, { actor, target, tokens }) {
    if (!target || target.hand.length === 0 || target.mods?.handImmune || state.roundMods.globalImmunity) return;
    if (target.mods?.sunFloor && target.hand.length <= 3) return;
    // Target opponent's HIGHEST card sleeps (discard highest, draw 1)
    const highest = [...target.hand].sort((a, b) => (b.rank || 15) - (a.rank || 15))[0];
    removeCardFromZone(target.hand, highest.uid);
    state.grave.unshift(highest);
    target.lostCardThisRound = true;
    tokens.push(`${pCode(target.id)}: -${cardCode(highest)}`);
    drawForPlayer(state, target, 1, tokens);
    markDigested(state, actor, 'Triggered Lullaby', tokens);
  },

  z17q7_nightmare(state, { actor, target, tokens }) {
    if (!target) return;
    const res = applyHandDiscard(state, { actor, target, count: 1, isRandom: true, autoResolveInterrupts: true, tokens });
    if (res.dropped > 0) markDigested(state, actor, 'Disrupted opponent Hand via Nightmare', tokens);
  },

  z17q6_soul_assurer(state, { actor, tokens }) {
    actor.mods.handImmune = true;
    actor.mods.bagImmune = true;
    tokens.push('imm');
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
      markDigested(state, actor, `Locked ${target.name}'s Bag/Ascension`, tokens);
    }
  },

  z17q2_servant_of_concealment(state, { actor, tokens }) {
    actor.mods.countsAsTrump = true;
    tokens.push('countsAsTrump');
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
    if (actor.bag.length === 0 || actor.hand.length === 0) return;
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
    tokens.push(`${pCode(actor.id)}: /B↔H(${cardCode(fromP)}↔${cardCode(fromH)})`);
    markDigested(state, actor, 'Swapped Hand & Bag via Herbalism', tokens);
  },

  z18q8_beast_tamer(state, { actor, tokens }) {
    if (state.grave.length > 0) {
      const top = state.grave.shift();
      actor.hand.push(top);
      tokens.push(`${pCode(actor.id)}: +${cardCode(top)}g`);
    } else {
      drawForPlayer(state, actor, 1, tokens);
    }
  },

  z18q7_vampire(state, { actor, target, tokens }) {
    if (!target || target.mods?.bagImmune) return;
    const pool = target.bag.filter(c => !isCardExiled(target, c));
    if (pool.length === 0) return;
    const stolen = pool[randInt(state, pool.length)];
    removeCardFromZone(target.bag, stolen.uid);
    actor.hand.push(stolen);
    target.bagLostThisRound = true;
    tokens.push(`${pCode(target.id)}: -/${cardCode(stolen)}s>${pCode(actor.id)}`);
    markDigested(state, actor, `Blood Drained Bag card from ${target.name}`, tokens);
  },

  z18q6_potions_professor(state, { actor, interactive, tokens }) {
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
        markAct: true,
        title: 'Potions Professor — Tuck 1 Extra Card into Bag'
      });
      return;
    }
    const idx = pickBestTuckCard(actor);
    const c = actor.hand.splice(idx, 1)[0];
    actor.bag.push(c);
    tokens.push(`${pCode(actor.id)}: +/${cardCode(c)}`);
    markDigested(state, actor, 'Brewed extra Bag ingredient', tokens);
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
        markAct: true,
        title: `Shaman King — Swap 1 Bag Card with Top of Grave (${cardCode(state.grave[0])})`
      });
      return;
    }
    const pCard = movable[movable.length - 1];
    removeCardFromZone(actor.bag, pCard.uid);
    const gTop = state.grave.shift();
    actor.bag.push(gTop);
    state.grave.unshift(pCard);
    tokens.push(`${pCode(actor.id)}: -/${cardCode(pCard)}, +/${cardCode(gTop)}g`);
    markDigested(state, actor, 'Swapped Bag card with Grave', tokens);
  },

  z18q3_high_summoner(state, { actor, interactive, tokens }) {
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
        markAct: true,
        title: 'High Summoner — Pull 1 Knight or Queen from Grave'
      });
      return;
    }
    const pulled = defs[0];
    removeCardFromZone(state.grave, pulled.uid);
    actor.hand.push(pulled);
    tokens.push(`${pCode(actor.id)}: +${cardCode(pulled)}g`);
    markDigested(state, actor, 'Summoned Face Card from Grave', tokens);
  },

  z18q2_life_giver(state, { actor, tokens }) {
    drawForPlayer(state, actor, actor.hand.length <= 3 ? 3 : 2, tokens);
  },

  z18q1_beauty_goddess(state, { actor, target, tokens }) {
    if (target && !target.mods?.bagImmune) {
      const pool = target.bag.filter(c => !isCardExiled(target, c));
      if (pool.length > 0) {
        const stolen = pool[randInt(state, pool.length)];
        removeCardFromZone(target.bag, stolen.uid);
        actor.hand.push(stolen);
        target.bagLostThisRound = true;
        tokens.push(`${pCode(target.id)}: -/${cardCode(stolen)}s>${pCode(actor.id)}`);
      }
    }
    drawForPlayer(state, actor, 1, tokens);
  },

  // ======================= PATHWAY 19: THE SUN (BARD) =======================
  z19q9_bard(state, { actor, target, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
    if (target) drawForPlayer(state, target, 1, tokens);
    markDigested(state, actor, 'Inspired self & opponent', tokens);
  },

  z19q8_light_suppliant(state, { actor, tokens }) {
    const d = drawForPlayer(state, actor, 1, tokens);
    if (d[0]) {
      tokens.push(`k^: V(${cardCode(d[0])})`);
      if (d[0].type === 'minor' && (d[0].suit === 'cups' || d[0].suit === 'pentacles')) {
        drawForPlayer(state, actor, 1, tokens);
        markDigested(state, actor, 'Revealed Cup/Pentacle with Flash of Light', tokens);
      }
    }
  },

  z19q7_solar_high_priest(state, { actor, tokens }) {
    actor.mods.purifyShield = true;
    drawForPlayer(state, actor, 1, tokens);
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
    tokens.push(`${pCode(actor.id)}↔${pCode(target.id)} H(${cardCode(aC)}↔${cardCode(tC)})`);
    drawForPlayer(state, actor, 1, tokens);
    drawForPlayer(state, target, 1, tokens);
    markDigested(state, actor, 'Completed Notarized Pact', tokens);
  },

  z19q5_priest_of_light(state, { actor, tokens }) {
    actor.mods.sunFloor = true;
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('sunFloor(≥3)');
  },

  z19q4_unshadowed(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    // Ignores Page Traps, NOT Knights!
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
      return;
    }
    if (res.hits > 0) markDigested(state, actor, 'Destroyed opponent Bag with Unshadowed Spear', tokens);
  },

  z19q3_justice_mentor(state, { actor, tokens }) {
    // Clear negative locks/debuffs on actor
    delete actor.mods.ascendLocked;
    delete actor.mods.silenced;
    delete actor.mods.trickPenalty;
    delete actor.mods.nonTrumpPenalty;
    delete actor.mods.forcedWeakPlay;
    actor.skipNextTurn = false;
    tokens.push('clearLocks');
    for (const p of state.players) {
      if (!p.skippedThisRound) drawForPlayer(state, p, 1, tokens);
    }
    markDigested(state, actor, 'Enacted Radiant Law', tokens);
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
      markDigested(state, actor, `Tracked ${target.name}'s Hand`, tokens);
    }
  },

  z20q7_interrogator(state, { actor, target, interactive, tokens }) {
    if (!target) return;
    const ts = getCardSuit(state.trumpCard);
    const hasTrump = !!(ts && target.hand.some(c => getCardSuit(c) === ts));
    const res = applyHandDiscard(state, { actor, target, count: hasTrump ? 2 : 1, allowHumanChoose: interactive && target.isHuman, autoResolveInterrupts: true, tokens });
    if (res.needsChoice) enqueuePending(state, res.needsChoice);
    if (res.dropped > 0 || res.needsChoice) markDigested(state, actor, 'Forced discard via Interrogator', tokens);
  },

  z20q6_judge(state, { actor, interactive, tokens }) {
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'FORBID_SUIT',
        seat: actor.id,
        title: 'Judge Prohibition — Choose a Suit to Forbid This Trick'
      });
      return;
    }
    state.roundMods.forbidSuit = 'swords';
    state.roundMods.forbidOwner = actor.id;
    tokens.push('!forbid(S)');
    markDigested(state, actor, 'Enforced Prohibition', tokens);
  },

  z20q5_disciplinary_paladin(state, { actor, tokens }) {
    state.roundMods.paladinLockOwner = actor.id; // Forbids 10-overrides & Face Cards for opponents only!
    tokens.push('paladinLock');
    markDigested(state, actor, 'Enforced Punishment', tokens);
  },

  z20q4_imperative_mage(state, { actor, target, tokens }) {
    if (target && !target.mods?.purifyShield) {
      target.abilityUsed = true; // Disables Sequence Ability ONLY (not Suit Actions!)
      tokens.push(`${pCode(target.id)}: lockAb`);
    }
    drawForPlayer(state, actor, 1, tokens);
  },

  z20q3_chaos_hunter(state, { actor, tokens }) {
    state.roundMods.noTenOverride = true; // Cancels Trump overrides ONLY (base Trump Suit remains!)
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
    actor.mods.planterPerCardLeeway = 1; // +1 leeway per Bag card (NOT Lawyer's keep-1!)
    tokens.push('planterLeeway(+1/card)');
  },

  z21q8_doctor(state, { actor, tokens }) {
    if (state.grave.length > 0) {
      const c = state.grave.shift();
      actor.hand.push(c);
      tokens.push(`${pCode(actor.id)}: +${cardCode(c)}g`);
      markDigested(state, actor, 'Recovered card from Grave', tokens);
    }
    actor.mods.handShieldOnce = true; // Shield Hand once!
    tokens.push('handShieldOnce');
  },

  z21q7_harvest_priest(state, { actor, tokens }) {
    const full = actor.bag.length >= 3;
    drawForPlayer(state, actor, full ? 2 : 1, tokens);
    if (full) markDigested(state, actor, 'Harvested from 3-card Bag', tokens);
  },

  z21q6_biologist(state, { actor, interactive, tokens }) {
    if (actor.hand.length === 0) return;
    const deferred = selfDiscardHelper(state, actor, 1, interactive, tokens, 'Biologist: Discard 1 Hand card for +3 Trick Value (max 9).', {
      type: 'SET_MODS',
      actorId: actor.id,
      mods: { trickBonusAdd: 3 }
    });
    if (deferred) return;
    actor.mods.trickBonus = (actor.mods.trickBonus || 0) + 3;
    tokens.push('+3');
  },

  z21q5_druid(state, { actor, tokens }) {
    actor.mods.handImmune = true; // Shields Hand from Wands/Kings (NOT Bag!)
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('handImm');
  },

  z21q4_classical_alchemist(state, { actor, tokens }) {
    actor.mods.mathLeeway = Math.max(actor.mods.mathLeeway || 0, 2);
    drawForPlayer(state, actor, 1, tokens);
    tokens.push('±2math');
    if (actor.bag.length >= 2) markDigested(state, actor, 'Mutated Ascension math with 2+ Bag cards', tokens);
  },

  z21q3_pallbearer(state, { actor, tokens }) {
    const maxP = actor.mods?.maxBag || 3;
    const idx = state.grave.findIndex(c => c.type === 'minor');
    if (idx !== -1 && actor.bag.length < maxP) {
      const c = state.grave.splice(idx, 1)[0];
      actor.bag.push(c);
      tokens.push(`${pCode(actor.id)}: +/${cardCode(c)}g`);
      markDigested(state, actor, 'Moved Minor Arcana from Grave into Bag', tokens);
    }
  },

  z21q2_desolate_matriarch(state, { actor, interactive, tokens }) {
    const maxP = actor.mods?.maxBag || 3;
    drawForPlayer(state, actor, 1, tokens);
    if (actor.bag.length < maxP && actor.hand.length > 0) {
      if (interactive && actor.isHuman) {
        enqueuePending(state, {
          type: 'CHOOSE_CARD',
          subtype: 'TUCK_TO_BAG',
          seat: actor.id,
          count: 1,
          zone: 'hand',
          candidates: actor.hand.map(cardCode),
          markActOnFull3: true,
          title: 'Desolate Matriarch — Tuck 1 Extra Card into Bag'
        });
        return;
      }
      const idx = pickBestTuckCard(actor);
      const c = actor.hand.splice(idx, 1)[0];
      actor.bag.push(c);
      tokens.push(`${pCode(actor.id)}: +/${cardCode(c)}`);
      if (actor.bag.length >= 3) markDigested(state, actor, 'Filled Bag to 3 cards', tokens);
    }
  },

  z21q1_naturewalker(state, { actor, tokens }) {
    actor.mods.bagImmune = true;
    actor.mods.mathLeeway = Math.max(actor.mods.mathLeeway || 0, 2);
    tokens.push('bagImm, ±2math');
  }
};
