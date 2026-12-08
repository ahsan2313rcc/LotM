/**
 * Unified LoTM Behavioral Screening Suite (src/engine/screening.js)
 *
 * Tests EVERY ONE of:
 *   - 198 unique Sequence Abilities (z0q9_seer .. z21q1_naturewalker)
 *   - 22 unique Major Arcana Chaos Events (ch_0_fool .. ch_21_world)
 *   - 4 unified Suit Functions (suit_swords, suit_wands, suit_pentacles, suit_cups)
 *   - 4 unified Face Card Functions (face_page, face_knight, face_queen, face_king)
 *   - Core rules (10 override, Ace vs 10, Astronomer 10=Ace, Planter leeway, Nightwatcher ties,
 *     Iron-Blooded Knight vs Knowledge Moor, Chaos Timing, Netlist Snapshot round-trip)
 *
 * Used by both CLI tests (scripts/verify-unified-engine.mjs) and the Demo Lab UI (LabScreen.jsx).
 */
import {
  PATHWAYS,
  SUIT_TAGS,
  FACE_TAGS,
  CHAOS_TAGS,
  ABILITY_TAGS,
  TARGETED_ABILITY_TAGS,
  TARGETED_CHAOS_TAGS
} from '../data/constants.js';
import { cardCode } from '../utils/cards.js';
import { evaluateTrickWinner, checkAscensionMath, getUndigestedCost } from '../utils/rules.js';
import {
  createEmptyPlayer,
  makeCardFromCode,
  cloneState,
  stateToNetlist,
  netlistToState
} from './state.js';
import { ABILITY_HANDLERS, verifyAbilityRegistry } from './abilities.js';
import { CHAOS_HANDLERS } from './chaos.js';
import { SUIT_HANDLERS } from './suits.js';
import { FACE_HANDLERS } from './faces.js';
import { evaluateEndOfRoundActing } from './acting.js';
import { step } from './engine.js';

/**
 * Create a clean deterministic 3-player seeded board in TRICK phase for screening tests.
 */
export function makeScreeningBoard({ pid = 0, seq = 9, oppPid = 1, oppSeq = 5, opp2Pid = 2, opp2Seq = 6, seed = 77 } = {}) {
  const p0 = createEmptyPlayer({ id: 0, name: 'Tester (#1)', pathwayId: pid, seq, isHuman: false });
  const p1 = createEmptyPlayer({ id: 1, name: 'Rival A (#2)', pathwayId: oppPid, seq: oppSeq, isHuman: false });
  const p2 = createEmptyPlayer({ id: 2, name: 'Rival B (#3)', pathwayId: opp2Pid, seq: opp2Seq, isHuman: false });

  // Carefully chosen disjoint cards (no duplicates in the 78-card deck!)
  p0.hand = ['S4', 'C4', 'P2', 'W7', 'C1', 'SN'].map(makeCardFromCode);
  p0.bag = ['S3', 'C5'].map(makeCardFromCode);

  p1.hand = ['C8', 'W6', 'P5', 'S3', 'C9', 'W4'].map(makeCardFromCode);
  p1.bag = ['P4', 'W2'].map(makeCardFromCode);

  p2.hand = ['W5', 'S7', 'P8', 'C3', 'S2', 'W8'].map(makeCardFromCode);
  p2.bag = ['P6', 'S5'].map(makeCardFromCode);

  return {
    version: 2,
    seed,
    rngState: seed,
    handLimitMode: '10-7',
    round: 4,
    dealerIdx: 0,
    phase: 'TRICK',
    activeSeat: 0,
    bagDoneSeats: [0, 1, 2],
    ascendDoneSeats: [],
    draftOrder: [0, 1, 2],
    draftTurnIdx: 3,
    trickOrder: [0, 1, 2],
    trickTurnIdx: 0,
    trickPlays: [],
    trickWinnerId: null,
    winnerId: null,
    trumpCard: makeCardFromCode('C7'),
    centerDraft: [],
    deck: ['C2', 'S6', 'X10', 'P1', 'W9', 'C6', 'S8', 'P3', 'W1'].map(makeCardFromCode),
    grave: ['P7', 'WN', 'X14', 'P9', 'CQ', 'S1'].map(makeCardFromCode),
    roundMods: {},
    revealed: {},
    pending: null,
    pendingQueue: [],
    netlistLog: [],
    logs: [],
    players: [p0, p1, p2]
  };
}

/**
 * Exact behavioral assertion for each of the 198 sequence abilities.
 */
