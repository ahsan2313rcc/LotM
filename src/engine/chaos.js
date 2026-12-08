/**
 * Unified LoTM Game Engine — All 22 Unique Major Arcana Chaos Event Handlers (ch_0_fool .. ch_21_world).
 * Single source of truth for Human UI, AI, Headless, Replay, Python bridge, and Demo Lab.
 */
import { PATHWAYS, getCardSuit, CHAOS_META_BY_TAG } from '../data/constants.js';
import { cardCode } from '../utils/cards.js';
import { pCode, boardState } from '../utils/netlist.js';
import {
  drawFromDeck,
  drawForPlayer,
  markDigested,
  getActiveOpponents,
  resolveTarget,
  pickWorstCardIdx,
  randInt,
  shuffleDeterministic,
  removeCardFromZone,
  isCardExiled,
  trackGainedCards
} from './state.js';
import { applyHandDiscard } from './suits.js';
import { evaluatePlayerActing } from './acting.js';

function pickBestTuckIdx(player) {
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

/**
 * Helper to enqueue a pending decision (supports multi-step continuations & multiple opponents).
 */
export function enqueuePending(state, item) {
  if (!state.pending) state.pending = item;
  else state.pendingQueue.push(item);
}

export const CHAOS_HANDLERS = {
  // 0. The Fool (Trick): Swap the center Trump Card with 1 card from your Hand.
  ch_0_fool(state, { actor, interactive, tokens }) {
    if (!state.trumpCard || actor.hand.length === 0) return;
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'HAND_SWAP_TRUMP',
        seat: actor.id,
        count: 1,
        zone: 'hand',
        candidates: actor.hand.map(cardCode),
        title: 'The Fool Chaos — Choose a Hand Card to Swap with Trump'
      });
      return;
    }
    const idx = pickWorstCardIdx(actor.hand, actor.seq);
    const chosen = actor.hand.splice(idx, 1)[0];
    const oldT = state.trumpCard;
    actor.hand.push(oldT);
    trackGainedCards(actor, oldT);
    state.trumpCard = chosen;
    state.roundMods.trumpChanged = true;
    tokens.push(`${pCode(actor.id)}: -${cardCode(chosen)}, +${cardCode(oldT)}, T=${cardCode(chosen)}`);
  },

  // 1. The Magician (Anytime): Blindly swap 1 face-down card in your Bag with 1 in an opponent's Bag.
  ch_1_magician(state, { actor, target, interactive, tokens }) {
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
        title: `The Magician Chaos — Choose 1 of Your Bag Cards to Swap with ${target.name}'s Bag`
      });
      return;
    }
    const aCard = myPool[randInt(state, myPool.length)];
    const tCard = oppPool[randInt(state, oppPool.length)];
    removeCardFromZone(actor.bag, aCard.uid);
    removeCardFromZone(target.bag, tCard.uid);
    actor.bag.push(tCard);
    target.bag.push(aCard);
    tokens.push(`${pCode(actor.id)}/B(${cardCode(aCard)})↔${pCode(target.id)}/B(${cardCode(tCard)})`);
  },

  // 2. The High Priestess (Anytime): Look at the top 3 cards of the Deck and place the best card on top.
  ch_2_high_priestess(state, { actor, interactive, tokens }) {
    if (state.deck.length < 2) return;
    const cnt = Math.min(3, state.deck.length);
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'DECK_REORDER',
        seat: actor.id,
        count: cnt,
        cards: state.deck.slice(0, cnt).map(cardCode),
        title: 'High Priestess Chaos — Reorder Top 3 Deck Cards'
      });
      return;
    }
    const before = state.deck.slice(0, cnt).map(cardCode).join(',');
    const top = state.deck.splice(0, cnt).sort((a, b) => (b.rank || 10) - (a.rank || 10));
    state.deck.unshift(...top);
    const after = top.map(cardCode).join(',');
    tokens.push(before !== after ? `k^${boardState(`${before}>${after}`)}` : `k^: V(${after})`);
  },

  // 3. The Empress (Anytime): Target opponent reveals 1 Bag card; if it is a Page, destroy it (else discard 1 from Hand).
  ch_3_empress(state, { actor, target, interactive, tokens }) {
    if (!target || state.roundMods.globalImmunity) return;
    let revealedPage = false;
    const pool = (!target.mods?.bagImmune && !target.mods?.bagConcealed)
      ? target.bag.filter(c => !isCardExiled(target, c))
      : [];
    if (pool.length > 0) {
      const rev = pool[randInt(state, pool.length)];
      if (rev.rank === 11) {
        removeCardFromZone(target.bag, rev.uid);
        state.grave.unshift(rev);
        target.bagLostThisRound = true;
        actor.mods.landedBagHit = (actor.mods.landedBagHit || 0) + 1;
        revealedPage = true;
        tokens.push(`${pCode(target.id)}: /V(${cardCode(rev)}), -/${cardCode(rev)}`);
      } else {
        state.revealed[`bag1_${target.id}_for_${actor.id}`] = [cardCode(rev)];
        tokens.push(`${pCode(target.id)}: /V(${cardCode(rev)})`);
      }
    }
    if (!revealedPage) {
      const res = applyHandDiscard(state, {
        actor,
        target,
        count: 1,
        isRandom: false,
        ignoreQueen: false,
        allowInterrupt: interactive && target.isHuman,
        autoResolveInterrupts: !interactive || !target.isHuman,
        allowHumanChoose: interactive && target.isHuman,
        tokens
      });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
      if (res.needsInterrupt) {
        enqueuePending(state, {
          type: 'INTERRUPT',
          source: 'chaos_discard',
          seat: target.id,
          attackerId: actor.id,
          attackType: 'wand',
          discardCount: 1,
          ...res.interruptInfo
        });
      }
    }
  },

  // 4. The Emperor (Trick): Invert trick rankings this trick so the lowest Number of the led/trump suit wins.
  ch_4_emperor(state, { tokens }) {
    state.roundMods.invertTrick = true;
    tokens.push('inv');
  },

  // 5. The Hierophant (Anytime): Name Trump Suit; every opponent without it in Hand discards 1 card.
  ch_5_hierophant(state, { actor, interactive, tokens }) {
    if (state.roundMods.globalImmunity) return;
    const reqSuit = getCardSuit(state.trumpCard) || 'swords';
    const others = getActiveOpponents(state, actor.id);
    for (const o of others) {
      if (!o.hand.some(c => getCardSuit(c) === reqSuit) && o.hand.length > 0) {
        const res = applyHandDiscard(state, {
          actor,
          target: o,
          count: 1,
          isRandom: false,
          ignoreQueen: true,
          autoResolveInterrupts: true,
          allowHumanChoose: interactive && o.isHuman,
          tokens
        });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
      }
    }
  },

  // 6. The Lovers (Anytime): Choose an opponent; you and they each take 1 random card from the other's Hand.
  ch_6_lovers(state, { actor, target, tokens }) {
    if (!target || actor.hand.length === 0 || target.hand.length === 0) return;
    const aIdx = randInt(state, actor.hand.length);
    const tIdx = randInt(state, target.hand.length);
    const aC = actor.hand[aIdx];
    const tC = target.hand[tIdx];
    actor.hand[aIdx] = tC;
    target.hand[tIdx] = aC;
    trackGainedCards(actor, tC);
    trackGainedCards(target, aC);
    tokens.push(`${pCode(actor.id)}↔${pCode(target.id)} H(${cardCode(aC)}↔${cardCode(tC)})`);
  },

  // 7. The Chariot (Trick): Leading Suit cannot be trumped this trick (ignores Trump Suit and 10s).
  ch_7_chariot(state, { tokens }) {
    state.roundMods.noTrumpChariot = true;
    tokens.push('noT');
  },

  // 8. Strength (Trick): For the rest of this turn, all Bags are immune to Swords and Hands immune to Wands.
  ch_8_strength(state, { tokens }) {
    state.roundMods.globalImmunity = true;
    tokens.push('immAll');
  },

  // 9. The Hermit (Anytime): Take the top card from the Grave into your Hand (before recycling 9).
  ch_9_hermit(state, { actor, tokens }) {
    if (state.grave.length > 0) {
      const taken = state.grave.shift();
      actor.hand.push(taken);
      actor.mods.pulledFromGrave = true;
      trackGainedCards(actor, taken);
      tokens.push(`${pCode(actor.id)}: +${cardCode(taken)}g`);
    }
  },

  // 10. Wheel of Fortune (Anytime): Every player passes 1 card from Hand to the left, then draws 1 card from Deck.
  ch_10_wheel_of_fortune(state, { interactive, tokens }) {
    const active = state.players.filter(p => !p.skippedThisRound);
    const humanPlayer = interactive ? active.find(p => p.isHuman && p.hand.length > 1) : null;
    if (humanPlayer) {
      enqueuePending(state, {
        type: 'CHOOSE_CARD',
        subtype: 'WHEEL_PASS',
        seat: humanPlayer.id,
        count: 1,
        zone: 'hand',
        candidates: humanPlayer.hand.map(cardCode),
        title: 'Wheel of Fortune Chaos — Choose 1 Hand Card to Pass to the Left (Then Everyone Draws 1)'
      });
      return;
    }
    const passed = active.map(p => {
      if (p.hand.length === 0) return null;
      const idx = pickWorstCardIdx(p.hand, p.seq);
      return p.hand.splice(idx, 1)[0];
    });
    active.forEach((p, idx) => {
      const fromIdx = (idx - 1 + active.length) % active.length;
      const sender = active[fromIdx];
      const got = passed[fromIdx];
      if (got) {
        p.hand.push(got);
        tokens.push(`${pCode(sender.id)}>${pCode(p.id)}(${cardCode(got)})`);
      }
      drawForPlayer(state, p, 1, tokens);
    });
  },

  // 11. Justice (Anytime): Player with the most Hand cards gives 1 card to the player with the fewest.
  ch_11_justice(state, { interactive, tokens }) {
    const active = state.players.filter(p => !p.skippedThisRound);
    if (active.length < 2) return;
    const sorted = [...active].sort((a, b) => b.hand.length - a.hand.length);
    const rich = sorted[0];
    const poor = sorted[sorted.length - 1];
    if (rich.id !== poor.id && rich.hand.length > 0) {
      if (interactive && rich.isHuman && rich.hand.length > 1) {
        enqueuePending(state, {
          type: 'CHOOSE_CARD',
          subtype: 'GIVE_TO_PLAYER',
          seat: rich.id,
          recipientId: poor.id,
          count: 1,
          zone: 'hand',
          candidates: rich.hand.map(cardCode),
          title: `Justice Chaos — Choose 1 Hand Card to Give to ${poor.name}`
        });
        return;
      }
      const idx = pickWorstCardIdx(rich.hand, rich.seq);
      const given = rich.hand.splice(idx, 1)[0];
      poor.hand.push(given);
      tokens.push(`${pCode(rich.id)}>${pCode(poor.id)}(${cardCode(given)})`);
    }
  },

  // 12. The Hanged Man (Anytime): Discard 2 Hand cards to immediately tuck the top 2 cards of the Deck into your Bag.
  ch_12_hanged_man(state, { actor, interactive, tokens }) {
    if (actor.hand.length < 2) {
      // If fewer than 2 cards in hand, cannot pay full 2-card cost; discard what's available up to 2?
      // Strict rule: sacrifice up to min(2, hand.length) -> tuck matching count (0 if empty)
      if (actor.hand.length === 0) return;
    }
    const cost = Math.min(2, actor.hand.length);
    if (interactive && actor.isHuman) {
      enqueuePending(state, {
        type: 'CHOOSE_DISCARD',
        seat: actor.id,
        count: cost,
        reason: `Hanged Man Chaos: Choose ${cost} Hand card(s) to discard, then tuck top ${cost} Deck cards into Bag.`,
        afterEffect: { type: 'HANGED_MAN_TUCK', actorId: actor.id, count: cost }
      });
      return;
    }
    const sac = [];
    for (let k = 0; k < cost && actor.hand.length > 0; k++) {
      const idx = pickWorstCardIdx(actor.hand, actor.seq);
      const dc = actor.hand.splice(idx, 1)[0];
      state.grave.unshift(dc);
      sac.push('-' + cardCode(dc));
    }
    if (sac.length > 0) {
      actor.mods.selfDiscarded = true;
      tokens.push(`${pCode(actor.id)}: ${sac.join(',')}`);
    }
    const maxP = actor.mods?.maxBag || 3;
    const drawn = drawFromDeck(state, cost);
    const gained = [];
    for (const c of drawn) {
      if (actor.bag.length < maxP) {
        actor.bag.push(c);
        actor.mods.tuckedThisRound = (actor.mods.tuckedThisRound || 0) + 1;
        gained.push('+/' + cardCode(c));
      } else {
        actor.hand.push(c);
        gained.push('+' + cardCode(c));
      }
    }
    if (gained.length > 0) tokens.push(`${pCode(actor.id)}: ${gained.join(',')}`);
  },

  // 13. Death (Anytime): Destroy 1 random face-down card from EVERY player's Bag (before recycling 13).
  ch_13_death(state, { actor, tokens }) {
    if (state.roundMods.globalImmunity) return;
    for (const p of state.players) {
      if (p.skippedThisRound || p.mods?.bagImmune) continue;
      const vuln = p.bag.filter(c => !isCardExiled(p, c));
      if (vuln.length > 0) {
        const rem = vuln[randInt(state, vuln.length)];
        removeCardFromZone(p.bag, rem.uid);
        state.grave.unshift(rem);
        p.bagLostThisRound = true;
        if (actor && p.id !== actor.id) actor.mods.landedBagHit = (actor.mods.landedBagHit || 0) + 1;
        tokens.push(`${pCode(p.id)}: -/${cardCode(rem)}`);
      }
    }
  },

  // 14. Temperance (Trick): Cancel the Suit Action or King/10/Ace effect of the Minor Arcana card just played.
  ch_14_temperance(state, { tokens }) {
    state.roundMods.cancelSuitActions = true;
    const lastPlay = state.trickPlays.length > 0 ? state.trickPlays[state.trickPlays.length - 1] : null;
    if (lastPlay && lastPlay.card?.type === 'minor') {
      if (lastPlay.card.rank === 10 || lastPlay.isTenOverride) {
        lastPlay.isTenOverride = false;
        lastPlay.tenCancelled = true;
      }
      if (lastPlay.card.rank === 1) {
        lastPlay.aceCancelled = true;
      }
    }
    tokens.push('noSuit');
  },

  // 15. The Devil (Anytime): Every opponent must either discard 1 card from Hand or destroy 1 from Bag.
  ch_15_devil(state, { actor, interactive, tokens }) {
    if (state.roundMods.globalImmunity) return;
    const others = getActiveOpponents(state, actor.id);
    for (const o of others) {
      const canHand = o.hand.length > 0 && !o.mods?.handImmune;
      const vulnBag = o.mods?.bagImmune ? [] : o.bag.filter(c => !isCardExiled(o, c));
      const canBag = vulnBag.length > 0;
      if (!canHand && !canBag) continue;
      if (interactive && o.isHuman && canHand && canBag) {
        enqueuePending(state, {
          type: 'MODE_CHOICE',
          subtype: 'DEVIL_SACRIFICE',
          seat: o.id,
          attackerId: actor.id,
          options: [
            { key: 'hand', label: 'Discard 1 Hand Card' },
            { key: 'bag', label: 'Destroy 1 Bag Card' }
          ],
          title: 'The Devil Chaos — Discard 1 Hand Card or Destroy 1 Bag Card'
        });
        continue;
      }
      if (canHand && (o.hand.length > 1 || !canBag)) {
        const res = applyHandDiscard(state, {
          actor,
          target: o,
          count: 1,
          isRandom: false,
          ignoreQueen: false,
          autoResolveInterrupts: !interactive || !o.isHuman,
          allowHumanChoose: interactive && o.isHuman,
          tokens
        });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
      } else if (canBag) {
        const rem = vulnBag[randInt(state, vulnBag.length)];
        removeCardFromZone(o.bag, rem.uid);
        state.grave.unshift(rem);
        o.bagLostThisRound = true;
        actor.mods.landedBagHit = (actor.mods.landedBagHit || 0) + 1;
        tokens.push(`${pCode(o.id)}: -/${cardCode(rem)}`);
      }
    }
  },

  // 16. The Tower (Trick): Destroy the center Trump Card and replace it with the top card in the Grave.
  ch_16_tower(state, { tokens }) {
    const oldT = state.trumpCard;
    if (state.grave.length > 0) {
      state.trumpCard = state.grave.shift();
      if (oldT) state.grave.unshift(oldT);
      state.roundMods.trumpChanged = true;
      tokens.push(`T=${cardCode(state.trumpCard)}`);
    }
  },

  // 17. The Star (Anytime): Secretly inspect target opponent's Bag and draw 1 card from the Deck.
  ch_17_star(state, { actor, target, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
    if (target && target.bag.length > 0 && !target.mods?.bagConcealed) {
      state.revealed[`bag_${target.id}_for_${actor.id}`] = target.bag.map(cardCode);
      tokens.push(`${pCode(target.id)}: /V(${target.bag.map(cardCode).join(',')})`);
    }
  },

  // 18. The Moon (Anytime): Shuffle all face-down cards from every player's Bag together and deal back equally.
  ch_18_moon(state, { tokens }) {
    const pool = [];
    const counts = state.players.map(p => {
      if (p.skippedThisRound || p.mods?.bagImmune || p.mods?.bagConcealed) return 0;
      const movable = p.bag.filter(c => !isCardExiled(p, c));
      const kept = p.bag.filter(c => isCardExiled(p, c));
      pool.push(...movable);
      p.bag = kept;
      return movable.length;
    });
    const mixed = shuffleDeterministic(pool, state);
    state.players.forEach((p, idx) => {
      if (counts[idx] > 0) {
        const dealt = mixed.splice(0, counts[idx]);
        p.bag.push(...dealt);
        tokens.push(`${pCode(p.id)}: /~(${p.bag.map(cardCode).join(',')})`);
      }
    });
  },

  // 19. The Sun (Anytime): Draw 1 card from the Deck, and immediately tuck 1 extra card into your Bag.
  ch_19_sun(state, { actor, interactive, tokens }) {
    drawForPlayer(state, actor, 1, tokens);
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
          title: 'The Sun Chaos — Choose 1 Hand Card to Tuck into Bag'
        });
        return;
      }
      const idx = pickBestTuckIdx(actor);
      const tucked = actor.hand.splice(idx, 1)[0];
      actor.bag.push(tucked);
      actor.mods.tuckedThisRound = (actor.mods.tuckedThisRound || 0) + 1;
      tokens.push(`${pCode(actor.id)}: +/${cardCode(tucked)}`);
      evaluatePlayerActing(state, actor, 'BAG_TUCK', { card: tucked }, tokens);
    }
  },

  // 20. Judgement (Anytime): Every opponent with cards in their Bag must return 1 random Bag card to their Hand.
  ch_20_judgement(state, { actor, tokens }) {
    const others = getActiveOpponents(state, actor.id);
    for (const o of others) {
      if (o.mods?.bagImmune) continue;
      const pool = o.bag.filter(c => !isCardExiled(o, c));
      if (pool.length > 0) {
        const rem = pool[randInt(state, pool.length)];
        removeCardFromZone(o.bag, rem.uid);
        o.hand.push(rem);
        tokens.push(`${pCode(o.id)}: -/${cardCode(rem)}>+${cardCode(rem)}`);
      }
    }
  },

  // 21. The World (Trick): Immediately end the trick boost—gain +3 trick value (max 10) to seize the trick right now.
  ch_21_world(state, { actor, tokens }) {
    actor.mods.worldTrickBonus = (actor.mods.worldTrickBonus || 0) + 3;
    tokens.push('+3');
  }
};

