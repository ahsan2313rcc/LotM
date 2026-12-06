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
  'z0q6_faceless', 'z6q5_dream_stealer', 'z9q6_polymath'
]);

const TARGETED_CHAOS_TAGS = new Set([
  'ch_1_magician', 'ch_3_empress', 'ch_6_lovers', 'ch_17_star'
]);

const TARGETED_ABILITY_TAGS = new Set([
  'z0q6_faceless', 'z0q5_marionettist', 'z1q6_scribe', 'z2q7_warlock', 'z2q2_sage', 'z3q7_witch', 'z3q6_pleasure', 'z4q7_briber', 'z4q3_frenzied_mage', 'z6q9_marauder', 'z6q7_cryptologist', 'z6q6_prometheus', 'z6q5_dream_stealer', 'z6q3_mentor_of_deceit', 'z6q1_worm_of_time', 'z7q9_hunter', 'z7q8_provoker', 'z7q6_conspirator', 'z7q5_reaper', 'z7q1_conqueror', 'z8q4_demon_hunter', 'z8q1_hand_of_god', 'z9q8_student_of_ratiocination', 'z9q6_polymath', 'z9q3_cognizer', 'z9q2_wisdom_angel', 'z10q6_calamity_priest', 'z10q4_misfortune_mage', 'z11q8_telepathist', 'z11q7_psychiatrist', 'z11q6_hypnotist', 'z11q5_dreamwalker', 'z11q3_dream_weaver', 'z11q2_discerner', 'z13q3_ferryman', 'z14q5_wraith', 'z14q4_puppet', 'z14q3_disciple_of_silence', 'z15q9_criminal', 'z15q7_serial_killer', 'z15q6_devil', 'z15q3_blatherer', 'z15q1_filthy_monarch', 'z17q8_midnight_poet', 'z17q7_nightmare', 'z17q3_horror_bishop', 'z18q7_vampire', 'z18q1_beauty_goddess', 'z19q9_bard', 'z19q6_notary', 'z19q4_unshadowed', 'z20q8_sheriff', 'z20q7_interrogator', 'z20q4_imperative_mage'
]);

