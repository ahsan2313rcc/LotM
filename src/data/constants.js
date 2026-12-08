const SUITS = ['swords', 'wands', 'pentacles', 'cups'];
const SUIT_META = {
  swords: { name: 'Swords', short: 'SWD', color: 'text-rose-400', bg: 'bg-rose-950/60', border: 'border-rose-500/50', desc: 'Destroy 1 Bag card' },
  wands: { name: 'Wands', short: 'WND', color: 'text-violet-400', bg: 'bg-violet-950/60', border: 'border-violet-500/50', desc: 'Force 1 Hand discard' },
  pentacles: { name: 'Pentacles', short: 'PNT', color: 'text-emerald-400', bg: 'bg-emerald-950/60', border: 'border-emerald-500/50', desc: 'Draw 1 from Deck' },
  cups: { name: 'Cups', short: 'CUP', color: 'text-sky-400', bg: 'bg-sky-950/60', border: 'border-sky-500/50', desc: 'Take top of Grave' },
  major: { name: 'Major Arcana', short: 'MAJ', color: 'text-amber-400', bg: 'bg-amber-950/60', border: 'border-amber-500/50', desc: 'Major Arcana Trump / Chaos' }
};
const getCardSuit = (c) => (!c ? null : (c.type === 'major' ? 'major' : c.suit));

const RANK_LABELS = {
  1: 'A', 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10',
  11: 'Page', 12: 'Knight', 13: 'Queen', 14: 'King'
};

const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI'];

const SUIT_TAGS = ['suit_swords', 'suit_wands', 'suit_pentacles', 'suit_cups'];
const FACE_TAGS = ['face_page', 'face_knight', 'face_queen', 'face_king'];

const COPY_ABILITY_TAGS = new Set([
  'z6q5_dream_stealer', 'z9q6_polymath'
]);

const TARGETED_CHAOS_TAGS = new Set([
  'ch_1_magician', 'ch_3_empress', 'ch_6_lovers', 'ch_17_star'
]);

const TARGETED_ABILITY_TAGS = new Set([
  'z0q5_marionettist', 'z1q6_scribe', 'z2q7_warlock', 'z2q2_sage', 'z3q7_witch', 'z3q6_pleasure', 'z4q7_briber', 'z4q3_frenzied_mage', 'z4q2_duke_of_entropy', 'z4q1_prince_of_abolition', 'z5q5_ocean_songster', 'z6q9_marauder', 'z6q7_cryptologist', 'z6q6_prometheus', 'z6q5_dream_stealer', 'z6q3_mentor_of_deceit', 'z6q2_trojan_horse_of_destiny', 'z6q1_worm_of_time', 'z7q9_hunter', 'z7q8_provoker', 'z7q6_conspirator', 'z7q5_reaper', 'z7q1_conqueror', 'z8q4_demon_hunter', 'z8q1_hand_of_god', 'z9q8_student_of_ratiocination', 'z9q7_detective', 'z9q6_polymath', 'z9q3_cognizer', 'z9q2_wisdom_angel', 'z10q6_calamity_priest', 'z10q4_misfortune_mage', 'z11q8_telepathist', 'z11q7_psychiatrist', 'z11q6_hypnotist', 'z11q5_dreamwalker', 'z11q3_dream_weaver', 'z11q2_discerner', 'z13q3_ferryman', 'z14q5_wraith', 'z14q4_puppet', 'z14q3_disciple_of_silence', 'z15q9_criminal', 'z15q7_serial_killer', 'z15q6_devil', 'z15q5_desire_apostle', 'z15q3_blatherer', 'z15q1_filthy_monarch', 'z17q8_midnight_poet', 'z17q7_nightmare', 'z17q6_soul_assurer', 'z17q3_horror_bishop', 'z18q7_vampire', 'z18q1_beauty_goddess', 'z19q9_bard', 'z19q6_notary', 'z19q4_unshadowed', 'z20q8_sheriff', 'z20q7_interrogator', 'z20q4_imperative_mage'
]);