/**
 * Unified Chaos Event executor.
 * Resolves the specific Chaos handler (by chaosTag), checks Acting triggers, and performs Grave Recycle X.
 */
export function executeChaosEvent(state, {
  actorId,
  majorCard,
  targetId = null,
  asTrick = false,
  interactive = true,
  enforceTiming = false
}) {
  const actor = state.players[actorId];
  if (!actor || !majorCard) return { ok: false, error: 'Missing actor or majorCard', tokens: [] };

  const cid = majorCard.majorId ?? 0;
  const pw = PATHWAYS[cid];
  const chaosTag = pw?.chaosTag;
  const handler = CHAOS_HANDLERS[chaosTag];
  if (!handler) throw new Error(`Missing chaos handler for tag: ${chaosTag}`);

  // Chaos events can be invoked at ANYTIME in any phase (even if a Trick-phase modifier or Trump swap is a no-op right now)
  // Remove major from actor hand if still present
  removeCardFromZone(actor.hand, majorCard.uid);

  const target = resolveTarget(state, actorId, targetId);
  const tokens = [];

  handler(state, { actor, majorCard, target, asTrick, interactive, tokens });

  // Track Chaos resolution & check centralized Acting conditions
  actor.mods.playedChaos = true;
  evaluatePlayerActing(state, actor, 'CHAOS', {}, tokens);

  // Grave Recycle Rule: Major Arcana + top X cards of Grave -> bottom of Deck
  const recycleCount = actor.mods?.skipRecycle ? 0 : cid;
  if (actor.mods?.skipRecycle) actor.mods.skipRecycle = false;
  const recycled = state.grave.splice(0, Math.min(recycleCount, state.grave.length));
  for (const p of state.players) {
    if (p.pathwayId === 13 && p.seq === 6 && recycled.length > 0) {
      const hCard = recycled.shift();
      p.hand.push(hCard);
      p.mods.pulledFromGrave = true;
      tokens.push(`${pCode(p.id)}: +${cardCode(hCard)}g`);
    }
  }
  state.deck.push(majorCard, ...recycled);
  const recCodes = [majorCard, ...recycled].map(cardCode).join(',');
  tokens.push(`g^>k_${boardState(recCodes)}`);

  return { ok: true, chaosTag, meta: CHAOS_META_BY_TAG[chaosTag], tokens };
}
