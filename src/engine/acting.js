/**
 * Unified LoTM Game Engine — Centralized Acting Condition Evaluator (v2.2)
 *
 * ZERO free-click auto-digests! Every one of the 198 sequences (22 pathways × 9 seqs)
 * requires real tactical play tied to its Pathway & Sequence Ability:
 *   - Tactical to complete in 1 round via smart Draft / Bag / Ability / Trick play
 *   - Moderate/easy to complete within 2 rounds
 *   - Paired with 4-round Gradual Digestion Decay (undigested Ascension cost: 3 → 2 → 1 → 0 Free)
 */
import { cardCode, isFaceCard, isNumberCard } from '../utils/cards.js';
import { getCardSuit } from '../data/constants.js';
import { markDigested } from './state.js';

function hasPairOrRun(hand) {
  const ranks = new Set();
  const counts = {};
  for (const c of hand || []) {
    if (isNumberCard(c)) {
      ranks.add(c.rank);
      counts[c.rank] = (counts[c.rank] || 0) + 1;
      if (counts[c.rank] >= 2) return true;
    }
  }
  for (const r of ranks) {
    if (ranks.has(r + 1)) return true;
  }
  return false;
}

function usedGainedCard(p, card) {
  if (!p?.mods?.gainedCodes?.length || !card) return false;
  return p.mods.gainedCodes.includes(cardCode(card));
}

/**
 * Evaluate acting conditions for a single player given current round state & flags.
 * Called on key tactical events ('TRICK_PLAY', 'TRICK_WIN', 'BAG_TUCK', 'DRAFT',
 * 'SUIT_ACTION', 'CHAOS', 'GAMBLE', 'BLOCK', 'END_ROUND').
 */