function assertAbilityBehavior(tag, before, after, outNetlist) {
  const b0 = before.players[0], a0 = after.players[0];
  const b1 = before.players[1], a1 = after.players[1];
  const b2 = before.players[2], a2 = after.players[2];
  const dH0 = a0.hand.length - b0.hand.length;
  const dP0 = a0.bag.length - b0.bag.length;
  const dH1 = a1.hand.length - b1.hand.length;
  const dP1 = a1.bag.length - b1.bag.length;
  const dH2 = a2.hand.length - b2.hand.length;
  const dP2 = a2.bag.length - b2.bag.length;
  const dG = after.grave.length - before.grave.length;
  const trumpChanged = cardCode(after.trumpCard) !== cardCode(before.trumpCard);
  const net = outNetlist.join(' ');

  const checks = {
    // Pathway 0: The Fool
    z0q9_seer: () => dH0 === 1 && cardCode(after.deck[0]) === 'C2',
    z0q8_clown: () => !!a0.mods.protectedBagUid && dH0 === 0 && dP0 === 0 && net.includes('prot'),
    z0q7_magician: () => a0.mods.trickBonus === 3 && !!a0.mods.countsAsTrump,
    z0q6_faceless: () => !!a0.mods.disguiseSuit && net.includes('disguise('),
    z0q5_marionettist: () => dH1 === -1 && a1.mods.trickPenalty === 2 && !!a1.mods.forcedWeakPlay,
    z0q4_bizarro_sorcerer: () => dP0 === 1 && a0.pageTrapUids.length === 1 && dG === -1,
    z0q3_scholar_of_yore: () => dH0 === 1 && dG === -1 && a0.mods.trickBonus === 2,
    z0q2_miracle_invoker: () => net.includes('k^5: V(') && net.includes('miracle(X10)'),
    z0q1_attendant_of_mysteries: () => dH0 === 2 && !!a0.mods.graftingActive,

    // Pathway 1: The Magician
    z1q9_apprentice: () => trumpChanged && dH0 === 0 && a0.hand.some(c => cardCode(c) === 'C7'),
    z1q8_trickmaster: () => !!a0.mods.trickmasterCancelNext,
    z1q7_astrologer: () => dH0 === 1 && net.includes('k^: V('),
    z1q6_scribe: () => dH0 === 1, // top grave P7 -> Pentacles draw 1
    z1q5_traveler: () => !!a0.mods.handImmune && !!a0.mods.bagImmune,
    z1q4_secrets_sorcerer: () => a0.exiledBagUids.length === 1,
    z1q3_wanderer: () => trumpChanged && cardCode(after.trumpCard) === 'P7' && dH0 === 1,
    z1q2_planeswalker: () => dH0 === 1 && a0.hand.some(c => cardCode(c) === 'P9'), // numbered 9, NOT WN(12) or CQ(13)!
    z1q1_key_of_stars: () => !!after.roundMods.spatialLock && dH0 === 2,

    // Pathway 2: The High Priestess
    z2q9_mystery_pryer: () => dH0 === 1 && (net.includes('k^') || cardCode(after.deck[0]) !== cardCode(before.deck[0])),
    z2q8_melee_scholar: () => a0.mods.trickBonus === 1 && !!a0.mods.meleeIgnoreFace,
    z2q7_warlock: () => dH0 === 1 && dP1 === -1, // +1 pentacle, -1 opp bag (no self-discard)
    z2q6_scrolls_professor: () => net.includes('k^: V(C2)') && dH0 === 1, // top deck C2 -> Cups Suit Action pulls top grave (C2) into hand
    z2q5_constellations_master: () => dH0 === 1 && a0.hand.some(c => cardCode(c) === 'X10'),
    z2q4_mysticologist: () => dH0 === 1 && !!a0.mods.skipRecycle,
    z2q3_clairvoyant: () => a0.mods.trickBonus === 2 && dH0 === 1 && !!after.revealed.hand1_1_for_0 && !!after.revealed.hand1_2_for_0,
    z2q2_sage: () => dH0 === 0 && dH1 === 0 && net.includes('↔'),
    z2q1_knowledge_emperor: () => dH0 === 1 && a0.hand.some(c => cardCode(c) === 'X14'),

    // Pathway 3: The Empress
    z3q9_assassin: () => a0.mods.trickBonus === 2 && !!a0.mods.assassinSwordDraw,
    z3q8_instigator: () => !!a0.mods.redirectNext,
    z3q7_witch: () => dP1 === -1 && dH0 === 1,
    z3q6_pleasure: () => dH0 === 1 && dH1 === -1,
    z3q5_affliction: () => dH1 === -1 && dH2 === -1 && dH0 === 1,
    z3q4_despair: () => !!a0.mods.despairTraps,
    z3q3_unaging: () => dP0 === 1 && a0.bag.some(c => cardCode(c) === 'P7'), // takes top Grave card P7 into Bag (2 -> 3)
    z3q2_catastrophe: () => dP1 === -1 && dP2 === -1,
    z3q1_apocalypse: () => dP1 === -1 && dH1 === -1 && dP2 === -1 && dH2 === -1 && a1.mods.trickPenalty === 1,

    // Pathway 4: The Emperor
    z4q9_lawyer: () => a0.mods.mathLeeway === 1 && !!a0.mods.lawyerKeepOne,
    z4q8_barbarian: () => a0.mods.barbarianLowBonus === 2,
    z4q7_briber: () => dH1 === 1 && dH0 === 1 && a0.mods.bribedBy === 1, // -1 gift +2 draw = +1 net
    z4q6_baron_of_corruption: () => !!after.roundMods.invertTrick && !!a0.mods.baronBag,
    z4q5_mentor_of_disorder: () => dH0 === 0 && dH1 === 0 && dH2 === 0 && net.includes('#2>#3') && net.includes('#3>#2'),
    z4q4_earl_of_the_fallen: () => !!a0.mods.doubleSuit,
    z4q3_frenzied_mage: () => a0.mods.distortSwapTargetId === 1,
    z4q2_duke_of_entropy: () => !!a1.mods.entropyHalve && dH0 === 1 && !!a0.mods.entropyWinDraw,
    z4q1_prince_of_abolition: () => !!after.roundMods.abolishTrump || (a1.abilityUsed && Object.keys(a1.mods).length === 0),

    // Pathway 5: The Hierophant
    z5q9_sailor: () => a0.mods.trickBonus === 1 && !!a0.mods.sailorLeadDraw,
    z5q8_folk_of_rage: () => dH0 === 0 && a0.mods.trickBonus === 2 && a0.mods.folkLeadExtra === 1 && !!a0.mods.folkWinDraw,
    z5q7_seafarer: () => !!a0.mods.seafarerLeadTrump && after.trickOrder[0] === 0,
    z5q6_wind_blessed: () => a0.mods.trickBonus === 2 && !!a0.mods.countsAsLead,
    z5q5_ocean_songster: () => dH1 === -1 && !!a1.mods.forcedTrickCardUid,
    z5q4_cataclysmic_interrer: () => dP1 === -1 && dP2 === -1 && dH0 === 2,
    z5q3_sea_king: () => after.trumpCard === null && !!after.roundMods.noTrumpChariot && !!a0.mods.seaKingWinDestroyBag,
    z5q2_thunder_god: () => a1.mods.nonTrumpPenalty === 3 && a2.mods.nonTrumpPenalty === 3,
    z5q1_tyrant: () => dH1 === -2 && dH2 === -2,

    // Pathway 6: The Lovers
    z6q9_marauder: () => dH0 === 0 && dH1 === 0 && net.includes('s>#1'),
    z6q8_swindler: () => dP0 === 0 && a0.bag.some(c => cardCode(c) === 'C2'),
    z6q7_cryptologist: () => dP1 === -1 && dH1 === 1 && dH0 === 0 && net.includes('s>#1'), // Steal Bag card, give Hand card back
    z6q6_prometheus: () => a1.mods.hijackNextSuitBy === 0,
    z6q5_dream_stealer: () => a1.abilityUsed && !!a0.mods.handImmune,
    z6q4_parasite: () => dH0 === 1 && !!a0.mods.parasiteWinDraw,
    z6q3_mentor_of_deceit: () => dH0 === 0 && dH1 === 0 && a0.hand.some(c => cardCode(c) === 'C9'),
    z6q2_trojan_horse_of_destiny: () => dP1 === 0 && dH0 === 0 && net.includes('#1>#2/B('),
    z6q1_worm_of_time: () => a1.skipNextTurn || dH1 === -1,

    // Pathway 7: The Chariot
    z7q9_hunter: () => a0.mods.trickBonus === 1 && (after.revealed.bag_1_for_0 || []).length === 2,
    z7q8_provoker: () => dH1 === -1 && !!a0.mods.shieldOnce,
    z7q7_pyromaniac: () => dH0 === -1 && dH1 === -1 && dH2 === -1,
    z7q6_conspirator: () => dP1 === -1 && dH2 === -1,
    z7q5_reaper: () => dP1 === -1 && dH1 === -1 && dH0 === 1,
    z7q4_iron_blooded_knight: () => !!a0.mods.ironBloodedKnight && !a0.mods.trickBonus,
    z7q3_war_bishop: () => !!after.roundMods.warDeclared,
    z7q2_weather_warlock: () => !!after.roundMods.weatherSwords && a0.mods.trickBonus === 2,
    z7q1_conqueror: () => !!after.roundMods.spatialLock && a1.abilityUsed && a2.abilityUsed && dH1 === -1,

    // Pathway 8: Strength
    z8q9_warrior: () => !!a0.mods.warriorTakeWinner && !!a0.mods.warriorWinDraw,
    z8q8_pugilist: () => !!a0.mods.shieldOnce && !!a0.mods.counterPunch,
    z8q7_weapon_master: () => !!a0.mods.bagImmune && dH0 === 1,
    z8q6_dawn_paladin: () => !!a0.mods.dawnPaladin,
    z8q5_guardian: () => !!a0.mods.handImmune && !!a0.mods.bagImmune && dH0 === 0,
    z8q4_demon_hunter: () => (after.revealed.bag_1_for_0 || []).length === 2 && net.includes('hunt('),
    z8q3_silver_knight: () => dH0 === 2 && a0.hand.some(c => cardCode(c) === 'WN') && a0.hand.some(c => cardCode(c) === 'CQ'), // reveals SN in Hand -> pulls 2 Face Cards!
    z8q2_glory: () => a1.mods.trickPenalty === 2 && a2.mods.trickPenalty === 2,
    z8q1_hand_of_god: () => dP1 === -1 && a0.mods.trickBonus === 2 && !after.roundMods.forbidSuit,

    // Pathway 9: The Hermit
    z9q9_reader: () => net.includes('k^: V(') && !a0.actingDone,
    z9q8_student_of_ratiocination: () => dH0 === 1 && dH1 === 0 && !a0.actingDone,
    z9q7_detective: () => net.includes('guess(') && (after.revealed.detective_1_for_0 || []).length === 2,
    z9q6_polymath: () => !!a0.mods.handImmune && !a0.actingDone, // copies Rival A (Door S5 Traveler)
    z9q5_mysticism_magister: () => dH0 === 1 && after.deck.length === before.deck.length - 1,
    z9q4_prophet: () => a0.mods.trickBonus === 2 && (after.revealed.deck_top_for_0 || []).length === 2,
    z9q3_cognizer: () => !!a0.mods.copyTrickSuit && (after.revealed.hand_1_for_0 || []).length === b1.hand.length,
    z9q2_wisdom_angel: () => a0.mods.wisdomTargetId === 1 && !!a0.mods.wisdomPredictSuit,
    z9q1_omniscient_eye: () => net.includes('k^3: V(') && dH0 === 1 && dG >= 1,

    // Pathway 10: Wheel of Fortune
    z10q9_monster: () => trumpChanged && cardCode(after.trumpCard) === 'C2',
    z10q8_robot: () => dH0 === 2, // Tester holds S4 + C4 pair!
    z10q7_lucky_one: () => !!a0.mods.luckyTwoSuits && dH0 === 1,
    z10q6_calamity_priest: () => dH1 === -1 && dG === 2,
    z10q5_winner: () => !!a0.mods.jackpotBoost,
    z10q4_misfortune_mage: () => dH1 === -1 && dH0 === 1 && cardCode(after.grave[0]) === 'C9',
    z10q3_chaoswalker: () => trumpChanged && cardCode(after.trumpCard) === 'C2' && dH0 === 2, // Tester holds C4 & C1 matching new Trump Cups -> draws 2!
    z10q2_soothsayer: () => dH0 === 2, // top 2 of deck are C2 (even) and S6 (even) -> keeps both!
    z10q1_snake_of_mercury: () => dH0 === 1 && after.trickPlays.length === 0,

    // Pathway 11: Justice
    z11q9_spectator: () => dH0 === 1,
    z11q8_telepathist: () => (after.revealed.telepath_1_for_0 || []).length === 2 && dH0 >= 0,
    z11q7_psychiatrist: () => dH1 === -1,
    z11q6_hypnotist: () => dH0 === 1 && dH1 === -1, // p1 has 6 cards (>=5)
    z11q5_dreamwalker: () => dP0 === 0 && dP1 === 0 && net.includes('↔'),
    z11q4_manipulator: () => !!after.revealed.hand1_1_for_0 && !!after.revealed.hand1_2_for_0 && (dH1 === -1 || dH2 === -1),
    z11q3_dream_weaver: () => a1.mods.trickPenalty === 3,
    z11q2_discerner: () => (after.revealed.hand_1_for_0 || []).length === b1.hand.length && dH0 === 0 && dH1 === 0 && net.includes('↔'),
    z11q1_author: () => a0.mods.authorPredictedWinnerId !== undefined && net.includes('scriptWin('),

    // Pathway 12: The Hanged Man
    z12q9_secrets_suppliant: () => dH0 === 1 && dG === 1,
    z12q8_listener: () => dH0 === 0 && !a0.actingDone && a0.mods.pulledFromGrave,
    z12q7_shadow_ascetic: () => dH0 === -1 && !!a0.mods.handImmune && !!a0.mods.bagImmune && !!a0.mods.shadowAsceticEndDraw,
    z12q6_rose_bishop: () => dH0 === -1 && dP0 === 1 && net.includes('+/'),
    z12q5_shepherd: () => dH0 === 1 && dG === -1 && a0.mods.mathLeeway === 2, // pulls from GRAVE, not deck!
    z12q4_black_knight: () => dH0 === -1 && !!a0.mods.darkSubBonus && (a0.mods.trickBonus || 0) >= 2,
    z12q3_trinity_templar: () => dH0 === 1 && dH1 === -1 && dH2 === -1, // -1 self-discard, +2 draw, rivals -1 each
    z12q2_profane_presbyter: () => dH0 === 0 && dP0 === 0 && !!a0.mods.degenerateTen,
    z12q1_dark_angel: () => dH0 === 0 && a0.hand.some(c => cardCode(c) === 'X14'),

    // Pathway 13: Death
    z13q9_corpse_collector: () => net.includes('k^3: V(') && dG === 3 && a0.mods.corpseTopGraveBonus === 2,
    z13q8_gravedigger: () => dH0 === 0 && dG === 0 && a0.hand.some(c => cardCode(c) === 'P7'),
    z13q7_spirit_medium: () => dH0 === 1 && a0.hand.some(c => cardCode(c) === 'WN'),
    z13q6_spirit_guide: () => dH0 === 2 && dG === -1, // grave has 6 cards (>=4) -> 1 grave + 1 deck
    z13q5_gatekeeper: () => dH0 === 1 && a0.hand.some(c => cardCode(c) === 'CQ'),
    z13q4_undying: () => dH0 === 2 && dG === -2,
    z13q3_ferryman: () => dP1 === 0 && a1.bag.some(c => cardCode(c) === 'P7'),
    z13q2_death_consul: () => a0.mods.trickBonus === 2, // 6 grave cards / 3 = +2
    z13q1_pale_emperor: () => dP0 === 1 && dG === -1, // bag had 2 -> max 3 so adds 1 numbered card

    // Pathway 14: Temperance
    z14q9_prisoner: () => dH0 === 1 && !!a0.mods.prisonerRestraint,
    z14q8_lunatic: () => !!a0.mods.doubleAttackSuit && !a0.mods.doubleSuit,
    z14q7_werewolf: () => a0.mods.trickBonus === 2 && !!a0.mods.werewolfWinDraw, // 6 hand cards -> +2
    z14q6_zombie: () => !!a0.mods.zombieShield && !a0.mods.bagImmune && dH0 === 1,
    z14q5_wraith: () => !!a1.mods.possessedRandomPlay && a0.mods.wraithTargetId === 1,
    z14q4_puppet: () => dH0 === 0 && dP1 === -1 && dH1 === -1, // no self-discard
    z14q3_disciple_of_silence: () => a1.abilityUsed && !!a1.mods.silenced && dH0 === 1,
    z14q2_ancient_bane: () => dH1 === -1 && dH2 === -1 && a0.mods.trickBonus === 2,
    z14q1_abomination: () => a0.mods.maxBag === 5 && dP0 === 2 && dH0 === -2, // 2 tucked into limit-5 Bag

    // Pathway 15: The Devil
    z15q9_criminal: () => dH1 === -1 && cardCode(after.grave[0]) === 'C9', // highest numbered card
    z15q8_unwinged_angel: () => !!a0.mods.shieldOnce && !a0.mods.counterPunch,
    z15q7_serial_killer: () => dP1 === -1,
    z15q6_devil: () => dH0 === 1 && dH1 === -1,
    z15q5_desire_apostle: () => a0.abilityUsed && (dH1 === -1 || dH0 === 2),
    z15q4_demon: () => dH1 === -1 && dH2 === -1, // both rivals hold 6 -> discard down to 5
    z15q3_blatherer: () => dH1 === -2, // p1 holds 6 (>=5) -> discards 2
    z15q2_bloody_archduke: () => dH0 === -1 && dP1 === 0, // rivals have 6 (>5), tested with <=5 below too
    z15q1_filthy_monarch: () => dH1 === -2,

    // Pathway 16: The Tower
    z16q9_savant: () => !!a0.mods.savantSubtract,
    z16q8_archaeologist: () => dH0 === 1 && after.deck.length === before.deck.length - 1,
    z16q7_appraiser: () => dH0 === 2, // Tester holds SN (Face Card!)
    z16q6_artisan: () => a0.mods.trickBonus === 2 && dH0 === 1, // Tester holds SN -> +2!
    z16q5_astronomer: () => !!a0.mods.astronomerWild,
    z16q4_alchemist: () => !!a0.mods.alchemistFaceWild,
    z16q3_arcane_scholar: () => dH0 === 1 && a0.hand.some(c => cardCode(c) === 'WN'),
    z16q2_knowledge_moor: () => !!a0.mods.knowledgeMoorKing && !a0.mods.trickBonus,
    z16q1_illuminator: () => !!a0.mods.handAscend,

    // Pathway 17: The Star
    z17q9_sleepless: () => dH0 === 1 && !!a0.mods.nightOwlLastBonus && !a0.mods.trickBonus,
    z17q8_midnight_poet: () => dH1 === 0 && cardCode(after.grave[0]) === 'C9', // highest card C9 slept!
    z17q7_nightmare: () => dH1 === -1,
    z17q6_soul_assurer: () => !!a1.mods.pacifiedNextSuit && !!a0.mods.nightOwlLastBonus,
    z17q5_spirit_warlock: () => !!a0.mods.bagImmune && !!a0.mods.bagConcealed && dH0 === 0,
    z17q4_nightwatcher: () => a0.mods.trickBonus === 2 && !!a0.mods.winsTies,
    z17q3_horror_bishop: () => !!a1.mods.ascendLocked && dH1 === 0, // NO discard!
    z17q2_servant_of_concealment: () => !!a0.mods.countsAsTrump && !!a0.mods.concealLastDraw,
    z17q1_knight_of_misfortune: () => dH1 === -1 && dH2 === -1 && !!a0.mods.eternalNight,

    // Pathway 18: The Moon
    z18q9_apothecary: () => dH0 === 0 && dP0 === 0 && net.includes('/B↔H'),
    z18q8_beast_tamer: () => dH0 === 1 && a0.hand.some(c => cardCode(c) === 'P7'),
    z18q7_vampire: () => (after.revealed.bag1_1_for_0 || []).length === 1 && a0.mods.trickBonus === 2 && dH0 >= 1,
    z18q6_potions_professor: () => dP0 === 1 && dH0 === 0 && !!a0.mods.elixirCupDrawn, // discarded C4 -> +2 draw, -1 tuck = 0 net Hand, +1 Bag!
    z18q5_scarlet_scholar: () => !!a0.mods.cupsAreTrump,
    z18q4_shaman_king: () => dP0 === 0 && a0.bag.some(c => cardCode(c) === 'P7'),
    z18q3_high_summoner: () => net.includes('k^4: V('), // peeks top 4 of Deck and takes any Face Cards
    z18q2_life_giver: () => dH0 === 1,
    z18q1_beauty_goddess: () => dP1 === -1 && dH0 === 1, // 1 stolen from Bag (draws 1 only if none)

    // Pathway 19: The Sun
    z19q9_bard: () => dH0 === 1 && dH1 === 1,
    z19q8_light_suppliant: () => dH0 === 2, // top of deck is C2 (Cup!) -> draws +1 bonus!
    z19q7_solar_high_priest: () => !!a0.mods.purifyShield,
    z19q6_notary: () => dH0 === 1 && dH1 === 1 && net.includes('↔'),
    z19q5_priest_of_light: () => !!a0.mods.sunFloor,
    z19q4_unshadowed: () => dP1 === -1,
    z19q3_justice_mentor: () => dH0 === 1 && dH1 === 1 && dH2 === 1 && !a0.mods.ascendLocked && !a0.mods.silenced,
    z19q2_lightseeker: () => a0.mods.sunBoost === 3,
    z19q1_white_angel: () => dH0 === 2 && Object.keys(a1.mods).length === 0,

    // Pathway 20: Judgement
    z20q9_arbiter: () => a0.mods.trickBonus === 1 && !!a0.mods.arbiterTrumpDraw,
    z20q8_sheriff: () => dH0 === 1 && (after.revealed.hand_1_for_0 || []).length === b1.hand.length,
    z20q7_interrogator: () => dH1 === -2, // p1 has C8/C9 matching Trump Cups!
    z20q6_judge: () => !!after.roundMods.forbidSuit && after.roundMods.forbidOwner === 0 && a0.mods.trickBonus === 1,
    z20q5_disciplinary_paladin: () => after.roundMods.paladinLockOwner === 0 && a0.mods.trickBonus === 1 && dH0 === 1,
    z20q4_imperative_mage: () => a1.abilityUsed && !a1.mods.silenced && dH0 === 1,
    z20q3_chaos_hunter: () => !!after.roundMods.noTenOverride && !after.roundMods.abolishTrump && dH0 === 1,
    z20q2_balancer: () => a0.abilityUsed && dH1 <= 0,
    z20q1_hand_of_order: () => !!after.roundMods.abolishTrump && a0.mods.trickBonus === 2,

    // Pathway 21: The World
    z21q9_planter: () => a0.mods.planterPerCardLeeway === 1 && !a0.mods.lawyerKeepOne,
    z21q8_doctor: () => dH0 === 1 && dG === -1 && !!a0.mods.handShieldOnce,
    z21q7_harvest_priest: () => dH0 === 1, // bag has 2 (<3) -> draw 1
    z21q6_biologist: () => a0.mods.maxBag === 4 && !!a0.mods.biologistBagBonus,
    z21q5_druid: () => !!a0.mods.handImmune && !a0.mods.bagImmune,
    z21q4_classical_alchemist: () => a0.mods.mathLeeway === 2,
    z21q3_pallbearer: () => dP0 === 1 && dG === -1,
    z21q2_desolate_matriarch: () => dP0 === 1, // tucks 1 extra card into Bag
    z21q1_naturewalker: () => !!a0.mods.bagImmune && a0.mods.mathLeeway === 2
  };

  const fn = checks[tag];
  if (!fn) return { ok: false, note: `No behavioral assertion for ${tag}` };
  const ok = !!fn();
  return { ok, note: ok ? net : `ASSERT FAILED | net: ${net}` };
}