// All 22 Major Arcana Pathways, Chaos Events & 198 Sequence Abilities + Tactical Acting Conditions (v2.3)
const PATHWAYS = [
  {
    id: 0, arcana: 'The Fool', lotm: 'Seer', lever: 'Deck Top & Suit-Guess',
    playstyle: 'Divination, figurines, disguise, marionettes & miracle projections.',
    chaosTag: 'ch_0_fool', chaosTiming: 'Trick', chaosDesc: 'Swap the center Trump Card with 1 Hand card.',
    seqs: {
      9: { name: 'Seer', ability: 'Peek & reorder the top 2 Deck cards, then draw 1.', acting: 'Win trick, win Gamble, or draft/play Trump.', tag: 'z0q9_seer' },
      8: { name: 'Clown', ability: 'Paper Figurine: Swap 1 Hand ↔ 1 Bag card; the new Bag card is protected this round.', acting: 'Block an attack; or use ability + lose 0 Bag cards.', tag: 'z0q8_clown' },
      7: { name: 'Magician', ability: 'Illusion: Next trick card gets +3 value (max 9) and counts as Trump.', acting: 'Win trick with a boosted card or without playing a 10.', tag: 'z0q7_magician' },
      6: { name: 'Faceless', ability: 'Disguise: Declare a Suit for your next trick card (applies to Lead, Trump & Suit Action).', acting: 'Use ability + play the disguised card or win trick.', tag: 'z0q6_faceless' },
      5: { name: 'Marionettist', ability: 'Marionette: Target discards 1 random Hand card and gets -2 trick value.', acting: 'Force a Hand loss + win trick (or end with more Hand than a rival).', tag: 'z0q5_marionettist' },
      4: { name: 'Bizarro Sorcerer', ability: 'Move top Grave card into your Bag (acts as a Page Trap).', acting: 'Trigger a Page Trap; or pull from Grave / use ability + (win trick or end with 2+ Bag).', tag: 'z0q4_bizarro_sorcerer' },
      3: { name: 'Scholar of Yore', ability: 'Historical Projection: Take any 1 Minor Arcana from Grave and gain +2 trick value.', acting: 'Pull from Grave + play/tuck it or win trick.', tag: 'z0q3_scholar_of_yore' },
      2: { name: 'Miracle Invoker', ability: 'Miracle: Reveal top 5 Deck cards; cast 1 Major Chaos Event among them (else take 1 card; rest to Grave).', acting: 'Cast a Chaos Event; or use ability + win trick.', tag: 'z0q2_miracle_invoker' },
      1: { name: 'Attendant of Mysteries', ability: 'Grafting: Draw 2; enemy Swords/Wands targeting you become +1 draw instead.', acting: 'Graft an enemy attack; or use ability + win trick.', tag: 'z0q1_attendant_of_mysteries' }
    }
  },
  {
    id: 1, arcana: 'The Magician', lotm: 'Door (Apprentice)', lever: 'Drafting & Trump Zone',
    playstyle: 'Swaps with Trump/Draft, spatial blinks, and permanent Bag exile.',
    chaosTag: 'ch_1_magician', chaosTiming: 'Anytime', chaosDesc: 'Swap 1 of your Bag cards blindly with 1 from target opponent\'s Bag.',
    seqs: {
      9: { name: 'Apprentice', ability: 'Door Opening: Swap 1 Hand card with the Trump Card (or top Draft card).', acting: 'Use ability + play/tuck the gained card, play Trump, or win trick.', tag: 'z1q9_apprentice' },
      8: { name: 'Trickmaster', ability: 'Replace your next Suit Action with: Draw 2, then discard 1.', acting: 'Trigger replacement + win trick (or end with 4+ Hand).', tag: 'z1q8_trickmaster' },
      7: { name: 'Astrologer', ability: 'Peek top Deck card (keep on top or send to bottom), then draw 1.', acting: 'Win a Gamble; or use ability + (draft Trump or win trick).', tag: 'z1q7_astrologer' },
      6: { name: 'Scribe', ability: 'Record: Trigger the top Grave Minor card\'s Suit Action immediately (else draw 1).', acting: 'Resolve 2+ Suit Actions this round.', tag: 'z1q6_scribe' },
      5: { name: 'Traveler', ability: 'Blink: Gain Hand & Bag immunity this round.', acting: 'Use ability + end round with 0 Hand and 0 Bag losses.', tag: 'z1q5_traveler' },
      4: { name: 'Secrets Sorcerer', ability: 'Exile: Permanently shield 1 Bag card from Swords & Chaos.', acting: 'Use ability + end round with 2+ Bag cards & 0 Bag losses.', tag: 'z1q4_secrets_sorcerer' },
      3: { name: 'Wanderer', ability: 'Swap the center Trump Card with the top Minor Arcana in Grave and draw 1.', acting: 'Change Trump (or use ability) + play Trump or win trick.', tag: 'z1q3_wanderer' },
      2: { name: 'Planeswalker', ability: 'Replicate: Take the highest numbered card (1–10) from Grave into Hand.', acting: 'Pull from Grave & play/tuck it; or use ability + (play/tuck gained card or win trick).', tag: 'z1q2_planeswalker' },
      1: { name: 'Key of Stars', ability: 'Spatial Lock: Disable all Knights, Queens & 10-overrides this round and draw 2.', acting: 'Use ability + win trick.', tag: 'z1q1_key_of_stars' }
    }
  },
  {
    id: 2, arcana: 'The High Priestess', lotm: 'Hermit (Mystery Pryer)', lever: 'Major Arcana & Spells',
    playstyle: 'Pulls Major Arcana, casts top-deck scrolls, and pierces face blocks.',
    chaosTag: 'ch_2_high_priestess', chaosTiming: 'Anytime', chaosDesc: 'Peek and reorder the top 3 cards of the Deck.',
    seqs: {
      9: { name: 'Mystery Pryer', ability: 'Peek top Deck card, optionally swap it with bottom Grave card, and draw 1.', acting: 'Pull from Grave; or use ability + (draft Trump or win trick).', tag: 'z2q9_mystery_pryer' },
      8: { name: 'Melee Scholar', ability: 'Your attacks ignore Knights & Queens this round; +1 trick value (max 9).', acting: 'Land a Bag or Hand hit; or use ability + win trick.', tag: 'z2q8_melee_scholar' },
      7: { name: 'Warlock', ability: 'Trigger Pentacle (draw 1) + Sword (hit rival Bag).', acting: 'Resolve 2+ Suit Actions this round.', tag: 'z2q7_warlock' },
      6: { name: 'Scrolls Professor', ability: 'Scroll Cast: Reveal top Deck card and trigger its Suit Action or Chaos Event (goes to Grave).', acting: 'Resolve 2+ Suit Actions, cast a Chaos Event, or use ability + win trick.', tag: 'z2q6_scrolls_professor' },
      5: { name: 'Constellations Master', ability: 'Take the first Major Arcana in top 4 of Deck into Hand (else draw 1).', acting: 'Play a Chaos Event; or use ability + end with 4+ Hand.', tag: 'z2q5_constellations_master' },
      4: { name: 'Mysticologist', ability: 'Fairy Tale: Draw 1; your next Major Arcana skips Grave Recycle (0X).', acting: 'Play a Chaos Event; or use ability + win trick.', tag: 'z2q4_mysticologist' },
      3: { name: 'Clairvoyant', ability: 'Reveal 1 random card in every opponent\'s Hand, +2 trick value, and draw 1.', acting: 'Use ability + win trick.', tag: 'z2q3_clairvoyant' },
      2: { name: 'Sage', ability: 'Information Flood: Swap 1 of your Hand cards with 1 random card from target\'s Hand.', acting: 'Use ability + play/tuck the gained card or win trick.', tag: 'z2q2_sage' },
      1: { name: 'Knowledge Emperor', ability: 'Spell Synthesis: Take any Major Arcana from Grave into Hand (else draw 2).', acting: 'Play a Chaos Event; or use ability + win trick.', tag: 'z2q1_knowledge_emperor' }
    }
  },
  {
    id: 3, arcana: 'The Empress', lotm: 'Demoness (Assassin)', lever: 'Page Traps & Bag Sabotage',
    playstyle: 'Bag ambushes, Page traps, plagues, and attack redirection.',
    chaosTag: 'ch_3_empress', chaosTiming: 'Anytime', chaosDesc: 'Reveal 1 card in target\'s Bag; destroy it if Page, else target discards 1.',
    seqs: {
      9: { name: 'Assassin', ability: 'Ambush: +2 trick value (max 9); your Swords also draw 1 on hit.', acting: 'Destroy a rival Bag card; or use ability + win trick.', tag: 'z3q9_assassin' },
      8: { name: 'Instigator', ability: 'Redirect: Bounce the next Sword/Wand targeting you to another opponent (+1 draw if triggered).', acting: 'Redirect an attack, force a Hand discard, or use ability + win trick.', tag: 'z3q8_instigator' },
      7: { name: 'Witch', ability: 'Black Flame: Destroy 1 card in target\'s Bag; if it hits, draw 1.', acting: 'Destroy a rival Bag card + win trick (or end with 3+ Hand).', tag: 'z3q7_witch' },
      6: { name: 'Pleasure', ability: 'Charm: Target opponent chooses 1 Hand card and gives it to you.', acting: 'Use ability + play/tuck the received card or win trick.', tag: 'z3q6_pleasure' },
      5: { name: 'Affliction', ability: 'Plague: Opponents with 3+ Hand discard 1; you may take 1 discarded card.', acting: 'Force a Hand discard + (win trick, play Wand, or end with 3+ Hand).', tag: 'z3q5_affliction' },
      4: { name: 'Despair', ability: 'Mirror Substitute: All of your Bag cards act as Page Traps this round.', acting: 'Trigger a Page Trap; or use ability + end with 2+ Bag cards.', tag: 'z3q4_despair' },
      3: { name: 'Unaging', ability: 'Mirror World: Move top Grave card into your Bag (replaces 1 if Bag full).', acting: 'Pull from Grave or use ability + (win trick or end with 2+ Bag).', tag: 'z3q3_unaging' },
      2: { name: 'Catastrophe', ability: 'Disaster: Every opponent loses 1 Bag card (or discards 2 if Bag empty).', acting: 'Inflict 2+ rival losses this round; or use ability + win trick.', tag: 'z3q2_catastrophe' },
      1: { name: 'Apocalypse', ability: 'End of Days: Every opponent loses 1 Bag card, discards 1, and gets -1 trick value.', acting: 'Destroy a rival Bag card; or use ability + win trick.', tag: 'z3q1_apocalypse' }
    }
  },
  {
    id: 4, arcana: 'The Emperor', lotm: 'Black Emperor (Lawyer)', lever: 'Number Inversion & Loopholes',
    playstyle: 'Inverts trick rankings, swaps/halves values, and bends Ascension Math.',
    chaosTag: 'ch_4_emperor', chaosTiming: 'Trick', chaosDesc: 'Invert trick rankings this trick (lowest Number wins).',
    seqs: {
      9: { name: 'Lawyer', ability: 'Loophole: ±1 Ascension Math leeway; if used, keep 1 spent ingredient in Bag.', acting: 'Play a 1–6 + (tuck, win trick, or use ability), use ability + win trick, or ascend with leeway.', tag: 'z4q9_lawyer' },
      8: { name: 'Barbarian', ability: 'Brute Force: +2 trick value (max 9) when playing a 1–6 card.', acting: 'Play a 1–6 + (resolve Suit Action or win trick); or use ability + win trick.', tag: 'z4q8_barbarian' },
      7: { name: 'Briber', ability: 'Bribe: Give target 1 Hand card; they cannot target you this round and you draw 2.', acting: 'Use ability + end round with 0 Hand and 0 Bag losses.', tag: 'z4q7_briber' },
      6: { name: 'Baron of Corruption', ability: 'Distort: Invert trick rankings (low wins); after trick, tuck 1 played card into Bag.', acting: 'Use ability + win trick.', tag: 'z4q6_baron_of_corruption' },
      5: { name: 'Mentor of Disorder', ability: 'Disorder: Each opponent passes 1 random Hand card to the next opponent.', acting: 'Use ability + play Trump, play Lead Suit, or win trick.', tag: 'z4q5_mentor_of_disorder' },
      4: { name: 'Earl of the Fallen', ability: 'Magnify: Double your next Suit Action this round.', acting: 'Resolve a doubled Suit Action.', tag: 'z4q4_earl_of_the_fallen' },
      3: { name: 'Frenzied Mage', ability: 'Distort Values: Swap your played trick card\'s numeric value with target\'s this trick.', acting: 'Use ability + win trick.', tag: 'z4q3_frenzied_mage' },
      2: { name: 'Duke of Entropy', ability: 'Decay: Halve target\'s trick card value (round down) and draw 1 (+1 more if you win).', acting: 'Use ability + win trick.', tag: 'z4q2_duke_of_entropy' },
      1: { name: 'Prince of Abolition', ability: 'Abolish: Choose — abolish Trump & 10s this trick, OR wipe target\'s Ability & round buffs.', acting: 'Use ability + win trick.', tag: 'z4q1_prince_of_abolition' }
    }
  },
  {
    id: 5, arcana: 'The Hierophant', lotm: 'Tyrant (Sailor)', lever: 'Leading & Storm AoE',
    playstyle: 'Seizes Lead, forces rival plays, shatters Trump, and drains Hands.',
    chaosTag: 'ch_5_hierophant', chaosTiming: 'Anytime', chaosDesc: 'Opponents holding no Trump-suited card discard 1 (ignores Queens).',
    seqs: {
      9: { name: 'Sailor', ability: 'Sea Legs: +1 trick value (max 9); draw 1 if you lead the trick.', acting: 'Use ability + lead or win trick.', tag: 'z5q9_sailor' },
      8: { name: 'Folk of Rage', ability: 'Fury: +2 trick value (+3 if leading, max 9); draw 1 if you win trick.', acting: 'Use ability + win trick.', tag: 'z5q8_folk_of_rage' },
      7: { name: 'Seafarer', ability: 'Storm Surge: Before trick starts, become Leader; your lead card counts as Trump.', acting: 'Lead with Trump; or use ability + win trick.', tag: 'z5q7_seafarer' },
      6: { name: 'Wind-Blessed', ability: 'Gale: +2 trick value (max 9) and your card counts as Leading Suit.', acting: 'Use ability + win trick.', tag: 'z5q6_wind_blessed' },
      5: { name: 'Ocean Songster', ability: 'Siren\'s Lead: Reveal 2 cards in target\'s Hand; force them to play 1 and discard the other.', acting: 'Use ability + win trick.', tag: 'z5q5_ocean_songster' },
      4: { name: 'Cataclysmic Interrer', ability: 'Tsunami: Destroy 1 Bag card from every opponent; draw 1 per hit.', acting: 'Destroy a rival Bag card + (win trick or end with 3+ Hand); or use ability + win trick.', tag: 'z5q4_cataclysmic_interrer' },
      3: { name: 'Sea King', ability: 'Lightning Sovereign: Destroy Trump Card (Lead Suit wins); if you win trick, destroy 1 rival Bag card.', acting: 'Use ability + win trick.', tag: 'z5q3_sea_king' },
      2: { name: 'Thunder God', ability: 'Thunderclap: Opponents\' non-Trump cards get -3 trick value (min 1).', acting: 'Use ability + win trick.', tag: 'z5q2_thunder_god' },
      1: { name: 'Tyrant', ability: 'Wrath of the Sea: Every opponent discards 2 Hand cards (1 if holding ≤2).', acting: 'Force 2+ Hand discards; or use ability + win trick.', tag: 'z5q1_tyrant' }
    }
  },
  {
    id: 6, arcana: 'The Lovers', lotm: 'Error (Marauder)', lever: 'Theft, Swaps & Hijacking',
    playstyle: 'Steals cards, hijacks Suit Actions & Abilities, and plants Trojan Bag cards.',
    chaosTag: 'ch_6_lovers', chaosTiming: 'Anytime', chaosDesc: 'Swap 1 random Hand card with target opponent.',
    seqs: {
      9: { name: 'Marauder', ability: 'Pickpocket: Steal 1 random card from target\'s Hand and give 1 Hand card back.', acting: 'Use ability + play/tuck the stolen card or win trick.', tag: 'z6q9_marauder' },
      8: { name: 'Swindler', ability: 'Con: Swap 1 of your Bag cards with the top Deck card (old Bag card goes to bottom).', acting: 'Use ability + (win trick or end round with 0 Bag losses).', tag: 'z6q8_swindler' },
      7: { name: 'Cryptologist', ability: 'Decrypt: Steal 1 card from target\'s Bag (ignores Page) into Hand, then give them 1 Hand card.', acting: 'Use ability + play/tuck the stolen card or win trick.', tag: 'z6q7_cryptologist' },
      6: { name: 'Prometheus', ability: 'Theft of Fire: Hijack target\'s next Suit Action for yourself (or copy their last played Suit).', acting: 'Hijack a Suit Action; or resolve 2+ Suit Actions this round.', tag: 'z6q6_prometheus' },
      5: { name: 'Dream Stealer', ability: 'Steal Thought: Copy target\'s Sequence Ability and lock theirs this round.', acting: 'Use ability + win trick (or end with 4+ Hand).', tag: 'z6q5_dream_stealer' },
      4: { name: 'Parasite', ability: 'Parasitize: Draw 1 now, plus 1 more if you win the trick.', acting: 'Use ability + win trick (or end with 4+ Hand).', tag: 'z6q4_parasite' },
      3: { name: 'Mentor of Deceit', ability: 'Swap Fate: Trade your lowest Hand card for target\'s highest Hand card.', acting: 'Use ability + play/tuck the stolen card or win trick.', tag: 'z6q3_mentor_of_deceit' },
      2: { name: 'Trojan Horse of Destiny', ability: 'Trojan Horse: Plant 1 Hand card into target\'s Bag and take 1 random card from their Bag.', acting: 'Use ability + play/tuck the taken card or win trick.', tag: 'z6q2_trojan_horse_of_destiny' },
      1: { name: 'Worm of Time', ability: 'Steal Time: Force target to discard 1 Hand card OR skip their next turn.', acting: 'Force a rival skip; or use ability + win trick.', tag: 'z6q1_worm_of_time' }
    }
  },
  {
    id: 7, arcana: 'The Chariot', lotm: 'Red Priest (Hunter)', lever: 'War Chains & Aggression',
    playstyle: 'Multi-target attacks, War penalties, and trick-winning Knights/Kings.',
    chaosTag: 'ch_7_chariot', chaosTiming: 'Trick', chaosDesc: 'Leading Suit cannot be trumped this trick (ignores Trump & 10s).',
    seqs: {
      9: { name: 'Hunter', ability: 'Track: Reveal target\'s Bag and gain +1 trick value.', acting: 'Destroy a rival Bag card; or use ability + win trick.', tag: 'z7q9_hunter' },
      8: { name: 'Provoker', ability: 'Taunt: Target discards 1; shield yourself from the next attack.', acting: 'Block an attack; or force a Hand discard + win trick.', tag: 'z7q8_provoker' },
      7: { name: 'Pyromaniac', ability: 'Fireball: Discard 1 Hand card so up to 2 opponents each discard 1.', acting: 'Force a Hand discard + (win trick or end with 3+ Hand).', tag: 'z7q7_pyromaniac' },
      6: { name: 'Conspirator', ability: 'Conspiracy: Destroy 1 Bag card from target and force another opponent to discard 1.', acting: 'Inflict 2+ rival hits this round; or use ability + win trick.', tag: 'z7q6_conspirator' },
      5: { name: 'Reaper', ability: 'Fatal Strike: Steal 1 random Hand card AND destroy 1 Bag card from target.', acting: 'Destroy a rival Bag card; or use ability + (play Sword or win trick).', tag: 'z7q5_reaper' },
      4: { name: 'Iron-Blooded Knight', ability: 'Chain of Command: Your Knights & Kings can win tricks (value 11, beats 10s).', acting: 'Play a Face Card; or use ability + win trick.', tag: 'z7q4_iron_blooded_knight' },
      3: { name: 'War Bishop', ability: 'Declare War: Every player who loses this trick discards 1 Hand card.', acting: 'Use ability + win trick.', tag: 'z7q3_war_bishop' },
      2: { name: 'Weather Warlock', ability: 'Storm of Blades: Trump Suit becomes Swords this trick and +2 trick value.', acting: 'Use ability + win trick.', tag: 'z7q2_weather_warlock' },
      1: { name: 'Conqueror', ability: 'Subjugation: Lock rival Knights, Queens, 10s & Abilities this round; target discards 1.', acting: 'Destroy a Bag card, force a skip, or use ability + win trick.', tag: 'z7q1_conqueror' }
    }
  },
  {
    id: 8, arcana: 'Strength', lotm: 'Twilight Giant (Warrior)', lever: 'Knights, Queens & Armor',
    playstyle: 'Shields, counter-punches, Bag armor, and Face Card recursion.',
    chaosTag: 'ch_8_strength', chaosTiming: 'Trick', chaosDesc: 'All Bags are immune to Swords and Hands immune to Wands this round.',
    seqs: {
      9: { name: 'Warrior', ability: 'Combat Mastery: Draw 1 if you win trick; if you lose, take the winning card into Hand.', acting: 'Win trick, block an attack, or use ability + play Sword/Knight.', tag: 'z8q9_warrior' },
      8: { name: 'Pugilist', ability: 'Counter-Punch: Shield Hand & Bag once; if hit, attacker discards 1.', acting: 'Block an attack, win trick with a 5–10, or use ability + win trick.', tag: 'z8q8_pugilist' },
      7: { name: 'Weapon Master', ability: 'Fortify: Your Bag is immune to Swords this round and draw 1.', acting: 'Destroy a rival Bag card; or use ability + lose 0 Bag cards.', tag: 'z8q7_weapon_master' },
      6: { name: 'Dawn Paladin', ability: 'Armor of Light: Incoming Swords enter your Bag instead (or Hand if Bag full).', acting: 'Absorb a Sword; or use ability + lose 0 Bag cards.', tag: 'z8q6_dawn_paladin' },
      5: { name: 'Guardian', ability: 'Shield Wall: Gain Hand & Bag immunity this round.', acting: 'Block an attack; or use ability + end with 1+ Bag & 0 Hand/Bag losses.', tag: 'z8q5_guardian' },
      4: { name: 'Demon Hunter', ability: 'Weakness Strike: Name a Suit & reveal target\'s Bag—destroy all cards of that Suit.', acting: 'Destroy a rival Bag card; or use ability + win trick.', tag: 'z8q4_demon_hunter' },
      3: { name: 'Silver Knight', ability: 'Mercury Liquefaction: Take 1 Face Card from Grave (2 if holding a Knight; else draw 1).', acting: 'Play a Face Card; or use ability + win trick.', tag: 'z8q3_silver_knight' },
      2: { name: 'Glory', ability: 'Twilight Aura: All opponents get -2 trick value (min 1) this trick.', acting: 'Use ability + win trick.', tag: 'z8q2_glory' },
      1: { name: 'Hand of God', ability: 'Sever: Destroy 1 target Bag card (ignores Traps), clear Laws, and +2 trick value.', acting: 'Use ability + win trick.', tag: 'z8q1_hand_of_god' }
    }
  },
  {
    id: 9, arcana: 'The Hermit', lotm: 'White Tower (Reader)', lever: 'Hand Deduction & Prediction',
    playstyle: 'Hand reveals, suit deduction, ability imitation, and trick prediction.',
    chaosTag: 'ch_9_hermit', chaosTiming: 'Anytime', chaosDesc: 'Take the top card of the Grave into your Hand (before recycling 9).',
    seqs: {
      9: { name: 'Reader', ability: 'Speed Read: Peek top Deck card; keep on top or send to bottom.', acting: 'Win a Gamble; or use ability + (draft Trump or win trick).', tag: 'z9q9_reader' },
      8: { name: 'Student of Ratiocination', ability: 'Deduce: Reveal 1 random card from target\'s Hand & top of Deck; take 1, target gets the other.', acting: 'Use ability + play/tuck the gained card or win trick.', tag: 'z9q8_student_of_ratiocination' },
      7: { name: 'Detective', ability: 'Deduction: Name a Suit & reveal 2 random cards in target\'s Hand; draw 1 if matched.', acting: 'Use ability + guess right or win trick.', tag: 'z9q7_detective' },
      6: { name: 'Polymath', ability: 'Imitate: Copy and trigger target opponent\'s Sequence Ability.', acting: 'Use ability + win trick (or end with 4+ Hand).', tag: 'z9q6_polymath' },
      5: { name: 'Mysticism Magister', ability: 'Spell Analysis: Draw 2 cards, then put 1 Hand card on bottom of Deck.', acting: 'Use ability + play a Pentacle/Cup or win trick.', tag: 'z9q5_mysticism_magister' },
      4: { name: 'Prophet', ability: 'Foresight: Peek top 2 Deck cards and gain +2 trick value.', acting: 'Use ability + win trick.', tag: 'z9q4_prophet' },
      3: { name: 'Cognizer', ability: 'Knowledge Lock: Reveal target\'s Hand and copy 1 revealed Suit for your trick card.', acting: 'Use ability + play the copied Suit or win trick.', tag: 'z9q3_cognizer' },
      2: { name: 'Wisdom Angel', ability: 'Omniscient Insight: Reveal target\'s Hand & name a Suit; if they play it, you win the trick.', acting: 'Use ability + win trick.', tag: 'z9q2_wisdom_angel' },
      1: { name: 'Omniscient Eye', ability: 'Scry top 3 Deck cards: take 1 to Hand, tuck 1 to Bag, discard 1 to Grave.', acting: 'Use ability + win trick.', tag: 'z9q1_omniscient_eye' }
    }
  },
  {
    id: 10, arcana: 'Wheel of Fortune', lotm: 'Monster', lever: 'Probability, Pairs & Luck',
    playstyle: 'Trump manipulation, Pairs/Runs, double-suit Gamble, and trick reboots.',
    chaosTag: 'ch_10_wheel_of_fortune', chaosTiming: 'Anytime', chaosDesc: 'Each player passes 1 Hand card left, then draws 1 card.',
    seqs: {
      9: { name: 'Monster', ability: 'Sixth Sense: Peek top 2 Deck cards; pick 1 to replace the Trump Card.', acting: 'Play Trump after Trump shifts; or use ability + (play Trump or win trick).', tag: 'z10q9_monster' },
      8: { name: 'Robot', ability: 'Precision: Draw 2 if you hold a Number Pair or consecutive Run in Hand (else draw 1).', acting: 'Use ability + win trick (or end holding a Pair/Run).', tag: 'z10q8_robot' },
      7: { name: 'Lucky One', ability: 'Lucky Draw: Draw 1; your Suit-Guess Gamble lets you pick 2 Suits this round.', acting: 'Win a Gamble; or use ability + win trick.', tag: 'z10q7_lucky_one' },
      6: { name: 'Calamity Priest', ability: 'Bad Luck: Mill top Deck card to Grave and target discards 1 Hand card.', acting: 'Force a Hand discard + (win trick or end with 3+ Hand).', tag: 'z10q6_calamity_priest' },
      5: { name: 'Winner', ability: 'Jackpot: If your trick card matches Trump Suit or Rank, gain +4 value (max 10).', acting: 'Use ability + trigger Jackpot or win trick.', tag: 'z10q5_winner' },
      4: { name: 'Misfortune Mage', ability: 'Jinx: Target discards their highest non-10 card; you draw 1.', acting: 'Force a Hand discard + (play/tuck gained card or win trick).', tag: 'z10q4_misfortune_mage' },
      3: { name: 'Chaoswalker', ability: 'Twist of Fate: Replace Trump with top Deck card; draw 1 per Hand card matching new Trump Suit.', acting: 'Play Trump after Trump shifts; or use ability + (play Trump or win trick).', tag: 'z10q3_chaoswalker' },
      2: { name: 'Soothsayer', ability: 'Prophecy of Luck: Flip top 2 Deck cards; keep all even Numbers (min 1), rest to Grave.', acting: 'Use ability + play/tuck a kept card or win trick.', tag: 'z10q2_soothsayer' },
      1: { name: 'Snake of Mercury', ability: 'Reboot: Return all played trick cards to owners\' Hands and draw 1.', acting: 'Use ability + win trick.', tag: 'z10q1_snake_of_mercury' }
    }
  },
  {
    id: 11, arcana: 'Justice', lotm: 'Visionary (Spectator)', lever: 'Hand Size & Secret Influence',
    playstyle: 'Uninvolved draws, Hand peeks, Bag swaps, and scripted trick winners.',
    chaosTag: 'ch_11_justice', chaosTiming: 'Anytime', chaosDesc: 'Player with the most Hand cards gives 1 to the player with the fewest.',
    seqs: {
      9: { name: 'Spectator', ability: 'Observe: Draw 1 if you have not played a Sword or Wand this round.', acting: 'Use ability + end round untargeted.', tag: 'z11q9_spectator' },
      8: { name: 'Telepathist', ability: 'Read Mind: Reveal 2 random cards in target\'s Hand; draw 1 if any matches Trump Suit.', acting: 'Use ability + reveal a Trump card or win trick.', tag: 'z11q8_telepathist' },
      7: { name: 'Psychiatrist', ability: 'Frenzy: Target discards 1 Hand card (ignores Queens).', acting: 'Force a Hand discard + (win trick or end untargeted).', tag: 'z11q7_psychiatrist' },
      6: { name: 'Hypnotist', ability: 'Hypnotic Cue: Steal 1 random Hand card from target if they hold 5+ (else draw 1).', acting: 'Use ability + win trick (or end with 4+ Hand).', tag: 'z11q6_hypnotist' },
      5: { name: 'Dreamwalker', ability: 'Dream Swap: Swap 1 of your Bag cards blindly with 1 from target\'s Bag.', acting: 'Use ability + (win trick or end with 2+ Bag); or end with 3+ Bag & 0 Bag losses.', tag: 'z11q5_dreamwalker' },
      4: { name: 'Manipulator', ability: 'Virtual Persona: Reveal 1 random card from every opponent\'s Hand; richest opponent discards 1.', acting: 'Force a Hand discard + (win trick or hold most Hand).', tag: 'z11q4_manipulator' },
      3: { name: 'Dream Weaver', ability: 'False Lead: Target gets -3 trick value (min 1) this trick.', acting: 'Use ability + win trick or make target lose.', tag: 'z11q3_dream_weaver' },
      2: { name: 'Discerner', ability: 'Discern: Reveal target\'s Hand and swap 1 of yours for their Trump-suited card (or random).', acting: 'Use ability + play/tuck the gained card or win trick.', tag: 'z11q2_discerner' },
      1: { name: 'Author', ability: 'Reasonable Development: Predict this trick\'s winner; if right, tuck Trump Card into Bag.', acting: 'Use ability + predict right (or end with 3 Bag cards).', tag: 'z11q1_author' }
    }
  },
  {
    id: 12, arcana: 'The Hanged Man', lotm: 'Secrets Suppliant', lever: 'Self-Sacrifice & Substitution',
    playstyle: 'Self-discards for explosive draws, Grave grazing, and Ascension wildcards.',
    chaosTag: 'ch_12_hanged_man', chaosTiming: 'Anytime', chaosDesc: 'Discard up to 2 Hand cards to tuck that many top Deck cards into Bag.',
    seqs: {
      9: { name: 'Secrets Suppliant', ability: 'Listen: Discard 1 Hand card to draw 2.', acting: 'Self-discard + (tuck a card or win trick).', tag: 'z12q9_secrets_suppliant' },
      8: { name: 'Listener', ability: 'Whispers: Discard 1 to take any card from top 4 of Grave (+1 draw if ≤3 Hand).', acting: 'Pull from Grave + (play/tuck it or win trick).', tag: 'z12q8_listener' },
      7: { name: 'Shadow Ascetic', ability: 'Shadow Hide: Discard 1 to gain Hand & Bag immunity this round + draw 1 at round end.', acting: 'Use ability + end round with 0 Hand and 0 Bag losses.', tag: 'z12q7_shadow_ascetic' },
      6: { name: 'Rose Bishop', ability: 'Flesh & Blood: Discard 1 to tuck any numbered card from top 5 of Grave into Bag (else draw 1).', acting: 'Use ability + end round with 2+ Bag cards.', tag: 'z12q6_rose_bishop' },
      5: { name: 'Shepherd', ability: 'Grazing: Take top Grave card (+1 draw if ≤3 Hand) and gain ±2 Ascension Math leeway.', acting: 'Ascend with leeway; or use ability + (play/tuck gained card or win trick).', tag: 'z12q5_shepherd' },
      4: { name: 'Black Knight', ability: 'Dark Substitution: Discard 1 (+1 draw if ≤3 Hand) for +2 value & numbered Bag wildcards for Ascension.', acting: 'Use ability + end round with 2+ Bag cards.', tag: 'z12q4_black_knight' },
      3: { name: 'Trinity Templar', ability: 'Blood Ritual: Discard 1 so every opponent discards 1, then draw 2.', acting: 'Force a Hand discard + (win trick or end with 3+ Hand).', tag: 'z12q3_trinity_templar' },
      2: { name: 'Profane Presbyter', ability: 'Degenerate: Discard 1 to draw 1 and turn your next trick card into a Trump 10.', acting: 'Use ability + win trick.', tag: 'z12q2_profane_presbyter' },
      1: { name: 'Dark Angel', ability: 'Shadow Dominion: Discard 1 to take a Major Arcana from Grave (else draw 2).', acting: 'Play a Chaos Event; or use ability + win trick.', tag: 'z12q1_dark_angel' }
    }
  },
  {
    id: 13, arcana: 'Death', lotm: 'Corpse Collector', lever: 'The Graveyard Zone',
    playstyle: 'Mills & stacks Grave, draws power from top Grave suit, and harvests undead Bags.',
    chaosTag: 'ch_13_death', chaosTiming: 'Anytime', chaosDesc: 'Destroy 1 random Bag card from every player (before recycling 13).',
    seqs: {
      9: { name: 'Corpse Collector', ability: 'Clue Inspection: Mill top 3 Deck cards (pick top of Grave); +2 value matching top Grave Suit.', acting: 'Match top Grave Suit on trick play; or use ability + win trick.', tag: 'z13q9_corpse_collector' },
      8: { name: 'Gravedigger', ability: 'Exhume: Swap 1 Hand card with the top Grave card.', acting: 'Pull from Grave & play/tuck it; or use ability + (play/tuck gained card or win trick).', tag: 'z13q8_gravedigger' },
      7: { name: 'Spirit Medium', ability: 'Spirit Channel: Take any Face Card from Grave into Hand (else top Grave card).', acting: 'Play a Face Card; or use ability + (play/tuck gained card or win trick).', tag: 'z13q7_spirit_medium' },
      6: { name: 'Spirit Guide', ability: 'Soul Harvest: Take top Grave card; draw 1 extra if Grave had 4+ cards.', acting: 'Pull from a 4+ Grave & play/tuck/win; or use ability + win trick.', tag: 'z13q6_spirit_guide' },
      5: { name: 'Gatekeeper', ability: 'Underworld Gate: Take any Trump-suited Minor Arcana from Grave into Hand.', acting: 'Pull from Grave & play/tuck it; or use ability + (play Trump, play/tuck it, or win trick).', tag: 'z13q5_gatekeeper' },
      4: { name: 'Undying', ability: 'Revive: Take top 2 Grave cards into Hand and clear Skip-Turn.', acting: 'Use ability + win trick (or end with 4+ Hand).', tag: 'z13q4_undying' },
      3: { name: 'Ferryman', ability: 'River of Darkness: Swap 1 random card in target\'s Bag with the top Grave card.', acting: 'Use ability + win trick (or end with 2+ Bag cards).', tag: 'z13q3_ferryman' },
      2: { name: 'Death Consul', ability: 'Pale Decree: Gain +1 trick value per 3 cards in Grave (max +3).', acting: 'Use ability + win trick.', tag: 'z13q2_death_consul' },
      1: { name: 'Pale Emperor', ability: 'Enslave the Dead: Move up to 2 numbered cards from Grave directly into your Bag.', acting: 'Use ability + end round with 2+ Bag cards & 0 Bag losses.', tag: 'z13q1_pale_emperor' }
    }
  },
  {
    id: 14, arcana: 'Temperance', lotm: 'Chained (Prisoner)', lever: 'Restraint & Burst Turns',
    playstyle: 'Restraint draws, double attacks, random possession, and 5-slot Bags.',
    chaosTag: 'ch_14_temperance', chaosTiming: 'Trick', chaosDesc: 'Cancel Suit Actions this trick and negate the last card\'s 10/Ace effect.',
    seqs: {
      9: { name: 'Prisoner', ability: 'Restraint: Vow no Sword/Wand attacks this round and draw 1 (2 if ≤3 Hand).', acting: 'Use ability + end round with 0 Sword/Wand attacks.', tag: 'z14q9_prisoner' },
      8: { name: 'Lunatic', ability: 'Frenzy Burst: Your next Sword or Wand this round triggers twice.', acting: 'Resolve a doubled Sword/Wand; or use ability + win trick.', tag: 'z14q8_lunatic' },
      7: { name: 'Werewolf', ability: 'Bloodlust: +2 trick value (+3 if ≤4 Hand, max 9); draw 1 if you win trick.', acting: 'Use ability + win trick.', tag: 'z14q7_werewolf' },
      6: { name: 'Zombie', ability: 'Hardened Skin: Bag immune to Swords valued ≤6 this round and draw 1.', acting: 'Use ability + end round with 0 Bag losses.', tag: 'z14q6_zombie' },
      5: { name: 'Wraith', ability: 'Possession: Reveal target\'s Hand; they play a random trick card (+1 draw if they lose).', acting: 'Use ability + win trick or make target lose.', tag: 'z14q5_wraith' },
      4: { name: 'Puppet', ability: 'Curse Doll: Destroy 1 Bag card AND force 1 Hand discard from target.', acting: 'Land a Bag or Hand hit + (win trick or end with 3+ Hand).', tag: 'z14q4_puppet' },
      3: { name: 'Disciple of Silence', ability: 'Silence: Lock target\'s Suit Action & Ability this round and draw 1.', acting: 'Use ability + win trick.', tag: 'z14q3_disciple_of_silence' },
      2: { name: 'Ancient Bane', ability: 'Curse of Restraint: Opponents with 5+ Hand discard 1; +2 trick value.', acting: 'Use ability + win trick.', tag: 'z14q2_ancient_bane' },
      1: { name: 'Abomination', ability: 'Unchained: Raise Bag limit to 5 and tuck up to 2 Hand cards into Bag.', acting: 'Use ability + win trick (or end with 3+ Bag cards).', tag: 'z14q1_abomination' }
    }
  },
  {
    id: 15, arcana: 'The Devil', lotm: 'Abyss (Criminal)', lever: 'Turn-Skip & Hand Starvation',
    playstyle: 'Hand starvation, lose-lose temptations, and Bag massacres.',
    chaosTag: 'ch_15_devil', chaosTiming: 'Anytime', chaosDesc: 'Every opponent chooses: discard 1 Hand card OR destroy 1 Bag card.',
    seqs: {
      9: { name: 'Criminal', ability: 'Cold-Blooded: Target discards their highest numbered Hand card (1–10).', acting: 'Force a Hand discard + (play an attack or win trick).', tag: 'z15q9_criminal' },
      8: { name: 'Unwinged Angel', ability: 'Danger Sense: Shield your Hand & Bag from the next attack.', acting: 'Block an attack; or use ability + lose 0 Hand/Bag cards.', tag: 'z15q8_unwinged_angel' },
      7: { name: 'Serial Killer', ability: 'Blood Trail: Destroy 1 target Bag card (2 if target has ≤3 Hand).', acting: 'Destroy a rival Bag card + (win trick or rival ends ≤4 Hand).', tag: 'z15q7_serial_killer' },
      6: { name: 'Devil', ability: 'Desire: Steal 1 random card from target\'s Hand (or destroy 1 Bag card if empty).', acting: 'Destroy a rival Bag card; or use ability + (play/tuck stolen card or win trick).', tag: 'z15q6_devil' },
      5: { name: 'Desire Apostle', ability: 'Temptation: Target chooses — discard 1 Hand card OR let you draw 2.', acting: 'Use ability + win trick (or end with 3+ Hand).', tag: 'z15q5_desire_apostle' },
      4: { name: 'Demon', ability: 'Abyssal Filth: Opponents holding >5 cards discard down to 5 (ignores Queens).', acting: 'Force a Hand discard; or use ability + win trick.', tag: 'z15q4_demon' },
      3: { name: 'Blatherer', ability: 'Demonic Ravings: Target discards 1 random Hand card (2 if holding 5+).', acting: 'Force a Hand discard + (win trick or rival ends ≤3 Hand).', tag: 'z15q3_blatherer' },
      2: { name: 'Bloody Archduke', ability: 'Massacre: Discard 1 Hand card to destroy 1 Bag card from every opponent with ≤5 Hand.', acting: 'Destroy a rival Bag card + (win trick or end with 3+ Hand).', tag: 'z15q2_bloody_archduke' },
      1: { name: 'Filthy Monarch', ability: 'Corruption: Target discards 2; if they hit 0 Hand, draw 2 & tuck 1.', acting: 'Force a Hand discard + (force skip, rival ≤2 Hand, or win trick).', tag: 'z15q1_filthy_monarch' }
    }
  },
  {
    id: 16, arcana: 'The Tower', lotm: 'Paragon (Savant)', lever: 'Face Cards & Alchemy Math',
    playstyle: 'Bag subtraction, Face wildcards, deck excavation, and Hand Ascension.',
    chaosTag: 'ch_16_tower', chaosTiming: 'Trick', chaosDesc: 'Replace the center Trump Card with the top card of the Grave.',
    seqs: {
      9: { name: 'Savant', ability: 'Precision Math: You may subtract Bag card values for Ascension Math (e.g. 9−1=8).', acting: 'Use ability + play Pentacle, win trick, or end with 2+ Bag cards.', tag: 'z16q9_savant' },
      8: { name: 'Archaeologist', ability: 'Excavate: Peek bottom 3 Deck cards and take 1 into Hand.', acting: 'Use ability + play/tuck the excavated card or win trick.', tag: 'z16q8_archaeologist' },
      7: { name: 'Appraiser', ability: 'Appraise: Draw 1 card (2 if you hold a Face Card).', acting: 'Play a Face Card; or use ability + end with 4+ Hand.', tag: 'z16q7_appraiser' },
      6: { name: 'Artisan', ability: 'Forge Artifact: Draw 1 and gain +2 trick value if holding a Face Card (else +1).', acting: 'Use ability + win trick (or end untouched holding a Face Card).', tag: 'z16q6_artisan' },
      5: { name: 'Astronomer', ability: 'Star Alignment: Your 10s beat same-suit 10s (like Aces); your Aces are 1–9 Bag wildcards.', acting: 'Play a 10 or Ace; or use ability + win trick.', tag: 'z16q5_astronomer' },
      4: { name: 'Alchemist', ability: 'Philosopher\'s Alloy: 1 Face Card in your Bag acts as a 1–9 wildcard for Ascension Math.', acting: 'Hold a Face Card in Bag; or use ability + win trick.', tag: 'z16q4_alchemist' },
      3: { name: 'Arcane Scholar', ability: 'Sealed Armory: Take any Face Card from Grave into Hand (else draw 1).', acting: 'Play a Face Card; or use ability + win trick.', tag: 'z16q3_arcane_scholar' },
      2: { name: 'Knowledge Moor', ability: 'Master Blueprint: Your Kings can win tricks (value 10) AND steal.', acting: 'Play a King; or use ability + win trick.', tag: 'z16q2_knowledge_moor' },
      1: { name: 'Illuminator', ability: 'Civilization\'s Light: You may spend Hand cards directly for Ascension this turn.', acting: 'Use ability + win trick (or end with 4+ Hand).', tag: 'z16q1_illuminator' }
    }
  },
  {
    id: 17, arcana: 'The Star', lotm: 'Darkness (Sleepless)', lever: 'Turn Order & Concealment',
    playstyle: 'Last-turn bonuses, Suit pacification, Bag concealment, and Ascension locks.',
    chaosTag: 'ch_17_star', chaosTiming: 'Anytime', chaosDesc: 'Reveal target opponent\'s Bag and draw 1 card.',
    seqs: {
      9: { name: 'Sleepless', ability: 'Night Owl: Draw 1 (+1 trick value if playing last).', acting: 'Use ability + play last or win trick.', tag: 'z17q9_sleepless' },
      8: { name: 'Midnight Poet', ability: 'Lullaby: Target discards their highest card, then draws 1.', acting: 'Use ability + win trick (or end with more Hand than a rival).', tag: 'z17q8_midnight_poet' },
      7: { name: 'Nightmare', ability: 'Pull into Dream: Target discards 1 random Hand card.', acting: 'Force a Hand discard + (play last or win trick).', tag: 'z17q7_nightmare' },
      6: { name: 'Soul Assurer', ability: 'Pacify: Cancel target\'s next Suit Action; +1 trick value if playing last.', acting: 'Use ability + pacify a Suit Action or win trick.', tag: 'z17q6_soul_assurer' },
      5: { name: 'Spirit Warlock', ability: 'Concealment: Your Bag is immune to Swords, peeks & swaps this round.', acting: 'Use ability + end round with 0 Bag losses.', tag: 'z17q5_spirit_warlock' },
      4: { name: 'Nightwatcher', ability: 'Horror Aura: +2 trick value (max 9) and you win numeric ties.', acting: 'Use ability + win trick.', tag: 'z17q4_nightwatcher' },
      3: { name: 'Horror Bishop', ability: 'Sleep of Concealment: Lock target from Ascending this round.', acting: 'Use ability + win trick (or end with 0 Bag losses).', tag: 'z17q3_horror_bishop' },
      2: { name: 'Servant of Concealment', ability: 'Erase Presence: Next trick card counts as Trump (+1 draw if playing last).', acting: 'Use ability + win trick.', tag: 'z17q2_servant_of_concealment' },
      1: { name: 'Knight of Misfortune', ability: 'Eternal Night: Every opponent discards 1; draw 2 if you win the trick.', acting: 'Use ability + win trick.', tag: 'z17q1_knight_of_misfortune' }
    }
  },
  {
    id: 18, arcana: 'The Moon', lotm: 'Moon (Apothecary)', lever: 'Bag Swaps & Elixirs',
    playstyle: 'Hand/Bag/Grave alchemy, Cup synergy, Bag peeks, and Face Card summoning.',
    chaosTag: 'ch_18_moon', chaosTiming: 'Anytime', chaosDesc: 'Shuffle all non-shielded Bag cards together and redeal them equally.',
    seqs: {
      9: { name: 'Apothecary', ability: 'Herbalism: Swap 1 Hand ↔ 1 Bag card (+1 draw if ≤3 Hand).', acting: 'Use ability + (play/tuck swapped card, win trick, or end with 1+ Bag & 0 Bag losses).', tag: 'z18q9_apothecary' },
      8: { name: 'Beast Tamer', ability: 'Familiar: Take top Grave card (or draw 1); if Cup or Face Card, draw 1 more.', acting: 'Play a Face Card; or use ability + (play gained card, play Cup, or win trick).', tag: 'z18q8_beast_tamer' },
      7: { name: 'Vampire', ability: 'Sanguine Drain: Reveal 1 rival Bag card; Number = +2 value & draw 1 (Cup = +2 & draw 2).', acting: 'Use ability + win trick (or reveal Number/Cup + end with 3+ Hand).', tag: 'z18q7_vampire' },
      6: { name: 'Potions Professor', ability: 'Brew Elixir: Discard a Cup from Hand to draw 2, then tuck 1 Hand card into Bag.', acting: 'Use ability + trigger Cup draw (or end with 2+ Bag cards).', tag: 'z18q6_potions_professor' },
      5: { name: 'Scarlet Scholar', ability: 'Full Moon: Your Cups count as Trump Suit this trick.', acting: 'Use ability + play a Cup or win trick.', tag: 'z18q5_scarlet_scholar' },
      4: { name: 'Shaman King', ability: 'Moonlight Swap: Swap 1 of your Bag cards with the top Grave card.', acting: 'Pull from Grave or use ability + (win trick or end with 2+ Bag).', tag: 'z18q4_shaman_king' },
      3: { name: 'High Summoner', ability: 'Spirit World Pact: Peek top 4 Deck cards; take all Face Cards and reorder the rest on top.', acting: 'Play a Face Card; or use ability + end with 4+ Hand.', tag: 'z18q3_high_summoner' },
      2: { name: 'Life-Giver', ability: 'Vitality: Draw 1 card (2 if holding ≤3 Hand).', acting: 'Use ability + end round with 4+ Hand.', tag: 'z18q2_life_giver' },
      1: { name: 'Beauty Goddess', ability: 'Crimson Moon: Steal 1 random card from target\'s Bag into Hand (draw 1 if none).', acting: 'Use ability + play/tuck gained card or win trick.', tag: 'z18q1_beauty_goddess' }
    }
  },
  {
    id: 19, arcana: 'The Sun', lotm: 'Sun (Bard)', lever: 'Purification & Contracts',
    playstyle: 'Mutual draws, debuff purification, Hand floors, and Cup/Pentacle boosts.',
    chaosTag: 'ch_19_sun', chaosTiming: 'Anytime', chaosDesc: 'Draw 1 card, then tuck 1 Hand card into your Bag.',
    seqs: {
      9: { name: 'Bard', ability: 'Inspire: You and target opponent each draw 1 card.', acting: 'Use ability + win trick (or end with 4+ Hand).', tag: 'z19q9_bard' },
      8: { name: 'Light Suppliant', ability: 'Flash of Light: Draw 1; if it is a Cup or Pentacle, draw 1 more.', acting: 'Use ability + play a Cup/Pentacle or win trick.', tag: 'z19q8_light_suppliant' },
      7: { name: 'Solar High Priest', ability: 'Purify: Shield yourself from debuffs & locks this round.', acting: 'Use ability + end round with 0 Hand and 0 Bag losses.', tag: 'z19q7_solar_high_priest' },
      6: { name: 'Notary', ability: 'Notarized Pact: Trade 1 Hand card with target; both draw 1.', acting: 'Use ability + play/tuck the traded card or win trick.', tag: 'z19q6_notary' },
      5: { name: 'Priest of Light', ability: 'Sun\'s Protection: Your Hand cannot drop below 3 this round (+1 draw if ≤4 Hand).', acting: 'Use ability + end round with 4+ Hand.', tag: 'z19q5_priest_of_light' },
      4: { name: 'Unshadowed', ability: 'Unshadowed Spear: Destroy 1 target Bag card (ignores Page Traps).', acting: 'Destroy a rival Bag card + (win trick or lose 0 Bag).', tag: 'z19q4_unshadowed' },
      3: { name: 'Justice Mentor', ability: 'Radiant Law: Clear debuffs/locks on you and every active player draws 1.', acting: 'Use ability + win trick (or end with 4+ Hand).', tag: 'z19q3_justice_mentor' },
      2: { name: 'Lightseeker', ability: 'Blazing Sun: Your Cups & Pentacles get +3 trick value (max 9).', acting: 'Use ability + win trick.', tag: 'z19q2_lightseeker' },
      1: { name: 'White Angel', ability: 'Purification Halo: Draw 2 and clear all opponent round buffs.', acting: 'Use ability + win trick holding 4+ Hand.', tag: 'z19q1_white_angel' }
    }
  },
  {
    id: 20, arcana: 'Judgement', lotm: 'Justiciar (Arbiter)', lever: 'Prohibition & Laws',
    playstyle: 'Forbidden suits, Face/Ability locks, Hand balancing, and raw-number tricks.',
    chaosTag: 'ch_20_judgement', chaosTiming: 'Anytime', chaosDesc: 'Every opponent returns 1 random Bag card to their Hand.',
    seqs: {
      9: { name: 'Arbiter', ability: 'Authority: +1 trick value (max 9); draw 1 if you play Trump Suit.', acting: 'Use ability + play Lead Suit, play Trump, or win trick.', tag: 'z20q9_arbiter' },
      8: { name: 'Sheriff', ability: 'Track: Reveal target\'s Hand and draw 1.', acting: 'Use ability + draft Trump, play Trump, or win trick.', tag: 'z20q8_sheriff' },
      7: { name: 'Interrogator', ability: 'Psychic Piercing: Target discards 1 (2 if holding Trump Suit).', acting: 'Force 2 Hand discards; or force 1 + win trick.', tag: 'z20q7_interrogator' },
      6: { name: 'Judge', ability: 'Prohibition: Forbid a Suit (violators give you 1 Hand card), +1 value (+1 draw if ≤4 Hand).', acting: 'Use ability + tax a violator or win trick.', tag: 'z20q6_judge' },
      5: { name: 'Disciplinary Paladin', ability: 'Punishment: Lock rival 10-overrides & Face Cards, +1 value, and draw 1.', acting: 'Use ability + win trick (or end with 0 Hand/Bag losses).', tag: 'z20q5_disciplinary_paladin' },
      4: { name: 'Imperative Mage', ability: 'Deprivation: Lock target\'s Sequence Ability this round and draw 1.', acting: 'Use ability + win trick.', tag: 'z20q4_imperative_mage' },
      3: { name: 'Chaos Hunter', ability: 'Order Restored: Disable 10-overrides this trick and draw 1.', acting: 'Use ability + win trick.', tag: 'z20q3_chaos_hunter' },
      2: { name: 'Balancer', ability: 'Balance of Power: Opponents with more Hand than you discard down to match (max 2).', acting: 'Use ability + end round tied for or holding most Hand.', tag: 'z20q2_balancer' },
      1: { name: 'Hand of Order', ability: 'Supreme Verdict: Abolish Trump Suit & 10s this trick and +2 trick value.', acting: 'Use ability + win trick.', tag: 'z20q1_hand_of_order' }
    }
  },
  {
    id: 21, arcana: 'The World', lotm: 'Mother (Planter)', lever: 'Bag Cultivation & Growth',
    playstyle: 'Bag Ascension leeway, Bag scaling, Hand shields, and Grave-to-Bag growth.',
    chaosTag: 'ch_21_world', chaosTiming: 'Trick', chaosDesc: 'Gain +3 trick value (max 10) this trick.',
    seqs: {
      9: { name: 'Planter', ability: 'Sow: Each Bag card spent gains ±1 Ascension Math leeway this turn.', acting: 'Use ability + end round with 1+ Bag card & 0 Bag losses.', tag: 'z21q9_planter' },
      8: { name: 'Doctor', ability: 'Heal: Take top Grave card into Hand and shield your Hand once.', acting: 'Use ability + play/tuck it (or end with 0 Hand losses).', tag: 'z21q8_doctor' },
      7: { name: 'Harvest Priest', ability: 'Bountiful Harvest: Draw 2 if your Bag has 3+ cards (else draw 1).', acting: 'Use ability + end round with 2+ Bag cards.', tag: 'z21q7_harvest_priest' },
      6: { name: 'Biologist', ability: 'Crossbreed: Raise Bag limit to 4 and gain +1 trick value per Bag card (max +4).', acting: 'Use ability + win trick (or end with 3+ Bag cards).', tag: 'z21q6_biologist' },
      5: { name: 'Druid', ability: 'Life\'s Shield: Gain Hand immunity to Wands & Kings this round.', acting: 'Block an attack; or use ability + (play Pentacle or lose 0 Hand).', tag: 'z21q5_druid' },
      4: { name: 'Classical Alchemist', ability: 'Mutate: Gain ±2 Ascension Math leeway this turn.', acting: 'Use ability + end round with 2+ Bag cards.', tag: 'z21q4_classical_alchemist' },
      3: { name: 'Pallbearer', ability: 'Cycle of Life: Move top Minor Arcana from Grave directly into your Bag.', acting: 'Use ability + end round with 2+ Bag cards & 0 Bag losses.', tag: 'z21q3_pallbearer' },
      2: { name: 'Desolate Matriarch', ability: 'Overgrowth: Tuck 1 extra Hand card into your Bag.', acting: 'Use ability + (win trick or end with 2+ Bag cards).', tag: 'z21q2_desolate_matriarch' },
      1: { name: 'Naturewalker', ability: 'World Tree: Bag is immune this round and gains ±2 Ascension Math leeway.', acting: 'Use ability + (win trick or end with 2+ Bag cards).', tag: 'z21q1_naturewalker' }
    }
  }
];

