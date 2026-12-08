/**
 * Unified LoTM Netlist-Driven Game Engine (src/engine/engine.js)
 *
 * Pure deterministic command-response architecture:
 *   step(state, commandStr) => { ok, state, outNetlist, legalCommands, error }
 *
 * Human UI, AI agents, CLI headless games, Replay, and Demo Lab all execute
 * through this exact same engine and Netlist protocol!
 */
import { PATHWAYS, getCardSuit, COPY_ABILITY_TAGS, TARGETED_ABILITY_TAGS } from '../data/constants.js';
import { cardCode, suitCode, isFaceCard, isNumberCard } from '../utils/cards.js';
import { checkAscensionMath, evaluateTrickWinner, getUndigestedCost, getHandLimit } from '../utils/rules.js';
import { pCode, instantCastCode, abilityCastCode, boardState, formatSpentBagCodes } from '../utils/netlist.js';
import {
  cloneState,
  createInitialState,
  drawFromDeck,
  drawForPlayer,
  getActiveOpponents,
  resolveTarget,
  removeCardFromZone,
  pickWorstCardIdx,
  randInt,
  isCardExiled,
  makeCardFromCode,
  trackGainedCards
} from './state.js';
import { face_king, face_knight, face_queen } from './faces.js';
import { resolveSuitAction, applyBagAttack, applyHandDiscard } from './suits.js';
import { executeChaosEvent, enqueuePending } from './chaos.js';
import { executeSequenceAbility } from './abilities.js';
import { evaluatePlayerActing, evaluateEndOfRoundActing } from './acting.js';
import { parseCommand, getLegalCommands } from './protocol.js';

function appendOut(state, outLines, line) {
  if (!line) return;
  outLines.push(line);
  state.netlistLog.push(line);
}

function advancePendingQueue(state) {
  if (state.pendingQueue && state.pendingQueue.length > 0) {
    state.pending = state.pendingQueue.shift();
  } else {
    state.pending = null;
  }
}

function activeSeats(state) {
  return state.players.filter(p => !p.skippedThisRound).map(p => p.id);
}

// ============================================================================
// PHASE TRANSITIONS
// ============================================================================
function startDraftPhase(state, outLines) {
  const active = state.players.filter(p => !p.skippedThisRound);
  const drawCount = active.length + 1;
  state.centerDraft = drawFromDeck(state, drawCount);
  const n = state.players.length;
  state.draftOrder = [...active]
    .sort((a, b) => {
      if (b.seq !== a.seq) return b.seq - a.seq;
      return ((a.id - state.dealerIdx + n) % n) - ((b.id - state.dealerIdx + n) % n);
    })
    .map(p => p.id);
  state.draftTurnIdx = 0;
  state.phase = 'DRAFT';
  state.activeSeat = state.draftOrder[0] ?? 0;
  appendOut(state, outLines, `D${state.round}= ${state.centerDraft.map(cardCode).join(', ')}`);
}

function startTrickPhase(state, outLines) {
  state.trumpCard = state.centerDraft[0] || null;
  state.centerDraft = [];
  state.trickOrder = [...state.draftOrder].reverse();
  state.trickTurnIdx = 0;
  state.trickPlays = [];
  state.phase = 'TRICK';
  state.activeSeat = state.trickOrder[0] ?? 0;
  appendOut(state, outLines, `T${state.round}= ${state.trumpCard ? cardCode(state.trumpCard) : '—'}`);
  // Skip any trickOrder player with 0 cards
  skipEmptyTrickPlayers(state, outLines);
}

function skipEmptyTrickPlayers(state, outLines) {
  while (state.phase === 'TRICK' && state.trickTurnIdx < state.trickOrder.length) {
    const sid = state.trickOrder[state.trickTurnIdx];
    const pl = state.players[sid];
    if (!pl || pl.skippedThisRound || pl.hand.length === 0) {
      state.trickTurnIdx++;
    } else {
      state.activeSeat = sid;
      return;
    }
  }
  if (state.phase === 'TRICK' && state.trickTurnIdx >= state.trickOrder.length) {
    finishTrick(state, outLines);
  }
}

function finishTrick(state, outLines) {
  const tokens = [];

  // Frenzied Mage (P4S3) Distort Values: swap numeric trick value between actor and target!
  for (const pl of state.players) {
    if (pl.mods?.distortSwapTargetId != null) {
      const myPlay = state.trickPlays.find(tp => tp.playerId === pl.id);
      const tgtPlay = state.trickPlays.find(tp => tp.playerId === pl.mods.distortSwapTargetId);
      if (myPlay && tgtPlay) {
        const tmp = myPlay.effValue;
        myPlay.effValue = tgtPlay.effValue;
        tgtPlay.effValue = tmp;
        tokens.push(`${pCode(pl.id)}↔${pCode(tgtPlay.playerId)}(val:${myPlay.effValue}↔${tgtPlay.effValue})`);
      }
    }
  }

  // Wisdom Angel (P9S2) Omniscient Insight: if target opponent played the predicted suit, Wisdom Angel wins!
  for (const pl of state.players) {
    if (pl.mods?.wisdomPredictSuit && pl.mods?.wisdomTargetId != null) {
      const tgtPlay = state.trickPlays.find(tp => tp.playerId === pl.mods.wisdomTargetId);
      if (tgtPlay && (tgtPlay.effSuit === pl.mods.wisdomPredictSuit || getCardSuit(tgtPlay.card) === pl.mods.wisdomPredictSuit)) {
        state.roundMods.wisdomWinnerId = pl.id;
        tokens.push(`${pCode(pl.id)}: wisdomWin(${pl.mods.wisdomPredictSuit})`);
      }
    }
  }

  const winPlay = evaluateTrickWinner(state.trickPlays, state.trumpCard, state.roundMods);
  state.trickWinnerId = winPlay ? winPlay.playerId : (state.trickOrder[0] ?? 0);
  const winner = state.players[state.trickWinnerId];
  if (winner) winner.mods.wonTrick = true;

  // War Bishop (P7S3) War penalty on trick losers
  if (state.roundMods.warDeclared) {
    for (const pl of state.players) {
      if (pl.id !== winner.id && !pl.skippedThisRound && pl.hand.length > 0 && !pl.mods?.handImmune) {
        const res = applyHandDiscard(state, {
          actor: null,
          target: pl,
          count: 1,
          isRandom: false,
          ignoreQueen: true,
          autoResolveInterrupts: true,
          allowHumanChoose: pl.isHuman,
          tokens
        });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
      }
    }
  }

  // Trick-win ability payoffs
  if (winner?.mods?.eternalNight) drawForPlayer(state, winner, 2, tokens);
  if (winner?.mods?.folkWinDraw) drawForPlayer(state, winner, 1, tokens);
  if (winner?.mods?.parasiteWinDraw) drawForPlayer(state, winner, 1, tokens);
  if (winner?.mods?.entropyWinDraw) drawForPlayer(state, winner, 1, tokens);
  if (winner?.mods?.warriorWinDraw) drawForPlayer(state, winner, 1, tokens);
  if (winner?.mods?.werewolfWinDraw) drawForPlayer(state, winner, 1, tokens);

  // Sea King (P5S3) Lightning Sovereign: if you win the trick, destroy 1 rival Bag card!
  if (winner?.mods?.seaKingWinDestroyBag) {
    const opp = getActiveOpponents(state, winner.id).find(o => o.bag.length > 0) || getActiveOpponents(state, winner.id)[0];
    if (opp) applyBagAttack(state, { actor: winner, target: opp, count: 1, autoResolveInterrupts: true, tokens });
  }

  // Dream Weaver (P11S3) & Wraith (P14S5) loser triggers
  for (const pl of state.players) {
    if (pl.mods?.dreamWeaverTargetId != null && winner && pl.mods.dreamWeaverTargetId !== winner.id) {
      pl.mods.dreamWeaverLostTarget = true;
    }
    if (pl.mods?.wraithTargetId != null && winner && pl.mods.wraithTargetId !== winner.id) {
      pl.mods.wraithTargetLost = true;
      drawForPlayer(state, pl, 1, tokens);
    }
  }

  // Author (P11S1) Reasonable Development: if predicted winner comes true, tuck Trump Card directly into Bag!
  for (const pl of state.players) {
    if (pl.mods?.authorPredictedWinnerId != null && winner && pl.mods.authorPredictedWinnerId === winner.id) {
      pl.mods.authorScriptTrue = true;
      if (state.trumpCard) {
        const tc = state.trumpCard;
        const maxP = pl.mods?.maxBag || 3;
        if (pl.bag.length < maxP) {
          pl.bag.push(tc);
          tokens.push(`${pCode(pl.id)}: authorTuck(+/${cardCode(tc)})`);
        } else {
          pl.hand.push(tc);
          tokens.push(`${pCode(pl.id)}: authorTake(+${cardCode(tc)})`);
        }
        state.trumpCard = drawFromDeck(state, 1)[0] || null;
      }
    }
  }

  // Strength S9 Warrior: if you lose a trick, take winning card into Hand
  let winTaken = false;
  if (winPlay) {
    for (const pl of state.players) {
      if (pl.id !== winner.id && pl.mods?.warriorTakeWinner && !winPlay.absorbed && !winTaken) {
        pl.hand.push(winPlay.card);
        winPlay.absorbed = true;
        winTaken = true;
        tokens.push(`${pCode(pl.id)}: +${cardCode(winPlay.card)}`);
      }
    }
  }

  // Emperor S6 Baron of Corruption: after trick, take 1 played trick card into Bag
  for (const pl of state.players) {
    if (pl.mods?.baronBag && pl.bag.length < (pl.mods.maxBag || 3)) {
      const avail = state.trickPlays.filter(tp => !tp.absorbed);
      const pickTp = avail.find(tp => tp.card.type === 'minor' && (tp.card.rank === 10 || tp.card.rank <= pl.seq)) || avail[0];
      if (pickTp) {
        pl.bag.push(pickTp.card);
        pickTp.absorbed = true;
        tokens.push(`${pCode(pl.id)}: +/${cardCode(pickTp.card)}`);
      }
    }
  }

  // Centralized Trick-Win Acting Evaluation for all players!
  for (const pl of state.players) {
    evaluatePlayerActing(state, pl, 'TRICK_WIN', { winnerId: winner?.id, card: winPlay?.card }, tokens);
  }

  if (tokens.length > 0) {
    appendOut(state, outLines, tokens.join(', '));
  }
  state.phase = 'TRICK_REWARD';
  state.activeSeat = state.trickWinnerId;
}

function enterAscendPhase(state, outLines) {
  for (const tp of state.trickPlays) {
    if (!tp.absorbed) state.grave.unshift(tp.card);
  }
  state.trickPlays = [];

  // Centralized End-of-Round Acting Evaluation (all 22 pathways)
  const tokens = [];
  evaluateEndOfRoundActing(state, tokens);
  if (tokens.length > 0) appendOut(state, outLines, tokens.join(', '));

  state.phase = 'ASCEND';
  state.ascendDoneSeats = [];
  const active = activeSeats(state);
  state.activeSeat = active[0] ?? 0;
  appendOut(state, outLines, `A${state.round}=`);
}

function advanceAscendSeatOrFinishRound(state, outLines) {
  const active = activeSeats(state);
  const next = active.find(sid => !state.ascendDoneSeats.includes(sid));
  if (next != null) {
    state.activeSeat = next;
    return;
  }
  const overCap = state.players.find(p => p.hand.length > getHandLimit(p.seq, state.handLimitMode));
  if (overCap) {
    state.phase = 'TRIM';
    state.activeSeat = overCap.id;
    return;
  }
  beginNextRound(state, outLines);
}