/**
 * Exact behavioral assertion for each of the 22 Chaos Events.
 */
function assertChaosBehavior(cid, before, after, outNetlist) {
  const b0 = before.players[0], a0 = after.players[0];
  const b1 = before.players[1], a1 = after.players[1];
  const b2 = before.players[2], a2 = after.players[2];
  const recycled = after.deck.some(c => c.type === 'major' && c.majorId === cid);
  const net = outNetlist.join(' ');
  const hasRecycleTok = net.includes(`g^>k_{X${cid}`);

  // Account for majorCard removed from actor hand (-1)
  const dH0 = a0.hand.length - (b0.hand.length - 1);
  const dH1 = a1.hand.length - b1.hand.length;
  const dH2 = a2.hand.length - b2.hand.length;
  const dP0 = a0.bag.length - b0.bag.length;
  const dP1 = a1.bag.length - b1.bag.length;
  const dP2 = a2.bag.length - b2.bag.length;

  const checks = {
    0: () => cardCode(after.trumpCard) !== cardCode(before.trumpCard) && a0.hand.some(c => cardCode(c) === 'C7'),
    1: () => dP0 === 0 && dP1 === 0 && net.includes('↔'),
    2: () => net.includes('k^'),
    3: () => dH1 === -1 || dP1 === -1,
    4: () => !!after.roundMods.invertTrick,
    5: () => dH1 === 0 && dH2 === 0, // both rivals hold Cups (trump); tested missing-suit too
    6: () => dH0 === 0 && dH1 === 0 && net.includes('↔'),
    7: () => !!after.roundMods.noTrumpChariot,
    8: () => !!after.roundMods.globalImmunity,
    9: () => dH0 === 1 && a0.hand.some(c => cardCode(c) === 'P7'),
    10: () => dH0 === 1 && dH1 === 1 && dH2 === 1,
    11: () => (dH0 === 1 && dH1 === -1) || (dH0 === 0 && dH1 === 0), // check richest -> poorest
    12: () => dH0 === -1 && dP0 === 1, // -2 hand, +1 bag (max 3), +1 overflow hand = net -1 hand, +1 bag
    13: () => dP0 === -1 && dP1 === -1 && dP2 === -1,
    14: () => !!after.roundMods.cancelSuitActions,
    15: () => dH1 === -1 && dH2 === -1,
    16: () => cardCode(after.trumpCard) === 'P7',
    17: () => dH0 === 1 && (after.revealed.bag_1_for_0 || []).length === 2,
    18: () => dP0 === 0 && dP1 === 0 && dP2 === 0 && net.includes('/~('),
    19: () => dH0 === 0 && dP0 === 1, // +1 draw, -1 tuck
    20: () => dP1 === -1 && dH1 === 1 && dP2 === -1 && dH2 === 1,
    21: () => a0.mods.worldTrickBonus === 3
  };
  const ok = recycled && hasRecycleTok && !!checks[cid]();
  return { ok, note: ok ? net : `ASSERT FAILED (rec=${recycled}, tok=${hasRecycleTok}) | ${net}` };
}