// All 22 Major Arcana Pathways, Chaos Events & 198 Sequence Abilities + Acting Conditions
const PATHWAYS = [
  {
    id: 0, arcana: 'The Fool', lotm: 'Seer', lever: 'Deck Top & Suit-Guess',
    playstyle: 'Chaotic trope-hopping: divination, paper figurines, faceless copying, marionettes & historical projections.',
    chaosTag: 'ch_0_fool', chaosTiming: 'Trick', chaosDesc: 'Swap the center Trump Card with 1 card from your Hand.',
    seqs: {
      9: { name: 'Seer', ability: 'Peek & reorder the top 2 cards of the Deck (moves best card to top).', acting: 'Win a trick & succeed on Suit-Guess Gamble.', tag: 'z0q9_seer' },
      8: { name: 'Clown', ability: 'Paper Figurine: On a Sword attack, you may swap 1 Hand card with 1 Bag card to block the hit (optional, like a Knight).', acting: 'Survive a round losing 0 Bag cards.', tag: 'z0q8_clown' },
      7: { name: 'Magician', ability: 'Illusion: Your next played trick card counts as +3 value (max 9) and Trump Suit.', acting: 'Win a trick with a non-natural highest card.', tag: 'z0q7_magician' },
      6: { name: 'Faceless', ability: 'Copy and immediately trigger an opponent\'s current Sequence Ability.', acting: 'Copy and resolve an opponent\'s ability.', tag: 'z0q6_faceless' },
      5: { name: 'Marionettist', ability: 'Force target opponent to discard a random card and play a weak card next.', acting: 'Force an opponent to lose a trick or discard.', tag: 'z0q5_marionettist' },
      4: { name: 'Bizarro Sorcerer', ability: 'Pull 1 card from Grave face-down into Bag (acts as a Page Trap).', acting: 'Trigger a Page Trap or hold 3 Bag cards.', tag: 'z0q4_bizarro_sorcerer' },
      3: { name: 'Scholar of Yore', ability: 'Historical Projection: Pull any 1 Minor Arcana from Grave into Hand and gain +2 trick value.', acting: 'Take a card from Grave and win a trick.', tag: 'z0q3_scholar_of_yore' },
      2: { name: 'Miracle Invoker', ability: 'Swap the center Trump Card with the top card of the Deck.', acting: 'Change the Trump Card and win the trick.', tag: 'z0q2_miracle_invoker' },
      1: { name: 'Attendant of Mysteries', ability: 'Grafting: Draw 2 cards and convert any enemy Sword/Wand this trick into a draw for you.', acting: 'Resolve a Chaos Event or Grafting and win a trick.', tag: 'z0q1_attendant_of_mysteries' }
    }
  },
  {
    id: 1, arcana: 'The Magician', lotm: 'Door (Apprentice)', lever: 'Drafting & Trump Zone',
    playstyle: 'Spatial control: swaps with Center Draft/Trump Card, blinks out of tricks, and exiles Bag cards safely.',
    chaosTag: 'ch_1_magician', chaosTiming: 'Anytime', chaosDesc: 'Blindly swap 1 face-down card in your Bag with 1 in an opponent\'s Bag.',
    seqs: {
      9: { name: 'Apprentice', ability: 'Door Opening: Swap 1 Hand card with the center Trump Card or a Draft card.', acting: 'Draft or swap a card matching Trump Suit.', tag: 'z1q9_apprentice' },
      8: { name: 'Trickmaster', ability: 'Cancel your next Suit Action to instead draw 2 cards and discard 1.', acting: 'Trigger Trickmaster draw/cycle.', tag: 'z1q8_trickmaster' },
      7: { name: 'Astrologer', ability: 'Peek at top card of Deck and cycle it to bottom if unwanted (+1 draw).', acting: 'Use Astrologer or win a Suit-Guess Gamble.', tag: 'z1q7_astrologer' },
      6: { name: 'Scribe', ability: 'Record: Trigger the Suit Action of the top card in the Grave immediately.', acting: 'Trigger 2 Suit Actions in one turn.', tag: 'z1q6_scribe' },
      5: { name: 'Traveler', ability: 'Blink: Become immune to Swords/Wands/Kings this round and draw 1 card.', acting: 'End a round taking 0 Hand/Bag losses.', tag: 'z1q5_traveler' },
      4: { name: 'Secrets Sorcerer', ability: 'Exile: Shield 1 Bag card permanently from Swords/Chaos and draw 1 card.', acting: 'Protect/exile a Bag card for a round.', tag: 'z1q4_secrets_sorcerer' },
      3: { name: 'Wanderer', ability: 'Swap the center Trump Card with the top Minor Arcana in the Grave.', acting: 'Win a trick after Trump Card changed.', tag: 'z1q3_wanderer' },
      2: { name: 'Planeswalker', ability: 'Replicate: Pull the highest numbered Minor Arcana from Grave into Hand.', acting: 'Pull a card from Grave into Hand.', tag: 'z1q2_planeswalker' },
      1: { name: 'Key of Stars', ability: 'Spatial Lock: Lock opponent Knights, Queens & 10-overrides for this round.', acting: 'Win a trick while Spatial Lock is active.', tag: 'z1q1_key_of_stars' }
    }
  },
  {
    id: 2, arcana: 'The High Priestess', lotm: 'Hermit (Mystery Pryer)', lever: 'Major Arcana & Spells',
    playstyle: 'Spellcraft: pulls Major Arcana from Deck/Grave, doubles or skips Grave recycles, and casts instant Suit spells.',
    chaosTag: 'ch_2_high_priestess', chaosTiming: 'Anytime', chaosDesc: 'Look at the top 3 cards of the Deck and place the best card on top.',
    seqs: {
      9: { name: 'Mystery Pryer', ability: 'Peek at the top of the Deck; you may swap it with the bottom card of the Grave.', acting: 'Peek at a hidden card (Deck, Grave, opponent Hand, or Bag).', tag: 'z2q9_mystery_pryer' },
      8: { name: 'Melee Scholar', ability: 'Your Wands and Cups gain +2 trick value (max 9) this round.', acting: 'Win a trick using a Wand or Cup.', tag: 'z2q8_melee_scholar' },
      7: { name: 'Warlock', ability: 'Discard 1 card from Hand to immediately trigger Pentacle (draw 1) + Sword (hit rival Bag).', acting: 'Resolve 2 Suit Actions in one turn.', tag: 'z2q7_warlock' },
      6: { name: 'Scrolls Professor', ability: 'Store a Spell Scroll: draw 1 card and gain +1 trick value this round.', acting: 'Activate Scrolls Professor during a round.', tag: 'z2q6_scrolls_professor' },
      5: { name: 'Constellations Master', ability: 'Search top 4 cards of Deck for a Major Arcana and take it into Hand (else draw 1).', acting: 'Hold or play a Major Arcana card.', tag: 'z2q5_constellations_master' },
      4: { name: 'Mysticologist', ability: 'Fairy Tale: Draw 1 card; your next Major Arcana skips Grave Recycle (0X).', acting: 'Play a Major Arcana Chaos Event.', tag: 'z2q4_mysticologist' },
      3: { name: 'Clairvoyant', ability: 'Reveal 1 card from every opponent\'s Hand and gain +2 trick value this round.', acting: 'Win a trick after peeking at rival Hands.', tag: 'z2q3_clairvoyant' },
      2: { name: 'Sage', ability: 'Information Flood: Swap 1 random card from target opponent\'s Hand with 1 from yours.', acting: 'Swap a card with an opponent\'s Hand.', tag: 'z2q2_sage' },
      1: { name: 'Knowledge Emperor', ability: 'Spell Synthesis: Discard 1 card to pull any Major Arcana from Grave into Hand.', acting: 'Resolve a Major Arcana Chaos Event.', tag: 'z2q1_knowledge_emperor' }
    }
  },
  {
    id: 3, arcana: 'The Empress', lotm: 'Demoness (Assassin)', lever: 'Page Traps & Bag Sabotage',
    playstyle: 'Ambush & plague: turns Bag cards into traps, spreads Suit-based plagues, and destroys rival Bags.',
    chaosTag: 'ch_3_empress', chaosTiming: 'Anytime', chaosDesc: 'Target opponent reveals 1 Bag card; if it is a Page, destroy it (else discard 1 from Hand).',
    seqs: {
      9: { name: 'Assassin', ability: 'Ambush: Gain +2 trick value (max 9) this round; your Swords also steal 1 from Deck.', acting: 'Destroy an opponent\'s Bag card or win a trick.', tag: 'z3q9_assassin' },
      8: { name: 'Instigator', ability: 'Redirect: Next Sword/Wand targeting you bounces to another opponent instead (draw 1 if triggered).', acting: 'Force a discard (Wand).', tag: 'z3q8_instigator' },
      7: { name: 'Witch', ability: "Black Flame: Destroy 1 face-down card from target opponent's Bag; if it lands (not blocked by Knight), draw 1 from Deck.", acting: "Destroy a card in an opponent's Bag.", tag: 'z3q7_witch' },
      6: { name: 'Pleasure', ability: 'Charm: Target opponent gives you 1 card from their Hand of their choice.', acting: 'Receive a card from an opponent via Charm.', tag: 'z3q6_pleasure' },
      5: { name: 'Affliction', ability: 'Plague: Every opponent with 3+ cards in Hand discards 1 card; you may take 1 discarded card into your Hand.', acting: 'Unleash Plague or play a Wand.', tag: 'z3q5_affliction' },
      4: { name: 'Despair', ability: 'Mirror Substitute: All your Bag cards act as Page Traps this round.', acting: 'Hold 2+ Bag cards or trigger a Page Trap.', tag: 'z3q4_despair' },
      3: { name: 'Unaging', ability: 'Mirror World: Swap your Bag cards with the top cards of the Grave.', acting: 'Refresh cards in your Bag.', tag: 'z3q3_unaging' },
      2: { name: 'Catastrophe', ability: 'Disaster: Every opponent loses 1 Bag card (or discards 2 Hand cards if Bag empty).', acting: 'Force 2+ opponents to lose cards.', tag: 'z3q2_catastrophe' },
      1: { name: 'Apocalypse', ability: 'End of Days: Disable opponent Knights/Queens this round; Swords destroy 2 Bag cards.', acting: 'Destroy a Bag card or win a trick.', tag: 'z3q1_apocalypse' }
    }
  },
  {
    id: 4, arcana: 'The Emperor', lotm: 'Black Emperor (Lawyer)', lever: 'Number Inversion & Bribes',
    playstyle: 'Loophole exploitation: inverts trick rankings so low numbers win, bends Ascension Math (±1), and forces Bribes.',
    chaosTag: 'ch_4_emperor', chaosTiming: 'Trick', chaosDesc: 'Invert trick rankings this trick so the lowest Number of the led/trump suit wins.',
    seqs: {
      9: { name: 'Lawyer', ability: 'Loophole: Your Ascension Bag math has ±1 leeway this turn; if you Ascend using the leeway, keep 1 used ingredient card in your Bag.', acting: 'Play a card numbered 6 or lower into a trick.', tag: 'z4q9_lawyer' },
      8: { name: 'Barbarian', ability: 'Brute Force: Your next Sword or Wand this round ignores Knights and Queens.', acting: 'Resolve a Sword or Wand without being blocked.', tag: 'z4q8_barbarian' },
      7: { name: 'Briber', ability: 'Bribe: Give 1 card to target opponent; they cannot target you this round and you draw 2.', acting: 'Give a card to an opponent via Bribe.', tag: 'z4q7_briber' },
      6: { name: 'Baron of Corruption', ability: 'Distort: Invert trick rankings (lowest Number wins!); after the trick, take 1 played trick card into your Bag.', acting: 'Win a trick with a card valued 4 or lower.', tag: 'z4q6_baron_of_corruption' },
      5: { name: 'Mentor of Disorder', ability: 'Disorder: Each opponent (everyone except you) passes 1 random Hand card to the left.', acting: 'Trigger Disorder or play a newly gained card.', tag: 'z4q5_mentor_of_disorder' },
      4: { name: 'Earl of the Fallen', ability: 'Magnify: Double the effect of your next Suit Action this round.', acting: 'Trigger a doubled Suit Action.', tag: 'z4q4_earl_of_the_fallen' },
      3: { name: 'Frenzied Mage', ability: 'Weaken: Reduce target opponent\'s played trick card value by -3 (min 1).', acting: 'Win a trick after weakening an opponent.', tag: 'z4q3_frenzied_mage' },
      2: { name: 'Duke of Entropy', ability: 'Exploit: Immediately draw 2 cards from the Deck.', acting: 'Draw cards outside normal start-of-turn draw.', tag: 'z4q2_duke_of_entropy' },
      1: { name: 'Prince of Abolition', ability: 'Abolish: Cancel the Trump Suit and all 10-overrides for this trick.', acting: 'Win a trick while Trump is abolished.', tag: 'z4q1_prince_of_abolition' }
    }
  },
  {
    id: 5, arcana: 'The Hierophant', lotm: 'Tyrant (Sailor)', lever: 'Leading & Storm AoE',
    playstyle: 'Storm dominance: steals the Lead, hits all opponents with multi-target Swords/Wands, and crushes large hands.',
    chaosTag: 'ch_5_hierophant', chaosTiming: 'Anytime', chaosDesc: 'Name Trump Suit; every opponent without it in Hand discards 1 card.',
    seqs: {
      9: { name: 'Sailor', ability: 'Sea Legs: Gain +1 trick value (max 9) and draw 1 if you lead the trick.', acting: 'Lead a trick or win a trick.', tag: 'z5q9_sailor' },
      8: { name: 'Folk of Rage', ability: 'Fury: Discard 1 Hand card to gain +3 trick value (max 9); if you win the trick, draw 1 card.', acting: 'Win a trick with a card valued 7 or higher.', tag: 'z5q8_folk_of_rage' },
      7: { name: 'Seafarer', ability: 'Storm Surge: Draw 2 cards from Deck and discard 1 card from Hand.', acting: 'Draw 2+ cards in a single turn.', tag: 'z5q7_seafarer' },
      6: { name: 'Wind-Blessed', ability: 'Gale: Gain +2 trick value and treat your card as Leading Suit.', acting: 'Win a trick with Gale active.', tag: 'z5q6_wind_blessed' },
      5: { name: 'Ocean Songster', ability: 'Siren Song: Every opponent with more Hand cards than you discards 1 card.', acting: 'Force an opponent to discard a card.', tag: 'z5q5_ocean_songster' },
      4: { name: 'Cataclysmic Interrer', ability: 'Tsunami: Destroy 1 random Bag card from EVERY opponent; draw 1 card for each opponent whose Bag card was destroyed.', acting: 'Destroy a Bag card.', tag: 'z5q4_cataclysmic_interrer' },
      3: { name: 'Sea King', ability: 'Lightning Strike: Destroy the center Trump Card (replace from Deck) and draw 1 card.', acting: 'Replace the center Trump Card.', tag: 'z5q3_sea_king' },
      2: { name: 'Thunder God', ability: "Thunderclap: Opponents' non-Trump cards get -3 trick value (min 1) this trick.", acting: 'Win a trick with Thunderclap.', tag: 'z5q2_thunder_god' },
      1: { name: 'Tyrant', ability: 'Wrath of the Sea: Every opponent discards 2 cards from Hand (or 1 if low).', acting: 'Win a trick while an opponent has ≤3 Hand cards.', tag: 'z5q1_tyrant' }
    }
  },
  {
    id: 6, arcana: 'The Lovers', lotm: 'Error (Marauder)', lever: 'Theft, Swaps & Hijacking',
    playstyle: 'Parasitism: steals cards directly, hijacks Sequence Abilities and Trick rewards, and swaps played cards.',
    chaosTag: 'ch_6_lovers', chaosTiming: 'Anytime', chaosDesc: 'Choose an opponent; you and they each take 1 random card from the other\'s Hand.',
    seqs: {
      9: { name: 'Marauder', ability: 'Pickpocket: Steal 1 random card from target opponent\'s Hand and give 1 back.', acting: 'Swap or steal a card from an opponent.', tag: 'z6q9_marauder' },
      8: { name: 'Swindler', ability: 'Con: Swap 1 card in your Bag with the top card of the Deck.', acting: 'Swap a card into your Bag.', tag: 'z6q8_swindler' },
      7: { name: 'Cryptologist', ability: 'Steal 1 face-down card from target opponent\'s Bag into your Hand (ignores Page!).', acting: 'Steal a card from an opponent\'s Bag.', tag: 'z6q7_cryptologist' },
      6: { name: 'Prometheus', ability: 'Theft of Fire: Trigger the Suit Action of the top Minor Arcana in the Grave.', acting: 'Resolve a copied Suit Action.', tag: 'z6q6_prometheus' },
      5: { name: 'Dream Stealer', ability: 'Steal Thought: Copy target opponent\'s Sequence Ability and lock theirs this round.', acting: 'Use a stolen ability.', tag: 'z6q5_dream_stealer' },
      4: { name: 'Parasite', ability: 'Parasitize: Draw 1 card now and 1 extra card when the trick resolves.', acting: 'Draw an extra card via Parasite.', tag: 'z6q4_parasite' },
      3: { name: 'Mentor of Deceit', ability: 'Swap Fate: Steal the highest card from target opponent\'s Hand for your lowest.', acting: 'Win a trick after swapping cards.', tag: 'z6q3_mentor_of_deceit' },
      2: { name: 'Trojan Horse of Destiny', ability: 'Hijack: Swap 1 card from your Hand with the center Trump Card immediately.', acting: 'Claim a Trump Card via Hijack or Trick Win.', tag: 'z6q2_trojan_horse_of_destiny' },
      1: { name: 'Worm of Time', ability: 'Steal Time: Force target opponent to either discard 1 Hand card OR skip their next turn.', acting: 'Win a trick when an opponent skips a turn or discards.', tag: 'z6q1_worm_of_time' }
    }
  },
  {
    id: 7, arcana: 'The Chariot', lotm: 'Red Priest (Hunter)', lever: 'War Chains & Aggression',
    playstyle: 'Relentless warfare: provokes rivals, chains multi-target Wands/Swords, and weaponizes Knights and Kings.',
    chaosTag: 'ch_7_chariot', chaosTiming: 'Trick', chaosDesc: 'Leading Suit cannot be trumped this trick (ignores Trump Suit and 10s).',
    seqs: {
      9: { name: 'Hunter', ability: 'Track: Peek at target opponent\'s Bag and gain +1 trick value this round.', acting: 'Destroy an opponent\'s Bag card with a Sword.', tag: 'z7q9_hunter' },
      8: { name: 'Provoker', ability: 'Taunt: Force target opponent to discard 1 card and shield yourself from next attack.', acting: 'Block an attack or force a discard.', tag: 'z7q8_provoker' },
      7: { name: 'Pyromaniac', ability: 'Fireball: Discard 1 Hand card to force TWO opponents to each discard 1 card.', acting: 'Force 2+ opponents to discard in one round.', tag: 'z7q7_pyromaniac' },
      6: { name: 'Conspirator', ability: 'Conspiracy: Destroy 1 Bag card from Opponent A and force Opponent B to discard 1.', acting: 'Hit two different opponents in one turn.', tag: 'z7q6_conspirator' },
      5: { name: 'Reaper', ability: 'Fatal Strike: Destroy 1 Bag card from target opponent AND steal 1 from their Hand.', acting: 'Win a trick with a Sword or use Fatal Strike.', tag: 'z7q5_reaper' },
      4: { name: 'Iron-Blooded Knight', ability: 'Chain of Command: Your Knights & Kings can win tricks (value 11, beats 10s!).', acting: 'Win a trick using a Face Card.', tag: 'z7q4_iron_blooded_knight' },
      3: { name: 'War Bishop', ability: 'Declare War: Every player who loses this trick must discard 1 card from Hand.', acting: 'Win a trick during a War round.', tag: 'z7q3_war_bishop' },
      2: { name: 'Weather Warlock', ability: 'Storm of Blades: Change Trump Suit to Swords and gain +2 trick value.', acting: 'Win a trick where Swords is Trump.', tag: 'z7q2_weather_warlock' },
      1: { name: 'Conqueror', ability: 'Subjugation: Disable opponent Knights/Queens/Abilities this round and force 1 discard.', acting: 'Force an opponent to lose a turn or Bag card.', tag: 'z7q1_conqueror' }
    }
  },
  {
    id: 8, arcana: 'Strength', lotm: 'Twilight Giant (Warrior)', lever: 'Knights, Queens & Armor',
    playstyle: 'Defensive fortress: wins numeric ties, turns Pentacles into Knights, shields the Bag, and counters attacks.',
    chaosTag: 'ch_8_strength', chaosTiming: 'Trick', chaosDesc: 'For the rest of this turn, all Bags are immune to Swords and Hands immune to Wands.',
    seqs: {
      9: { name: 'Warrior', ability: 'Combat Mastery: If you lose a trick this round, take the winning card into your Hand.', acting: 'Play a Sword or Knight during the round.', tag: 'z8q9_warrior' },
      8: { name: 'Pugilist', ability: 'Counter-Punch: Shield your Hand & Bag once; if hit, attacker discards 1 card.', acting: 'Block an attack or play a card ≥ 5.', tag: 'z8q8_pugilist' },
      7: { name: 'Weapon Master', ability: 'Fortify: Protect your Bag from Swords this round and draw 1 card.', acting: 'Destroy an opponent Bag card (Sword) or block a Sword.', tag: 'z8q7_weapon_master' },
      6: { name: 'Dawn Paladin', ability: 'Armor of Light: Any Sword attacking your Bag enters your Bag instead (or Hand if Bag is full).', acting: 'End a round with 0 Bag cards lost.', tag: 'z8q6_dawn_paladin' },
      5: { name: 'Guardian', ability: 'Shield Wall: Protect both Hand & Bag from all Swords/Wands/Kings this round.', acting: 'End 2 rounds without losing a card from Hand or Bag.', tag: 'z8q5_guardian' },
      4: { name: 'Demon Hunter', ability: 'Weakness Strike: Destroy 1 Bag card from target opponent (ignores Page Traps & Knights).', acting: 'Destroy a card in an opponent\'s Bag.', tag: 'z8q4_demon_hunter' },
      3: { name: 'Silver Knight', ability: 'Mercury Liquefaction: Pull any Knight or Queen from Grave into Hand (else draw 2).', acting: 'Play any Face Card.', tag: 'z8q3_silver_knight' },
      2: { name: 'Glory', ability: 'Twilight Aura: All opponents\' trick cards get -2 numeric value (min 1) this trick.', acting: 'Win a trick with the highest value.', tag: 'z8q2_glory' },
      1: { name: 'Hand of God', ability: 'Sever: Destroy target opponent\'s Bag card, cancel active Laws, and gain +2 trick value.', acting: 'Win a trick with a 10, Ace, or Sever.', tag: 'z8q1_hand_of_god' }
    }
  },
  {
    id: 9, arcana: 'The Hermit', lotm: 'White Tower (Reader)', lever: 'Hand Deduction & Copying',
    playstyle: 'Information mastery: guesses hidden Hand cards for draws, copies abilities, and predicts winning Suits.',
    chaosTag: 'ch_9_hermit', chaosTiming: 'Anytime', chaosDesc: 'Take the top card from the Grave into your Hand (before recycling 9).',
    seqs: {
      9: { name: 'Reader', ability: 'Speed Read: Peek at the top card of the Deck; keep it on top or move it to the bottom of the Deck.', acting: 'Guess a Suit correctly or use Reader.', tag: 'z9q9_reader' },
      8: { name: 'Student of Ratiocination', ability: "Deduce: Reveal 1 random card from target opponent's Hand and the top card of the Deck—you take one, opponent takes the other.", acting: "Reveal a card in an opponent's Hand.", tag: 'z9q8_student_of_ratiocination' },
      7: { name: 'Detective', ability: 'Inspect Clues: Pull 1 card from the top 3 of the Grave into your Hand.', acting: 'Take a card from the Grave into Hand.', tag: 'z9q7_detective' },
      6: { name: 'Polymath', ability: 'Imitate: Copy and immediately trigger target opponent\'s current Sequence Ability.', acting: 'Use an imitated Sequence Ability.', tag: 'z9q6_polymath' },
      5: { name: 'Mysticism Magister', ability: 'Spell Analysis: Draw 2 cards from the Deck, then place 1 card from your Hand on the bottom of the Deck.', acting: 'Trigger a Pentacle draw or Spell Analysis.', tag: 'z9q5_mysticism_magister' },
      4: { name: 'Prophet', ability: 'Foresight: Peek at top 2 of Deck and gain +2 trick value this round.', acting: 'Win a trick after using Foresight.', tag: 'z9q4_prophet' },
      3: { name: 'Cognizer', ability: 'Total Recall: Reveal target opponent\'s entire Hand and draw 1 card.', acting: 'View an opponent\'s Hand.', tag: 'z9q3_cognizer' },
      2: { name: 'Wisdom Angel', ability: "Omniscient Deduction: Steal 1 Trump-suited (or random) card from target opponent's Hand.", acting: "Steal a Trump-suited card from an opponent's Hand.", tag: 'z9q2_wisdom_angel' },
      1: { name: 'Omniscient Eye', ability: 'Perfect Counter: Draw 2 cards from Deck and tuck 1 directly into your Bag.', acting: 'Add a card directly from Deck to Bag & win trick.', tag: 'z9q1_omniscient_eye' }
    }
  },
  {
    id: 10, arcana: 'Wheel of Fortune', lotm: 'Monster', lever: 'Probability, Pairs & Luck',
    playstyle: 'Fate manipulation: profits from matching Pairs/Numbers, widens Suit-Guess odds, and forces redraws/reboots.',
    chaosTag: 'ch_10_wheel_of_fortune', chaosTiming: 'Anytime', chaosDesc: 'Every player passes 1 card from Hand to the left, then draws 1 card from the Deck.',
    seqs: {
      9: { name: 'Monster', ability: 'Sixth Sense: Replace the center Trump Card with the top card of the Deck.', acting: 'Draft or hold a matching pair of Numbers.', tag: 'z10q9_monster' },
      8: { name: 'Robot', ability: 'Precision: If you hold a matching Number Pair in Hand, draw 2 cards (else draw 1).', acting: 'Hold a matching Pair of Numbers in Hand.', tag: 'z10q8_robot' },
      7: { name: 'Lucky One', ability: 'Lucky Draw: Your Suit-Guess Gamble lets you pick TWO suits this round (+1 draw).', acting: 'Win a trick.', tag: 'z10q7_lucky_one' },
      6: { name: 'Calamity Priest', ability: 'Bad Luck: Target opponent discards the top card of the Deck and 1 from Hand.', acting: 'Cause an opponent to discard a card.', tag: 'z10q6_calamity_priest' },
      5: { name: 'Winner', ability: 'Jackpot: If your played card matches Trump Suit or Number, gain +4 value (max 10).', acting: 'Play a card matching Trump Suit or Number.', tag: 'z10q5_winner' },
      4: { name: 'Misfortune Mage', ability: 'Jinx: Force target opponent to discard 1 random card and draw a replacement.', acting: 'Force an opponent to cycle/change their Hand.', tag: 'z10q4_misfortune_mage' },
      3: { name: 'Chaoswalker', ability: 'Twist of Fate: Replace the Trump Card from Deck and draw 1 card.', acting: 'Play a trick after Trump Card changed.', tag: 'z10q3_chaoswalker' },
      2: { name: 'Soothsayer', ability: 'Prophecy of Luck: Flip top 2 cards of Deck—keep all even-numbered cards (min 1).', acting: 'Gain a card from a blind Deck flip.', tag: 'z10q2_soothsayer' },
      1: { name: 'Snake of Mercury', ability: 'Reboot: Return all cards played so far in this trick to owners\' Hands and draw 2!', acting: 'Win a trick after Reboot or a Chaos Event.', tag: 'z10q1_snake_of_mercury' }
    }
  },
  {
    id: 11, arcana: 'Justice', lotm: 'Visionary (Spectator)', lever: 'Hand Size & Secret Influence',
    playstyle: 'Quiet control: thrives when uninvolved, reads Hands, plants hypnotic traps, and predicts trick winners.',
    chaosTag: 'ch_11_justice', chaosTiming: 'Anytime', chaosDesc: 'Player with the most Hand cards gives 1 card to the player with the fewest.',
    seqs: {
      9: { name: 'Spectator', ability: 'Observe: Draw 1 card if you have not played a Sword or Wand this round.', acting: 'Complete a round without being targeted by Swords/Wands.', tag: 'z11q9_spectator' },
      8: { name: 'Telepathist', ability: "Read Mind: Reveal 2 random cards in target opponent's Hand; draw 1 card from Deck for each revealed card matching the Trump Suit.", acting: "Reveal a card in an opponent's Hand.", tag: 'z11q8_telepathist' },
      7: { name: 'Psychiatrist', ability: 'Frenzy: Force target opponent to discard 1 card from Hand (triggers no Queen).', acting: 'Cause an opponent to discard without playing a Wand.', tag: 'z11q7_psychiatrist' },
      6: { name: 'Hypnotist', ability: 'Hypnotic Cue: Steal 1 random card from target opponent if they hold 5+ cards (else draw 1).', acting: 'Trigger Hypnotist steal or draw.', tag: 'z11q6_hypnotist' },
      5: { name: 'Dreamwalker', ability: 'Dream Swap: Secretly swap 1 card in your Bag with 1 card in target opponent\'s Bag.', acting: 'Swap a face-down card between your Bag and an opponent\'s Bag.', tag: 'z11q5_dreamwalker' },
      4: { name: 'Manipulator', ability: 'Virtual Persona: Reveal 1 card from every opponent\'s Hand; richest opponent discards 1.', acting: 'Have 2+ opponents reveal Hand cards in one round.', tag: 'z11q4_manipulator' },
      3: { name: 'Dream Weaver', ability: 'False Lead: Reduce target opponent\'s trick value by -3 this trick.', acting: 'Force an opponent to lose a trick.', tag: 'z11q3_dream_weaver' },
      2: { name: 'Discerner', ability: 'Discern: Look at target opponent\'s Hand and steal 1 Trump-suited card (or random).', acting: 'Steal or reveal a Trump-suited card from an opponent\'s Hand.', tag: 'z11q2_discerner' },
      1: { name: 'Author', ability: 'Coincidence: Draw 2 cards from Deck; optionally tuck 1 into your Bag.', acting: 'Hold 5+ cards in Hand or 3 cards in your Bag.', tag: 'z11q1_author' }
    }
  },
  {
    id: 12, arcana: 'The Hanged Man', lotm: 'Secrets Suppliant', lever: 'Self-Sacrifice & Substitution',
    playstyle: 'Dark sacrifice: voluntarily burns Hand/Bag cards for explosive draws, Grazing wildcards, and Grave Chaos copies.',
    chaosTag: 'ch_12_hanged_man', chaosTiming: 'Anytime', chaosDesc: 'Discard 2 Hand cards to immediately tuck the top 2 cards of the Deck into your Bag.',
    seqs: {
      9: { name: 'Secrets Suppliant', ability: 'Listen: Discard 1 card from Hand to draw 2 cards from the Deck.', acting: 'Voluntarily discard a card via an ability.', tag: 'z12q9_secrets_suppliant' },
      8: { name: 'Listener', ability: 'Whispers: Discard 1 Hand card to take any 1 card from the top 3 of the Grave.', acting: 'Take a card from Grave after discarding.', tag: 'z12q8_listener' },
      7: { name: 'Shadow Ascetic', ability: 'Shadow Hide: Make your Hand & Bag immune to attacks this round.', acting: 'End a round without losing a card from Hand or Bag.', tag: 'z12q7_shadow_ascetic' },
      6: { name: 'Rose Bishop', ability: 'Flesh & Blood: Move the top card of the Grave directly into your Bag (or Hand if Bag is full).', acting: 'Move a card from Grave into your Bag or Hand.', tag: 'z12q6_rose_bishop' },
      5: { name: 'Shepherd', ability: 'Grazing: Pull top card of Grave into Hand and gain ±2 Ascension Math leeway this turn.', acting: 'Graze a card or ascend with leeway.', tag: 'z12q5_shepherd' },
      4: { name: 'Black Knight', ability: 'Dark Substitution: Discard 1 Hand card so 1 card in your Bag acts as a Wildcard fulfilling your Ascension math this turn.', acting: 'Sacrifice 1 Hand card via Dark Substitution.', tag: 'z12q4_black_knight' },
      3: { name: 'Trinity Templar', ability: 'Blood Ritual: Discard 1 Hand card to force EVERY opponent to discard 1 card.', acting: 'Force 2+ opponents to discard in one round.', tag: 'z12q3_trinity_templar' },
      2: { name: 'Profane Presbyter', ability: 'Degenerate: Destroy 1 own Bag card to turn your next trick card into a Trump 10!', acting: 'Win a trick after sacrificing a Bag card.', tag: 'z12q2_profane_presbyter' },
      1: { name: 'Dark Angel', ability: 'Shadow Dominion: Discard 1 Hand card to pull a Major Arcana from Grave (or draw 2).', acting: 'Resolve a Major Arcana effect.', tag: 'z12q1_dark_angel' }
    }
  },
  {
    id: 13, arcana: 'Death', lotm: 'Corpse Collector', lever: 'The Graveyard Zone',
    playstyle: 'Necromancy: treats the top of the Grave as an active Hand/Bag and harvests Major Arcana recycle triggers.',
    chaosTag: 'ch_13_death', chaosTiming: 'Anytime', chaosDesc: 'Destroy 1 random face-down card from EVERY player\'s Bag (before recycling 13).',
    seqs: {
      9: { name: 'Corpse Collector', ability: 'Undead Touch: Pull the best card from the top 3 of the Grave into your Hand.', acting: 'Take a card from the Grave into Hand.', tag: 'z13q9_corpse_collector' },
      8: { name: 'Gravedigger', ability: 'Exhume: Swap 1 card in your Hand with the top card of the Grave.', acting: 'Complete a swap with the Grave.', tag: 'z13q8_gravedigger' },
      7: { name: 'Spirit Medium', ability: 'Spirit Channel: Pull any Face Card from the Grave into your Hand (else top Grave).', acting: 'Play a Face Card or pull from Grave.', tag: 'z13q7_spirit_medium' },
      6: { name: 'Spirit Guide', ability: 'Soul Harvest: Pull 1 card from Grave and draw 1 if Grave has 4+ cards.', acting: 'Take a card from Grave when Grave has 4+ cards.', tag: 'z13q6_spirit_guide' },
      5: { name: 'Gatekeeper', ability: 'Underworld Gate: Pull any Minor Arcana matching the Trump Suit from Grave into Hand.', acting: 'Pull a card from the Grave into Hand.', tag: 'z13q5_gatekeeper' },
      4: { name: 'Undying', ability: 'Revive: Draw 2 cards from the Grave into your Hand (prevents losing a turn!).', acting: 'Pull 2 cards from Grave or survive low Hand.', tag: 'z13q4_undying' },
      3: { name: 'Ferryman', ability: 'River of Darkness: Swap 1 random card in target opponent\'s Bag with top of Grave.', acting: 'Swap an opponent\'s Bag card with Grave.', tag: 'z13q3_ferryman' },
      2: { name: 'Death Consul', ability: 'Pale Decree: Gain +1 trick value for every 3 cards in the Grave (max +3).', acting: 'Win a trick with Pale Decree active.', tag: 'z13q2_death_consul' },
      1: { name: 'Pale Emperor', ability: 'Enslave the Dead: Move up to 2 numbered cards from Grave directly into your Bag!', acting: 'Add a card directly from Grave into Bag.', tag: 'z13q1_pale_emperor' }
    }
  },
  {
    id: 14, arcana: 'Temperance', lotm: 'Chained (Prisoner)', lever: 'Restraint & Burst Turns',
    playstyle: 'Delayed power: imposes self-restraint to charge curses, hardened defense, and unchained multi-bag bursts.',
    chaosTag: 'ch_14_temperance', chaosTiming: 'Trick', chaosDesc: 'Cancel the Suit Action or King/10/Ace effect of the Minor Arcana card just played.',
    seqs: {
      9: { name: 'Prisoner', ability: 'Restraint: Empty 1 card from Bag to Hand to draw 2 cards from the Deck.', acting: 'End a round with 0 or 1 card in Bag.', tag: 'z14q9_prisoner' },
      8: { name: 'Lunatic', ability: 'Frenzy Burst: Your next Sword or Wand this round hits TWICE!', acting: 'Play a Sword or Wand during the round.', tag: 'z14q8_lunatic' },
      7: { name: 'Werewolf', ability: 'Bloodlust: Gain +2 trick value (max 9); +3 if you hold 4 or fewer Hand cards.', acting: 'Win a trick while Bloodlust is active.', tag: 'z14q7_werewolf' },
      6: { name: 'Zombie', ability: 'Hardened Skin: Bag is immune to Swords valued ≤6 this round; draw 1 card.', acting: 'Survive a round without losing a Bag card.', tag: 'z14q6_zombie' },
      5: { name: 'Wraith', ability: 'Possession: Lock target opponent from Ascending this round and force 1 discard.', acting: 'Delay an opponent or force a discard.', tag: 'z14q5_wraith' },
      4: { name: 'Puppet', ability: 'Curse Doll: Discard 1 Hand card to destroy 1 Bag card & 1 Hand card from target opponent.', acting: 'Force an opponent to lose cards.', tag: 'z14q4_puppet' },
      3: { name: 'Disciple of Silence', ability: 'Silence: Disable target opponent\'s Suit Action & Sequence Ability this round.', acting: 'Win a trick after silencing an opponent.', tag: 'z14q3_disciple_of_silence' },
      2: { name: 'Ancient Bane', ability: 'Curse of Restraint: Every opponent with 5+ Hand cards discards 1; gain +2 trick value.', acting: 'Win a trick while Curse of Restraint is active.', tag: 'z14q2_ancient_bane' },
      1: { name: 'Abomination', ability: 'Unchained: Tuck 2 extra cards from Hand into Bag (Bag limit raised to 5 this turn!).', acting: 'Hold 4+ cards in your Bag at once.', tag: 'z14q1_abomination' }
    }
  },
  {
    id: 15, arcana: 'The Devil', lotm: 'Abyss (Criminal)', lever: 'Turn-Skip & Hand Starvation',
    playstyle: 'Attrition & corruption: drains opponents to 0 cards to force skipped turns and punishes low-hand rivals.',
    chaosTag: 'ch_15_devil', chaosTiming: 'Anytime', chaosDesc: 'Every opponent must either discard 1 card from Hand or destroy 1 from Bag.',
    seqs: {
      9: { name: 'Criminal', ability: 'Cold-Blooded: Force target opponent to discard their highest numbered Hand card.', acting: 'Force an opponent to discard a card.', tag: 'z15q9_criminal' },
      8: { name: 'Unwinged Angel', ability: 'Danger Sense: Shield your Hand & Bag from the next attack this round.', acting: 'Cancel an attack or take 0 hits this round.', tag: 'z15q8_unwinged_angel' },
      7: { name: 'Serial Killer', ability: 'Blood Trail: Destroy 1 Bag card from target opponent (2 if they have ≤4 Hand cards).', acting: 'Target an opponent with 4 or fewer Hand cards.', tag: 'z15q7_serial_killer' },
      6: { name: 'Devil', ability: 'Desire: Steal 1 random Hand card from target opponent (or destroy 1 Bag card if empty).', acting: 'Steal a card or destroy a Bag card via Desire.', tag: 'z15q6_devil' },
      5: { name: 'Desire Apostle', ability: 'Temptation: Every opponent with more cards than you discards 1 card.', acting: 'Trigger Temptation on an opponent.', tag: 'z15q5_desire_apostle' },
      4: { name: 'Demon', ability: 'Abyssal Filth: Every opponent holding >5 Hand cards discards down to 5 immediately.', acting: 'Force an opponent to discard via Abyssal Filth.', tag: 'z15q4_demon' },
      3: { name: 'Blatherer', ability: 'Demonic Ravings: Target opponent discards 2 random cards from Hand!', acting: 'Reduce an opponent to ≤2 Hand cards or skip.', tag: 'z15q3_blatherer' },
      2: { name: 'Bloody Archduke', ability: 'Massacre: Discard 1 Hand card to destroy 1 Bag card from every opponent with ≤5 Hand.', acting: 'Destroy a Bag card from a low-hand opponent.', tag: 'z15q2_bloody_archduke' },
      1: { name: 'Filthy Monarch', ability: 'Corruption: Target opponent discards 2 cards; if they hit 0 cards, you draw 2 & tuck 1!', acting: 'Force an opponent to lose a turn or ≤1 Hand.', tag: 'z15q1_filthy_monarch' }
    }
  },
  {
    id: 16, arcana: 'The Tower', lotm: 'Paragon (Savant)', lever: 'Face Cards & Alchemy Math',
    playstyle: 'Alchemy & artifacts: subtracts Bag math, forges Face Cards into table Artifacts, and transmutes Suits.',
    chaosTag: 'ch_16_tower', chaosTiming: 'Trick', chaosDesc: 'Destroy the center Trump Card and replace it with the top card in the Grave.',
    seqs: {
      9: { name: 'Savant', ability: 'Precision Math: You may SUBTRACT Bag card values when ascending this turn (e.g. 9-1=8).', acting: 'Play a Pentacle or hold 2+ Bag cards.', tag: 'z16q9_savant' },
      8: { name: 'Archaeologist', ability: 'Excavate: Look at bottom 3 cards of Deck and draw 1 into Hand.', acting: 'Draw or excavate a card from the Deck.', tag: 'z16q8_archaeologist' },
      7: { name: 'Appraiser', ability: 'Appraise: Draw 1 card (2 if you hold a Face Card in Hand).', acting: 'Hold or reveal a Face Card during the round.', tag: 'z16q7_appraiser' },
      6: { name: 'Artisan', ability: 'Forge Artifact: Gain +2 trick value this round (max 9) and draw 1 card.', acting: 'Activate Forge Artifact during a trick.', tag: 'z16q6_artisan' },
      5: { name: 'Astronomer', ability: 'Star Alignment: Your 10s count as Aces, and your Aces count as any Number (1–9) in Bag!', acting: 'Play a 10/Ace or tuck one in Bag.', tag: 'z16q5_astronomer' },
      4: { name: 'Alchemist', ability: 'Transmute: Your next played trick card counts as the Trump Suit!', acting: 'Win a trick using a transmuted card.', tag: 'z16q4_alchemist' },
      3: { name: 'Arcane Scholar', ability: 'Sealed Armory: Pull any Face Card from the Grave into your Hand (else draw 1).', acting: 'Play a Face Card during the round.', tag: 'z16q3_arcane_scholar' },
      2: { name: 'Knowledge Moor', ability: 'Master Blueprint: Your Kings can win tricks (value 10) AND reveal/steal!', acting: 'Play a King or win a trick with +2.', tag: 'z16q2_knowledge_moor' },
      1: { name: 'Illuminator', ability: 'Civilization\'s Light: You may Ascend using cards directly from your Hand this turn!', acting: 'Win a trick with a Face Card, 10, or Ace.', tag: 'z16q1_illuminator' }
    }
  },
  {
    id: 17, arcana: 'The Star', lotm: 'Darkness (Sleepless)', lever: 'Turn Order & Concealment',
    playstyle: 'Concealment: excels playing last, puts rival Hand/Bag cards to "Sleep," and conceals plays face-down.',
    chaosTag: 'ch_17_star', chaosTiming: 'Anytime', chaosDesc: 'Secretly inspect target opponent\'s Bag and draw 1 card from the Deck.',
    seqs: {
      9: { name: 'Sleepless', ability: 'Night Owl: Draw 1 card from the Deck (+1 trick value if playing last).', acting: 'Play last in a trick or use Night Owl.', tag: 'z17q9_sleepless' },
      8: { name: 'Midnight Poet', ability: 'Lullaby: Put target opponent\'s highest card to sleep (they discard 1, draw 1).', acting: 'Trigger Lullaby or draft a card.', tag: 'z17q8_midnight_poet' },
      7: { name: 'Nightmare', ability: 'Pull into Dream: Force target opponent to discard 1 random card from Hand.', acting: 'Disrupt an opponent\'s Hand.', tag: 'z17q7_nightmare' },
      6: { name: 'Soul Assurer', ability: 'Requiem: Cancel all Sword & Wand actions targeting you this round.', acting: 'Complete a trick taking 0 Sword/Wand hits.', tag: 'z17q6_soul_assurer' },
      5: { name: 'Spirit Warlock', ability: 'Concealment: Conceal your Bag—immune to Swords, peeks & swaps this round.', acting: 'Keep your Bag untouched for a round.', tag: 'z17q5_spirit_warlock' },
      4: { name: 'Nightwatcher', ability: 'Horror Aura: Gain +2 trick value and reverse turn priority for ties.', acting: 'Win a trick with Horror Aura.', tag: 'z17q4_nightwatcher' },
      3: { name: 'Horror Bishop', ability: 'Sleep of Concealment: Lock target opponent from Ascending this round.', acting: 'Lock an opponent\'s Bag for a round.', tag: 'z17q3_horror_bishop' },
      2: { name: 'Servant of Concealment', ability: 'Erase Presence: Your next played trick card ignores Leading Suit and counts as Trump!', acting: 'Win a trick with a concealed card.', tag: 'z17q2_servant_of_concealment' },
      1: { name: 'Knight of Misfortune', ability: 'Eternal Night: Every opponent discards 1 card; if you win the trick, draw 2!', acting: 'Win a trick while Eternal Night is active.', tag: 'z17q1_knight_of_misfortune' }
    }
  },
  {
    id: 18, arcana: 'The Moon', lotm: 'Moon (Apothecary)', lever: 'Bag Swaps & Elixirs',
    playstyle: 'Fluid alchemy: swaps freely between Hand/Bag/Grave, turns Cups into Trump cards, and steals with Swords.',
    chaosTag: 'ch_18_moon', chaosTiming: 'Anytime', chaosDesc: 'Shuffle all face-down cards from every player\'s Bag together and deal back equally.',
    seqs: {
      9: { name: 'Apothecary', ability: 'Herbalism: Swap 1 card in your Hand with 1 card in your Bag.', acting: 'Swap a card between Hand and Bag.', tag: 'z18q9_apothecary' },
      8: { name: 'Beast Tamer', ability: 'Familiar: Draw 1 card from top of Grave (or Deck if Grave empty).', acting: 'Play a Cup during a trick.', tag: 'z18q8_beast_tamer' },
      7: { name: 'Vampire', ability: 'Blood Drain: Steal 1 face-down card from target opponent\'s Bag into your Hand.', acting: 'Steal a card from an opponent\'s Bag.', tag: 'z18q7_vampire' },
      6: { name: 'Potions Professor', ability: 'Brew Elixir: Tuck 1 extra card from Hand into your Bag immediately (up to 3).', acting: 'Add 2 cards to your Bag in one round.', tag: 'z18q6_potions_professor' },
      5: { name: 'Scarlet Scholar', ability: 'Full Moon: Your Cups count as the Trump Suit this trick!', acting: 'Win a trick using a Cup card.', tag: 'z18q5_scarlet_scholar' },
      4: { name: 'Shaman King', ability: 'Moonlight Swap: Swap 1 card in your Bag with the top card of the Grave.', acting: 'Swap a card between Grave and Bag.', tag: 'z18q4_shaman_king' },
      3: { name: 'High Summoner', ability: 'Summon Spirit: Pull 1 Knight or Queen from Grave into Hand (else draw 2).', acting: 'Pull a Face Card from Grave or play one.', tag: 'z18q3_high_summoner' },
      2: { name: 'Life-Giver', ability: 'Vitality: Draw 2 cards from the Deck (3 if you have ≤3 Hand cards).', acting: 'End a round with 6+ cards in Hand.', tag: 'z18q2_life_giver' },
      1: { name: 'Beauty Goddess', ability: 'Crimson Moon: Steal 1 Bag card from target opponent and draw 1 from Deck.', acting: 'Swap/steal from an opponent\'s Bag & win trick.', tag: 'z18q1_beauty_goddess' }
    }
  },
  {
    id: 19, arcana: 'The Sun', lotm: 'Sun (Bard)', lever: 'Purification & Contracts',
    playstyle: 'Radiant control: refills hands via mutual pacts, purifies traps/Chaos Events, and boosts Cups and Pentacles.',
    chaosTag: 'ch_19_sun', chaosTiming: 'Anytime', chaosDesc: 'Draw 1 card from the Deck, and immediately tuck 1 extra card into your Bag.',
    seqs: {
      9: { name: 'Bard', ability: 'Inspire: You and target opponent each draw 1 card from the Deck.', acting: 'Cause yourself and an opponent to draw in one turn.', tag: 'z19q9_bard' },
      8: { name: 'Light Suppliant', ability: 'Flash of Light: Reveal top of Deck—draw it (+1 more if it is a Cup or Pentacle).', acting: 'Play or reveal a Cup or Pentacle.', tag: 'z19q8_light_suppliant' },
      7: { name: 'Solar High Priest', ability: 'Purify: Shield yourself from traps/debuffs this round and draw 1 card.', acting: 'Play a Cup or Pentacle taking 0 hits.', tag: 'z19q7_solar_high_priest' },
      6: { name: 'Notary', ability: 'Notarized Pact: Swap 1 card with target opponent; both of you draw 1 extra card.', acting: 'Complete a trade or draw via Notary.', tag: 'z19q6_notary' },
      5: { name: 'Priest of Light', ability: 'Sun\'s Protection: Your Hand cannot drop below 3 cards this round; draw 1 card.', acting: 'End a round with 4+ cards in Hand.', tag: 'z19q5_priest_of_light' },
      4: { name: 'Unshadowed', ability: 'Unshadowed Spear: Destroy 1 Bag card from target opponent (ignores Page Traps!).', acting: 'Destroy an opponent\'s Bag card.', tag: 'z19q4_unshadowed' },
      3: { name: 'Justice Mentor', ability: 'Radiant Law: Clear negative locks on you and every player draws 1 card.', acting: 'Play a trick with Radiant Law active.', tag: 'z19q3_justice_mentor' },
      2: { name: 'Lightseeker', ability: 'Blazing Sun: Your Cups & Pentacles gain +3 trick value (max 9) this round.', acting: 'Win a trick with a Cup or Pentacle.', tag: 'z19q2_lightseeker' },
      1: { name: 'White Angel', ability: 'Purification Halo: Draw 2 cards and clear all opponent round buffs.', acting: 'Win a trick holding 5+ Hand cards.', tag: 'z19q1_white_angel' }
    }
  },
  {
    id: 20, arcana: 'Judgement', lotm: 'Justiciar (Arbiter)', lever: 'Prohibition & Laws',
    playstyle: 'Strict order: declares Forbidden Suits/Face Cards/Abilities, taxes rule-breakers, and enforces raw number tricks.',
    chaosTag: 'ch_20_judgement', chaosTiming: 'Anytime', chaosDesc: 'Every opponent with cards in their Bag must return 1 random Bag card to their Hand.',
    seqs: {
      9: { name: 'Arbiter', ability: 'Authority: Gain +1 trick value; draw 1 card if you play Trump Suit this trick.', acting: 'Play the Leading Suit or Trump Suit.', tag: 'z20q9_arbiter' },
      8: { name: 'Sheriff', ability: 'Track: Peek at target opponent\'s Hand and draw 1 card from Deck.', acting: 'Draft a card or track an opponent.', tag: 'z20q8_sheriff' },
      7: { name: 'Interrogator', ability: 'Psychic Piercing: Force target opponent to discard 1 card (if they have Trump Suit, they lose 2).', acting: 'Force a discard via Interrogator.', tag: 'z20q7_interrogator' },
      6: { name: 'Judge', ability: 'Prohibition: Forbid Swords this trick—anyone playing a Sword gives you 1 Hand card!', acting: 'Enforce a Prohibition during the trick.', tag: 'z20q6_judge' },
      5: { name: 'Disciplinary Paladin', ability: 'Punishment: Forbid 10-overrides and Face Cards for opponents this round.', acting: 'Enforce Punishment for a round.', tag: 'z20q5_disciplinary_paladin' },
      4: { name: 'Imperative Mage', ability: 'Deprivation: Disable target opponent\'s Sequence Ability for this round and draw 1.', acting: 'Win a trick while an opponent is deprived.', tag: 'z20q4_imperative_mage' },
      3: { name: 'Chaos Hunter', ability: 'Order Restored: Cancel Trump overrides and draw 1 card from Deck.', acting: 'Win a trick without Trump overrides.', tag: 'z20q3_chaos_hunter' },
      2: { name: 'Balancer', ability: 'Balance of Power: Every opponent with more Hand cards than you discards down to match (max 2).', acting: 'End a round tied for or holding most Hand cards.', tag: 'z20q2_balancer' },
      1: { name: 'Hand of Order', ability: 'Supreme Verdict: Cancel Trump Suit & 10s this trick, and gain +2 trick value!', acting: 'Win a trick under Supreme Verdict.', tag: 'z20q1_hand_of_order' }
    }
  },
  {
    id: 21, arcana: 'The World', lotm: 'Mother (Planter)', lever: 'Bag Cultivation & Growth',
    playstyle: 'Patient cultivation: grows Bag card values over time, mutates Ascension Math, and shields a full Bag.',
    chaosTag: 'ch_21_world', chaosTiming: 'Trick', chaosDesc: 'Immediately end the trick boost—gain +3 trick value (max 10) to seize the trick right now.',
    seqs: {
      9: { name: 'Planter', ability: 'Sow: Cultivate your Bag—all your Bag cards gain +1 leeway for Ascension Math!', acting: 'Keep a card in your Bag for a full round.', tag: 'z21q9_planter' },
      8: { name: 'Doctor', ability: 'Heal: Recover the top card of the Grave into your Hand and shield Hand once.', acting: 'Play a Cup or recover a card from Grave.', tag: 'z21q8_doctor' },
      7: { name: 'Harvest Priest', ability: 'Bountiful Harvest: Draw 2 cards if your Bag has 3 cards (else draw 1).', acting: 'Start or end a turn with 3 Bag cards.', tag: 'z21q7_harvest_priest' },
      6: { name: 'Biologist', ability: 'Crossbreed: Discard 1 Hand card to give your played trick card +3 value (max 9).', acting: 'Win a trick using a boosted card.', tag: 'z21q6_biologist' },
      5: { name: 'Druid', ability: 'Life\'s Shield: Shield your Hand from Wands/Kings this round and draw 1 card.', acting: 'Block a Wand/King or play a Pentacle.', tag: 'z21q5_druid' },
      4: { name: 'Classical Alchemist', ability: 'Mutate: Adjust your Bag Ascension sum by ±2 this turn and draw 1 card.', acting: 'Hold 2+ Bag cards and trigger Mutate.', tag: 'z21q4_classical_alchemist' },
      3: { name: 'Pallbearer', ability: 'Cycle of Life: Move the top Minor Arcana from Grave directly into your Bag.', acting: 'Pull a card from Grave into Hand or Bag.', tag: 'z21q3_pallbearer' },
      2: { name: 'Desolate Matriarch', ability: 'Overgrowth: Tuck 1 extra card from Hand into Bag immediately and draw 1 card.', acting: 'Fill your Bag to 3 cards in a turn.', tag: 'z21q2_desolate_matriarch' },
      1: { name: 'Naturewalker', ability: 'World Tree: Bag is completely immune this round AND gains ±2 Ascension leeway!', acting: 'Win a trick while holding 3 Bag cards.', tag: 'z21q1_naturewalker' }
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