function beginNextRound(state, outLines) {
  // End-of-round deferred draws (Shadow Ascetic P12S7, Guardian P8S5, Dawn Paladin P8S6)
  const endDrawTokens = [];
  for (const p of state.players) {
    if (p.mods?.shadowAsceticEndDraw) drawForPlayer(state, p, 1, endDrawTokens);
    if (p.mods?.guardianEndDraw && !p.bagLostThisRound && !p.lostCardThisRound) drawForPlayer(state, p, 1, endDrawTokens);
    if (p.mods?.paladinEndDraw && !p.bagLostThisRound) drawForPlayer(state, p, 1, endDrawTokens);
  }
  if (endDrawTokens.length > 0) appendOut(state, outLines, endDrawTokens.join(', '));

  appendOut(state, outLines, `A${state.round}&`);

  // Mental break check for 0-card hands at round end
  for (const p of state.players) {
    const mentalBreak = !p.skippedThisRound && p.hand.length === 0;
    p.skipNextTurn = p.skippedThisRound ? false : (p.skipNextTurn || mentalBreak);
    p.skippedThisRound = false;
  }

  state.round += 1;
  state.dealerIdx = (state.dealerIdx + 1) % state.players.length;
  state.roundMods = {};
  state.trickPlays = [];
  state.trickWinnerId = null;
  state.bagDoneSeats = [];
  state.ascendDoneSeats = [];

  for (const p of state.players) {
    // 4-Round Gradual Digestion Decay: increment seqRounds if player stayed at same Sequence this round
    if (!p.ascendedThisRound && p.seq > 0) {
      p.seqRounds = (p.seqRounds || 0) + 1;
    }
    p.abilityUsed = false;
    p.ascendedThisRound = false;
    p.bagLostThisRound = false;
    p.targetedThisRound = false;
    p.lostCardThisRound = false;
    p.playedAttackThisRound = false;
    p.mods = {};
    // Note: p.exiledBagUids persists across rounds (Secrets Sorcerer P1S4)!
  }

  const inactiveTags = state.players.filter(p => p.skipNextTurn).map(p => `${pCode(p.id)}x`);
  appendOut(state, outLines, inactiveTags.length > 0 ? `R${state.round}= (${inactiveTags.join(', ')})` : `R${state.round}=`);

  for (const p of state.players) {
    if (p.skipNextTurn) {
      p.skippedThisRound = true;
      p.skipNextTurn = false;
      const rec = drawFromDeck(state, 2);
      p.hand.push(...rec);
      appendOut(state, outLines, `${pCode(p.id)}x (${rec.map(c => '+' + cardCode(c)).join(',')})`);
      state.bagDoneSeats.push(p.id);
    }
  }

  state.phase = 'BAG';
  const active = activeSeats(state);
  if (active.length === 0) {
    beginNextRound(state, outLines);
    return;
  }
  state.activeSeat = active[0];
}

// ============================================================================
// AFTER-EFFECT CONTINUATIONS (Fired after a CHOOSE_DISCARD / sub-choice resolves)
// ============================================================================
function runAfterEffect(state, afterEffect, tokens) {
  if (!afterEffect) return;
  const actor = state.players[afterEffect.actorId];
  const target = afterEffect.targetId != null ? state.players[afterEffect.targetId] : null;

  switch (afterEffect.type) {
    case 'HANGED_MAN_TUCK': {
      if (!actor) break;
      const maxP = actor.mods?.maxBag || 3;
      const drawn = drawFromDeck(state, afterEffect.count || 2);
      const gained = [];
      for (const c of drawn) {
        if (actor.bag.length < maxP) { actor.bag.push(c); gained.push('+/' + cardCode(c)); }
        else { actor.hand.push(c); gained.push('+' + cardCode(c)); }
      }
      if (gained.length > 0) tokens.push(`${pCode(actor.id)}: ${gained.join(',')}`);
      break;
    }
    case 'WARLOCK_RESOLVE': {
      if (!actor) break;
      resolveSuitAction(state, 'pentacles', { actor, target, tokens });
      if (target) resolveSuitAction(state, 'swords', { actor, target, tokens });
      break;
    }
    case 'GRAVE_MAJOR_PICK': {
      if (!actor) break;
      if (afterEffect.mathLeewayMin) actor.mods.mathLeeway = Math.max(actor.mods.mathLeeway || 0, afterEffect.mathLeewayMin);
      const majors = state.grave.filter(c => c.type === 'major');
      if (majors.length > 0) {
        if (actor.isHuman && majors.length > 1) {
          enqueuePending(state, {
            type: 'CHOOSE_CARD',
            subtype: 'GRAVE_TO_HAND',
            seat: actor.id,
            count: 1,
            zone: 'grave',
            candidates: majors.map(cardCode),
            title: 'Choose a Major Arcana from Grave'
          });
        } else {
          const maj = majors[0];
          removeCardFromZone(state.grave, maj.uid);
          actor.hand.push(maj);
          actor.mods.pulledFromGrave = true;
          trackGainedCards(actor, maj);
          tokens.push(`${pCode(actor.id)}: +${cardCode(maj)}g`);
        }
        if (afterEffect.bonusDraw > 0) drawForPlayer(state, actor, afterEffect.bonusDraw, tokens);
      } else if (afterEffect.fallbackDraw > 0) {
        drawForPlayer(state, actor, afterEffect.fallbackDraw, tokens);
      }
      break;
    }
    case 'PLAGUE_TAKE_FROM_GRAVE': {
      if (!actor || state.grave.length === 0) break;
      const topCode = cardCode(state.grave[0]);
      if (actor.isHuman) {
        enqueuePending(state, {
          type: 'CHOOSE_CARD',
          subtype: 'GRAVE_TO_HAND_OPTIONAL',
          seat: actor.id,
          count: 1,
          zone: 'grave',
          optional: true,
          candidates: [topCode],
          title: 'Affliction (Plague) — Optionally Take Discarded Card'
        });
      } else {
        const c = state.grave.shift();
        actor.hand.push(c);
        trackGainedCards(actor, c);
        tokens.push(`${pCode(actor.id)}: +${cardCode(c)}g`);
      }
      break;
    }
    case 'SET_MODS': {
      if (!actor) break;
      for (const [k, v] of Object.entries(afterEffect.mods || {})) {
        if (k === 'trickBonusAdd') actor.mods.trickBonus = (actor.mods.trickBonus || 0) + v;
        else if (k === 'mathLeewayMin') actor.mods.mathLeeway = Math.max(actor.mods.mathLeeway || 0, v);
        else actor.mods[k] = v;
      }
      if (afterEffect.drawCount > 0) {
        drawForPlayer(state, actor, afterEffect.drawCount, tokens);
      } else if (afterEffect.lowHandDraw && actor.hand.length <= afterEffect.lowHandDraw) {
        drawForPlayer(state, actor, 1, tokens);
      }
      break;
    }
    case 'PYRO_RESOLVE': {
      if (!actor) break;
      for (const tid of afterEffect.targetIds || []) {
        const o = state.players[tid];
        if (!o) continue;
        const res = applyHandDiscard(state, { actor, target: o, count: 1, allowHumanChoose: o.isHuman, autoResolveInterrupts: true, tokens });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
      }
      break;
    }
    case 'DRAW_N': {
      if (!actor) break;
      drawForPlayer(state, actor, afterEffect.count || 1, tokens);
      break;
    }
    case 'LISTENER_GRAVE_PICK': {
      if (!actor) break;
      const cands = (afterEffect.candidates || []).filter(code => state.grave.some(c => cardCode(c) === code));
      if (cands.length > 0) {
        if (actor.isHuman) {
          enqueuePending(state, {
            type: 'CHOOSE_CARD',
            subtype: 'GRAVE_TO_HAND',
            seat: actor.id,
            count: 1,
            zone: 'grave',
            candidates: cands,
            title: 'Listener — Choose 1 Card from Top 4 of Grave'
          });
        } else {
          const picked = removeCardFromZone(state.grave, cands[0]);
          if (picked) {
            actor.hand.push(picked);
            actor.mods.pulledFromGrave = true;
            trackGainedCards(actor, picked);
            tokens.push(`${pCode(actor.id)}: +${cardCode(picked)}g`);
          }
        }
      }
      if (afterEffect.bonusDraw > 0) drawForPlayer(state, actor, afterEffect.bonusDraw, tokens);
      else if (afterEffect.lowHandDraw && actor.hand.length <= afterEffect.lowHandDraw) drawForPlayer(state, actor, 1, tokens);
      break;
    }
    case 'ROSE_BISHOP_BAG_PICK': {
      if (!actor) break;
      const maxP = actor.mods?.maxBag || 3;
      const pool = actor.bag.length < maxP ? state.grave.slice(0, 5).filter(isNumberCard) : [];
      if (pool.length === 0) {
        drawForPlayer(state, actor, 1, tokens);
        break;
      }
      if (actor.isHuman && pool.length > 1) {
        enqueuePending(state, {
          type: 'CHOOSE_CARD',
          subtype: 'GRAVE_TO_BAG',
          seat: actor.id,
          count: 1,
          zone: 'grave',
          candidates: pool.map(cardCode),
          title: 'Rose Bishop — Choose 1 Numbered Card from Top 5 of Grave into Bag'
        });
      } else {
        const pick = pool.find(c => c.rank === actor.seq || c.rank === 10 || c.rank <= actor.seq) || pool[0];
        removeCardFromZone(state.grave, pick.uid);
        actor.bag.push(pick);
        actor.mods.pulledFromGrave = true;
        tokens.push(`${pCode(actor.id)}: +/${cardCode(pick)}g`);
      }
      break;
    }
    case 'BLOOD_RITUAL_RESOLVE': {
      if (!actor) break;
      for (const o of getActiveOpponents(state, actor.id)) {
        const res = applyHandDiscard(state, { actor, target: o, count: 1, allowHumanChoose: o.isHuman, autoResolveInterrupts: true, tokens });
        if (res.needsChoice) enqueuePending(state, res.needsChoice);
      }
      drawForPlayer(state, actor, afterEffect.drawCount || 2, tokens);
      break;
    }
    case 'PUPPET_RESOLVE': {
      if (!actor || !target) break;
      applyBagAttack(state, { actor, target, count: 1, autoResolveInterrupts: true, tokens });
      const res = applyHandDiscard(state, { actor, target, count: 1, allowHumanChoose: target.isHuman, autoResolveInterrupts: true, tokens });
      if (res.needsChoice) enqueuePending(state, res.needsChoice);
      break;
    }
    case 'MASSACRE_RESOLVE': {
      if (!actor) break;
      for (const o of getActiveOpponents(state, actor.id)) {
        if (o.hand.length <= 5) applyBagAttack(state, { actor, target: o, count: 1, autoResolveInterrupts: true, tokens });
      }
      break;
    }
    case 'FILTHY_MONARCH_CHECK': {
      if (!actor || !target) break;
      if (target.hand.length === 0) {
        drawForPlayer(state, actor, 2, tokens);
        const maxP = actor.mods?.maxBag || 3;
        if (actor.bag.length < maxP && actor.hand.length > 0) {
          const tucked = actor.hand.pop();
          actor.bag.push(tucked);
          tokens.push(`${pCode(actor.id)}: +/${cardCode(tucked)}`);
        }
      }
      break;
    }
    default:
      break;
  }
}