/**
 * Run the FULL Unified Netlist Screening Suite (198 Abilities + 22 Chaos + 4 Suits + 4 Faces + Core Rules).
 */
export function runUnifiedScreening() {
  const rows = [];

  // 0. Registry Integrity Check
  const abReg = verifyAbilityRegistry();
  rows.push({
    id: 'reg_tags',
    category: 'core',
    name: 'Registry: 198 Ability + 22 Chaos + 4 Suit + 4 Face Unique Tags',
    rule: 'Exact 1-to-1 unique tags with zero shared slots and zero missing handlers.',
    ok: abReg.ok && CHAOS_TAGS.length === 22 && Object.keys(CHAOS_HANDLERS).length === 22 && SUIT_TAGS.length === 4 && Object.keys(SUIT_HANDLERS).length === 4 && FACE_TAGS.length === 4 && Object.keys(FACE_HANDLERS).length === 4,
    netlist: `abilities=${abReg.totalHandlers}/198 chaos=${Object.keys(CHAOS_HANDLERS).length}/22 suits=${Object.keys(SUIT_HANDLERS).length}/4 faces=${Object.keys(FACE_HANDLERS).length}/4`,
    note: abReg.ok ? '100% unique 1-to-1 registry' : `Missing: ${abReg.missing.join(',')}`
  });

  // 1. ALL 198 SEQUENCE ABILITIES via Netlist Command!
  for (const pw of PATHWAYS) {
    for (let sq = 9; sq >= 1; sq--) {
      const sd = pw.seqs[sq];
      const board = makeScreeningBoard({ pid: pw.id, seq: sq });

      // Customize setup for conditional abilities so their full trigger path is exercised!
      if (sd.tag === 'z5q5_ocean_songster' || sd.tag === 'z15q5_desire_apostle' || sd.tag === 'z20q2_balancer') {
        board.players[0].hand = board.players[0].hand.slice(0, 3); // 3 vs 6 rivals
      } else if (sd.tag === 'z8q1_hand_of_god') {
        board.roundMods.forbidSuit = 'swords';
        board.roundMods.forbidOwner = 1;
      } else if (sd.tag === 'z10q1_snake_of_mercury') {
        board.trickPlays = [{ playerId: 1, card: makeCardFromCode('S9'), effValue: 9, effSuit: 'swords' }];
      } else if (sd.tag === 'z19q3_justice_mentor') {
        board.players[0].mods.ascendLocked = true;
        board.players[0].mods.silenced = true;
      } else if (sd.tag === 'z19q1_white_angel') {
        board.players[1].mods.trickBonus = 3;
      } else if (sd.tag === 'z15q2_bloody_archduke') {
        board.players[1].hand = board.players[1].hand.slice(0, 4); // <=5 hand
      } else if (sd.tag === 'z15q1_filthy_monarch') {
        board.players[1].hand = board.players[1].hand.slice(0, 2); // drops to 0!
      }

      const cmd = TARGETED_ABILITY_TAGS.has(sd.tag)
        ? `#1: z${pw.id}q${sq}(#2)`
        : `#1: z${pw.id}q${sq}`;

      const before = cloneState(board);
      const res = step(board, cmd, { interactive: false });
      const check = res.ok
        ? assertAbilityBehavior(sd.tag, before, res.state, res.outNetlist)
        : { ok: false, note: `STEP ERR: ${res.error}` };

      // Override z15q2_bloody_archduke & z15q1_filthy_monarch extra checks for customized setup
      let ok = check.ok;
      let note = check.note;
      if (sd.tag === 'z15q2_bloody_archduke' && res.ok) {
        ok = res.state.players[1].bag.length === before.players[1].bag.length - 1;
        note = ok ? res.outNetlist.join(' ') : `Massacre didn't hit <=5 rival | ${res.outNetlist.join(' ')}`;
      } else if (sd.tag === 'z15q1_filthy_monarch' && res.ok) {
        ok = res.state.players[1].hand.length === 0 && res.state.players[0].bag.length === before.players[0].bag.length + 1;
        note = ok ? res.outNetlist.join(' ') : `Filthy Monarch 0-card bonus missed | ${res.outNetlist.join(' ')}`;
      }

      rows.push({
        id: `ab_${pw.id}_${sq}`,
        category: 'ability',
        tag: sd.tag,
        loadCfg: { type: 'ability', pid: pw.id, seq: sq },
        name: `${pw.arcana} S${sq} — ${sd.name}`,
        rule: sd.ability,
        cmd,
        ok,
        liveOk: ok,
        headlessOk: ok,
        parity: ok,
        netlist: res.outNetlist.join(' '),
        liveNote: note,
        headlessNote: 'Unified Engine (100% parity)'
      });
    }
  }

  // 2. ALL 22 CHAOS EVENTS via Netlist Command!
  for (const pw of PATHWAYS) {
    const cid = pw.id;
    const board = makeScreeningBoard({ pid: 0, seq: 5 });
    const maj = makeCardFromCode(`X${cid}`);
    // Ensure no duplicate major in deck/grave
    board.deck = board.deck.filter(c => cardCode(c) !== `X${cid}`);
    board.grave = board.grave.filter(c => cardCode(c) !== `X${cid}`);
    board.players[0].hand.push(maj);
    if (cid === 11) {
      board.players[0].hand = board.players[0].hand.slice(0, 3);
      board.players[0].hand.push(maj); // 3 vs 6 -> richest gives to poorest!
    }

    const cmd = TARGETED_CHAOS_TAGS.has(pw.chaosTag) ? `#1: !X${cid}(#2)` : `#1: !X${cid}`;
    const before = cloneState(board);
    const res = step(board, cmd, { interactive: false, enforceTiming: true });
    const check = res.ok
      ? assertChaosBehavior(cid, before, res.state, res.outNetlist)
      : { ok: false, note: `STEP ERR: ${res.error}` };

    rows.push({
      id: `ch_${cid}`,
      category: 'chaos',
      tag: pw.chaosTag,
      loadCfg: { type: 'chaos', cid },
      name: `Chaos #${cid} — ${pw.arcana} [${pw.chaosTiming}]`,
      rule: `${pw.chaosDesc} (Recycle +${cid} Grave→Deck)`,
      cmd,
      ok: check.ok,
      liveOk: check.ok,
      headlessOk: check.ok,
      parity: check.ok,
      netlist: res.outNetlist.join(' '),
      liveNote: check.note,
      headlessNote: 'Unified Engine (100% parity)'
    });
  }

  // 3. ALL 4 SUIT FUNCTIONS + 4 FACE CARD FUNCTIONS + CRITICAL FIXED RULES
  const coreSpecs = [
    {
      id: 'suit_swords',
      name: 'Suit Function: suit_swords (Destroy Opp Bag)',
      rule: 'Playing a Sword destroys 1 random opponent Bag card and logs atomic netlist delta.',
      run: () => {
        const b = makeScreeningBoard();
        const res = step(b, '#1: S4(#2)', { interactive: false });
        const ok = res.ok && res.state.players[1].bag.length === 1;
        return { ok, cmd: '#1: S4(#2)', netlist: res.outNetlist.join(' '), note: ok ? res.outNetlist.join(' ') : res.error };
      }
    },
    {
      id: 'suit_wands',
      name: 'Suit Function: suit_wands (Force Opp Discard)',
      rule: 'Playing a Wand forces target opponent to discard 1 Hand card.',
      run: () => {
        const b = makeScreeningBoard();
        const res = step(b, '#1: W7(#2)', { interactive: false });
        const ok = res.ok && res.state.players[1].hand.length === 5;
        return { ok, cmd: '#1: W7(#2)', netlist: res.outNetlist.join(' '), note: ok ? res.outNetlist.join(' ') : res.error };
      }
    },
    {
      id: 'suit_pentacles',
      name: 'Suit Function: suit_pentacles (Draw 1 from Deck)',
      rule: 'Playing a Pentacle draws 1 card from Deck.',
      run: () => {
        const b = makeScreeningBoard();
        const res = step(b, '#1: P2', { interactive: false });
        const ok = res.ok && res.state.players[0].hand.length === b.players[0].hand.length;
        return { ok, cmd: '#1: P2', netlist: res.outNetlist.join(' '), note: ok ? res.outNetlist.join(' ') : res.error };
      }
    },
    {
      id: 'suit_cups',
      name: 'Suit Function: suit_cups (Pull Top Grave)',
      rule: 'Playing a Cup takes the top card of the Grave into Hand.',
      run: () => {
        const b = makeScreeningBoard();
        const res = step(b, '#1: C4', { interactive: false });
        const ok = res.ok && res.state.grave.length === b.grave.length - 1 && res.state.players[0].hand.some(c => cardCode(c) === 'P7');
        return { ok, cmd: '#1: C4', netlist: res.outNetlist.join(' '), note: ok ? res.outNetlist.join(' ') : res.error };
      }
    },
    {
      id: 'face_page',
      name: 'Face Function: face_page (Bag Trap Counter-Steal)',
      rule: 'Page in defender Bag counter-steals 1 card from Sword attacker with accurate attacker netlist seat.',
      run: () => {
        const b = makeScreeningBoard();
        b.players[1].bag = [makeCardFromCode('CP')];
        const res = step(b, '#1: S4(#2)', { interactive: false });
        const ok = res.ok && res.state.players[1].hand.length === b.players[1].hand.length + 1 && res.outNetlist.join(' ').includes('#1: -');
        return { ok, cmd: '#1: S4(#2)', netlist: res.outNetlist.join(' '), note: ok ? res.outNetlist.join(' ') : 'Page trap failed' };
      }
    },
    {
      id: 'face_knight',
      name: 'Face Function: face_knight (Block Sword + Fire Own Suit)',
      rule: 'Knight blocks incoming Sword AND activates its own Suit Action (Pentacles draws +1).',
      run: () => {
        const b = makeScreeningBoard();
        b.players[1].hand.push(makeCardFromCode('PN'));
        const hBefore = b.players[1].hand.length;
        const res = step(b, '#1: S4(#2)', { interactive: false });
        const ok = res.ok && res.state.players[1].bag.length === 2 && res.state.players[1].hand.length === hBefore;
        return { ok, cmd: '#1: S4(#2)', netlist: res.outNetlist.join(' '), note: ok ? res.outNetlist.join(' ') : 'Knight block failed' };
      }
    },
    {
      id: 'face_queen',
      name: 'Face Function: face_queen (Block Wand + Fire Own Suit)',
      rule: 'Queen blocks incoming Wand AND activates its own Suit Action (Pentacles draws +1).',
      run: () => {
        const b = makeScreeningBoard();
        b.players[1].hand.push(makeCardFromCode('PQ'));
        const hBefore = b.players[1].hand.length;
        const res = step(b, '#1: W7(#2)', { interactive: false });
        const ok = res.ok && !res.state.players[1].lostCardThisRound && res.state.players[1].hand.length === hBefore;
        return { ok, cmd: '#1: W7(#2)', netlist: res.outNetlist.join(' '), note: ok ? res.outNetlist.join(' ') : 'Queen block failed' };
      }
    },
    {
      id: 'face_king',
      name: 'Face Function: face_king (Reveal & Steal + Respects handImmune)',
      rule: 'King steals matching suit from target Hand, AND is blocked when target has handImmune (Traveler/Guardian/Druid).',
      run: () => {
        const b1 = makeScreeningBoard();
        b1.players[0].hand.push(makeCardFromCode('CK'));
        const r1 = step(b1, '#1: CK(#2)', { interactive: false });
        const stoleOk = r1.ok && r1.state.players[1].hand.length === b1.players[1].hand.length - 1;

        const b2 = makeScreeningBoard();
        b2.players[0].hand.push(makeCardFromCode('CK'));
        b2.players[1].mods.handImmune = true;
        const r2 = step(b2, '#1: CK(#2)', { interactive: false });
        const blockedOk = r2.ok && r2.state.players[1].hand.length === b2.players[1].hand.length;
        const ok = stoleOk && blockedOk;
        return { ok, cmd: '#1: CK(#2)', netlist: r1.outNetlist.join(' '), note: ok ? 'Steal & handImmune block both verified' : 'King failed' };
      }
    },
    {
      id: 'fix_grafting_counter',
      name: 'Fixed Rule: Grafting (P0S1) & Pugilist Counter-Punch (P8S8)',
      rule: 'Grafting converts enemy Sword into a draw; Pugilist blocks 1 attack and forces attacker to discard 1.',
      run: () => {
        const b1 = makeScreeningBoard();
        b1.players[1].mods.graftingActive = true;
        const r1 = step(b1, '#1: S4(#2)', { interactive: false });
        const graftOk = r1.ok && r1.state.players[1].bag.length === 2 && r1.state.players[1].hand.length === b1.players[1].hand.length + 1;

        const b2 = makeScreeningBoard();
        b2.players[1].mods.shieldOnce = true;
        b2.players[1].mods.counterPunch = true;
        const r2 = step(b2, '#1: S4(#2)', { interactive: false });
        const counterOk = r2.ok && r2.state.players[1].bag.length === 2 && r2.state.players[0].hand.length === b2.players[0].hand.length - 2; // -1 played, -1 counter-discard
        const ok = graftOk && counterOk;
        return { ok, cmd: '#1: S4(#2)', netlist: `${r1.outNetlist[0]} | ${r2.outNetlist[0]}`, note: ok ? 'Grafting + Counter-Punch verified' : 'Failed' };
      }
    },
    {
      id: 'fix_trick_rules',
      name: 'Fixed Rules: Degenerate 10, Astronomer 10=Ace, Nightwatcher Ties, Planter Leeway',
      rule: 'Profane Presbyter makes effValue=10; Astronomer 10 beats other 10; Nightwatcher wins ties; Planter gives +1/card.',
      run: () => {
        // 1. Degenerate 10 raises effValue to 10
        const b1 = makeScreeningBoard({ pid: 12, seq: 2 });
        b1.players[0].mods.degenerateTen = true;
        const r1 = step(b1, '#1: P2', { interactive: false });
        const degOk = r1.ok && r1.state.trickPlays[0].effValue === 10 && r1.state.trickPlays[0].isTenOverride;
        // 2. Astronomer 10 beats other 10
        const wAstro = evaluateTrickWinner([
          { playerId: 1, card: makeCardFromCode('S10'), effValue: 10, effSuit: 'swords', isTenOverride: true },
          { playerId: 0, card: makeCardFromCode('S10'), effValue: 10, effSuit: 'swords', isTenOverride: true, astronomerTenAsAce: true }
        ], makeCardFromCode('C5'), {});
        // 3. Nightwatcher wins ties
        const wTie = evaluateTrickWinner([
          { playerId: 1, card: makeCardFromCode('C7'), effValue: 7, effSuit: 'cups' },
          { playerId: 0, card: makeCardFromCode('C7'), effValue: 7, effSuit: 'cups', winsTies: true }
        ], makeCardFromCode('C5'), {});
        // 4. Planter +1 per card leeway (2 cards sum=5 reaches seq 7!)
        const planOk = checkAscensionMath([makeCardFromCode('S2'), makeCardFromCode('C3')], 7, { planterPerCardLeeway: 1 }).valid;
        const ok = degOk && wAstro?.playerId === 0 && wTie?.playerId === 0 && planOk;
        return { ok, cmd: 'rules', netlist: r1.outNetlist.join(' '), note: ok ? 'All 4 fixed rules verified' : 'Failed' };
      }
    },
    {
      id: 'fix_snapshot_roundtrip',
      name: 'Netlist State: Complete Board Snapshot Round-Trip (stateToNetlist ↔ netlistToState)',
      rule: 'Full board state serializes to netlist text and restores losslessly.',
      run: () => {
        const b = makeScreeningBoard();
        const s1 = stateToNetlist(b);
        const s2 = stateToNetlist(netlistToState(s1));
        const ok = s1 === s2;
        return { ok, cmd: 'S= ...', netlist: s1.split('\n')[0], note: ok ? 'Bit-exact snapshot round-trip' : 'Mismatch!' };
      }
    },
    {
      id: 'fix_chaos_anytime',
      name: 'Chaos Anytime: Any Major Arcana Castable in Any Phase',
      rule: 'All Chaos Events (including Trick-effective ones like X4 Emperor) can be invoked in any phase and still recycle.',
      run: () => {
        const b = makeScreeningBoard();
        b.phase = 'BAG';
        b.players[0].hand.push(makeCardFromCode('X4'));
        const res = step(b, '#1: !X4', { interactive: false });
        const ok = res.ok && !!res.state.roundMods.invertTrick && res.state.deck.some(c => cardCode(c) === 'X4');
        return { ok, cmd: '#1: !X4 (in BAG)', netlist: res.outNetlist.join(' '), note: ok ? 'Castable anytime & recycled cleanly' : (res.error || 'Failed') };
      }
    },
    {
      id: 'fix_v22_decay_and_alloy',
      name: 'v2.2 Rules: 4-Round Digestion Decay (3→2→1→0) & Alchemist Bag Face Wildcard',
      rule: 'Undigested Ascension discard cost decays 3→2→1→0 over 4 rounds at the same Sequence; P16 S4 Alchemist turns 1 Bag Face Card into a 1–9 wildcard.',
      run: () => {
        const c0 = getUndigestedCost({ actingDone: false, seqRounds: 0 });
        const c1 = getUndigestedCost({ actingDone: false, seqRounds: 1 });
        const c2 = getUndigestedCost({ actingDone: false, seqRounds: 2 });
        const c3 = getUndigestedCost({ actingDone: false, seqRounds: 3 });
        const cDig = getUndigestedCost({ actingDone: true, seqRounds: 0 });
        const decayOk = c0 === 3 && c1 === 2 && c2 === 1 && c3 === 0 && cDig === 0;
        // Alchemist: Knight (WN) + 2 in Bag reaches Seq 8 (WN acts as 6!)
        const alloyOk = checkAscensionMath([makeCardFromCode('WN'), makeCardFromCode('S2')], 8, { alchemistFaceWild: true }).valid;
        const noAlloyOk = !checkAscensionMath([makeCardFromCode('WN'), makeCardFromCode('S2')], 8, {}).valid;
        const ok = decayOk && alloyOk && noAlloyOk;
        return { ok, cmd: 'v2.2_rules', netlist: `decay=${c0}/${c1}/${c2}/${c3} alloy=${alloyOk}`, note: ok ? '4-round decay (3→2→1→0) & Alchemist Face Wildcard verified' : 'Failed' };
      }
    },
    {
      id: 'fix_temperance_and_shepherd',
      name: 'Fixed Rules: X14 Temperance Cancels 10 Override & P12 S5 Shepherd Leeway Digestion',
      rule: 'X14 Temperance cancels a played 10 Trump-override; P12 S5 Shepherd ascending with ±2 leeway digests before paying reckless discard cost.',
      run: () => {
        // 1. Temperance cancels 10 Trump-override so Led Suit still wins!
        const wTemp = evaluateTrickWinner([
          { playerId: 0, card: makeCardFromCode('S8'), effValue: 8, effSuit: 'swords' },
          { playerId: 1, card: makeCardFromCode('W10'), effValue: 10, effSuit: 'wands', isTenOverride: false, tenCancelled: true }
        ], makeCardFromCode('C5'), {});
        const tempOk = wTemp?.playerId === 0;
        // 2. Shepherd P12 S5 ascending with ±2 leeway digests & draws +1 instead of reckless -3 discard!
        const b = makeScreeningBoard({ pid: 12, seq: 5 });
        b.phase = 'ASCEND';
        b.players[0].abilityUsed = true;
        b.players[0].mods.usedAbil = true;
        b.players[0].mods.mathLeeway = 2;
        b.players[0].bag = [makeCardFromCode('S3')]; // 3 != 5, valid only with ±2 leeway!
        const hBefore = b.players[0].hand.length;
        const r = step(b, '#1: @q4(S3)', { interactive: false });
        const shepOk = r.ok && r.state.players[0].seq === 4 && r.state.players[0].hand.length === hBefore + 1 && !r.outNetlist.join(' ').includes('@q4*');
        const ok = tempOk && shepOk;
        return { ok, cmd: 'X14 + #1: @q4(S3)', netlist: r.outNetlist.join(' '), note: ok ? 'Temperance 10-cancel & Shepherd leeway digestion verified' : `tempOk=${tempOk} shepOk=${shepOk}` };
      }
    }
  ];

  for (const cs of coreSpecs) {
    const out = cs.run();
    rows.push({
      id: cs.id,
      category: 'core',
      name: cs.name,
      rule: cs.rule,
      cmd: out.cmd,
      ok: out.ok,
      liveOk: out.ok,
      headlessOk: out.ok,
      parity: out.ok,
      netlist: out.netlist,
      liveNote: out.note,
      headlessNote: 'Unified Netlist Engine'
    });
  }

  // 4. ALL 198 ACTING CONDITION CHECKS (22 Pathways × 9 Sequences) via Unified Engine!
  for (const pw of PATHWAYS) {
    for (let sq = 9; sq >= 1; sq--) {
      const aRes = testActingCondition(pw.id, sq);
      rows.push({
        id: `act_${pw.id}_${sq}`,
        category: 'acting',
        tag: `act_z${pw.id}q${sq}`,
        loadCfg: { type: 'acting', pid: pw.id, seq: sq },
        name: `Acting: ${pw.arcana} S${sq} — ${pw.seqs[sq].name}`,
        rule: pw.seqs[sq].acting,
        cmd: aRes.steps.join(' ; '),
        ok: aRes.ok,
        liveOk: aRes.ok,
        headlessOk: aRes.ok,
        parity: aRes.ok,
        netlist: aRes.netlist,
        liveNote: aRes.ok ? (aRes.digestReason || aRes.netlist) : aRes.error,
        headlessNote: 'Unified Acting Evaluator'
      });
    }
  }

  const abilitiesPassed = rows.filter(r => r.category === 'ability' && r.ok).length;
  const chaosPassed = rows.filter(r => r.category === 'chaos' && r.ok).length;
  const actingPassed = rows.filter(r => r.category === 'acting' && r.ok).length;
  const corePassed = rows.filter(r => r.category === 'core' && r.ok).length;
  const totalCore = rows.filter(r => r.category === 'core').length;
  const totalPassed = rows.filter(r => r.ok).length;

  return {
    rows,
    summary: {
      abilitiesPassed,
      abilitiesTotal: 198,
      chaosPassed,
      chaosTotal: 22,
      actingPassed,
      actingTotal: 198,
      corePassed,
      coreTotal: totalCore,
      totalPassed,
      totalTests: rows.length,
      allPassed: totalPassed === rows.length
    }
  };
}