export function evaluatePlayerActing(state, p, event, ctx = {}, tokens = []) {
  if (!p || p.actingDone || p.seq <= 0 || p.seq > 9) return false;
  const m = p.mods || {};
  const usedAbil = !!p.abilityUsed || !!m.usedAbil;
  const wonTrick = !!m.wonTrick || (event === 'TRICK_WIN' && ctx.winnerId === p.id);
  const card = ctx.card || null;
  const isEnd = event === 'END_ROUND';
  const maxHand = isEnd ? Math.max(...state.players.map(pl => pl.hand.length)) : 0;
  const opps = state.players.filter(o => o.id !== p.id && !o.skippedThisRound);
  const moreHandThanOpp = opps.length > 0 && opps.some(o => p.hand.length > o.hand.length);
  const trumpSuit = state.trumpCard ? getCardSuit(state.trumpCard) : null;

  // Record card reuse (played or tucked a card gained/swapped/pulled via ability)
  if ((event === 'TRICK_PLAY' || event === 'BAG_TUCK') && card && usedGainedCard(p, card)) {
    m.usedGainedCard = true;
  }

  let reason = null;
  const pid = p.pathwayId;
  const q = p.seq;

  // ================= P0: THE FOOL (SEER) =================
  if (pid === 0) {
    if (q === 9 && (wonTrick || m.wonGamble || m.draftedTrump || m.playedTrump)) reason = 'Seer divination paid off';
    else if (q === 8 && (m.blockedAttack || (isEnd && usedAbil && !p.bagLostThisRound))) reason = 'Paper Figurine kept Bag safe';
    else if (q === 7 && wonTrick && (m.playedBoosted || !m.playedTen)) reason = 'Won trick through Illusion';
    else if (q === 6 && usedAbil && (wonTrick || (event === 'TRICK_PLAY' && m.usedDisguiseSuit))) reason = 'Acted under Faceless Disguise';
    else if (q === 5 && (m.landedHandHit > 0) && (wonTrick || (isEnd && moreHandThanOpp))) reason = 'Controlled rival via Marionettist';
    else if (q === 4 && (m.triggeredPageTrap || ((m.pulledFromGrave || usedAbil) && (wonTrick || (isEnd && p.bag.length >= 2))))) reason = 'Maintained Bizarro Sorcerer Bag traps';
    else if (q === 3 && m.pulledFromGrave && (wonTrick || m.usedGainedCard)) reason = 'Projected card from Grave';
    else if (q === 2 && (m.playedChaos || (usedAbil && wonTrick))) reason = 'Invoked Miracle & seized tempo';
    else if (q === 1 && (m.graftedHit || (usedAbil && wonTrick))) reason = 'Grafted outcome & won trick';
  }
  // ================= P1: THE MAGICIAN (DOOR) =================
  else if (pid === 1) {
    if (q === 9 && usedAbil && (m.usedGainedCard || m.playedTrump || wonTrick)) reason = 'Opened Door & used swapped card';
    else if (q === 8 && m.trickmasterReplaced && (wonTrick || (isEnd && p.hand.length >= 4))) reason = 'Trickmaster cycle paid off';
    else if (q === 7 && (m.wonGamble || (usedAbil && (wonTrick || m.draftedTrump)))) reason = 'Astrologer foresight succeeded';
    else if (q === 6 && (m.suitActions || 0) >= 2) reason = 'Scribe recorded 2 Suit Actions';
    else if (q === 5 && isEnd && usedAbil && !p.bagLostThisRound && !p.lostCardThisRound) reason = 'Traveler blinked unscathed';
    else if (q === 4 && isEnd && usedAbil && !p.bagLostThisRound && p.bag.length >= 2) reason = 'Secrets Sorcerer safeguarded Bag';
    else if (q === 3 && (state.roundMods.trumpChanged || usedAbil) && (wonTrick || m.playedTrump)) reason = 'Wanderer mastered shifted Trump';
    else if (q === 2 && ((m.pulledFromGrave && m.usedGainedCard) || (usedAbil && (m.usedGainedCard || wonTrick)))) reason = 'Planeswalker deployed Grave card';
    else if (q === 1 && usedAbil && wonTrick) reason = 'Won trick under Spatial Lock';
  }
  // ================= P2: THE HIGH PRIESTESS (HERMIT) =================
  else if (pid === 2) {
    if (q === 9 && (m.pulledFromGrave || (usedAbil && (wonTrick || m.draftedTrump)))) reason = 'Mystery Pryer uncovered hidden fate';
    else if (q === 8 && (m.landedBagHit > 0 || m.landedHandHit > 0 || (usedAbil && wonTrick))) reason = 'Melee Scholar broke through defense';
    else if (q === 7 && (m.suitActions || 0) >= 2) reason = 'Warlock chained 2 Suit Actions';
    else if (q === 6 && ((m.suitActions || 0) >= 2 || m.playedChaos || (usedAbil && wonTrick))) reason = 'Scrolls Professor unleashed Spell Scroll';
    else if (q === 5 && (m.playedChaos || (isEnd && usedAbil && p.hand.length >= 4))) reason = 'Constellations Master aligned stars';
    else if (q === 4 && (m.playedChaos || (usedAbil && wonTrick))) reason = 'Mysticologist wove Fairy Tale';
    else if (q === 3 && usedAbil && wonTrick) reason = 'Won trick through Clairvoyance';
    else if (q === 2 && usedAbil && (m.usedGainedCard || wonTrick)) reason = 'Sage mastered Information Flood';
    else if (q === 1 && (m.playedChaos || (usedAbil && wonTrick))) reason = 'Knowledge Emperor synthesized victory';
  }
  // ================= P3: THE EMPRESS (DEMONESS) =================
  else if (pid === 3) {
    if (q === 9 && (m.landedBagHit > 0 || (usedAbil && wonTrick))) reason = 'Assassin struck from Ambush';
    else if (q === 8 && (m.redirectedHit || m.landedHandHit > 0 || (usedAbil && wonTrick))) reason = 'Instigator provoked disaster';
    else if (q === 7 && m.landedBagHit > 0 && (wonTrick || (isEnd && p.hand.length >= 3))) reason = 'Witch Black Flame consumed rival Bag';
    else if (q === 6 && usedAbil && (m.usedGainedCard || wonTrick)) reason = 'Pleasure turned Charm into advantage';
    else if (q === 5 && (m.landedHandHit > 0) && (wonTrick || m.playedSuit === 'wands' || (isEnd && p.hand.length >= 3))) reason = 'Affliction spread Plague';
    else if (q === 4 && (m.triggeredPageTrap || (isEnd && usedAbil && p.bag.length >= 2))) reason = 'Despair armed Mirror Substitutes';
    else if (q === 3 && ((m.pulledFromGrave || usedAbil) && (wonTrick || (isEnd && p.bag.length >= 2)))) reason = 'Unaging preserved Mirror World Bag';
    else if (q === 2 && (((m.landedBagHit || 0) + (m.landedHandHit || 0) >= 2) || (usedAbil && wonTrick))) reason = 'Catastrophe devastated rivals';
    else if (q === 1 && (m.landedBagHit > 0 || (usedAbil && wonTrick))) reason = 'Apocalypse swept the board';
  }
  // ================= P4: THE EMPEROR (BLACK EMPEROR) =================
  else if (pid === 4) {
    if (q === 9 && ((m.playedRank > 0 && m.playedRank <= 6 && ((m.tuckedThisRound || 0) >= 1 || wonTrick || usedAbil)) || (usedAbil && wonTrick) || m.ascendedLeeway)) reason = 'Lawyer exploited low-card loophole';
    else if (q === 8 && ((m.playedRank > 0 && m.playedRank <= 6 && (wonTrick || (m.suitActions || 0) >= 1)) || (usedAbil && wonTrick))) reason = 'Barbarian crushed with low card';
    else if (q === 7 && isEnd && usedAbil && !p.bagLostThisRound && !p.lostCardThisRound) reason = 'Briber escaped unscathed';
    else if (q === 6 && usedAbil && wonTrick) reason = 'Baron of Corruption distorted the trick';
    else if (q === 5 && usedAbil && (wonTrick || m.playedTrump || m.playedLeadSuit)) reason = 'Mentor of Disorder thrived in chaos';
    else if (q === 4 && m.doubledSuitResolved) reason = 'Earl of the Fallen magnified Suit Action';
    else if (q === 3 && usedAbil && wonTrick) reason = 'Frenzied Mage won via value swap';
    else if (q === 2 && usedAbil && wonTrick) reason = 'Duke of Entropy decayed rival victory';
    else if (q === 1 && usedAbil && wonTrick) reason = 'Prince of Abolition erased opposing rules';
  }
  // ================= P5: THE HIEROPHANT (TYRANT) =================
  else if (pid === 5) {
    if (q === 9 && usedAbil && (m.ledTrick || wonTrick)) reason = 'Sailor commanded the trick';
    else if (q === 8 && usedAbil && wonTrick) reason = 'Folk of Rage won through Fury';
    else if (q === 7 && ((m.ledTrick && m.playedTrump) || (usedAbil && wonTrick))) reason = 'Seafarer navigated the Storm';
    else if (q === 6 && usedAbil && wonTrick) reason = 'Wind-Blessed seized trick with Gale';
    else if (q === 5 && usedAbil && wonTrick) reason = 'Ocean Songster ensnared rival play';
    else if (q === 4 && ((m.landedBagHit > 0 && (wonTrick || (isEnd && p.hand.length >= 3))) || (usedAbil && wonTrick))) reason = 'Cataclysmic Interrer shattered Bag';
    else if (q === 3 && usedAbil && wonTrick) reason = 'Sea King struck with Lightning Sovereign';
    else if (q === 2 && usedAbil && wonTrick) reason = 'Thunder God crushed trick';
    else if (q === 1 && ((m.landedHandHit || 0) >= 2 || (usedAbil && wonTrick))) reason = 'Tyrant enforced Wrath of the Sea';
  }
  // ================= P6: THE LOVERS (ERROR) =================
  else if (pid === 6) {
    if (q === 9 && usedAbil && (m.usedGainedCard || wonTrick)) reason = 'Marauder exploited stolen card';
    else if (q === 8 && usedAbil && (wonTrick || (isEnd && !p.bagLostThisRound))) reason = 'Swindler protected conned Bag';
    else if (q === 7 && usedAbil && (m.usedGainedCard || wonTrick)) reason = 'Cryptologist decoded rival Bag';
    else if (q === 6 && (m.prometheusTriggered || (m.suitActions || 0) >= 2)) reason = 'Prometheus stole Suit Action fire';
    else if (q === 5 && usedAbil && (wonTrick || (isEnd && p.hand.length >= 4))) reason = 'Dream Stealer capitalized on stolen power';
    else if (q === 4 && usedAbil && (wonTrick || (isEnd && p.hand.length >= 4))) reason = 'Parasite fed on trick resolution';
    else if (q === 3 && usedAbil && (wonTrick || m.usedGainedCard)) reason = 'Mentor of Deceit swapped Fate to win';
    else if (q === 2 && usedAbil && (m.usedGainedCard || wonTrick)) reason = 'Trojan Horse infiltrated rival Bag';
    else if (q === 1 && (m.forcedSkip || (usedAbil && wonTrick))) reason = 'Worm of Time stole the decisive moment';
  }
  // ================= P7: THE CHARIOT (RED PRIEST) =================
  else if (pid === 7) {
    if (q === 9 && (m.landedBagHit > 0 || (usedAbil && wonTrick))) reason = 'Hunter tracked & struck prey';
    else if (q === 8 && (m.blockedAttack || (m.landedHandHit > 0 && wonTrick))) reason = 'Provoker baited rival';
    else if (q === 7 && m.landedHandHit > 0 && (wonTrick || (isEnd && p.hand.length >= 3))) reason = 'Pyromaniac scorched rivals';
    else if (q === 6 && (((m.landedBagHit || 0) + (m.landedHandHit || 0) >= 2) || (usedAbil && wonTrick))) reason = 'Conspirator executed two-front plot';
    else if (q === 5 && (m.landedBagHit > 0 || (usedAbil && (wonTrick || m.playedSuit === 'swords')))) reason = 'Reaper landed Fatal Strike';
    else if (q === 4 && (m.playedFace || (usedAbil && wonTrick))) reason = 'Iron-Blooded Knight led Face Charge';
    else if (q === 3 && usedAbil && wonTrick) reason = 'War Bishop won declared War';
    else if (q === 2 && usedAbil && wonTrick) reason = 'Weather Warlock won Storm of Blades';
    else if (q === 1 && (m.landedBagHit > 0 || m.forcedSkip || (usedAbil && wonTrick))) reason = 'Conqueror subjugated rivals';
  }
  // ================= P8: STRENGTH (TWILIGHT GIANT) =================
  else if (pid === 8) {
    if (q === 9 && (wonTrick || m.blockedAttack || (usedAbil && (m.playedSuit === 'swords' || m.playedRank === 12)))) reason = 'Warrior proved Combat Mastery';
    else if (q === 8 && (m.blockedAttack || (m.playedRank >= 5 && m.playedRank <= 10 && wonTrick) || (usedAbil && wonTrick))) reason = 'Pugilist stood ground & struck';
    else if (q === 7 && (m.landedBagHit > 0 || (isEnd && usedAbil && !p.bagLostThisRound))) reason = 'Weapon Master fortified Bag';
    else if (q === 6 && (m.absorbedSword || (isEnd && usedAbil && !p.bagLostThisRound))) reason = 'Dawn Paladin held Armor of Light';
    else if (q === 5 && (m.blockedAttack || (isEnd && usedAbil && !p.bagLostThisRound && !p.lostCardThisRound && p.bag.length >= 1))) reason = 'Guardian held Shield Wall';
    else if (q === 4 && (m.landedBagHit > 0 || (usedAbil && wonTrick))) reason = 'Demon Hunter purged target Bag';
    else if (q === 3 && (m.playedFace || (usedAbil && wonTrick))) reason = 'Silver Knight deployed Face Card';
    else if (q === 2 && usedAbil && wonTrick) reason = 'Glory triumphed in Twilight Aura';
    else if (q === 1 && usedAbil && wonTrick) reason = 'Hand of God severed opposition';
  }
  // ================= P9: THE HERMIT (WHITE TOWER) =================
  else if (pid === 9) {
    if (q === 9 && (m.wonGamble || (usedAbil && (wonTrick || m.draftedTrump)))) reason = 'Reader deduced optimal line';
    else if (q === 8 && usedAbil && (m.usedGainedCard || wonTrick)) reason = 'Student of Ratiocination utilized deduced card';
    else if (q === 7 && usedAbil && (m.detectiveGuessedRight || wonTrick)) reason = 'Detective solved the Hand clue';
    else if (q === 6 && usedAbil && (wonTrick || (isEnd && p.hand.length >= 4))) reason = 'Polymath turned imitated power into advantage';
    else if (q === 5 && usedAbil && (m.playedSuit === 'pentacles' || m.playedSuit === 'cups' || wonTrick)) reason = 'Mysticism Magister applied Spell Analysis';
    else if (q === 4 && usedAbil && wonTrick) reason = 'Prophet won through Foresight';
    else if (q === 3 && usedAbil && (m.usedCopiedSuit || wonTrick)) reason = 'Cognizer wielded Knowledge Lock';
    else if (q === 2 && usedAbil && wonTrick) reason = 'Wisdom Angel predicted the winning play';
    else if (q === 1 && usedAbil && wonTrick) reason = 'Omniscient Eye saw all & won';
  }
  // ================= P10: WHEEL OF FORTUNE (MONSTER) =================
  else if (pid === 10) {
    if (q === 9 && ((state.roundMods.trumpChanged && m.playedTrump) || (usedAbil && (m.playedTrump || wonTrick)))) reason = 'Monster rode the shifted Trump';
    else if (q === 8 && usedAbil && (wonTrick || (isEnd && hasPairOrRun(p.hand)))) reason = 'Robot calculated precision sequence';
    else if (q === 7 && (m.wonGamble || (usedAbil && wonTrick))) reason = 'Lucky One cashed in good fortune';
    else if (q === 6 && m.landedHandHit > 0 && (wonTrick || (isEnd && p.hand.length >= 3))) reason = 'Calamity Priest triggered Bad Luck';
    else if (q === 5 && usedAbil && (m.hitJackpot || wonTrick)) reason = 'Winner hit the Jackpot';
    else if (q === 4 && m.landedHandHit > 0 && (wonTrick || m.usedGainedCard)) reason = 'Misfortune Mage flipped the odds';
    else if (q === 3 && ((state.roundMods.trumpChanged && m.playedTrump) || (usedAbil && (m.playedTrump || wonTrick)))) reason = 'Chaoswalker mastered Twist of Fate';
    else if (q === 2 && usedAbil && (m.usedGainedCard || wonTrick)) reason = 'Soothsayer played prophecied card';
    else if (q === 1 && usedAbil && wonTrick) reason = 'Snake of Mercury won after Reboot';
  }
  // ================= P11: JUSTICE (VISIONARY) =================
  else if (pid === 11) {
    if (q === 9 && isEnd && usedAbil && !p.targetedThisRound) reason = 'Spectator observed untargeted';
    else if (q === 8 && usedAbil && (m.telepathRevealedTrump || wonTrick)) reason = 'Telepathist read rival intentions';
    else if (q === 7 && m.landedHandHit > 0 && (wonTrick || (isEnd && !p.targetedThisRound))) reason = 'Psychiatrist induced Frenzy cleanly';
    else if (q === 6 && usedAbil && (wonTrick || (isEnd && p.hand.length >= 4))) reason = 'Hypnotist maintained quiet control';
    else if (q === 5 && ((usedAbil && (wonTrick || (isEnd && p.bag.length >= 2))) || (isEnd && p.bag.length >= 3 && !p.bagLostThisRound))) reason = 'Dreamwalker secured swapped Bag';
    else if (q === 4 && m.landedHandHit > 0 && (wonTrick || (isEnd && p.hand.length >= maxHand))) reason = 'Manipulator controlled table Hand size';
    else if (q === 3 && usedAbil && (wonTrick || m.dreamWeaverLostTarget)) reason = 'Dream Weaver steered rival defeat';
    else if (q === 2 && usedAbil && (m.usedGainedCard || wonTrick)) reason = 'Discerner leveraged swapped card';
    else if (q === 1 && usedAbil && (m.authorScriptTrue || (isEnd && p.bag.length >= 3))) reason = 'Author wrote Reasonable Development';
  }
  // ================= P12: THE HANGED MAN (SECRETS SUPPLIANT) =================
  else if (pid === 12) {
    if (q === 9 && m.selfDiscarded && ((m.tuckedThisRound || 0) >= 1 || wonTrick)) reason = 'Secrets Suppliant sacrificed for power';
    else if (q === 8 && m.pulledFromGrave && (m.usedGainedCard || wonTrick)) reason = 'Listener obeyed Grave Whispers';
    else if (q === 7 && isEnd && usedAbil && !p.bagLostThisRound && !p.lostCardThisRound) reason = 'Shadow Ascetic endured unscathed';
    else if (q === 6 && isEnd && usedAbil && p.bag.length >= 2) reason = 'Rose Bishop grafted Flesh & Blood';
    else if (q === 5 && (m.ascendedLeeway || (usedAbil && (m.usedGainedCard || wonTrick)))) reason = 'Shepherd grazed Grave power';
    else if (q === 4 && isEnd && usedAbil && p.bag.length >= 2) reason = 'Black Knight prepared Dark Substitution';
    else if (q === 3 && m.landedHandHit > 0 && (wonTrick || (isEnd && p.hand.length >= 3))) reason = 'Trinity Templar completed Blood Ritual';
    else if (q === 2 && usedAbil && wonTrick) reason = 'Profane Presbyter won via Degenerate';
    else if (q === 1 && (m.playedChaos || (usedAbil && wonTrick))) reason = 'Dark Angel claimed Shadow Dominion';
  }
  // ================= P13: DEATH (CORPSE COLLECTOR) =================
  else if (pid === 13) {
    if (q === 9 && (m.matchedTopGraveSuit || (usedAbil && wonTrick))) reason = 'Corpse Collector harvested Grave suit';
    else if (q === 8 && ((m.pulledFromGrave && m.usedGainedCard) || (usedAbil && (m.usedGainedCard || wonTrick)))) reason = 'Gravedigger deployed exhumed card';
    else if (q === 7 && (m.playedFace || (usedAbil && (m.usedGainedCard || wonTrick)))) reason = 'Spirit Medium channeled Grave spirit';
    else if (q === 6 && (((m.spiritGuideDeepGrave || state.grave.length >= 4) && m.pulledFromGrave && (m.usedGainedCard || wonTrick)) || (usedAbil && wonTrick))) reason = 'Spirit Guide reaped Soul Harvest';
    else if (q === 5 && ((m.pulledFromGrave && m.usedGainedCard) || (usedAbil && (m.playedTrump || m.usedGainedCard || wonTrick)))) reason = 'Gatekeeper opened Underworld Gate';
    else if (q === 4 && usedAbil && (wonTrick || (isEnd && p.hand.length >= 4))) reason = 'Undying rose with Grave reserves';
    else if (q === 3 && usedAbil && (wonTrick || (isEnd && p.bag.length >= 2))) reason = 'Ferryman crossed River of Darkness';
    else if (q === 2 && usedAbil && wonTrick) reason = 'Death Consul enforced Pale Decree';
    else if (q === 1 && isEnd && usedAbil && p.bag.length >= 2 && !p.bagLostThisRound) reason = 'Pale Emperor guarded undead Bag';
  }
  // ================= P14: TEMPERANCE (CHAINED) =================
  else if (pid === 14) {
    if (q === 9 && isEnd && usedAbil && !p.playedAttackThisRound) reason = 'Prisoner upheld Restraint';
    else if (q === 8 && (m.doubledAttackResolved || (usedAbil && wonTrick))) reason = 'Lunatic unleashed Frenzy Burst';
    else if (q === 7 && usedAbil && wonTrick) reason = 'Werewolf won under Bloodlust';
    else if (q === 6 && isEnd && usedAbil && !p.bagLostThisRound) reason = 'Zombie withstood round unscathed';
    else if (q === 5 && usedAbil && (m.wraithTargetLost || wonTrick)) reason = 'Wraith possessed rival to defeat';
    else if (q === 4 && ((m.landedBagHit || 0) + (m.landedHandHit || 0) >= 1) && (wonTrick || (isEnd && p.hand.length >= 3))) reason = 'Puppet Curse Doll struck true';
    else if (q === 3 && usedAbil && wonTrick) reason = 'Disciple of Silence won over silenced foe';
    else if (q === 2 && usedAbil && wonTrick) reason = 'Ancient Bane won under Curse of Restraint';
    else if (q === 1 && ((isEnd && usedAbil && p.bag.length >= 3) || (usedAbil && wonTrick))) reason = 'Abomination burst Unchained';
  }
  // ================= P15: THE DEVIL (ABYSS) =================
  else if (pid === 15) {
    if (q === 9 && m.landedHandHit > 0 && (wonTrick || p.playedAttackThisRound)) reason = 'Criminal pressed Cold-Blooded advantage';
    else if (q === 8 && (m.blockedAttack || (isEnd && usedAbil && !p.bagLostThisRound && !p.lostCardThisRound))) reason = 'Unwinged Angel sensed danger';
    else if (q === 7 && m.landedBagHit > 0 && (wonTrick || (isEnd && opps.some(o => o.hand.length <= 4)))) reason = 'Serial Killer hunted weakened prey';
    else if (q === 6 && (m.landedBagHit > 0 || (usedAbil && (m.usedGainedCard || wonTrick)))) reason = 'Devil fulfilled Desire';
    else if (q === 5 && usedAbil && (wonTrick || (isEnd && p.hand.length >= 3))) reason = 'Desire Apostle profited from Temptation';
    else if (q === 4 && (m.landedHandHit > 0 || (usedAbil && wonTrick))) reason = 'Demon spread Abyssal Filth';
    else if (q === 3 && m.landedHandHit > 0 && (wonTrick || (isEnd && opps.some(o => o.hand.length <= 3)))) reason = 'Blatherer broke rival sanity';
    else if (q === 2 && m.landedBagHit > 0 && (wonTrick || (isEnd && p.hand.length >= 3))) reason = 'Bloody Archduke completed Massacre';
    else if (q === 1 && m.landedHandHit > 0 && (wonTrick || m.forcedSkip || (isEnd && opps.some(o => o.hand.length <= 2)))) reason = 'Filthy Monarch corrupted rival';
  }
  // ================= P16: THE TOWER (PARAGON) =================
  else if (pid === 16) {
    if (q === 9 && usedAbil && ((isEnd && p.bag.length >= 2) || m.playedSuit === 'pentacles' || wonTrick)) reason = 'Savant applied Precision Math';
    else if (q === 8 && usedAbil && (m.usedGainedCard || wonTrick)) reason = 'Archaeologist utilized excavated relic';
    else if (q === 7 && (m.playedFace || (isEnd && usedAbil && p.hand.length >= 4))) reason = 'Appraiser valued fine relics';
    else if (q === 6 && usedAbil && (wonTrick || (isEnd && !p.bagLostThisRound && p.hand.some(isFaceCard)))) reason = 'Artisan forged winning Artifact';
    else if (q === 5 && (m.playedTen || m.playedRank === 1 || (usedAbil && wonTrick))) reason = 'Astronomer aligned 10s & Aces';
    else if (q === 4 && (p.bag.some(isFaceCard) || (usedAbil && wonTrick))) reason = 'Alchemist transmuted Face Alloy';
    else if (q === 3 && (m.playedFace || (usedAbil && wonTrick))) reason = 'Arcane Scholar deployed Sealed Armory';
    else if (q === 2 && (m.playedRank === 14 || (usedAbil && wonTrick))) reason = 'Knowledge Moor executed Master Blueprint';
    else if (q === 1 && usedAbil && (wonTrick || (isEnd && p.hand.length >= 4))) reason = 'Illuminator shone Civilization\'s Light';
  }
  // ================= P17: THE STAR (DARKNESS) =================
  else if (pid === 17) {
    if (q === 9 && usedAbil && (m.playedLast || wonTrick)) reason = 'Sleepless struck in the night';
    else if (q === 8 && usedAbil && (wonTrick || (isEnd && moreHandThanOpp))) reason = 'Midnight Poet lulled rival';
    else if (q === 7 && m.landedHandHit > 0 && (wonTrick || m.playedLast)) reason = 'Nightmare pulled foe into Dream';
    else if (q === 6 && usedAbil && (m.pacifiedTriggered || (m.playedLast && wonTrick) || wonTrick)) reason = 'Soul Assurer pacified opposition';
    else if (q === 5 && isEnd && usedAbil && !p.bagLostThisRound) reason = 'Spirit Warlock concealed Bag';
    else if (q === 4 && usedAbil && wonTrick) reason = 'Nightwatcher triumphed in Horror Aura';
    else if (q === 3 && usedAbil && (wonTrick || (isEnd && !p.bagLostThisRound))) reason = 'Horror Bishop enforced Concealment Sleep';
    else if (q === 2 && usedAbil && wonTrick) reason = 'Servant of Concealment erased presence';
    else if (q === 1 && usedAbil && wonTrick) reason = 'Knight of Misfortune brought Eternal Night';
  }
  // ================= P18: THE MOON (APOTHECARY) =================
  else if (pid === 18) {
    if (q === 9 && usedAbil && (m.usedGainedCard || wonTrick || (isEnd && p.bag.length >= 1 && !p.bagLostThisRound))) reason = 'Apothecary balanced Hand & Bag';
    else if (q === 8 && (m.playedFace || (usedAbil && (m.usedGainedCard || m.playedSuit === 'cups' || wonTrick)))) reason = 'Beast Tamer commanded Familiar';
    else if (q === 7 && usedAbil && (wonTrick || (m.vampireRevealedNum && isEnd && p.hand.length >= 3))) reason = 'Vampire drained Sanguine vitality';
    else if (q === 6 && usedAbil && ((isEnd && p.bag.length >= 2) || m.elixirCupDrawn)) reason = 'Potions Professor brewed Elixir';
    else if (q === 5 && usedAbil && (wonTrick || m.playedSuit === 'cups')) reason = 'Scarlet Scholar invoked Full Moon';
    else if (q === 4 && ((m.pulledFromGrave || usedAbil) && (wonTrick || (isEnd && p.bag.length >= 2)))) reason = 'Shaman King harmonized Grave & Bag';
    else if (q === 3 && (m.playedFace || (isEnd && usedAbil && p.hand.length >= 4))) reason = 'High Summoner beckoned Spirits';
    else if (q === 2 && isEnd && usedAbil && p.hand.length >= 4) reason = 'Life-Giver sustained Vitality';
    else if (q === 1 && usedAbil && (wonTrick || m.usedGainedCard)) reason = 'Beauty Goddess claimed Crimson Moon';
  }
  // ================= P19: THE SUN (BARD) =================
  else if (pid === 19) {
    if (q === 9 && usedAbil && (wonTrick || (isEnd && p.hand.length >= 4))) reason = 'Bard inspired abundant Hand';
    else if (q === 8 && usedAbil && (m.playedSuit === 'cups' || m.playedSuit === 'pentacles' || wonTrick)) reason = 'Light Suppliant shone Flash of Light';
    else if (q === 7 && isEnd && usedAbil && !p.bagLostThisRound && !p.lostCardThisRound) reason = 'Solar High Priest purified round';
    else if (q === 6 && usedAbil && (m.usedGainedCard || wonTrick)) reason = 'Notary honored Notarized Pact';
    else if (q === 5 && isEnd && usedAbil && p.hand.length >= 4) reason = 'Priest of Light held Sun\'s Protection';
    else if (q === 4 && m.landedBagHit > 0 && (wonTrick || (isEnd && !p.bagLostThisRound))) reason = 'Unshadowed Spear purged darkness';
    else if (q === 3 && usedAbil && (wonTrick || (isEnd && p.hand.length >= 4))) reason = 'Justice Mentor upheld Radiant Law';
    else if (q === 2 && usedAbil && wonTrick) reason = 'Lightseeker won with Blazing Sun';
    else if (q === 1 && usedAbil && wonTrick && p.hand.length >= 4) reason = 'White Angel shone Purification Halo';
  }
  // ================= P20: JUDGEMENT (JUSTICIAR) =================
  else if (pid === 20) {
    if (q === 9 && usedAbil && (m.playedTrump || m.playedLeadSuit || wonTrick)) reason = 'Arbiter enforced Authority';
    else if (q === 8 && usedAbil && (wonTrick || m.draftedTrump || m.playedTrump)) reason = 'Sheriff tracked the mark';
    else if (q === 7 && m.landedHandHit > 0 && (wonTrick || m.landedHandHit >= 2)) reason = 'Interrogator pierced deception';
    else if (q === 6 && usedAbil && (m.prohibitionTaxed || wonTrick)) reason = 'Judge enforced Prohibition';
    else if (q === 5 && usedAbil && (wonTrick || (isEnd && !p.bagLostThisRound && !p.lostCardThisRound))) reason = 'Disciplinary Paladin maintained Law';
    else if (q === 4 && usedAbil && wonTrick) reason = 'Imperative Mage won via Deprivation';
    else if (q === 3 && usedAbil && wonTrick) reason = 'Chaos Hunter restored Order';
    else if (q === 2 && isEnd && usedAbil && p.hand.length >= maxHand) reason = 'Balancer held Balance of Power';
    else if (q === 1 && usedAbil && wonTrick) reason = 'Hand of Order delivered Supreme Verdict';
  }
  // ================= P21: THE WORLD (MOTHER) =================
  else if (pid === 21) {
    if (q === 9 && isEnd && usedAbil && p.bag.length >= 1 && !p.bagLostThisRound) reason = 'Planter cultivated untouched Bag';
    else if (q === 8 && usedAbil && (m.usedGainedCard || (isEnd && !p.lostCardThisRound))) reason = 'Doctor healed & protected Hand';
    else if (q === 7 && isEnd && usedAbil && p.bag.length >= 2) reason = 'Harvest Priest reaped Bountiful Harvest';
    else if (q === 6 && usedAbil && (wonTrick || (isEnd && p.bag.length >= 3))) reason = 'Biologist perfected Crossbreed';
    else if (q === 5 && (m.blockedAttack || (usedAbil && (m.playedSuit === 'pentacles' || (isEnd && !p.lostCardThisRound))))) reason = 'Druid upheld Life\'s Shield';
    else if (q === 4 && isEnd && usedAbil && p.bag.length >= 2) reason = 'Classical Alchemist mutated Bag';
    else if (q === 3 && isEnd && usedAbil && p.bag.length >= 2 && !p.bagLostThisRound) reason = 'Pallbearer tended Cycle of Life';
    else if (q === 2 && usedAbil && (wonTrick || (isEnd && p.bag.length >= 2))) reason = 'Desolate Matriarch achieved Overgrowth';
    else if (q === 1 && usedAbil && (wonTrick || (isEnd && p.bag.length >= 2))) reason = 'Naturewalker sustained World Tree';
  }

  if (reason) {
    return markDigested(state, p, reason, tokens);
  }
  return false;
}