// ============================================================================
// TRICK PLAY RESOLUTION (Shared by initial play AND after interrupt PASS!)
// ============================================================================
function resolveTrickCardPlay(state, { actorId, card, targetId, skipInterruptCheck = false, interactive = true, outLines }) {
  const actor = state.players[actorId];
  const target = resolveTarget(state, actorId, targetId);

  // Wraith (P14S5) Possession: target must play a random card from Hand!
  if (actor.mods?.possessedRandomPlay && actor.hand.length > 1) {
    actor.mods.possessedRandomPlay = false;
    card = actor.hand[randInt(state, actor.hand.length)];
  }
  if (actor.mods?.forcedTrickCardUid) {
    actor.mods.forcedTrickCardUid = null;
  }

  // 1. Major Arcana played directly into Trick
  if (card.type === 'major') {
    removeCardFromZone(actor.hand, card.uid);
    state.trickPlays.push({
      playerId: actorId,
      card,
      effValue: card.majorId,
      effSuit: 'major',
      isTenOverride: false,
      countsAsTrump: state.trumpCard?.type === 'major',
      faceCanWin: false,
      winsTies: !!actor.mods?.winsTies,
      absorbed: true
    });
    const chRes = executeChaosEvent(state, {
      actorId,
      majorCard: card,
      targetId: target?.id ?? null,
      asTrick: true,
      interactive,
      enforceTiming: false
    });
    const eff = chRes.tokens.length > 0 ? ` (${chRes.tokens.join(', ')})` : '';
    appendOut(state, outLines, `${pCode(actorId)}: ${cardCode(card)}${eff}`);
    state.trickTurnIdx++;
    if (!state.pending) skipEmptyTrickPlayers(state, outLines);
    return;
  }

  // Effective Suit (Faceless P0S6 Disguise overrides Trick Suit AND Suit Action; Cognizer P9S3 copies Trick Suit only)
  const disguiseSuit = actor.mods?.disguiseSuit || null;
  const copySuit = actor.mods?.copyTrickSuit || null;
  const effectiveTrickSuit = disguiseSuit || copySuit || card.suit;
  const effectiveActionSuit = disguiseSuit || card.suit;

  // 2. Check for reactive Interrupt BEFORE resolving Sword/Wand trick play
  const isAttackSuit = effectiveActionSuit === 'swords' || effectiveActionSuit === 'wands';
  const canInterruptCheck = !skipInterruptCheck && interactive && target && target.isHuman && !actor.isHuman
    && isAttackSuit && !state.roundMods.cancelSuitActions && !state.roundMods.globalImmunity
    && !actor.mods?.unblockable && !actor.mods?.meleeIgnoreFace && !state.roundMods.spatialLock
    && !(state.roundMods.apocalypse && state.roundMods.apocalypseOwner !== target.id)
    && !(state.roundMods.paladinLockOwner != null && target.id !== state.roundMods.paladinLockOwner);

  if (canInterruptCheck) {
    const swordHit = effectiveActionSuit === 'swords' && target.bag.length > 0 && !target.mods?.bagImmune;
    const wandHit = effectiveActionSuit === 'wands' && !target.mods?.handImmune;
    if (swordHit || wandHit) {
      const knights = effectiveActionSuit === 'swords' ? target.hand.filter(c => c.rank === 12).map(cardCode) : [];
      const queens = effectiveActionSuit === 'wands' ? target.hand.filter(c => c.rank === 13).map(cardCode) : [];
      const hasMajors = target.hand.some(c => c.type === 'major');
      const canAbility = !target.abilityUsed && target.seq > 0;
      if (knights.length > 0 || queens.length > 0 || hasMajors || canAbility) {
        enqueuePending(state, {
          type: 'INTERRUPT',
          source: 'trick',
          seat: target.id,
          attackerId: actorId,
          attackType: effectiveActionSuit === 'swords' ? 'sword' : 'wand',
          cardCode: cardCode(card),
          knights,
          queens,
          canFigurine: false
        });
        appendOut(state, outLines, `${pCode(actorId)}: ${cardCode(card)}(${pCode(target.id)}) [WAIT ${pCode(target.id)}:INT]`);
        return;
      }
    }
  }

  // 3. Remove card from Hand & check Judge Prohibition
  removeCardFromZone(actor.hand, card.uid);
  const tokens = [];

  if (disguiseSuit) {
    actor.mods.usedDisguiseSuit = true;
    actor.mods.disguiseSuit = null;
    tokens.push(`as ${suitCode(disguiseSuit)}`);
  } else if (copySuit) {
    actor.mods.usedCopiedSuit = true;
    actor.mods.copyTrickSuit = null;
    tokens.push(`suit=${suitCode(copySuit)}`);
  }

  if (state.roundMods.forbidSuit && state.roundMods.forbidOwner !== actorId && effectiveTrickSuit === state.roundMods.forbidSuit) {
    const judge = state.players[state.roundMods.forbidOwner];
    if (judge && actor.hand.length > 0) {
      const idx = pickWorstCardIdx(actor.hand, actor.seq);
      const fine = actor.hand.splice(idx, 1)[0];
      judge.hand.push(fine);
      judge.mods.prohibitionTaxed = true;
      tokens.push(`${pCode(actorId)}>${pCode(judge.id)}(${cardCode(fine)})`);
      evaluatePlayerActing(state, judge, 'TRICK_PLAY', {}, tokens);
    }
  }

  // 4. Compute effective Trick Value & Suit
  const isLeadingPlay = state.trickPlays.length === 0;
  const isLastPlay = state.trickPlays.length === state.trickOrder.length - 1;
  const isTrumpCardPlay = !!(
    state.trumpCard &&
    effectiveTrickSuit === getCardSuit(state.trumpCard) &&
    !state.roundMods.abolishTrump &&
    !state.roundMods.noTrumpChariot
  );

  // Face card win value (Iron-Blooded Knight P7S4: N/K=11; Knowledge Moor P16S2: K=10)
  let faceWinValue = 0;
  if (actor.mods?.ironBloodedKnight && (card.rank === 12 || card.rank === 14)) faceWinValue = 11;
  else if (actor.mods?.knowledgeMoorKing && card.rank === 14) faceWinValue = 10;

  let effValue = card.rank <= 10 ? card.rank : (faceWinValue || 0);
  const rawBase = effValue;
  if (actor.mods?.degenerateTen) {
    effValue = 10;
  } else if (card.rank <= 9) {
    if (actor.mods?.trickBonus) effValue = Math.min(9, effValue + actor.mods.trickBonus);
    if (actor.mods?.folkLeadExtra && isLeadingPlay) effValue = Math.min(9, effValue + actor.mods.folkLeadExtra);
    if (actor.mods?.barbarianLowBonus && card.rank <= 6) effValue = Math.min(9, effValue + actor.mods.barbarianLowBonus);
    if (actor.mods?.nightOwlLastBonus && isLastPlay) {
      const b = typeof actor.mods.nightOwlLastBonus === 'number' ? actor.mods.nightOwlLastBonus : 1;
      effValue = Math.min(9, effValue + b);
    }
    if (actor.mods?.wandCupBonus && (effectiveTrickSuit === 'wands' || effectiveTrickSuit === 'cups')) effValue = Math.min(9, effValue + actor.mods.wandCupBonus);
    if (actor.mods?.sunBoost && (effectiveTrickSuit === 'cups' || effectiveTrickSuit === 'pentacles')) effValue = Math.min(9, effValue + actor.mods.sunBoost);
    // Corpse Collector (P13S9): +2 trick value when matching top Grave suit!
    if (actor.mods?.corpseTopGraveBonus && state.grave[0] && getCardSuit(state.grave[0]) === effectiveTrickSuit) {
      effValue = Math.min(9, effValue + actor.mods.corpseTopGraveBonus);
      actor.mods.matchedTopGraveSuit = true;
    }
    // Biologist (P21S6): +1 trick value per Bag card (max +4)!
    if (actor.mods?.biologistBagBonus && actor.bag.length > 0) {
      effValue = Math.min(9, effValue + Math.min(4, actor.bag.length));
    }
  }
  // The World Chaos (+3 max 10)
  if (actor.mods?.worldTrickBonus && card.rank <= 10) {
    effValue = Math.min(10, effValue + actor.mods.worldTrickBonus);
  }
  // Winner (P10S5) Jackpot (+4 max 10 if matches Trump Suit or Number)
  if (actor.mods?.jackpotBoost && state.trumpCard && (effectiveTrickSuit === getCardSuit(state.trumpCard) || (card.rank && card.rank === state.trumpCard.rank))) {
    effValue = Math.min(10, effValue + 4);
    actor.mods.hitJackpot = true;
  }
  if (actor.mods?.nonTrumpPenalty && !isTrumpCardPlay && effValue > 1) {
    effValue = Math.max(1, effValue - actor.mods.nonTrumpPenalty);
  }
  if (actor.mods?.trickPenalty && effValue > 1) {
    effValue = Math.max(1, effValue - actor.mods.trickPenalty);
  }
  // Duke of Entropy (P4S2): halve target opponent's trick value (rounded down, min 1)
  if (actor.mods?.entropyHalve && card.rank <= 10 && effValue > 1) {
    effValue = Math.max(1, Math.floor(effValue / 2));
  }

  // Conditional lead/trump/last draws
  if (actor.mods?.sailorLeadDraw && isLeadingPlay) {
    drawForPlayer(state, actor, 1, tokens);
  }
  if (actor.mods?.arbiterTrumpDraw && isTrumpCardPlay) {
    drawForPlayer(state, actor, 1, tokens);
  }
  if (actor.mods?.concealLastDraw && isLastPlay) {
    drawForPlayer(state, actor, 1, tokens);
  }

  const countsAsTrump = !!actor.mods?.countsAsTrump
    || (!!actor.mods?.cupsAreTrump && effectiveTrickSuit === 'cups')
    || (!!actor.mods?.seafarerLeadTrump && isLeadingPlay);
  const countsAsLead = !!actor.mods?.countsAsLead;
  const isTenOverride = card.rank === 10 || !!actor.mods?.degenerateTen;

  const playEntry = {
    playerId: actorId,
    card,
    effValue,
    effSuit: effectiveTrickSuit,
    isTenOverride,
    countsAsTrump,
    countsAsLead,
    faceCanWin: faceWinValue > 0,
    faceWinValue,
    astronomerTenAsAce: !!actor.mods?.astronomerWild,
    winsTies: !!actor.mods?.winsTies,
    absorbed: false
  };
  state.trickPlays.push(playEntry);

  // 5. Resolve King + Suit Action (unless silenced/cancelled)
  if (!state.roundMods.cancelSuitActions && !actor.mods?.silenced) {
    if (card.rank === 14 && target) {
      face_king(state, { actor, target, kingCard: card, tokens });
    }
    const suitRes = resolveSuitAction(state, effectiveActionSuit, {
      actor,
      target,
      sourceCard: card,
      interactive,
      allowInterrupt: false,
      autoResolveInterrupts: !skipInterruptCheck && !(target && target.isHuman),
      allowHumanChoose: interactive && target?.isHuman,
      tokens
    });
    if (suitRes?.absorbedByPaladin) playEntry.absorbed = true;
    if (suitRes?.needsChoice) enqueuePending(state, suitRes.needsChoice);
  }

  // 6. Track play flags & run Centralized Acting evaluation!
  actor.mods.ledTrick = actor.mods.ledTrick || isLeadingPlay;
  actor.mods.playedLast = actor.mods.playedLast || isLastPlay;
  actor.mods.playedSuit = effectiveTrickSuit;
  actor.mods.playedRank = card.rank || 0;
  actor.mods.playedFace = actor.mods.playedFace || isFaceCard(card);
  actor.mods.playedTen = actor.mods.playedTen || (card.rank === 10);
  actor.mods.playedBoosted = actor.mods.playedBoosted || (effValue > rawBase) || countsAsTrump;
  actor.mods.playedTrump = actor.mods.playedTrump || isTrumpCardPlay || countsAsTrump;
  actor.mods.playedLeadSuit = actor.mods.playedLeadSuit || (state.trickPlays[0] && effectiveTrickSuit === state.trickPlays[0].effSuit);
  evaluatePlayerActing(state, actor, 'TRICK_PLAY', { card }, tokens);

  const baseVal = card.rank <= 10 ? card.rank : 0;
  const tvDelta = card.rank <= 10 ? (effValue - baseVal) : 0;
  const tvTag = tvDelta !== 0 ? `(${tvDelta > 0 ? '+' : ''}${tvDelta}=${effValue})` : '';
  const effStr = tokens.length > 0 ? ` (${tokens.join(', ')})` : '';
  appendOut(state, outLines, `${pCode(actorId)}: ${cardCode(card)}${tvTag}${effStr}`);

  state.trickTurnIdx++;
  if (!state.pending) {
    skipEmptyTrickPlayers(state, outLines);
  }
}