const ABILITY_META_BY_TAG = {};
const ABILITY_TAGS = [];
const CHAOS_META_BY_TAG = {};
const CHAOS_TAGS = [];
for (const pw of PATHWAYS) {
  CHAOS_TAGS.push(pw.chaosTag);
  CHAOS_META_BY_TAG[pw.chaosTag] = {
    id: pw.id,
    chaosTag: pw.chaosTag,
    arcana: pw.arcana,
    lotm: pw.lotm,
    chaosTiming: pw.chaosTiming,
    chaosDesc: pw.chaosDesc
  };
  for (let sq = 9; sq >= 1; sq--) {
    const s = pw.seqs[sq];
    ABILITY_TAGS.push(s.tag);
    ABILITY_META_BY_TAG[s.tag] = {
      pathwayId: pw.id,
      arcana: pw.arcana,
      seq: sq,
      code: `z${pw.id}q${sq}`,
      ...s
    };
  }
}

export {
  SUITS,
  SUIT_META,
  SUIT_TAGS,
  FACE_TAGS,
  getCardSuit,
  RANK_LABELS,
  ROMAN,
  COPY_ABILITY_TAGS,
  TARGETED_CHAOS_TAGS,
  TARGETED_ABILITY_TAGS,
  ABILITY_TAGS,
  ABILITY_META_BY_TAG,
  CHAOS_TAGS,
  CHAOS_META_BY_TAG,
  PATHWAYS
};