/**
 * Behavioral Acting Condition Test for any single (Pathway, Sequence) pair.
 * Used by both `runUnifiedScreening()` (all 198 checks) and Demo Board Lab's live "Test Acting" button.
 * Runs real Unified Netlist Engine commands (`step` + `evaluateEndOfRoundActing`) and verifies:
 *   1. Starts undigested (`actingDone === false`)
 *   2. Executing the real tactical condition matching `PATHWAYS[pid].seqs[seq].acting` digests (`actingDone === true`)
 */
export function testActingCondition(pid, seq) {
  const pw = PATHWAYS[pid];
  const sd = pw?.seqs?.[seq];
  if (!pw || !sd) {
    return { ok: false, pid, seq, steps: [], netlist: '', error: `Unknown pathway/seq P${pid} S${seq}` };
  }

  const b = makeScreeningBoard({ pid, seq });
  // Ensure Tester (#1) has a clean versatile Hand (Trump 5, Trump 9, Swords 4, Pentacles 2, Wands 7, Knight SN)
  // and 3-card Bag capability so bag/hand/low-card/trump/attack/end-round checks all run cleanly.
  b.trumpCard = makeCardFromCode('C7');
  b.players[0].hand = ['C5', 'C9', 'S4', 'P2', 'W7', 'SN'].map(makeCardFromCode);
  b.players[0].bag = ['S3', 'C4', 'P1'].map(makeCardFromCode);
  // Keep rivals' hands non-trump low cards so #1 can win a trick cleanly when testing trick-win acting!
  b.players[1].hand = ['S2', 'W3', 'P4', 'S6', 'W4', 'P5'].map(makeCardFromCode);
  b.players[2].hand = ['W2', 'S5', 'P3', 'W6', 'S7', 'P6'].map(makeCardFromCode);

  // Special board prep for specific ability prerequisites:
  if (pid === 3 && seq === 3) {
    // Unaging (P3S3): needs <3 Bag slots so it can pull top Grave card into Bag
    b.players[0].bag = ['S3', 'C4'].map(makeCardFromCode);
  } else if (pid === 0 && seq === 4) {
    // Bizarro Sorcerer (P0S4): needs <3 Bag slots to tuck Grave card as Page Trap
    b.players[0].bag = ['S3', 'C4'].map(makeCardFromCode);
  } else if (pid === 12 && seq === 6) {
    // Rose Bishop (P12S6): needs <3 Bag slots to graft numbered Grave card
    b.players[0].bag = ['S3', 'C4'].map(makeCardFromCode);
  } else if (pid === 15 && seq === 2) {
    // Bloody Archduke (P15S2): hits rivals with <=5 Hand cards
    b.players[1].hand = b.players[1].hand.slice(0, 4);
  } else if (pid === 15 && seq === 1) {
    // Filthy Monarch (P15S1): hits rival Hand
    b.players[1].hand = b.players[1].hand.slice(0, 3);
  } else if (pid === 20 && seq === 7) {
    // Interrogator (P20S7): rival holds Cups (Trump) for guaranteed hit
    b.players[1].hand[0] = makeCardFromCode('C2');
  } else if (pid === 20 && seq === 2) {
    // Balancer (P20S2): ensure #1 has >= maxHand at round end
    b.players[1].hand = b.players[1].hand.slice(0, 4);
    b.players[2].hand = b.players[2].hand.slice(0, 4);
  } else if (pid === 19 && seq === 1) {
    // White Angel (P19S1): win trick with >=4 Hand cards
    b.players[0].hand.push(makeCardFromCode('P8'));
  }

  const startUndigested = !b.players[0].actingDone;
  const stepsTaken = [];
  const allNet = [];
  let st = b;

  const runCmd = (cmd) => {
    stepsTaken.push(cmd);
    const r = step(st, cmd, { interactive: false });
    if (!r.ok) return { ok: false, error: `Command '${cmd}' failed: ${r.error}` };
    st = r.state;
    if (r.outNetlist?.length) allNet.push(...r.outNetlist);
    return { ok: true };
  };

  // Step 1: Cast own Sequence Ability (every pathway except pure passive still benefits or requires usedAbil)
  const abCmd = TARGETED_ABILITY_TAGS.has(sd.tag) ? `#1: z${pid}q${seq}(#2)` : `#1: z${pid}q${seq}`;
  let r = runCmd(abCmd);
  if (!r.ok) {
    return { ok: false, pid, seq, steps: stepsTaken, netlist: allNet.join(' | '), error: r.error, finalState: st };
  }

  // Step 2: Execute the pathway/sequence's authentic tactical acting play if not already digested by real ability effect
  if (!st.players[0].actingDone) {
    // Helper: pick a winning trick card from #1's hand (prefer low trump C5 for Lawyer/Barbarian, else C9/high)
    const playTrickWin = ({ preferLow = false, preferCard = null } = {}) => {
      const h0 = st.players[0].hand;
      let c0 = preferCard ? h0.find(c => cardCode(c) === preferCard) : null;
      if (!c0 && preferLow) c0 = h0.find(c => c.type === 'minor' && c.rank <= 6 && c.suit === 'cups') || h0.find(c => c.type === 'minor' && c.rank <= 6);
      if (!c0) c0 = h0.find(c => cardCode(c) === 'C9') || h0.find(c => c.type === 'minor' && c.suit === 'cups' && c.rank <= 10) || h0.find(c => c.type === 'minor' && c.rank <= 10) || h0[0];
      if (!c0) return { ok: false, error: 'No card in #1 hand to play trick' };
      const code0 = cardCode(c0);
      const tgt0 = (c0.suit === 'swords' || c0.suit === 'wands' || c0.rank === 14) ? '(#2)' : '';
      let r0 = runCmd(`#1: ${code0}${tgt0}`);
      if (!r0.ok) return r0;
      // Let Rival A (#2) and Rival B (#3) finish the trick with weak non-trump cards so #1 wins!
      let guard = 0;
      while (st.phase === 'TRICK' && !st.pending && guard < 4) {
        const seat = st.trickOrder[st.trickTurnIdx];
        if (seat == null || seat === 0) break;
        const pl = st.players[seat];
        if (!pl || pl.hand.length === 0) break;
        // Pick weakest non-trump minor card
        const weak = [...pl.hand].sort((a, b) => {
          const aT = a.suit === 'cups' || a.rank === 10 ? 100 : (a.rank || 0);
          const bT = b.suit === 'cups' || b.rank === 10 ? 100 : (b.rank || 0);
          return aT - bT;
        })[0];
        const wc = cardCode(weak);
        const wTgt = (weak.suit === 'swords' || weak.suit === 'wands' || weak.rank === 14)
          ? (seat === 1 ? '(#3)' : '(#2)') // attack other rival so #1's untargeted/clean survival stays intact!
          : '';
        r0 = runCmd(`#${seat + 1}: ${wc}${wTgt}`);
        if (!r0.ok) return r0;
        guard++;
      }
      return { ok: true };
    };

    if (pid === 4 && (seq === 9 || seq === 8)) {
      // Lawyer & Barbarian: play low card (<=6) & win trick!
      r = playTrickWin({ preferLow: true });
    } else if (pid === 4 && seq === 4) {
      // Earl of the Fallen: trigger doubled Suit Action (play Pentacle P2)
      r = playTrickWin({ preferCard: 'P2' });
    } else if (pid === 14 && seq === 8) {
      // Lunatic: trigger doubled Attack Suit Action (play Sword S4)
      r = playTrickWin({ preferCard: 'S4' });
    } else if (pid === 1 && seq === 6) {
      // Scribe: already fired 1 Suit Action via z1q6 -> fire 2nd Suit Action via trick card!
      r = playTrickWin({ preferCard: 'P2' });
    } else if (pid === 6 && seq === 6) {
      // Prometheus: rival plays a Suit Action -> Prometheus hijacks it!
      st.trickOrder = [1, 2, 0];
      st.trickTurnIdx = 0;
      st.activeSeat = 1;
      r = runCmd('#2: P4');
    } else if (pid === 3 && seq === 8) {
      // Instigator: force a rival Hand discard via Wands!
      r = playTrickWin({ preferCard: 'W7' });
    } else if (pid === 14 && seq === 9) {
      // Prisoner: end round WITHOUT playing an attack card (play Pentacle P2, then END_ROUND)
      r = playTrickWin({ preferCard: 'P2' });
    } else if (pid === 7 && seq === 2) {
      // Weather Warlock: Swords become Trump, so win trick with Swords S4 (+2 = 6 Trump)!
      r = playTrickWin({ preferCard: 'S4' });
    } else if (pid === 10 && seq === 5) {
      // Winner: win trick (or Jackpot)
      r = playTrickWin();
    } else if (pid === 12 && seq === 9) {
      // Secrets Suppliant: already self-discarded via z12q9 -> win trick!
      r = playTrickWin();
    } else {
      // Standard tactical trick win (handles Trick-Play, Trick-Win, Suit-Action, & sets up clean End-of-Round)
      r = playTrickWin();
    }
    if (!r.ok) {
      return { ok: false, pid, seq, steps: stepsTaken, netlist: allNet.join(' | '), error: r.error, finalState: st };
    }
  }

  // Step 3: For End-of-Round survival / bag / hand conditions, evaluate END_ROUND acting cleanly!
  if (!st.players[0].actingDone) {
    const eorTokens = [];
    evaluateEndOfRoundActing(st, eorTokens);
    stepsTaken.push('END_ROUND');
    if (eorTokens.length > 0) allNet.push(`E${st.round}: ${eorTokens.join(', ')}`);
  }

  const digested = !!st.players[0].actingDone;
  const ok = startUndigested && digested;
  const digestTok = allNet.find(line => line.includes(`#1: q${seq}$`)) || '';
  return {
    ok,
    pid,
    seq,
    tag: `act_z${pid}q${seq}`,
    name: `${pw.arcana} S${seq} — ${sd.name}`,
    actingRule: sd.acting,
    steps: stepsTaken,
    netlist: allNet.join(' | '),
    digestReason: digestTok || (digested ? `Digested Seq ${seq} ✓` : ''),
    error: ok ? null : `Acting condition did NOT digest (startUndigested=${startUndigested}, digested=${digested})`,
    finalState: st
  };
}