// ============================================================================
// MAIN PURE STEP FUNCTION: step(prevState, commandStr)
// ============================================================================
export function step(prevState, commandStr, opts = {}) {
  const interactive = opts.interactive ?? true;
  const enforceTiming = opts.enforceTiming ?? true;
  const mutate = !!opts.mutate;
  const computeLegal = opts.computeLegal !== false;
  const parsed = parseCommand(commandStr);
  if (!parsed.ok) {
    return { ok: false, state: prevState, outNetlist: [], legalCommands: computeLegal ? getLegalCommands(prevState) : null, error: parsed.error };
  }

  const state = mutate ? prevState : cloneState(prevState);
  const outLines = [];

  if (state.phase === 'GAME_OVER' || state.winnerId != null) {
    return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Game is already over.' };
  }

  const actor = state.players[parsed.seat];
  if (!actor) {
    return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Invalid seat #${parsed.seat + 1}` };
  }

  // ==================== 1. HANDLE PENDING DECISION ====================
  if (state.pending) {
    const pi = state.pending;
    if (parsed.seat !== pi.seat) {
      return {
        ok: false,
        state: prevState,
        outNetlist: [],
        legalCommands: getLegalCommands(prevState),
        error: `Waiting for ${pCode(pi.seat)} (${pi.type}), got ${pCode(parsed.seat)}`
      };
    }
    const tokens = [];

    // 1A. INTERRUPT
    if (pi.type === 'INTERRUPT') {
      const attacker = pi.attackerId != null ? state.players[pi.attackerId] : null;
      advancePendingQueue(state);

      if (parsed.type === 'INTERRUPT_PASS') {
        appendOut(state, outLines, `![${pCode(actor.id)}: PASS]`);
        if (pi.source === 'trick' && attacker) {
          const card = attacker.hand.find(c => cardCode(c) === pi.cardCode);
          if (card) {
            resolveTrickCardPlay(state, { actorId: attacker.id, card, targetId: actor.id, skipInterruptCheck: true, interactive, outLines });
          }
        } else if (pi.source === 'witch_burn' && attacker) {
          const res = applyBagAttack(state, { actor: attacker, target: actor, count: 1, ignoreKnight: true, autoResolveInterrupts: false, tokens });
          if (res.hits > 0) drawForPlayer(state, attacker, 1, tokens);
          evaluatePlayerActing(state, attacker, 'SUIT_ACTION', {}, tokens);
          if (tokens.length > 0) appendOut(state, outLines, tokens.join(', '));
        } else if (pi.source === 'unshadowed_spear' && attacker) {
          applyBagAttack(state, { actor: attacker, target: actor, count: 1, ignoreTraps: true, ignoreKnight: true, autoResolveInterrupts: false, tokens });
          evaluatePlayerActing(state, attacker, 'SUIT_ACTION', {}, tokens);
          if (tokens.length > 0) appendOut(state, outLines, tokens.join(', '));
        } else if (pi.source === 'ability_bag' && attacker) {
          const res = applyBagAttack(state, { actor: attacker, target: actor, count: pi.hitCount || 1, ignoreTraps: !!pi.ignoreTraps, ignoreKnight: true, autoResolveInterrupts: false, tokens });
          if (pi.drawOnHit && res.hits > 0) drawForPlayer(state, attacker, 1, tokens);
          evaluatePlayerActing(state, attacker, 'SUIT_ACTION', {}, tokens);
          if (tokens.length > 0) appendOut(state, outLines, tokens.join(', '));
        } else if (pi.source === 'chaos_discard' || pi.source === 'ability_discard') {
          const res = applyHandDiscard(state, {
            actor: attacker,
            target: actor,
            count: pi.discardCount || 1,
            isRandom: !!pi.isRandom,
            ignoreQueen: true,
            allowHumanChoose: interactive && actor.isHuman && !pi.isRandom,
            autoResolveInterrupts: false,
            tokens
          });
          if (res.needsChoice) {
            enqueuePending(state, pi.afterEffect ? { ...res.needsChoice, afterEffect: pi.afterEffect } : res.needsChoice);
          }
          if (tokens.length > 0) appendOut(state, outLines, tokens.join(', '));
        }
      } else if (parsed.type === 'INTERRUPT_FACE') {
        const fc = actor.hand.find(c => cardCode(c) === parsed.cardCode);
        const expectedRank = pi.attackType === 'sword' ? 12 : 13;
        if (!fc || fc.rank !== expectedRank) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Invalid interrupt card ${parsed.cardCode}` };
        }
        if (expectedRank === 12) {
          face_knight(state, { defender: actor, attacker, knightCard: fc, tokens, resolveSuit: resolveSuitAction });
        } else {
          face_queen(state, { defender: actor, attacker, queenCard: fc, tokens, resolveSuit: resolveSuitAction });
        }
        actor.mods.blockedAttack = true;
        evaluatePlayerActing(state, actor, 'BLOCK', {}, tokens);
        appendOut(state, outLines, tokens.join(', '));
        if (pi.source === 'trick' && attacker) {
          const atkCard = attacker.hand.find(c => cardCode(c) === pi.cardCode);
          if (atkCard) {
            const prevCancel = state.roundMods.cancelSuitActions;
            state.roundMods.cancelSuitActions = true;
            resolveTrickCardPlay(state, { actorId: attacker.id, card: atkCard, targetId: actor.id, skipInterruptCheck: true, interactive, outLines });
            state.roundMods.cancelSuitActions = prevCancel;
          }
        }
      } else if (parsed.type === 'INTERRUPT_FIGURINE') {
        if (!pi.canFigurine || !actor.mods?.clownFigurine) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Paper Figurine not available.' };
        }
        const fromB = removeCardFromZone(actor.bag, parsed.bagCode);
        const fromH = removeCardFromZone(actor.hand, parsed.handCode);
        if (!fromB || !fromH) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Figurine swap cards.' };
        }
        actor.mods.clownFigurine = false;
        actor.bag.push(fromH);
        actor.hand.push(fromB);
        actor.mods.blockedAttack = true;
        tokens.push(instantCastCode(actor, 'FIG', `/B↔H(${cardCode(fromB)}↔${cardCode(fromH)})`));
        evaluatePlayerActing(state, actor, 'BLOCK', {}, tokens);
        appendOut(state, outLines, tokens.join(', '));
        if (pi.source === 'trick' && attacker) {
          const atkCard = attacker.hand.find(c => cardCode(c) === pi.cardCode);
          if (atkCard) {
            const prevCancel = state.roundMods.cancelSuitActions;
            state.roundMods.cancelSuitActions = true;
            resolveTrickCardPlay(state, { actorId: attacker.id, card: atkCard, targetId: actor.id, skipInterruptCheck: true, interactive, outLines });
            state.roundMods.cancelSuitActions = prevCancel;
          }
        }
      } else if (parsed.type === 'INTERRUPT_CHAOS') {
        const mc = actor.hand.find(c => c.type === 'major' && c.majorId === parsed.majorId);
        if (!mc) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Major X${parsed.majorId} not in Hand.` };
        const res = executeChaosEvent(state, { actorId: actor.id, majorCard: mc, targetId: parsed.targetId ?? pi.attackerId, interactive, enforceTiming });
        if (!res.ok) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: res.error };
        appendOut(state, outLines, instantCastCode(actor, `X${mc.majorId}`, res.tokens.join(', ')));
        // Resume attacker's trick play (now with chaos effects active, e.g. Temperance/Strength!)
        if (pi.source === 'trick' && attacker && !state.pending) {
          const atkCard = attacker.hand.find(c => cardCode(c) === pi.cardCode);
          if (atkCard) resolveTrickCardPlay(state, { actorId: attacker.id, card: atkCard, targetId: actor.id, skipInterruptCheck: true, interactive, outLines });
        }
      } else if (parsed.type === 'INTERRUPT_ABILITY') {
        const res = executeSequenceAbility(state, { actorId: actor.id, targetId: parsed.targetId ?? pi.attackerId, interactive });
        if (!res.ok) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: res.error };
        appendOut(state, outLines, instantCastCode(actor, `z${actor.pathwayId}q${actor.seq}`, res.tokens.join(', ')));
        if (pi.source === 'trick' && attacker && !state.pending) {
          const atkCard = attacker.hand.find(c => cardCode(c) === pi.cardCode);
          if (atkCard) resolveTrickCardPlay(state, { actorId: attacker.id, card: atkCard, targetId: actor.id, skipInterruptCheck: true, interactive, outLines });
        }
      } else {
        return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Expected interrupt reaction, got ${parsed.type}` };
      }

      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    // 1B. DECK_TOP_OR_BOTTOM
    if (pi.type === 'DECK_TOP_OR_BOTTOM' && parsed.type === 'CHOICE_TOP_BOTTOM') {
      advancePendingQueue(state);
      const top = state.deck[0];
      if (parsed.choice === 'bot' && top) {
        state.deck.push(state.deck.shift());
        tokens.push(`k^: V(${cardCode(top)}>k_)`);
      } else if (top) {
        tokens.push(`k^: V(${cardCode(top)})`);
      }
      if (pi.drawAfter > 0) drawForPlayer(state, actor, pi.drawAfter, tokens);
      appendOut(state, outLines, `${pCode(actor.id)}: TOP(${parsed.choice}) (${tokens.join(', ')})`);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    // 1C. DECK_REORDER
    if (pi.type === 'DECK_REORDER' && parsed.type === 'CHOICE_REORDER') {
      const cnt = pi.count || pi.cards.length;
      if (parsed.cards.length !== cnt) {
        return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Must provide exactly ${cnt} cards for ORD(...)` };
      }
      const beforeSlice = state.deck.slice(0, cnt);
      const beforeCodes = beforeSlice.map(cardCode).join(',');
      const reordered = [];
      const pool = [...beforeSlice];
      for (const code of parsed.cards) {
        const c = removeCardFromZone(pool, code);
        if (!c) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${code} not in top ${cnt} of Deck.` };
        reordered.push(c);
      }
      state.deck = [...reordered, ...state.deck.slice(cnt)];
      advancePendingQueue(state);
      const afterCodes = reordered.map(cardCode).join(',');
      if (pi.drawAfter > 0) drawForPlayer(state, actor, pi.drawAfter, tokens);
      const extra = tokens.length ? `, ${tokens.join(', ')}` : '';
      appendOut(state, outLines, `${pCode(actor.id)}: ORD(${afterCodes}) (k^${boardState(`${beforeCodes}>${afterCodes}`)}${extra})`);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    // 1D. FORBID_SUIT
    if (pi.type === 'FORBID_SUIT' && parsed.type === 'CHOICE_FORBID_SUIT') {
      advancePendingQueue(state);
      state.roundMods.forbidSuit = parsed.suit;
      state.roundMods.forbidOwner = actor.id;
      tokens.push(`!forbid(${suitCode(parsed.suit)})`);
      appendOut(state, outLines, `${pCode(actor.id)}: FORBID(${suitCode(parsed.suit)}) (${tokens.join(', ')})`);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    // 1D2. CHOOSE_SUIT (Faceless Disguise, Demon Hunter, Detective, Cognizer, Wisdom Angel)
    if (pi.type === 'CHOOSE_SUIT' && parsed.type === 'CHOICE_SUIT') {
      if (pi.allowedSuits?.length && !pi.allowedSuits.includes(parsed.suit)) {
        return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Suit ${parsed.suit} not allowed.` };
      }
      advancePendingQueue(state);
      const target = pi.targetId != null ? state.players[pi.targetId] : null;
      if (pi.subtype === 'FACELESS_DISGUISE') {
        actor.mods.disguiseSuit = parsed.suit;
        tokens.push(`disguise(${parsed.suit})`);
      } else if (pi.subtype === 'COGNIZER_SUIT') {
        actor.mods.copyTrickSuit = parsed.suit;
        tokens.push(`copySuit(${parsed.suit})`);
      } else if (pi.subtype === 'WISDOM_SUIT' && target) {
        actor.mods.wisdomPredictSuit = parsed.suit;
        actor.mods.wisdomTargetId = target.id;
        tokens.push(`predict(${pCode(target.id)}:${parsed.suit})`);
        const already = (state.trickPlays || []).find(tp => tp.playerId === target.id);
        if (already && (already.effSuit === parsed.suit || getCardSuit(already.card) === parsed.suit)) {
          state.roundMods.wisdomWinnerId = actor.id;
        }
      } else if (pi.subtype === 'DEMON_HUNTER_SUIT' && target) {
        state.revealed[`bag_${target.id}_for_${actor.id}`] = target.bag.map(cardCode);
        tokens.push(`${pCode(target.id)}: /V(${target.bag.map(cardCode).join(',')}), hunt(${parsed.suit})`);
        const victims = target.bag.filter(c => !isCardExiled(target, c) && getCardSuit(c) === parsed.suit);
        for (const v of victims) {
          removeCardFromZone(target.bag, v.uid);
          state.grave.unshift(v);
          target.bagLostThisRound = true;
          actor.mods.landedBagHit = (actor.mods.landedBagHit || 0) + 1;
          tokens.push(`${pCode(target.id)}: -/${cardCode(v)}`);
        }
        if (victims.length > 0) evaluatePlayerActing(state, actor, 'ABILITY', {}, tokens);
      } else if (pi.subtype === 'DETECTIVE_SUIT' && target) {
        const pool = [...target.hand];
        const rev = [];
        for (let k = 0; k < Math.min(2, pool.length); k++) {
          rev.push(pool.splice(randInt(state, pool.length), 1)[0]);
        }
        state.revealed[`detective_${target.id}_for_${actor.id}`] = rev.map(cardCode);
        tokens.push(`${pCode(target.id)}: V(${rev.map(cardCode).join(',')}), guess(${parsed.suit})`);
        if (rev.some(c => getCardSuit(c) === parsed.suit)) {
          actor.mods.detectiveGuessedRight = true;
          drawForPlayer(state, actor, 1, tokens);
          evaluatePlayerActing(state, actor, 'ABILITY', {}, tokens);
        }
      }
      appendOut(state, outLines, `${pCode(actor.id)}: SUIT(${suitCode(parsed.suit)}) (${tokens.join(', ')})`);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    // 1E. MODE_CHOICE (Worm, Devil, Mystery Pryer, Student, Abolish, Author, Temptation)
    if (pi.type === 'MODE_CHOICE' && parsed.type === 'CHOICE_MODE') {
      advancePendingQueue(state);
      if (pi.subtype === 'WORM_CHOICE') {
        const target = state.players[pi.targetId];
        if (parsed.mode === 'skip' && target) {
          target.skipNextTurn = true;
          actor.mods.forcedSkip = true;
          tokens.push(`${pCode(target.id)}x`);
          evaluatePlayerActing(state, actor, 'ABILITY', {}, tokens);
        } else if (parsed.mode === 'disc' && target) {
          const res = applyHandDiscard(state, { actor, target, count: 1, allowHumanChoose: interactive && target.isHuman, autoResolveInterrupts: true, tokens });
          if (res.needsChoice) enqueuePending(state, res.needsChoice);
          evaluatePlayerActing(state, actor, 'ABILITY', {}, tokens);
        } else {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Invalid WORM_CHOICE mode: ${parsed.mode}` };
        }
      } else if (pi.subtype === 'ABOLISH_MODE') {
        const target = state.players[pi.targetId];
        if (parsed.mode === 'trump') {
          state.roundMods.abolishTrump = true;
          tokens.push('noT');
        } else if (parsed.mode === 'ability' && target) {
          target.abilityUsed = true;
          target.mods = {};
          tokens.push(`${pCode(target.id)}: abolishAb`);
        } else {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Invalid ABOLISH_MODE: ${parsed.mode}` };
        }
      } else if (pi.subtype === 'AUTHOR_PREDICT') {
        const predId = parseInt(parsed.mode, 10);
        if (Number.isNaN(predId) || !state.players[predId]) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Invalid AUTHOR_PREDICT seat: ${parsed.mode}` };
        }
        actor.mods.authorPredictedWinnerId = predId;
        tokens.push(`scriptWin(${pCode(predId)})`);
      } else if (pi.subtype === 'TEMPTATION_CHOICE') {
        const caster = state.players[pi.casterId];
        if (parsed.mode === 'discard') {
          const res = applyHandDiscard(state, { actor: caster, target: actor, count: 1, allowHumanChoose: actor.isHuman, autoResolveInterrupts: true, tokens });
          if (res.needsChoice) enqueuePending(state, res.needsChoice);
        } else if (parsed.mode === 'draw2' && caster) {
          drawForPlayer(state, caster, 2, tokens);
          tokens.push('temptation(+2)');
        } else {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Invalid TEMPTATION_CHOICE: ${parsed.mode}` };
        }
      } else if (pi.subtype === 'DEVIL_SACRIFICE') {
        const attacker = pi.attackerId != null ? state.players[pi.attackerId] : null;
        if (parsed.mode === 'hand') {
          const res = applyHandDiscard(state, { actor: attacker, target: actor, count: 1, allowHumanChoose: actor.isHuman, autoResolveInterrupts: true, tokens });
          if (res.needsChoice) enqueuePending(state, res.needsChoice);
        } else if (parsed.mode === 'bag') {
          const pool = actor.bag.filter(c => !isCardExiled(actor, c));
          if (pool.length > 0) {
            const rem = pool[randInt(state, pool.length)];
            removeCardFromZone(actor.bag, rem.uid);
            state.grave.unshift(rem);
            actor.bagLostThisRound = true;
            if (attacker) {
              attacker.mods.landedBagHit = (attacker.mods.landedBagHit || 0) + 1;
              evaluatePlayerActing(state, attacker, 'CHAOS', {}, tokens);
            }
            tokens.push(`${pCode(actor.id)}: -/${cardCode(rem)}`);
          }
        } else {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Invalid DEVIL_SACRIFICE mode: ${parsed.mode}` };
        }
      } else if (pi.subtype === 'MYSTERY_PRYER_SWAP') {
        if (parsed.mode === 'swap' && state.deck.length > 0 && state.grave.length > 0) {
          const topD = state.deck[0];
          const botG = state.grave[state.grave.length - 1];
          state.deck[0] = botG;
          state.grave[state.grave.length - 1] = topD;
          tokens.push(`k^${cardCode(topD)}↔g_${cardCode(botG)}`);
        } else {
          tokens.push(`k^: V(${pi.topDeck})`);
        }
        drawForPlayer(state, actor, 1, tokens);
      } else if (pi.subtype === 'STUDENT_PICK') {
        const target = state.players[pi.targetId];
        const cOpp = removeCardFromZone(actor.hand, pi.oppCard) || removeCardFromZone(target?.hand || [], pi.oppCard) || null;
        const cardO = cOpp || makeCardFromCode(pi.oppCard);
        const cardT = makeCardFromCode(pi.topCard);
        if (parsed.mode === 'opp') {
          if (cardO) { actor.hand.push(cardO); trackGainedCards(actor, cardO); }
          if (cardT && target) target.hand.push(cardT);
          tokens.push(`${pCode(actor.id)}: +${pi.oppCard}s, ${pCode(target.id)}: +${pi.topCard}`);
        } else if (parsed.mode === 'top') {
          if (cardT) { actor.hand.push(cardT); trackGainedCards(actor, cardT); }
          if (cardO && target) target.hand.push(cardO);
          tokens.push(`${pCode(actor.id)}: +${pi.topCard}`);
        } else {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Invalid STUDENT_PICK mode: ${parsed.mode}` };
        }
      }
      appendOut(state, outLines, `${pCode(actor.id)}: MODE(${parsed.mode})${tokens.length ? ` (${tokens.join(', ')})` : ''}`);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    // 1F. FIGURINE_SWAP (Apothecary Herbalism & Clown Paper Figurine)
    if (pi.type === 'FIGURINE_SWAP' && parsed.type === 'CHOICE_SWAP_BAG_HAND') {
      const fromB = removeCardFromZone(actor.bag, parsed.bagCode);
      const fromH = removeCardFromZone(actor.hand, parsed.handCode);
      if (!fromB || !fromH) {
        return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Bag/Hand swap cards.' };
      }
      advancePendingQueue(state);
      actor.bag.push(fromH);
      actor.hand.push(fromB);
      trackGainedCards(actor, fromB);
      if (pi.subtype === 'CLOWN_PROTECT_SWAP') {
        actor.mods.protectedBagUid = fromH.uid;
        tokens.push(`/B↔H(${cardCode(fromB)}↔${cardCode(fromH)}, prot)`);
      } else {
        tokens.push(`/B↔H(${cardCode(fromB)}↔${cardCode(fromH)})`);
        if (pi.subtype === 'HERBALISM_SWAP' && actor.hand.length <= 3) {
          drawForPlayer(state, actor, 1, tokens);
        }
      }
      appendOut(state, outLines, `${pCode(actor.id)}: FIG(${cardCode(fromB)}↔${cardCode(fromH)}) (${tokens.join(', ')})`);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    // 1G. CHOOSE_DISCARD
    if (pi.type === 'CHOOSE_DISCARD' && parsed.type === 'CHOICE_CARDS') {
      const need = Math.min(pi.count || 1, actor.hand.length);
      if (parsed.cards.length !== need) {
        return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Must choose exactly ${need} card(s) to discard.` };
      }
      const dropped = [];
      for (const code of parsed.cards) {
        const c = removeCardFromZone(actor.hand, code);
        if (!c) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${code} not in Hand.` };
        state.grave.unshift(c);
        dropped.push(c);
      }
      if (pi.afterEffect) {
        actor.mods.selfDiscarded = true;
      } else {
        actor.lostCardThisRound = true;
      }
      if (pi.attackerId != null && pi.attackerId !== actor.id && dropped.length > 0) {
        const atk = state.players[pi.attackerId];
        if (atk) {
          atk.mods.landedHandHit = (atk.mods.landedHandHit || 0) + dropped.length;
          evaluatePlayerActing(state, atk, 'SUIT_ACTION', {}, tokens);
        }
      }
      tokens.push(`${pCode(actor.id)}: ${dropped.map(c => '-' + cardCode(c)).join(',')}`);
      advancePendingQueue(state);
      if (pi.afterEffect) {
        runAfterEffect(state, pi.afterEffect, tokens);
        evaluatePlayerActing(state, actor, 'ABILITY', {}, tokens);
      }
      appendOut(state, outLines, `${pCode(actor.id)}: CHO(${parsed.cards.join(',')}) (${tokens.join(', ')})`);
      if (!state.pending && state.phase === 'TRICK') {
        skipEmptyTrickPlayers(state, outLines);
      }
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    // 1H. CHOOSE_CARD (all subtypes)
    if (pi.type === 'CHOOSE_CARD' && parsed.type === 'CHOICE_CARDS') {
      if (parsed.pass) {
        if (!pi.optional) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'This choice is mandatory (cannot PASS).' };
        }
        if (pi.subtype === 'POTIONS_CUP_DISCARD') {
          const maxP = actor.mods?.maxBag || 3;
          if (actor.bag.length < maxP && actor.hand.length > 0) {
            enqueuePending(state, {
              type: 'CHOOSE_CARD',
              subtype: 'TUCK_TO_BAG',
              seat: actor.id,
              count: 1,
              zone: 'hand',
              candidates: actor.hand.map(cardCode),
              title: 'Potions Professor — Tuck 1 Extra Card into Bag'
            });
          }
        }
        advancePendingQueue(state);
        appendOut(state, outLines, `${pCode(actor.id)}: CHO(PASS)`);
        return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
      }

      const need = pi.count || 1;
      if (parsed.cards.length !== need) {
        return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Must choose exactly ${need} card(s).` };
      }

      const sub = pi.subtype;
      if (sub === 'HAND_SWAP_TRUMP') {
        const c = removeCardFromZone(actor.hand, parsed.cards[0]);
        if (!c || !state.trumpCard) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid swap card.' };
        const oldT = state.trumpCard;
        actor.hand.push(oldT);
        trackGainedCards(actor, oldT);
        state.trumpCard = c;
        state.roundMods.trumpChanged = true;
        tokens.push(`${pCode(actor.id)}: -${cardCode(c)}, +${cardCode(oldT)}, T=${cardCode(c)}`);
      } else if (sub === 'HAND_SWAP_DRAFT') {
        const c = removeCardFromZone(actor.hand, parsed.cards[0]);
        if (!c || state.centerDraft.length === 0) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid draft swap card.' };
        const taken = state.centerDraft.shift();
        actor.hand.push(taken);
        trackGainedCards(actor, taken);
        state.centerDraft.push(c);
        tokens.push(`${pCode(actor.id)}: -${cardCode(c)}, +${cardCode(taken)}`);
      } else if (sub === 'GRAVE_TO_HAND' || sub === 'GRAVE_TO_HAND_OPTIONAL') {
        for (const code of parsed.cards) {
          if (pi.candidates && !pi.candidates.includes(code)) {
            return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${code} not an eligible Grave choice.` };
          }
          const c = removeCardFromZone(state.grave, code);
          if (!c) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${code} not in Grave.` };
          actor.hand.push(c);
          actor.mods.pulledFromGrave = true;
          trackGainedCards(actor, c);
          tokens.push(`${pCode(actor.id)}: +${cardCode(c)}g`);
        }
      } else if (sub === 'GRAVE_TO_BAG') {
        const maxP = actor.mods?.maxBag || 3;
        const code = parsed.cards[0];
        const c = removeCardFromZone(state.grave, code);
        if (!c) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${code} not in Grave.` };
        if (actor.bag.length < maxP) {
          actor.bag.push(c);
          actor.mods.pulledFromGrave = true;
          tokens.push(`${pCode(actor.id)}: +/${cardCode(c)}g`);
        }
      } else if (sub === 'TUCK_TO_BAG' || sub === 'TUCK_TO_BAG_OPTIONAL') {
        const maxP = actor.mods?.maxBag || 3;
        for (const code of parsed.cards) {
          if (actor.bag.length >= maxP) break;
          const c = removeCardFromZone(actor.hand, code);
          if (!c) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${code} not in Hand.` };
          actor.bag.push(c);
          actor.mods.tuckedThisRound = (actor.mods.tuckedThisRound || 0) + 1;
          tokens.push(`${pCode(actor.id)}: +/${cardCode(c)}`);
          evaluatePlayerActing(state, actor, 'BAG_TUCK', { card: c }, tokens);
        }
        if (pi.setAddedDeckToBag) actor.mods.addedDeckToBag = true;
      } else if (sub === 'POTIONS_CUP_DISCARD') {
        const code = parsed.cards[0];
        if (pi.candidates && !pi.candidates.includes(code)) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${code} is not an eligible Cup.` };
        }
        const cup = removeCardFromZone(actor.hand, code);
        if (!cup) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${code} not in Hand.` };
        state.grave.unshift(cup);
        actor.mods.elixirCupDrawn = true;
        actor.mods.selfDiscarded = true;
        tokens.push(`${pCode(actor.id)}: -${cardCode(cup)}`);
        drawForPlayer(state, actor, 2, tokens);
        const maxP = actor.mods?.maxBag || 3;
        if (actor.bag.length < maxP && actor.hand.length > 0) {
          enqueuePending(state, {
            type: 'CHOOSE_CARD',
            subtype: 'TUCK_TO_BAG',
            seat: actor.id,
            count: 1,
            zone: 'hand',
            candidates: actor.hand.map(cardCode),
            title: 'Potions Professor — Tuck 1 Extra Card into Bag'
          });
        }
      } else if (sub === 'EXILE_BAG_CARD') {
        const c = actor.bag.find(x => cardCode(x) === parsed.cards[0]);
        if (!c) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Card not in Bag.' };
        actor.exiledBagUids = [...(actor.exiledBagUids || []), c.uid];
        tokens.push(`${pCode(actor.id)}: exile(${cardCode(c)})`);
      } else if (sub === 'GIVE_TO_PLAYER') {
        const rec = state.players[pi.recipientId];
        const c = removeCardFromZone(actor.hand, parsed.cards[0]);
        if (!c || !rec) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid card to give.' };
        rec.hand.push(c);
        trackGainedCards(rec, c);
        tokens.push(`${pCode(actor.id)}>${pCode(rec.id)}(${cardCode(c)})`);
      } else if (sub === 'BRIBE_GIVE') {
        const rec = state.players[pi.recipientId];
        const c = removeCardFromZone(actor.hand, parsed.cards[0]);
        if (!c || !rec) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Bribe card.' };
        rec.hand.push(c);
        actor.mods.bribedBy = rec.id;
        tokens.push(`${pCode(actor.id)}>${pCode(rec.id)}(${cardCode(c)})`);
        drawForPlayer(state, actor, 2, tokens);
      } else if (sub === 'NOTARY_SWAP') {
        const rec = state.players[pi.recipientId];
        const c = removeCardFromZone(actor.hand, parsed.cards[0]);
        if (!c || !rec || rec.hand.length === 0) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Notary swap.' };
        const tIdx = pickWorstCardIdx(rec.hand, rec.seq);
        const tC = rec.hand.splice(tIdx, 1)[0];
        actor.hand.push(tC);
        trackGainedCards(actor, tC);
        rec.hand.push(c);
        tokens.push(`${pCode(actor.id)}↔${pCode(rec.id)} H(${cardCode(c)}↔${cardCode(tC)})`);
        drawForPlayer(state, actor, 1, tokens);
        drawForPlayer(state, rec, 1, tokens);
      } else if (sub === 'BAG_SWAP_DECK') {
        const pCard = removeCardFromZone(actor.bag, parsed.cards[0]);
        const top = drawFromDeck(state, 1)[0];
        if (!pCard || !top) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Bag swap.' };
        actor.bag.push(top);
        state.deck.push(pCard);
        tokens.push(`${pCode(actor.id)}: -/${cardCode(pCard)}>k_, +/${cardCode(top)}`);
      } else if (sub === 'BAG_SWAP_GRAVE') {
        const pCard = removeCardFromZone(actor.bag, parsed.cards[0]);
        const gTop = state.grave.shift();
        if (!pCard || !gTop) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Bag/Grave swap.' };
        actor.bag.push(gTop);
        state.grave.unshift(pCard);
        actor.mods.pulledFromGrave = true;
        tokens.push(`${pCode(actor.id)}: -/${cardCode(pCard)}, +/${cardCode(gTop)}g`);
      } else if (sub === 'EXHUME_SWAP') {
        const hCard = removeCardFromZone(actor.hand, parsed.cards[0]);
        const gTop = state.grave.shift();
        if (!hCard || !gTop) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Exhume swap.' };
        actor.hand.push(gTop);
        actor.mods.pulledFromGrave = true;
        trackGainedCards(actor, gTop);
        state.grave.unshift(hCard);
        tokens.push(`${pCode(actor.id)}: -${cardCode(hCard)}, +${cardCode(gTop)}g`);
      } else if (sub === 'HAND_TO_DECK_BOTTOM') {
        const hCard = removeCardFromZone(actor.hand, parsed.cards[0]);
        if (!hCard) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Card not in Hand.' };
        state.deck.push(hCard);
        tokens.push(`${pCode(actor.id)}: ${cardCode(hCard)}>k_`);
      } else if (sub === 'SACRIFICE_BAG_FOR_TEN') {
        const pCard = removeCardFromZone(actor.bag, parsed.cards[0]);
        if (!pCard) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Card not in Bag.' };
        state.grave.unshift(pCard);
        actor.mods.degenerateTen = true;
        tokens.push(`${pCode(actor.id)}: -/${cardCode(pCard)}, next=T10`);
      } else if (sub === 'EXCAVATE_BOTTOM') {
        const chosenCode = parsed.cards[0];
        if (!(pi.cards || []).includes(chosenCode)) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${chosenCode} not among excavated cards.` };
        }
        const chosen = makeCardFromCode(chosenCode);
        const rest = (pi.cards || []).filter(c => c !== chosenCode).map(makeCardFromCode).filter(Boolean);
        actor.hand.push(chosen);
        trackGainedCards(actor, chosen);
        state.deck.push(...rest);
        tokens.push(`${pCode(actor.id)}: +${chosenCode}`);
      } else if (sub === 'MIRACLE_CHAOS') {
        const chosenCode = parsed.cards[0];
        if (!(pi.cards || []).includes(chosenCode)) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${chosenCode} not among revealed Majors.` };
        }
        const chosen = makeCardFromCode(chosenCode);
        const rest = (pi.cards || []).filter(c => c !== chosenCode).map(makeCardFromCode).filter(Boolean);
        if (rest.length > 0) state.grave.unshift(...rest);
        const chRes = executeChaosEvent(state, { actorId: actor.id, majorCard: chosen, targetId: pi.targetId ?? null, interactive, enforceTiming: false });
        tokens.push(`miracle(${chosenCode})`);
        if (chRes.tokens?.length) tokens.push(...chRes.tokens);
      } else if (sub === 'SONGSTER_PICK') {
        const target = state.players[pi.targetId];
        const chosenCode = parsed.cards[0];
        if (!target || !(pi.cards || []).includes(chosenCode)) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Ocean Songster choice.' };
        }
        const otherCode = (pi.cards || []).find(c => c !== chosenCode);
        const forcedCard = target.hand.find(c => cardCode(c) === chosenCode);
        if (forcedCard) target.mods.forcedTrickCardUid = forcedCard.uid;
        if (otherCode) {
          const disc = removeCardFromZone(target.hand, otherCode);
          if (disc) {
            state.grave.unshift(disc);
            target.lostCardThisRound = true;
            actor.mods.landedHandHit = (actor.mods.landedHandHit || 0) + 1;
          }
        }
        tokens.push(`${pCode(target.id)}: force(${chosenCode})${otherCode ? ', -' + otherCode : ''}`);
      } else if (sub === 'TROJAN_PLANT') {
        const target = state.players[pi.targetId];
        const planted = removeCardFromZone(actor.hand, parsed.cards[0]);
        if (!target || !planted) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Trojan Horse card.' };
        const oppPool = target.bag.filter(c => !isCardExiled(target, c));
        if (oppPool.length > 0) {
          const taken = oppPool[randInt(state, oppPool.length)];
          removeCardFromZone(target.bag, taken.uid);
          target.bag.push(planted);
          actor.hand.push(taken);
          trackGainedCards(actor, taken);
          target.bagLostThisRound = true;
          tokens.push(`${pCode(actor.id)}>${pCode(target.id)}/B(${cardCode(planted)}↔${cardCode(taken)})`);
        } else {
          actor.hand.push(planted);
        }
      } else if (sub === 'OMNISCIENT_HAND_PICK') {
        const chosenCode = parsed.cards[0];
        if (!(pi.cards || []).includes(chosenCode)) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Omniscient Eye card.' };
        }
        const handCard = makeCardFromCode(chosenCode);
        actor.hand.push(handCard);
        trackGainedCards(actor, handCard);
        tokens.push(`${pCode(actor.id)}: +${chosenCode}`);
        const rem = (pi.cards || []).filter(c => c !== chosenCode).map(makeCardFromCode).filter(Boolean);
        const maxP = actor.mods?.maxBag || 3;
        if (rem.length > 0 && actor.bag.length < maxP) {
          const bCard = rem.shift();
          actor.bag.push(bCard);
          actor.mods.addedDeckToBag = true;
          tokens.push(`${pCode(actor.id)}: +/${cardCode(bCard)}`);
        }
        if (rem.length > 0) {
          state.grave.unshift(...rem);
          tokens.push(`g+: ${rem.map(cardCode).join(',')}`);
        }
      } else if (sub === 'CORPSE_GRAVE_TOP') {
        const chosenCode = parsed.cards[0];
        if (!(pi.cards || []).includes(chosenCode)) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Corpse Collector card.' };
        }
        const topCard = makeCardFromCode(chosenCode);
        const rest = (pi.cards || []).filter(c => c !== chosenCode).map(makeCardFromCode).filter(Boolean);
        for (const r of rest) state.grave.unshift(r);
        if (topCard) state.grave.unshift(topCard);
        tokens.push(`g^=${chosenCode}, +2(matchG^)`);
      } else if (sub === 'MONSTER_TRUMP_PICK') {
        const chosenCode = parsed.cards[0];
        if (!(pi.cards || []).includes(chosenCode)) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Monster Trump choice.' };
        }
        const newT = makeCardFromCode(chosenCode);
        const rest = (pi.cards || []).filter(c => c !== chosenCode).map(makeCardFromCode).filter(Boolean);
        if (rest.length > 0) state.deck.unshift(...rest);
        if (state.trumpCard) state.deck.push(state.trumpCard);
        state.trumpCard = newT;
        state.roundMods.trumpChanged = true;
        tokens.push(`T=${chosenCode}`);
      } else if (sub === 'SAGE_SWAP') {
        const target = state.players[pi.targetId];
        const aC = removeCardFromZone(actor.hand, parsed.cards[0]);
        if (!target || !aC || target.hand.length === 0) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Sage swap card.' };
        }
        const tIdx = randInt(state, target.hand.length);
        const tC = target.hand.splice(tIdx, 1)[0];
        actor.hand.push(tC);
        target.hand.push(aC);
        trackGainedCards(actor, tC);
        tokens.push(`${pCode(actor.id)}↔${pCode(target.id)} H(${cardCode(aC)}↔${cardCode(tC)})`);
      } else if (sub === 'BAG_SWAP_OPP_BAG') {
        const target = state.players[pi.targetId];
        const aC = removeCardFromZone(actor.bag, parsed.cards[0]);
        const oppPool = target ? target.bag.filter(c => !isCardExiled(target, c)) : [];
        if (!target || !aC || oppPool.length === 0) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Bag swap card.' };
        }
        const tC = oppPool[randInt(state, oppPool.length)];
        removeCardFromZone(target.bag, tC.uid);
        actor.bag.push(tC);
        target.bag.push(aC);
        tokens.push(`${pCode(actor.id)}/B(${cardCode(aC)})↔${pCode(target.id)}/B(${cardCode(tC)})`);
      } else if (sub === 'DISCERNER_SWAP') {
        const target = state.players[pi.targetId];
        const given = removeCardFromZone(actor.hand, parsed.cards[0]);
        if (!target || !given || target.hand.length === 0) {
          return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Invalid Discerner swap card.' };
        }
        const taken = (pi.takeCode ? removeCardFromZone(target.hand, pi.takeCode) : null)
          || target.hand.splice(randInt(state, target.hand.length), 1)[0];
        actor.hand.push(taken);
        target.hand.push(given);
        trackGainedCards(actor, taken);
        tokens.push(`${pCode(actor.id)}↔${pCode(target.id)} H(${cardCode(given)}↔${cardCode(taken)})`);
      } else if (sub === 'WHEEL_PASS') {
        const active = state.players.filter(p => !p.skippedThisRound);
        const passed = active.map(p => {
          if (p.id === actor.id) {
            return removeCardFromZone(p.hand, parsed.cards[0]) || (p.hand.length > 0 ? p.hand.pop() : null);
          }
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
      }

      advancePendingQueue(state);
      appendOut(state, outLines, `${pCode(actor.id)}: CHO(${parsed.cards.join(',')}) (${tokens.join(', ')})`);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    return {
      ok: false,
      state: prevState,
      outNetlist: [],
      legalCommands: getLegalCommands(prevState),
      error: `Command ${parsed.type} does not resolve pending ${pi.type}.`
    };
  }

  // ==================== 2. NORMAL PHASE COMMANDS ====================
  if (parsed.seat !== state.activeSeat) {
    return {
      ok: false,
      state: prevState,
      outNetlist: [],
      legalCommands: getLegalCommands(prevState),
      error: `It is ${pCode(state.activeSeat)}'s turn (${state.phase}), not ${pCode(parsed.seat)}'s.`
    };
  }

  // --- PHASE 1: BAG ---
  if (state.phase === 'BAG') {
    if (parsed.type === 'BAG_TUCK') {
      const maxP = actor.mods?.maxBag || 3;
      if (actor.bag.length >= maxP) {
        return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Bag full (${maxP}/${maxP}).` };
      }
      const c = removeCardFromZone(actor.hand, parsed.cardCode);
      if (!c) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${parsed.cardCode} not in Hand.` };
      actor.bag.push(c);
      actor.mods.tuckedThisRound = (actor.mods.tuckedThisRound || 0) + 1;
      const tuckTokens = [];
      evaluatePlayerActing(state, actor, 'BAG_TUCK', { card: c }, tuckTokens);
      const tSuf = tuckTokens.length > 0 ? ` (${tuckTokens.join(', ')})` : '';
      appendOut(state, outLines, `${pCode(actor.id)}: +/${cardCode(c)}${tSuf}`);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }
    if (parsed.type === 'BAG_EVICT') {
      const c = removeCardFromZone(actor.bag, parsed.cardCode);
      if (!c) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${parsed.cardCode} not in Bag.` };
      state.grave.unshift(c);
      appendOut(state, outLines, `${pCode(actor.id)}: -/${cardCode(c)}`);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }
    if (parsed.type === 'CAST_CHAOS') {
      const mc = actor.hand.find(c => c.type === 'major' && c.majorId === parsed.majorId);
      if (!mc) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Major X${parsed.majorId} not in Hand.` };
      const res = executeChaosEvent(state, { actorId: actor.id, majorCard: mc, targetId: parsed.targetId, interactive, enforceTiming });
      if (!res.ok) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: res.error };
      appendOut(state, outLines, instantCastCode(actor, `X${mc.majorId}`, res.tokens.join(', ')));
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }
    if (parsed.type === 'BAG_DONE') {
      if (!state.bagDoneSeats.includes(actor.id)) state.bagDoneSeats.push(actor.id);
      const nextSeat = activeSeats(state).find(sid => !state.bagDoneSeats.includes(sid));
      if (nextSeat != null) {
        state.activeSeat = nextSeat;
      } else {
        startDraftPhase(state, outLines);
      }
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }
    return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Illegal command ${parsed.type} in BAG phase.` };
  }

  // --- PHASE 2A: DRAFT ---
  if (state.phase === 'DRAFT') {
    if (parsed.type === 'CAST_CHAOS') {
      const mc = actor.hand.find(c => c.type === 'major' && c.majorId === parsed.majorId);
      if (!mc) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Major X${parsed.majorId} not in Hand.` };
      const res = executeChaosEvent(state, { actorId: actor.id, majorCard: mc, targetId: parsed.targetId, interactive, enforceTiming: false });
      if (!res.ok) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: res.error };
      appendOut(state, outLines, instantCastCode(actor, `X${mc.majorId}`, res.tokens.join(', ')));
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }
    if (parsed.type !== 'DRAFT_PICK') {
      return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Must draft a card (D+<card>) in DRAFT phase.` };
    }
    const c = removeCardFromZone(state.centerDraft, parsed.cardCode);
    if (!c) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${parsed.cardCode} not in Center Draft.` };
    actor.hand.push(c);
    const pendingTrump = state.centerDraft[state.centerDraft.length - 1];
    if (pendingTrump && getCardSuit(c) === getCardSuit(pendingTrump)) actor.mods.draftedTrump = true;
    const draftTokens = [];
    evaluatePlayerActing(state, actor, 'DRAFT', { card: c }, draftTokens);
    const dSuf = draftTokens.length > 0 ? ` (${draftTokens.join(', ')})` : '';
    appendOut(state, outLines, `${pCode(actor.id)}: D+${cardCode(c)}${dSuf}`);
    state.draftTurnIdx++;
    if (state.draftTurnIdx >= state.draftOrder.length) {
      startTrickPhase(state, outLines);
    } else {
      state.activeSeat = state.draftOrder[state.draftTurnIdx];
    }
    return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
  }

  // --- PHASE 2B: TRICK ---
  if (state.phase === 'TRICK') {
    if (parsed.type === 'CAST_ABILITY') {
      const seqObj = PATHWAYS[actor.pathwayId]?.seqs[actor.seq];
      if (!seqObj || parsed.pathwayId !== actor.pathwayId || parsed.seq !== actor.seq) {
        return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Actor is z${actor.pathwayId}q${actor.seq}, not z${parsed.pathwayId}q${parsed.seq}.` };
      }
      const res = executeSequenceAbility(state, { actorId: actor.id, targetId: parsed.targetId, interactive });
      if (!res.ok) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: res.error };
      const tgt = resolveTarget(state, actor.id, parsed.targetId);
      const isCopy = COPY_ABILITY_TAGS.has(res.tag) && tgt;
      const head = abilityCastCode(actor, tgt, { copy: isCopy, targeted: !isCopy && TARGETED_ABILITY_TAGS.has(res.tag) });
      appendOut(state, outLines, res.tokens.length > 0 ? `${head} (${res.tokens.join(', ')})` : head);
      if (!state.pending) skipEmptyTrickPlayers(state, outLines);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    if (parsed.type === 'CAST_CHAOS') {
      const mc = actor.hand.find(c => c.type === 'major' && c.majorId === parsed.majorId);
      if (!mc) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Major X${parsed.majorId} not in Hand.` };
      const res = executeChaosEvent(state, { actorId: actor.id, majorCard: mc, targetId: parsed.targetId, interactive, enforceTiming });
      if (!res.ok) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: res.error };
      appendOut(state, outLines, instantCastCode(actor, `X${mc.majorId}`, res.tokens.join(', ')));
      if (!state.pending) skipEmptyTrickPlayers(state, outLines);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    if (parsed.type === 'PLAY_TRICK') {
      const card = actor.hand.find(c => cardCode(c) === parsed.cardCode);
      if (!card) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${parsed.cardCode} not in Hand.` };
      resolveTrickCardPlay(state, { actorId: actor.id, card, targetId: parsed.targetId, skipInterruptCheck: false, interactive, outLines });
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Illegal command ${parsed.type} in TRICK phase.` };
  }

  // --- PHASE 2C: TRICK_REWARD ---
  if (state.phase === 'TRICK_REWARD') {
    const winner = state.players[state.trickWinnerId];
    const tokens = [];
    if (parsed.type === 'REWARD_TRUMP') {
      const t = state.trumpCard;
      if (t) {
        winner.hand.push(t);
        state.trumpCard = null;
        appendOut(state, outLines, `T${state.round}& ${pCode(winner.id)}: ?0 (+${cardCode(t)})`);
      } else {
        appendOut(state, outLines, `T${state.round}& ${pCode(winner.id)}: ?0 ()`);
      }
      enterAscendPhase(state, outLines);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }
    if (parsed.type === 'REWARD_GAMBLE') {
      const maxSuits = winner.mods?.luckyTwoSuits ? 2 : 1;
      if (parsed.suits.length === 0 || parsed.suits.length > maxSuits) {
        return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Must guess 1${maxSuits === 2 ? ' or 2' : ''} suit(s).` };
      }
      const revealed = [];
      let foundMinor = null;
      while (state.deck.length > 0 && !foundMinor) {
        const top = state.deck.shift();
        revealed.push(top);
        if (top.type === 'minor') foundMinor = top;
      }
      const ok = !!(foundMinor && parsed.suits.includes(foundMinor.suit));
      const guessTag = parsed.suits.map(suitCode).join('/');
      if (ok) {
        const claimedT = state.trumpCard;
        winner.hand.push(...revealed);
        if (claimedT) winner.hand.push(claimedT);
        state.trumpCard = null;
        const wonCodes = [...revealed, ...(claimedT ? [claimedT] : [])].map(c => '+' + cardCode(c)).join(',');
        winner.mods.wonGamble = true;
        evaluatePlayerActing(state, winner, 'GAMBLE', {}, tokens);
        const digSuffix = tokens.length > 0 ? `, ${tokens.join(', ')}` : '';
        appendOut(state, outLines, `T${state.round}& ${pCode(winner.id)}: ?${guessTag} (${wonCodes})${digSuffix}`);
      } else {
        state.grave.unshift(...revealed);
        if (state.trumpCard) state.grave.unshift(state.trumpCard);
        state.trumpCard = null;
        appendOut(state, outLines, `T${state.round}& ${pCode(winner.id)}: ?${guessTag} ()`);
      }
      enterAscendPhase(state, outLines);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }
    return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Expected ?0 or ?<Suit> in TRICK_REWARD phase.` };
  }

  // --- PHASE 3: ASCEND ---
  if (state.phase === 'ASCEND') {
    if (parsed.type === 'ASCEND') {
      if (actor.ascendedThisRound || actor.mods?.ascendLocked || actor.seq <= 0) {
        return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: 'Cannot ascend right now.' };
      }
      if (parsed.targetSeq !== actor.seq - 1) {
        return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Expected @q${actor.seq - 1}, got @q${parsed.targetSeq}.` };
      }
      const pool = actor.mods?.handAscend ? [...actor.bag, ...actor.hand] : actor.bag;
      const chosen = [];
      for (const code of parsed.cards) {
        const c = pool.find(x => cardCode(x) === code && !chosen.includes(x));
        if (!c) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${code} not available for Ascension.` };
        chosen.push(c);
      }
      if (!checkAscensionMath(chosen, actor.seq, actor.mods).valid) {
        return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Cards ${parsed.cards.join('+')} do not satisfy Sequence ${actor.seq} math.` };
      }

      // Lawyer (P4S9) keep-1 loophole & Shepherd (P12S5) ascendedLeeway acting check
      const exactCheck = checkAscensionMath(chosen, actor.seq, { ...actor.mods, mathLeeway: 0, planterPerCardLeeway: 0 });
      const usedLeeway = !exactCheck.valid && !!actor.mods?.lawyerKeepOne;
      if (!exactCheck.valid && ((actor.mods?.mathLeeway || 0) > 0 || (actor.mods?.planterPerCardLeeway || 0) > 0)) {
        actor.mods.ascendedLeeway = true;
        evaluatePlayerActing(state, actor, 'ASCEND', {}, []);
      }
      const keepCard = usedLeeway && chosen.length > 0 ? chosen[0] : null;
      const spentCards = keepCard ? chosen.filter(c => c.uid !== keepCard.uid) : chosen;
      for (const sc of spentCards) {
        removeCardFromZone(actor.bag, sc.uid) || removeCardFromZone(actor.hand, sc.uid);
        actor.exiledBagUids = (actor.exiledBagUids || []).filter(u => u !== sc.uid && u !== cardCode(sc));
        actor.pageTrapUids = (actor.pageTrapUids || []).filter(u => u !== sc.uid && u !== cardCode(sc));
      }
      state.grave.unshift(...spentCards);

      const digested = actor.actingDone;
      const undigestedCost = getUndigestedCost(actor); // 4-Round Gradual Decay: 3 -> 2 -> 1 -> 0 (Free!)
      const oldSeq = actor.seq;
      actor.seq = oldSeq - 1;
      actor.seqRounds = 0;
      actor.actingDone = false;
      actor.safeRoundsCount = 0;
      actor.ascendedThisRound = true;
      actor.abilityCastsThisSeq = 0;

      if (actor.seq === 0) {
        state.winnerId = actor.id;
        state.phase = 'GAME_OVER';
        appendOut(state, outLines, `${pCode(actor.id)}: @q0 (WIN)`);
        return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
      }

      const spentStr = formatSpentBagCodes(spentCards, oldSeq, actor.mods);
      if (digested) {
        const drawn = drawFromDeck(state, 1);
        actor.hand.push(...drawn);
        const drawStr = drawn.map(c => '+' + cardCode(c)).join(',');
        appendOut(state, outLines, `${pCode(actor.id)}: @q${actor.seq} (${spentStr}${drawStr ? ', ' + drawStr : ''})`);
      } else if (undigestedCost === 0) {
        // 4th round on same Sequence: Gradual Digestion makes undigested Ascension FREE (0 discard, no +1 draw)
        appendOut(state, outLines, `${pCode(actor.id)}: @q${actor.seq}* (${spentStr}, free)`);
      } else {
        if (interactive && actor.isHuman && actor.hand.length > 0) {
          const cnt = Math.min(undigestedCost, actor.hand.length);
          if (actor.hand.length < undigestedCost) actor.skipNextTurn = true;
          enqueuePending(state, {
            type: 'CHOOSE_DISCARD',
            seat: actor.id,
            count: cnt,
            reason: `Reckless Ascension to Seq ${actor.seq} (cost ${undigestedCost}) — choose ${cnt} card(s) to discard.`
          });
          appendOut(state, outLines, `${pCode(actor.id)}: @q${actor.seq}* (${spentStr})`);
        } else {
          const dropped = [];
          for (let i = 0; i < undigestedCost; i++) {
            if (actor.hand.length === 0) { actor.skipNextTurn = true; break; }
            const idx = pickWorstCardIdx(actor.hand, actor.seq);
            const dc = actor.hand.splice(idx, 1)[0];
            state.grave.unshift(dc);
            dropped.push(dc);
          }
          const dropStr = dropped.map(c => '-' + cardCode(c)).join(',');
          appendOut(state, outLines, `${pCode(actor.id)}: @q${actor.seq}* (${spentStr}${dropStr ? ', ' + dropStr : ''})`);
        }
      }
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    if (parsed.type === 'CAST_CHAOS') {
      const mc = actor.hand.find(c => c.type === 'major' && c.majorId === parsed.majorId);
      if (!mc) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Major X${parsed.majorId} not in Hand.` };
      const res = executeChaosEvent(state, { actorId: actor.id, majorCard: mc, targetId: parsed.targetId, interactive, enforceTiming: false });
      if (!res.ok) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: res.error };
      appendOut(state, outLines, instantCastCode(actor, `X${mc.majorId}`, res.tokens.join(', ')));
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    if (parsed.type === 'ASCEND_DONE') {
      if (!state.ascendDoneSeats.includes(actor.id)) state.ascendDoneSeats.push(actor.id);
      advanceAscendSeatOrFinishRound(state, outLines);
      return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
    }

    return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Expected @q<seq>(...), !X<id>, or >N in ASCEND phase.` };
  }

  // --- PHASE 4: TRIM ---
  if (state.phase === 'TRIM') {
    if (parsed.type !== 'TRIM_HAND') {
      return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Expected TRIM(...) in TRIM phase.` };
    }
    const cap = getHandLimit(actor.seq, state.handLimitMode);
    const excess = Math.max(0, actor.hand.length - cap);
    if (parsed.cards.length !== excess) {
      return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Must trim exactly ${excess} card(s).` };
    }
    const trimmed = [];
    for (const code of parsed.cards) {
      const c = removeCardFromZone(actor.hand, code);
      if (!c) return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Card ${code} not in Hand.` };
      state.grave.unshift(c);
      trimmed.push(c);
    }
    appendOut(state, outLines, `${pCode(actor.id)}: TRIM(${trimmed.map(c => '-' + cardCode(c)).join(',')})`);
    const nextOver = state.players.find(p => p.hand.length > getHandLimit(p.seq, state.handLimitMode));
    if (nextOver) {
      state.activeSeat = nextOver.id;
    } else {
      beginNextRound(state, outLines);
    }
    return { ok: true, state, outNetlist: outLines, legalCommands: computeLegal ? getLegalCommands(state) : null, error: null };
  }

  return { ok: false, state: prevState, outNetlist: [], legalCommands: getLegalCommands(prevState), error: `Unhandled phase ${state.phase}` };
}

// ============================================================================
// HEADLESS NETLIST RUNNER & DEFAULT DETERMINISTIC AI POLICY
// ============================================================================
export function runNetlistScript(initialState, commandLines, opts = {}) {
  let state = cloneState(initialState);
  const allOut = [];
  const trace = [];
  for (const raw of commandLines) {
    const line = String(raw || '').trim();
    if (!line || line.startsWith('//')) continue;
    const res = step(state, line, opts);
    trace.push({ cmd: line, ok: res.ok, out: res.outNetlist, error: res.error });
    if (!res.ok) return { ok: false, state, outNetlist: allOut, trace, error: `Failed at "${line}": ${res.error}` };
    state = res.state;
    allOut.push(...res.outNetlist);
  }
  return { ok: true, state, outNetlist: allOut, trace, error: null };
}

/**
 * Built-in smart deterministic AI command picker (selects purely from getLegalCommands(state)!).
 */
export function chooseDefaultAICommand(state) {
  const legal = getLegalCommands(state);
  const cmds = legal.commands;
  if (!cmds || cmds.length === 0) return null;
  const pl = state.players[legal.seat];

  if (legal.pendingType) {
    // Prefer blocking with Knight/Queen on interrupts; otherwise pick first sensible option
    const blockFace = cmds.find(c => /^!\[#\d+:\s*[SWPC][NQ]\]$/.test(c.cmd));
    if (blockFace) return blockFace.cmd;
    return cmds[0].cmd;
  }

  if (state.phase === 'BAG') {
    // Tuck 1 valid low/10 card if bag has room & hand >= 2
    const maxP = pl.mods?.maxBag || 3;
    if (pl.bag.length < maxP && pl.hand.length >= 2) {
      const tuck = cmds.find(c => {
        if (c.category !== 'bag' || !c.cmd.includes('+/')) return false;
        const card = pl.hand.find(h => cardCode(h) === c.meta?.cardCode);
        return card && card.type === 'minor' && (card.rank === pl.seq || card.rank === 10 || card.rank <= pl.seq);
      });
      if (tuck && pl.bag.length < 2) return tuck.cmd;
    }
    return cmds.find(c => c.category === 'phase')?.cmd || cmds[0].cmd;
  }

  if (state.phase === 'DRAFT') {
    // Pick exact seq key, 10, Ace, or highest card
    let best = cmds[0];
    let bestSc = -999;
    for (const c of cmds) {
      const card = state.centerDraft.find(x => cardCode(x) === c.meta?.cardCode);
      const sc = !card ? 0 : (card.type === 'major' ? 10 : (card.rank === pl.seq ? 25 : card.rank === 10 ? 22 : card.rank === 1 ? 18 : card.rank));
      if (sc > bestSc) { bestSc = sc; best = c; }
    }
    return best.cmd;
  }

  if (state.phase === 'TRICK') {
    // Cast ability once if undigested (free!)
    if (!pl.actingDone) {
      const ab = cmds.find(c => c.category === 'ability');
      if (ab) return ab.cmd;
    }
    // Otherwise play a Trick card (prefer non-key minor)
    const plays = cmds.filter(c => c.category === 'play');
    if (plays.length > 0) {
      plays.sort((a, b) => {
        const ca = pl.hand.find(h => cardCode(h) === a.meta?.cardCode);
        const cb = pl.hand.find(h => cardCode(h) === b.meta?.cardCode);
        const sa = !ca ? 0 : (ca.type === 'major' ? 5 : ca.rank <= 10 ? ca.rank : 6);
        const sb = !cb ? 0 : (cb.type === 'major' ? 5 : cb.rank <= 10 ? cb.rank : 6);
        return sb - sa;
      });
      return plays[0].cmd;
    }
    return cmds[0].cmd;
  }

  if (state.phase === 'TRICK_REWARD') {
    return cmds.find(c => c.cmd.endsWith('?0'))?.cmd || cmds[0].cmd;
  }

  if (state.phase === 'ASCEND') {
    const asc = cmds.find(c => c.category === 'ascend');
    if (asc && (pl.actingDone || pl.seq <= 2 || pl.hand.length >= 4)) return asc.cmd;
    return cmds.find(c => c.category === 'phase')?.cmd || cmds[0].cmd;
  }

  return cmds[0].cmd;
}

/**
 * Play a complete match purely via Netlist Commands with ZERO UI!
 */
export function runFullNetlistGame({
  playerCount = 3,
  pathways = null,
  seed = 42,
  handLimitMode = '10-7',
  maxSteps = 800,
  maxRounds = 40,
  chooseCommand = chooseDefaultAICommand
} = {}) {
  let state = createInitialState({
    playerCount,
    pathways,
    humanSeats: [],
    seed,
    handLimitMode
  });
  const commands = [];
  let steps = 0;

  while (state.phase !== 'GAME_OVER' && state.winnerId == null && state.round <= maxRounds && steps < maxSteps) {
    const cmd = chooseCommand(state);
    if (!cmd) break;
    const res = step(state, cmd, { interactive: false });
    if (!res.ok) {
      return { ok: false, state, commands, netlist: state.netlistLog.join('\n'), rounds: state.round, winnerId: state.winnerId, error: res.error };
    }
    commands.push(cmd);
    state = res.state;
    steps++;
  }

  return {
    ok: true,
    state,
    commands,
    steps,
    rounds: state.round,
    winnerId: state.winnerId,
    netlist: state.netlistLog.join('\n')
  };
}