/**
 * Evaluate end-of-round acting conditions for ALL players.
 */
export function evaluateEndOfRoundActing(state, tokens = []) {
  for (const p of state.players) {
    if (!p.bagLostThisRound && !p.lostCardThisRound) {
      p.safeRoundsCount = (p.safeRoundsCount || 0) + 1;
    }
    evaluatePlayerActing(state, p, 'END_ROUND', {}, tokens);
  }
}

/**
 * Helper for D6 AI: returns true if winning this trick (especially after using ability)
 * will directly digest the player's current Sequence!
 */
export function wouldTrickWinDigest(pl, card = null) {
  if (!pl || pl.actingDone) return false;
  const m = pl.mods || {};
  const used = !!pl.abilityUsed || !!m.usedAbil;
  if (!used) {
    if (pl.pathwayId === 0 && (pl.seq === 9 || pl.seq === 7)) return true;
    if (pl.pathwayId === 8 && pl.seq === 9) return true;
    if (card && pl.pathwayId === 4 && (pl.seq === 9 || pl.seq === 8) && card.rank >= 1 && card.rank <= 6) return true;
    if (card && pl.pathwayId === 8 && pl.seq === 8 && card.rank >= 5 && card.rank <= 10) return true;
    if (m.pulledFromGrave && ((pl.pathwayId === 0 && (pl.seq === 4 || pl.seq === 3)) || (pl.pathwayId === 3 && pl.seq === 3) || (pl.pathwayId === 12 && pl.seq === 8) || (pl.pathwayId === 18 && pl.seq === 4))) return true;
    if (m.landedHandHit > 0 && (
      (pl.pathwayId === 0 && pl.seq === 5) ||
      (pl.pathwayId === 3 && pl.seq === 5) ||
      (pl.pathwayId === 7 && (pl.seq === 8 || pl.seq === 7)) ||
      (pl.pathwayId === 10 && (pl.seq === 6 || pl.seq === 4)) ||
      (pl.pathwayId === 11 && (pl.seq === 7 || pl.seq === 4)) ||
      (pl.pathwayId === 12 && pl.seq === 3) ||
      (pl.pathwayId === 14 && pl.seq === 4) ||
      (pl.pathwayId === 15 && (pl.seq === 9 || pl.seq === 3 || pl.seq === 1)) ||
      (pl.pathwayId === 17 && pl.seq === 7) ||
      (pl.pathwayId === 20 && pl.seq === 7)
    )) return true;
    if (m.landedBagHit > 0 && (
      (pl.pathwayId === 3 && pl.seq === 7) ||
      (pl.pathwayId === 5 && pl.seq === 4) ||
      (pl.pathwayId === 14 && pl.seq === 4) ||
      (pl.pathwayId === 15 && (pl.seq === 7 || pl.seq === 2)) ||
      (pl.pathwayId === 19 && pl.seq === 4)
    )) return true;
    if (m.selfDiscarded && pl.pathwayId === 12 && pl.seq === 9) return true;
    return false;
  }
  if (pl.pathwayId === 19 && pl.seq === 1 && pl.hand.length < 4) return false;
  return true;
}
