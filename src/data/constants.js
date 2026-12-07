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

// All 22 Major Arcana Pathways, Chaos Events & 198 Sequence Abilities + Tactical Acting Conditions (v2.2)
const PATHWAYS = [
  {
    id: 0, arcana: 'The Fool', lotm: 'Seer', lever: 'Deck Top & Suit-Guess',
    playstyle: 'Chaotic trope-hopping: divination, paper figurines, disguise, marionettes & miracle projections.',
    chaosTag: 'ch_0_fool', chaosTiming: 'Trick', chaosDesc: 'Swap the center Trump Card with 1 card from your Hand.',
    seqs: {
      9: { name: 'Seer', ability: 'Peek & reorder the top 2 cards of the Deck (moves best card to top).', acting: 'Win a trick, or use Seer & succeed on Suit-Guess Gamble / draft or play Trump.', tag: 'z0q9_seer' },
      8: { name: 'Clown', ability: 'Paper Figurine: Swap 1 Hand card with 1 Bag card; the newly tucked Bag card is protected until end of turn.', acting: 'Block an attack, or use Paper Figurine & end the round losing 0 Bag cards.', tag: 'z0q8_clown' },
      7: { name: 'Magician', ability: 'Illusion: Your next played trick card counts as +3 value (max 9) and Trump Suit.', acting: 'Win a trick with a boosted card or without playing a 10.', tag: 'z0q7_magician' },
      6: { name: 'Faceless', ability: 'Disguise: Declare a false Suit for your next played trick card (counts as that Suit for Leading, Trump & Suit Action!).', acting: 'Use Disguise and play your disguised card or win the trick.', tag: 'z0q6_faceless' },
      5: { name: 'Marionettist', ability: 'Force target opponent to discard a random card and play a weak card next.', acting: 'Force a rival Hand loss and win the trick (or end with more Hand cards than a rival).', tag: 'z0q5_marionettist' },
      4: { name: 'Bizarro Sorcerer', ability: 'Pull 1 card from Grave face-down into Bag (acts as a Page Trap).', acting: 'Trigger a Page Trap, or use Bizarro Sorcerer & end the round holding 2+ Bag cards.', tag: 'z0q4_bizarro_sorcerer' },
      3: { name: 'Scholar of Yore', ability: 'Historical Projection: Pull any 1 Minor Arcana from Grave into Hand and gain +2 trick value.', acting: 'Pull a card from Grave and either play/tuck it or win the trick.', tag: 'z0q3_scholar_of_yore' },
      2: { name: 'Miracle Invoker', ability: 'Miracle: Reveal the top 5 cards of the Deck, cast 1 Chaos Event from them immediately, and put the rest in the Grave.', acting: 'Cast a Miracle Chaos Event or win a trick after invoking Miracle.', tag: 'z0q2_miracle_invoker' },
      1: { name: 'Attendant of Mysteries', ability: 'Grafting: Draw 2 cards and convert any enemy Sword/Wand this trick into a draw for you.', acting: 'Graft an enemy attack into a draw, or use Grafting & win the trick.', tag: 'z0q1_attendant_of_mysteries' }
    }
  },
  {
    id: 1, arcana: 'The Magician', lotm: 'Door (Apprentice)', lever: 'Drafting & Trump Zone',
    playstyle: 'Spatial control: swaps with Center Draft/Trump Card, blinks out of tricks, and exiles Bag cards safely.',
    chaosTag: 'ch_1_magician', chaosTiming: 'Anytime', chaosDesc: 'Blindly swap 1 face-down card in your Bag with 1 in an opponent\'s Bag.',
    seqs: {
      9: { name: 'Apprentice', ability: 'Door Opening: Swap 1 Hand card with the center Trump Card or a Draft card.', acting: 'Use Door Opening and play/tuck the swapped card, play Trump, or win the trick.', tag: 'z1q9_apprentice' },
      8: { name: 'Trickmaster', ability: 'Cancel your next Suit Action to instead draw 2 cards and discard 1.', acting: 'Trigger Trickmaster cycle and win the trick (or end the round with 4+ Hand cards).', tag: 'z1q8_trickmaster' },
      7: { name: 'Astrologer', ability: 'Peek at top card of Deck and cycle it to bottom if unwanted (+1 draw).', acting: 'Use Astrologer and win a trick, win Suit-Guess Gamble, or draft Trump.', tag: 'z1q7_astrologer' },
      6: { name: 'Scribe', ability: 'Record: Trigger the Suit Action of the top card in the Grave immediately.', acting: 'Use Record and resolve 2+ Suit Actions in the same round.', tag: 'z1q6_scribe' },
      5: { name: 'Traveler', ability: 'Blink: Become immune to Swords/Wands/Kings this round.', acting: 'Use Blink and end the round taking 0 Hand or Bag losses.', tag: 'z1q5_traveler' },
      4: { name: 'Secrets Sorcerer', ability: 'Exile: Shield 1 Bag card permanently from Swords/Chaos.', acting: 'Use Exile and end the round with 2+ Bag cards & 0 Bag losses.', tag: 'z1q4_secrets_sorcerer' },
      3: { name: 'Wanderer', ability: 'Swap the center Trump Card with the top Minor Arcana in the Grave.', acting: 'Change the Trump Card and play Trump or win the trick.', tag: 'z1q3_wanderer' },
      2: { name: 'Planeswalker', ability: 'Replicate: Pull the highest numbered Minor Arcana from Grave into Hand.', acting: 'Use Replicate and play/tuck the pulled card or win the trick.', tag: 'z1q2_planeswalker' },
      1: { name: 'Key of Stars', ability: 'Spatial Lock: Lock opponent Knights, Queens & 10-overrides for this round.', acting: 'Use Spatial Lock and win the trick.', tag: 'z1q1_key_of_stars' }
    }
  },
  {
    id: 2, arcana: 'The High Priestess', lotm: 'Hermit (Mystery Pryer)', lever: 'Major Arcana & Spells',
    playstyle: 'Spellcraft: pulls Major Arcana from Deck/Grave, casts instant Spell Scrolls, and pierces defenses.',
    chaosTag: 'ch_2_high_priestess', chaosTiming: 'Anytime', chaosDesc: 'Look at the top 3 cards of the Deck and place the best card on top.',
    seqs: {
      9: { name: 'Mystery Pryer', ability: 'Peek at the top of the Deck; you may swap it with the bottom card of the Grave.', acting: 'Use Mystery Pryer and pull from Grave, draft Trump, or win the trick.', tag: 'z2q9_mystery_pryer' },
      8: { name: 'Melee Scholar', ability: 'Your attacks ignore Knights & Queens this round, and you gain +1 trick value (max 9).', acting: 'Use Melee Scholar and win the trick or land a Sword/Wand hit.', tag: 'z2q8_melee_scholar' },
      7: { name: 'Warlock', ability: 'Discard 1 card from Hand to immediately trigger Pentacle (draw 1) + Sword (hit rival Bag).', acting: 'Use Warlock and resolve 2+ Suit Actions in one round.', tag: 'z2q7_warlock' },
      6: { name: 'Scrolls Professor', ability: 'Scroll Cast: Reveal the top card of the Deck and immediately activate its Suit Action or Chaos Event (goes to Grave).', acting: 'Use Scroll Cast and trigger 2+ Suit Actions, a Chaos Event, or win the trick.', tag: 'z2q6_scrolls_professor' },
      5: { name: 'Constellations Master', ability: 'Search top 4 cards of Deck for a Major Arcana and take it into Hand (else draw 1).', acting: 'Resolve a Chaos Event, or use Constellations Master & end with 4+ Hand cards.', tag: 'z2q5_constellations_master' },
      4: { name: 'Mysticologist', ability: 'Fairy Tale: Draw 1 card; your next Major Arcana skips Grave Recycle (0X).', acting: 'Play a Major Arcana Chaos Event, or use Fairy Tale & win the trick.', tag: 'z2q4_mysticologist' },
      3: { name: 'Clairvoyant', ability: 'Reveal 1 card from every opponent\'s Hand and gain +2 trick value this round.', acting: 'Use Clairvoyant and win the trick.', tag: 'z2q3_clairvoyant' },
      2: { name: 'Sage', ability: 'Information Flood: Swap 1 random card from target opponent\'s Hand with 1 from yours.', acting: 'Use Information Flood and play/tuck the gained card or win the trick.', tag: 'z2q2_sage' },
      1: { name: 'Knowledge Emperor', ability: 'Spell Synthesis: Discard 1 card to pull any Major Arcana from Grave into Hand.', acting: 'Resolve a Major Arcana Chaos Event, or use Spell Synthesis & win the trick.', tag: 'z2q1_knowledge_emperor' }
    }
  },
  {
    id: 3, arcana: 'The Empress', lotm: 'Demoness (Assassin)', lever: 'Page Traps & Bag Sabotage',
    playstyle: 'Ambush & plague: turns Bag cards into traps, spreads Suit-based plagues, and destroys rival Bags.',
    chaosTag: 'ch_3_empress', chaosTiming: 'Anytime', chaosDesc: 'Target opponent reveals 1 Bag card; if it is a Page, destroy it (else discard 1 from Hand).',
    seqs: {
      9: { name: 'Assassin', ability: 'Ambush: Gain +2 trick value (max 9) this round; your Swords also steal 1 from Deck.', acting: 'Destroy an opponent\'s Bag card, or use Ambush & win the trick.', tag: 'z3q9_assassin' },
      8: { name: 'Instigator', ability: 'Redirect: Next Sword/Wand targeting you bounces to another opponent instead (draw 1 if triggered).', acting: 'Redirect an attack, or use Instigator & force a rival Hand discard.', tag: 'z3q8_instigator' },
      7: { name: 'Witch', ability: 'Black Flame: Destroy 1 face-down card from target opponent\'s Bag; if it lands (not blocked by Knight), draw 1 from Deck.', acting: 'Destroy a rival Bag card and win the trick (or end with 3+ Hand cards).', tag: 'z3q7_witch' },
      6: { name: 'Pleasure', ability: 'Charm: Target opponent gives you 1 card from their Hand of their choice.', acting: 'Use Charm and play/tuck the received card or win the trick.', tag: 'z3q6_pleasure' },
      5: { name: 'Affliction', ability: 'Plague: Every opponent with 3+ cards in Hand discards 1 card; you may take 1 discarded card into your Hand.', acting: 'Use Plague to force a discard and win the trick, play a Wand, or end with 3+ Hand cards.', tag: 'z3q5_affliction' },
      4: { name: 'Despair', ability: 'Mirror Substitute: All your Bag cards act as Page Traps this round.', acting: 'Trigger a Page Trap, or use Mirror Substitute & end with 2+ Bag cards.', tag: 'z3q4_despair' },
      3: { name: 'Unaging', ability: 'Mirror World: Take the top card of the Grave directly into your Bag (replacing 1 if full).', acting: 'Use Mirror World and end the round with 2+ Bag cards & 0 Bag losses.', tag: 'z3q3_unaging' },
      2: { name: 'Catastrophe', ability: 'Disaster: Every opponent loses 1 Bag card (or discards 2 Hand cards if Bag empty).', acting: 'Use Disaster and inflict 2+ rival losses or win the trick.', tag: 'z3q2_catastrophe' },
      1: { name: 'Apocalypse', ability: 'End of Days: Every opponent loses 1 Bag card & 1 Hand card, and gets -1 Plague trick penalty this round.', acting: 'Use End of Days and destroy a Bag card or win the trick.', tag: 'z3q1_apocalypse' }
    }
  },
  {
    id: 4, arcana: 'The Emperor', lotm: 'Black Emperor (Lawyer)', lever: 'Number Inversion & Loopholes',
    playstyle: 'Loophole exploitation: inverts trick rankings, swaps trick values, bends Ascension Math (±1), and forces Bribes.',
    chaosTag: 'ch_4_emperor', chaosTiming: 'Trick', chaosDesc: 'Invert trick rankings this trick so the lowest Number of the led/trump suit wins.',
    seqs: {
      9: { name: 'Lawyer', ability: 'Loophole: Your Ascension Bag math has ±1 leeway this turn; if you Ascend using leeway, keep 1 used ingredient in Bag.', acting: 'Play a card valued 6 or lower and tuck a card, win the trick, or use Loophole.', tag: 'z4q9_lawyer' },
      8: { name: 'Barbarian', ability: 'Brute Force: Gain +2 trick value (max 9) when playing a card numbered 6 or lower this trick.', acting: 'Use Brute Force with a card ≤6 and resolve a Suit Action or win the trick.', tag: 'z4q8_barbarian' },
      7: { name: 'Briber', ability: 'Bribe: Give 1 card to target opponent; they cannot target you this round and you draw 2.', acting: 'Use Bribe and end the round taking 0 Hand or Bag losses.', tag: 'z4q7_briber' },
      6: { name: 'Baron of Corruption', ability: 'Distort: Invert trick rankings (lowest Number wins!); after the trick, take 1 played trick card into your Bag.', acting: 'Use Distort and win the trick.', tag: 'z4q6_baron_of_corruption' },
      5: { name: 'Mentor of Disorder', ability: 'Disorder: Each opponent passes 1 random Hand card to the left.', acting: 'Use Disorder and play Trump, play Leading Suit, or win the trick.', tag: 'z4q5_mentor_of_disorder' },
      4: { name: 'Earl of the Fallen', ability: 'Magnify: Double the effect of your next Suit Action this round.', acting: 'Resolve a doubled Suit Action.', tag: 'z4q4_earl_of_the_fallen' },
      3: { name: 'Frenzied Mage', ability: 'Distort Values: Swap the numeric trick value of your played card with target opponent\'s played card this trick.', acting: 'Use Distort Values and win the trick.', tag: 'z4q3_frenzied_mage' },
      2: { name: 'Duke of Entropy', ability: 'Decay: Halve target opponent\'s played trick card value (rounded down) and draw 1 card (+1 more if you win).', acting: 'Use Decay and win the trick.', tag: 'z4q2_duke_of_entropy' },
      1: { name: 'Prince of Abolition', ability: 'Abolish: Choose — abolish Trump Suit & 10-overrides this trick, OR abolish target opponent\'s Sequence Ability & round buffs.', acting: 'Use Abolish and win the trick.', tag: 'z4q1_prince_of_abolition' }
    }
  },
  {
    id: 5, arcana: 'The Hierophant', lotm: 'Tyrant (Sailor)', lever: 'Leading & Storm AoE',
    playstyle: 'Storm dominance: steals the Lead, forces rival plays, destroys Trump, and crushes large hands.',
    chaosTag: 'ch_5_hierophant', chaosTiming: 'Anytime', chaosDesc: 'Name Trump Suit; every opponent without it in Hand discards 1 card.',
    seqs: {
      9: { name: 'Sailor', ability: 'Sea Legs: Gain +1 trick value (max 9) and draw 1 if you lead the trick.', acting: 'Use Sea Legs and lead or win the trick.', tag: 'z5q9_sailor' },
      8: { name: 'Folk of Rage', ability: 'Fury: Gain +2 trick value (+3 if leading, max 9); if you win the trick, draw 1 card.', acting: 'Use Fury and win the trick.', tag: 'z5q8_folk_of_rage' },
      7: { name: 'Seafarer', ability: 'Storm Surge: Become the Trick Leader this round; your leading card counts as Trump Suit!', acting: 'Use Storm Surge and lead with Trump or win the trick.', tag: 'z5q7_seafarer' },
      6: { name: 'Wind-Blessed', ability: 'Gale: Gain +2 trick value and treat your card as Leading Suit.', acting: 'Use Gale and win the trick.', tag: 'z5q6_wind_blessed' },
      5: { name: 'Ocean Songster', ability: 'Siren\'s Lead: Force target opponent to reveal 2 Hand cards; choose 1 they MUST play next trick and discard the other.', acting: 'Use Siren\'s Lead and win the trick.', tag: 'z5q5_ocean_songster' },
      4: { name: 'Cataclysmic Interrer', ability: 'Tsunami: Destroy 1 random Bag card from EVERY opponent; draw 1 card for each opponent whose Bag card was destroyed.', acting: 'Destroy a rival Bag card and win the trick (or end with 3+ Hand cards).', tag: 'z5q4_cataclysmic_interrer' },
      3: { name: 'Sea King', ability: 'Lightning Sovereign: Destroy the center Trump Card (Leading Suit wins this trick); if you win, destroy 1 rival Bag card.', acting: 'Use Lightning Sovereign and win the trick.', tag: 'z5q3_sea_king' },
      2: { name: 'Thunder God', ability: 'Thunderclap: Opponents\' non-Trump cards get -3 trick value (min 1) this trick.', acting: 'Use Thunderclap and win the trick.', tag: 'z5q2_thunder_god' },
      1: { name: 'Tyrant', ability: 'Wrath of the Sea: Every opponent discards 2 cards from Hand (or 1 if low).', acting: 'Use Wrath of the Sea and force 2+ discards or win the trick.', tag: 'z5q1_tyrant' }
    }
  },
  {
    id: 6, arcana: 'The Lovers', lotm: 'Error (Marauder)', lever: 'Theft, Swaps & Hijacking',
    playstyle: 'Parasitism: steals cards directly, hijacks Suit Actions & Sequence Abilities, and plants Trojan cards.',
    chaosTag: 'ch_6_lovers', chaosTiming: 'Anytime', chaosDesc: 'Choose an opponent; you and they each take 1 random card from the other\'s Hand.',
    seqs: {
      9: { name: 'Marauder', ability: 'Pickpocket: Steal 1 random card from target opponent\'s Hand and give 1 back.', acting: 'Use Pickpocket and play/tuck the stolen card or win the trick.', tag: 'z6q9_marauder' },
      8: { name: 'Swindler', ability: 'Con: Swap 1 card in your Bag with the top card of the Deck.', acting: 'Use Con and end the round losing 0 Bag cards.', tag: 'z6q8_swindler' },
      7: { name: 'Cryptologist', ability: 'Decrypt: Swap 1 card from your Hand with 1 face-down card from target opponent\'s Bag (ignores Page!).', acting: 'Use Decrypt and play/tuck the stolen Bag card or win the trick.', tag: 'z6q7_cryptologist' },
      6: { name: 'Prometheus', ability: 'Theft of Fire: Target opponent\'s next Suit Action triggers for you instead (or hijacks their last played Suit Action).', acting: 'Hijack a rival Suit Action, or resolve 2+ Suit Actions after using Theft of Fire.', tag: 'z6q6_prometheus' },
      5: { name: 'Dream Stealer', ability: 'Steal Thought: Copy target opponent\'s Sequence Ability and lock theirs this round.', acting: 'Use Steal Thought and win the trick (or end with 4+ Hand cards).', tag: 'z6q5_dream_stealer' },
      4: { name: 'Parasite', ability: 'Parasitize: Draw 1 card now, plus 1 extra card if you win the trick.', acting: 'Use Parasitize and win the trick (or end with 4+ Hand cards).', tag: 'z6q4_parasite' },
      3: { name: 'Mentor of Deceit', ability: 'Swap Fate: Steal the highest card from target opponent\'s Hand for your lowest.', acting: 'Use Swap Fate and play/tuck the stolen card or win the trick.', tag: 'z6q3_mentor_of_deceit' },
      2: { name: 'Trojan Horse of Destiny', ability: 'Trojan Horse: Plant 1 card from your Hand face-down into target opponent\'s Bag and take 1 random card from their Bag.', acting: 'Use Trojan Horse and play/tuck the taken Bag card or win the trick.', tag: 'z6q2_trojan_horse_of_destiny' },
      1: { name: 'Worm of Time', ability: 'Steal Time: Force target opponent to either discard 1 Hand card OR skip their next turn.', acting: 'Use Steal Time and force a skip or win the trick.', tag: 'z6q1_worm_of_time' }
    }
  },
  {
    id: 7, arcana: 'The Chariot', lotm: 'Red Priest (Hunter)', lever: 'War Chains & Aggression',
    playstyle: 'Relentless warfare: provokes rivals, chains multi-target Wands/Swords, and weaponizes Knights and Kings.',
    chaosTag: 'ch_7_chariot', chaosTiming: 'Trick', chaosDesc: 'Leading Suit cannot be trumped this trick (ignores Trump Suit and 10s).',
    seqs: {
      9: { name: 'Hunter', ability: 'Track: Peek at target opponent\'s Bag and gain +1 trick value this round.', acting: 'Destroy an opponent\'s Bag card, or use Track & win the trick.', tag: 'z7q9_hunter' },
      8: { name: 'Provoker', ability: 'Taunt: Force target opponent to discard 1 card and shield yourself from next attack.', acting: 'Block an attack, or use Taunt to force a discard & win the trick.', tag: 'z7q8_provoker' },
      7: { name: 'Pyromaniac', ability: 'Fireball: Discard 1 Hand card to force TWO opponents to each discard 1 card.', acting: 'Use Fireball to land a Hand hit and win the trick (or end with 3+ Hand cards).', tag: 'z7q7_pyromaniac' },
      6: { name: 'Conspirator', ability: 'Conspiracy: Destroy 1 Bag card from Opponent A and force Opponent B to discard 1.', acting: 'Use Conspiracy and land 2+ hits or win the trick.', tag: 'z7q6_conspirator' },
      5: { name: 'Reaper', ability: 'Fatal Strike: Destroy 1 Bag card from target opponent AND steal 1 from their Hand.', acting: 'Use Fatal Strike and play a Sword or win the trick.', tag: 'z7q5_reaper' },
      4: { name: 'Iron-Blooded Knight', ability: 'Chain of Command: Your Knights & Kings can win tricks (value 11, beats 10s!).', acting: 'Use Chain of Command and play a Face Card or win the trick.', tag: 'z7q4_iron_blooded_knight' },
      3: { name: 'War Bishop', ability: 'Declare War: Every player who loses this trick must discard 1 card from Hand.', acting: 'Use Declare War and win the trick.', tag: 'z7q3_war_bishop' },
      2: { name: 'Weather Warlock', ability: 'Storm of Blades: Change Trump Suit to Swords and gain +2 trick value.', acting: 'Use Storm of Blades and win the trick.', tag: 'z7q2_weather_warlock' },
      1: { name: 'Conqueror', ability: 'Subjugation: Disable opponent Knights/Queens/Abilities this round and force 1 discard.', acting: 'Use Subjugation and destroy a Bag card, force a skip, or win the trick.', tag: 'z7q1_conqueror' }
    }
  },
  {
    id: 8, arcana: 'Strength', lotm: 'Twilight Giant (Warrior)', lever: 'Knights, Queens & Armor',
    playstyle: 'Defensive fortress: wins numeric ties, shields the Bag, purges rival suits, and deploys Silver Knights.',
    chaosTag: 'ch_8_strength', chaosTiming: 'Trick', chaosDesc: 'For the rest of this turn, all Bags are immune to Swords and Hands immune to Wands.',
    seqs: {
      9: { name: 'Warrior', ability: 'Combat Mastery: If you win the trick draw 1; if you lose, take the winning card into your Hand.', acting: 'Win a trick, or use Combat Mastery & play a Sword or Knight.', tag: 'z8q9_warrior' },
      8: { name: 'Pugilist', ability: 'Counter-Punch: Shield your Hand & Bag once; if hit, attacker discards 1 card.', acting: 'Block an attack, or use Counter-Punch & win the trick with a 5–10.', tag: 'z8q8_pugilist' },
      7: { name: 'Weapon Master', ability: 'Fortify: Protect your Bag from Swords this round and draw 1 card.', acting: 'Destroy a rival Bag card, or use Fortify & end with 0 Bag losses.', tag: 'z8q7_weapon_master' },
      6: { name: 'Dawn Paladin', ability: 'Armor of Light: Any Sword attacking your Bag enters your Bag instead (or Hand if Bag is full).', acting: 'Absorb a Sword hit, or use Armor of Light & end with 0 Bag losses.', tag: 'z8q6_dawn_paladin' },
      5: { name: 'Guardian', ability: 'Shield Wall: Protect both Hand & Bag from all Swords/Wands/Kings this round.', acting: 'Use Shield Wall and end the round with 1+ Bag card & 0 Hand/Bag losses.', tag: 'z8q5_guardian' },
      4: { name: 'Demon Hunter', ability: 'Weakness Strike: Declare a Suit and reveal all of target opponent\'s Bag cards—destroy every card matching that Suit!', acting: 'Use Weakness Strike and destroy a Bag card or win the trick.', tag: 'z8q4_demon_hunter' },
      3: { name: 'Silver Knight', ability: 'Mercury Liquefaction: Pull 1 Face Card from the Grave into Hand (pull 2 if you reveal a Knight in Hand!).', acting: 'Use Silver Knight and play a Face Card or win the trick.', tag: 'z8q3_silver_knight' },
      2: { name: 'Glory', ability: 'Twilight Aura: All opponents\' trick cards get -2 numeric value (min 1) this trick.', acting: 'Use Twilight Aura and win the trick.', tag: 'z8q2_glory' },
      1: { name: 'Hand of God', ability: 'Sever: Destroy target opponent\'s Bag card, cancel active Laws, and gain +2 trick value.', acting: 'Use Sever and win the trick.', tag: 'z8q1_hand_of_god' }
    }
  },
  {
    id: 9, arcana: 'The Hermit', lotm: 'White Tower (Reader)', lever: 'Hand Deduction & Prediction',
    playstyle: 'Information mastery: deduces hidden Suits, copies revealed Suits, predicts plays, and scries the Deck.',
    chaosTag: 'ch_9_hermit', chaosTiming: 'Anytime', chaosDesc: 'Take the top card from the Grave into your Hand (before recycling 9).',
    seqs: {
      9: { name: 'Reader', ability: 'Speed Read: Peek at the top card of the Deck; keep it on top or move it to the bottom of the Deck.', acting: 'Use Speed Read and win a trick, win Suit-Guess Gamble, or draft Trump.', tag: 'z9q9_reader' },
      8: { name: 'Student of Ratiocination', ability: 'Deduce: Reveal 1 random card from target opponent\'s Hand and top of Deck—you take one, opponent takes the other.', acting: 'Use Deduce and play/tuck the gained card or win the trick.', tag: 'z9q8_student_of_ratiocination' },
      7: { name: 'Detective', ability: 'Deduction: Name a Suit and reveal 2 random cards from target opponent\'s Hand—if that Suit is among them, draw 1 card.', acting: 'Use Deduction and guess the Suit right or win the trick.', tag: 'z9q7_detective' },
      6: { name: 'Polymath', ability: 'Imitate: Copy and immediately trigger target opponent\'s current Sequence Ability.', acting: 'Use Imitate and win the trick (or end the round with 4+ Hand cards).', tag: 'z9q6_polymath' },
      5: { name: 'Mysticism Magister', ability: 'Spell Analysis: Draw 2 cards from the Deck, then place 1 card from your Hand on the bottom of the Deck.', acting: 'Use Spell Analysis and play a Pentacle/Cup or win the trick.', tag: 'z9q5_mysticism_magister' },
      4: { name: 'Prophet', ability: 'Foresight: Peek at top 2 of Deck and gain +2 trick value this round.', acting: 'Use Foresight and win the trick.', tag: 'z9q4_prophet' },
      3: { name: 'Cognizer', ability: 'Knowledge Lock: Reveal target opponent\'s entire Hand; copy the Suit of any revealed card for your trick play this round.', acting: 'Use Knowledge Lock and play the copied Suit or win the trick.', tag: 'z9q3_cognizer' },
      2: { name: 'Wisdom Angel', ability: 'Omniscient Insight: Reveal target opponent\'s Hand and name a Suit; if that opponent plays that Suit, you win this trick!', acting: 'Use Omniscient Insight and win the trick.', tag: 'z9q2_wisdom_angel' },
      1: { name: 'Omniscient Eye', ability: 'Omniscient Eye: Scry top 3 cards of Deck—take 1 into Hand, tuck 1 into Bag, and send 1 to Grave.', acting: 'Use Omniscient Eye and win the trick.', tag: 'z9q1_omniscient_eye' }
    }
  },
  {
    id: 10, arcana: 'Wheel of Fortune', lotm: 'Monster', lever: 'Probability, Pairs & Luck',
    playstyle: 'Fate manipulation: profits from Pairs/Runs, reveals Trump matches, widens Suit-Guess odds, and reboots tricks.',
    chaosTag: 'ch_10_wheel_of_fortune', chaosTiming: 'Anytime', chaosDesc: 'Every player passes 1 card from Hand to the left, then draws 1 card from the Deck.',
    seqs: {
      9: { name: 'Monster', ability: 'Sixth Sense: Peek at top 2 cards of Deck—pick 1 to replace the center Trump Card.', acting: 'Use Sixth Sense and play Trump or win the trick.', tag: 'z10q9_monster' },
      8: { name: 'Robot', ability: 'Precision: If you hold a matching Number Pair or consecutive Run in Hand, draw 2 cards (else draw 1).', acting: 'Use Precision and win the trick (or end with a Pair/Run in Hand).', tag: 'z10q8_robot' },
      7: { name: 'Lucky One', ability: 'Lucky Draw: Your Suit-Guess Gamble lets you pick TWO suits this round (+1 draw).', acting: 'Use Lucky Draw and win a trick or win Suit-Guess Gamble.', tag: 'z10q7_lucky_one' },
      6: { name: 'Calamity Priest', ability: 'Bad Luck: Target opponent discards the top card of the Deck and 1 from Hand.', acting: 'Use Bad Luck to force a Hand discard and win the trick (or end with 3+ Hand cards).', tag: 'z10q6_calamity_priest' },
      5: { name: 'Winner', ability: 'Jackpot: If your played card matches Trump Suit or Number, gain +4 value (max 10).', acting: 'Use Jackpot and trigger the match bonus or win the trick.', tag: 'z10q5_winner' },
      4: { name: 'Misfortune Mage', ability: 'Jinx: Target opponent discards their highest non-10 card; you draw 1 card.', acting: 'Use Jinx to land a Hand hit and play/tuck a gained card or win the trick.', tag: 'z10q4_misfortune_mage' },
      3: { name: 'Chaoswalker', ability: 'Twist of Fate: Swap the Trump Card with the top of the Deck; reveal any Hand cards matching the new Trump Suit and draw that many!', acting: 'Use Twist of Fate and play Trump or win the trick.', tag: 'z10q3_chaoswalker' },
      2: { name: 'Soothsayer', ability: 'Prophecy of Luck: Flip top 2 cards of Deck—keep all even-numbered cards (min 1).', acting: 'Use Prophecy of Luck and play/tuck a gained card or win the trick.', tag: 'z10q2_soothsayer' },
      1: { name: 'Snake of Mercury', ability: 'Reboot: Return all cards played so far in this trick to owners\' Hands and draw 1!', acting: 'Use Reboot and win the trick.', tag: 'z10q1_snake_of_mercury' }
    }
  },
  {
    id: 11, arcana: 'Justice', lotm: 'Visionary (Spectator)', lever: 'Hand Size & Secret Influence',
    playstyle: 'Quiet control: thrives when uninvolved, reads Hands, plants hypnotic swaps, and scripts trick winners.',
    chaosTag: 'ch_11_justice', chaosTiming: 'Anytime', chaosDesc: 'Player with the most Hand cards gives 1 card to the player with the fewest.',
    seqs: {
      9: { name: 'Spectator', ability: 'Observe: Draw 1 card if you have not played a Sword or Wand this round.', acting: 'Use Observe and end the round without being targeted by Swords/Wands.', tag: 'z11q9_spectator' },
      8: { name: 'Telepathist', ability: 'Read Mind: Reveal 2 random cards in target opponent\'s Hand; draw 1 card if any revealed card matches Trump Suit.', acting: 'Use Read Mind and reveal a Trump card or win the trick.', tag: 'z11q8_telepathist' },
      7: { name: 'Psychiatrist', ability: 'Frenzy: Force target opponent to discard 1 card from Hand (triggers no Queen).', acting: 'Use Frenzy to force a discard and win the trick (or end untargeted).', tag: 'z11q7_psychiatrist' },
      6: { name: 'Hypnotist', ability: 'Hypnotic Cue: Steal 1 random card from target opponent if they hold 5+ cards (else draw 1).', acting: 'Use Hypnotic Cue and win the trick (or end the round with 4+ Hand cards).', tag: 'z11q6_hypnotist' },
      5: { name: 'Dreamwalker', ability: 'Dream Swap: Secretly swap 1 card in your Bag with 1 card in target opponent\'s Bag.', acting: 'Use Dream Swap and end the round with 2+ Bag cards & 0 Bag losses.', tag: 'z11q5_dreamwalker' },
      4: { name: 'Manipulator', ability: 'Virtual Persona: Reveal 1 card from every opponent\'s Hand; richest opponent discards 1.', acting: 'Use Virtual Persona to force a discard and win the trick (or hold most Hand cards).', tag: 'z11q4_manipulator' },
      3: { name: 'Dream Weaver', ability: 'False Lead: Reduce target opponent\'s trick value by -3 this trick.', acting: 'Use False Lead and win the trick or make the weakened rival lose.', tag: 'z11q3_dream_weaver' },
      2: { name: 'Discerner', ability: 'Discern: Reveal target opponent\'s Hand and swap 1 of your Hand cards with their Trump-suited card (or random).', acting: 'Use Discern and play/tuck the swapped card or win the trick.', tag: 'z11q2_discerner' },
      1: { name: 'Author', ability: 'Reasonable Development: Declare the winner of this trick before resolution; if true, tuck the center Trump Card into your Bag!', acting: 'Script the trick winner correctly, or use Author & end with 3 Bag cards.', tag: 'z11q1_author' }
    }
  },
  {
    id: 12, arcana: 'The Hanged Man', lotm: 'Secrets Suppliant', lever: 'Self-Sacrifice & Substitution',
    playstyle: 'Dark sacrifice: voluntarily burns Hand/Bag cards for explosive draws, Grazing wildcards, and Grave pulls.',
    chaosTag: 'ch_12_hanged_man', chaosTiming: 'Anytime', chaosDesc: 'Discard 2 Hand cards to immediately tuck the top 2 cards of the Deck into your Bag.',
    seqs: {
      9: { name: 'Secrets Suppliant', ability: 'Listen: Discard 1 card from Hand to draw 2 cards from the Deck.', acting: 'Sacrifice a Hand card via Listen and tuck a Bag card or win the trick.', tag: 'z12q9_secrets_suppliant' },
      8: { name: 'Listener', ability: 'Whispers: Discard 1 Hand card to take any 1 card from the top 4 of the Grave (and draw 1 if ≤3 Hand).', acting: 'Use Whispers to pull from Grave and play/tuck it or win the trick.', tag: 'z12q8_listener' },
      7: { name: 'Shadow Ascetic', ability: 'Shadow Hide: Discard 1 Hand card to dodge all attacks this round AND draw 1 card at round end.', acting: 'Use Shadow Hide and end the round taking 0 Hand or Bag losses.', tag: 'z12q7_shadow_ascetic' },
      6: { name: 'Rose Bishop', ability: 'Flesh & Blood: Discard 1 Hand card to pull any 1 numbered card from top 5 of Grave directly into your Bag (else draw 1).', acting: 'Use Flesh & Blood and end the round holding 2+ Bag cards.', tag: 'z12q6_rose_bishop' },
      5: { name: 'Shepherd', ability: 'Grazing: Pull top card of Grave into Hand, draw 1 if ≤3 Hand, and gain ±2 Ascension Math leeway this turn.', acting: 'Use Grazing and play/tuck the grazed card, ascend with leeway, or win the trick.', tag: 'z12q5_shepherd' },
      4: { name: 'Black Knight', ability: 'Dark Substitution: Discard 1 Hand card (draw 1 if ≤3 Hand) to gain +2 trick value and let 1 Bag card act as a Wildcard for Ascension math this turn.', acting: 'Use Dark Substitution and end the round holding 2+ Bag cards.', tag: 'z12q4_black_knight' },
      3: { name: 'Trinity Templar', ability: 'Blood Ritual: Discard 1 Hand card to force EVERY opponent to discard 1 card and draw 2 cards.', acting: 'Use Blood Ritual to land a discard and win the trick (or end with 3+ Hand cards).', tag: 'z12q3_trinity_templar' },
      2: { name: 'Profane Presbyter', ability: 'Degenerate: Discard 1 Hand card to draw 1 and turn your next trick card into a Trump 10!', acting: 'Use Degenerate and win the trick.', tag: 'z12q2_profane_presbyter' },
      1: { name: 'Dark Angel', ability: 'Shadow Dominion: Discard 1 Hand card to pull a Major Arcana from Grave (or draw 2).', acting: 'Play a Major Arcana Chaos Event, or use Shadow Dominion & win the trick.', tag: 'z12q1_dark_angel' }
    }
  },
  {
    id: 13, arcana: 'Death', lotm: 'Corpse Collector', lever: 'The Graveyard Zone',
    playstyle: 'Necromancy: mills & orders the Grave, draws bonus power from top Grave suit, and harvests undead reserves.',
    chaosTag: 'ch_13_death', chaosTiming: 'Anytime', chaosDesc: 'Destroy 1 random face-down card from EVERY player\'s Bag (before recycling 13).',
    seqs: {
      9: { name: 'Corpse Collector', ability: 'Clue Inspection: Reveal the top 3 cards of the Deck, put them in the Grave in any order, and gain +2 trick value when matching the top Grave Suit.', acting: 'Use Clue Inspection and match the top Grave Suit or win the trick.', tag: 'z13q9_corpse_collector' },
      8: { name: 'Gravedigger', ability: 'Exhume: Swap 1 card in your Hand with the top card of the Grave.', acting: 'Use Exhume and play/tuck the exhumed card or win the trick.', tag: 'z13q8_gravedigger' },
      7: { name: 'Spirit Medium', ability: 'Spirit Channel: Pull any Face Card from the Grave into your Hand (else top Grave).', acting: 'Use Spirit Channel and play a Face Card, play the pulled card, or win the trick.', tag: 'z13q7_spirit_medium' },
      6: { name: 'Spirit Guide', ability: 'Soul Harvest: Pull 1 card from Grave and draw 1 if Grave has 4+ cards.', acting: 'Use Soul Harvest when Grave has 4+ cards & use it, or win the trick.', tag: 'z13q6_spirit_guide' },
      5: { name: 'Gatekeeper', ability: 'Underworld Gate: Pull any Minor Arcana matching the Trump Suit from Grave into Hand.', acting: 'Use Underworld Gate and play Trump, use the pulled card, or win the trick.', tag: 'z13q5_gatekeeper' },
      4: { name: 'Undying', ability: 'Revive: Draw 2 cards from the Grave into your Hand (prevents losing a turn!).', acting: 'Use Revive and win the trick (or end the round with 4+ Hand cards).', tag: 'z13q4_undying' },
      3: { name: 'Ferryman', ability: 'River of Darkness: Swap 1 random card in target opponent\'s Bag with top of Grave.', acting: 'Use River of Darkness and win the trick (or end with 2+ Bag cards).', tag: 'z13q3_ferryman' },
      2: { name: 'Death Consul', ability: 'Pale Decree: Gain +1 trick value for every 3 cards in the Grave (max +3).', acting: 'Use Pale Decree and win the trick.', tag: 'z13q2_death_consul' },
      1: { name: 'Pale Emperor', ability: 'Enslave the Dead: Move up to 2 numbered cards from Grave directly into your Bag!', acting: 'Use Enslave the Dead and end with 2+ Bag cards & 0 Bag losses.', tag: 'z13q1_pale_emperor' }
    }
  },
  {
    id: 14, arcana: 'Temperance', lotm: 'Chained (Prisoner)', lever: 'Restraint & Burst Turns',
    playstyle: 'Delayed power: vows Restraint for draws, possesses rival plays, hardens defense, and unchains massive Bags.',
    chaosTag: 'ch_14_temperance', chaosTiming: 'Trick', chaosDesc: 'Cancel the Suit Action or King/10/Ace effect of the Minor Arcana card just played.',
    seqs: {
      9: { name: 'Prisoner', ability: 'Restraint: Vow to play no Sword or Wand attack this round and immediately draw 2 cards from the Deck.', acting: 'Use Restraint and end the round without playing a Sword or Wand attack.', tag: 'z14q9_prisoner' },
      8: { name: 'Lunatic', ability: 'Frenzy Burst: Your next Sword or Wand this round hits TWICE!', acting: 'Resolve a doubled Sword/Wand attack, or use Frenzy Burst & win the trick.', tag: 'z14q8_lunatic' },
      7: { name: 'Werewolf', ability: 'Bloodlust: Gain +2 trick value (+3 if ≤4 Hand, max 9); draw 1 card if you win the trick.', acting: 'Use Bloodlust and win the trick.', tag: 'z14q7_werewolf' },
      6: { name: 'Zombie', ability: 'Hardened Skin: Bag is immune to Swords valued ≤6 this round; draw 1 card.', acting: 'Use Hardened Skin and end the round losing 0 Bag cards.', tag: 'z14q6_zombie' },
      5: { name: 'Wraith', ability: 'Possession: Target opponent must play a random card into this trick; if they lose, you draw 1 card.', acting: 'Use Possession and win the trick or make the possessed foe lose.', tag: 'z14q5_wraith' },
      4: { name: 'Puppet', ability: 'Curse Doll: Destroy 1 Bag card & force 1 Hand discard from target opponent.', acting: 'Use Curse Doll to land a hit and win the trick (or end with 3+ Hand cards).', tag: 'z14q4_puppet' },
      3: { name: 'Disciple of Silence', ability: 'Silence: Disable target opponent\'s Suit Action & Sequence Ability this round and draw 1 card.', acting: 'Use Silence and win the trick.', tag: 'z14q3_disciple_of_silence' },
      2: { name: 'Ancient Bane', ability: 'Curse of Restraint: Every opponent with 5+ Hand cards discards 1; gain +2 trick value.', acting: 'Use Curse of Restraint and win the trick.', tag: 'z14q2_ancient_bane' },
      1: { name: 'Abomination', ability: 'Unchained: Draw 1 card and tuck up to 2 extra cards from Hand into Bag (Bag limit raised to 5!).', acting: 'Use Unchained and win the trick (or end the round with 3+ Bag cards).', tag: 'z14q1_abomination' }
    }
  },
  {
    id: 15, arcana: 'The Devil', lotm: 'Abyss (Criminal)', lever: 'Turn-Skip & Hand Starvation',
    playstyle: 'Attrition & corruption: tempts rivals with lose-lose choices, drains Hands, and punishes low-hand foes.',
    chaosTag: 'ch_15_devil', chaosTiming: 'Anytime', chaosDesc: 'Every opponent must either discard 1 card from Hand or destroy 1 from Bag.',
    seqs: {
      9: { name: 'Criminal', ability: 'Cold-Blooded: Force target opponent to discard their highest numbered Hand card.', acting: 'Use Cold-Blooded to force a discard and win the trick or play an attack.', tag: 'z15q9_criminal' },
      8: { name: 'Unwinged Angel', ability: 'Danger Sense: Shield your Hand & Bag from the next attack this round.', acting: 'Block an attack, or use Danger Sense & end with 0 Hand/Bag losses.', tag: 'z15q8_unwinged_angel' },
      7: { name: 'Serial Killer', ability: 'Blood Trail: Destroy 1 Bag card from target opponent (2 if they have ≤3 Hand cards).', acting: 'Use Blood Trail to destroy a Bag card and win the trick (or leave a rival ≤4 Hand).', tag: 'z15q7_serial_killer' },
      6: { name: 'Devil', ability: 'Desire: Steal 1 random Hand card from target opponent (or destroy 1 Bag card if empty).', acting: 'Use Desire and play/tuck the stolen card, destroy a Bag card, or win the trick.', tag: 'z15q6_devil' },
      5: { name: 'Desire Apostle', ability: 'Temptation: Target opponent chooses — discard 1 Hand card OR let you draw 2 cards from the Deck.', acting: 'Use Temptation and win the trick (or end the round with 3+ Hand cards).', tag: 'z15q5_desire_apostle' },
      4: { name: 'Demon', ability: 'Abyssal Filth: Every opponent holding >5 Hand cards discards down to 5 immediately.', acting: 'Use Abyssal Filth and force a discard or win the trick.', tag: 'z15q4_demon' },
      3: { name: 'Blatherer', ability: 'Demonic Ravings: Target opponent discards 1 random card from Hand (2 if holding 5+ cards).', acting: 'Use Demonic Ravings to force a discard and win the trick (or leave a rival ≤3 Hand).', tag: 'z15q3_blatherer' },
      2: { name: 'Bloody Archduke', ability: 'Massacre: Discard 1 Hand card to destroy 1 Bag card from every opponent with ≤5 Hand.', acting: 'Use Massacre to destroy a Bag card and win the trick (or end with 3+ Hand cards).', tag: 'z15q2_bloody_archduke' },
      1: { name: 'Filthy Monarch', ability: 'Corruption: Target opponent discards 2 cards; if they hit 0 cards, you draw 2 & tuck 1!', acting: 'Use Corruption to force a discard and force a skip, leave rival ≤2 Hand, or win the trick.', tag: 'z15q1_filthy_monarch' }
    }
  },
  {
    id: 16, arcana: 'The Tower', lotm: 'Paragon (Savant)', lever: 'Face Cards & Alchemy Math',
    playstyle: 'Alchemy & artifacts: subtracts Bag math, alloys Bag Face Cards into wildcards, and forges trick Artifacts.',
    chaosTag: 'ch_16_tower', chaosTiming: 'Trick', chaosDesc: 'Destroy the center Trump Card and replace it with the top card in the Grave.',
    seqs: {
      9: { name: 'Savant', ability: 'Precision Math: You may SUBTRACT Bag card values when ascending this turn (e.g. 9-1=8).', acting: 'Use Precision Math and play a Pentacle, win the trick, or end with 2+ Bag cards.', tag: 'z16q9_savant' },
      8: { name: 'Archaeologist', ability: 'Excavate: Look at bottom 3 cards of Deck and draw 1 into Hand.', acting: 'Use Excavate and play/tuck the excavated card or win the trick.', tag: 'z16q8_archaeologist' },
      7: { name: 'Appraiser', ability: 'Appraise: Draw 1 card (2 if you hold a Face Card in Hand).', acting: 'Use Appraise and play a Face Card (or end the round with 4+ Hand cards).', tag: 'z16q7_appraiser' },
      6: { name: 'Artisan', ability: 'Forge Artifact: Gain +2 trick value if holding a Face Card (else +1, max 9) and draw 1 card.', acting: 'Use Forge Artifact and win the trick (or end untouched holding a Face Card).', tag: 'z16q6_artisan' },
      5: { name: 'Astronomer', ability: 'Star Alignment: Your 10s count as Aces, and your Aces count as any Number (1–9) in Bag!', acting: 'Use Star Alignment and play a 10/Ace or win the trick.', tag: 'z16q5_astronomer' },
      4: { name: 'Alchemist', ability: 'Philosopher\'s Alloy: 1 Face Card in your Bag acts as a wildcard Number (1–9) for Ascension Math this turn!', acting: 'Use Philosopher\'s Alloy while holding a Face Card in Bag or win the trick.', tag: 'z16q4_alchemist' },
      3: { name: 'Arcane Scholar', ability: 'Sealed Armory: Pull any Face Card from the Grave into your Hand (else draw 1).', acting: 'Use Sealed Armory and play a Face Card or win the trick.', tag: 'z16q3_arcane_scholar' },
      2: { name: 'Knowledge Moor', ability: 'Master Blueprint: Your Kings can win tricks (value 10) AND reveal/steal!', acting: 'Use Master Blueprint and play a King or win the trick.', tag: 'z16q2_knowledge_moor' },
      1: { name: 'Illuminator', ability: 'Civilization\'s Light: You may Ascend using cards directly from your Hand this turn!', acting: 'Use Civilization\'s Light and win the trick (or end with 4+ Hand cards).', tag: 'z16q1_illuminator' }
    }
  },
  {
    id: 17, arcana: 'The Star', lotm: 'Darkness (Sleepless)', lever: 'Turn Order & Concealment',
    playstyle: 'Concealment: excels playing last, pacifies rival Suit Actions, conceals Bags, and erases presence.',
    chaosTag: 'ch_17_star', chaosTiming: 'Anytime', chaosDesc: 'Secretly inspect target opponent\'s Bag and draw 1 card from the Deck.',
    seqs: {
      9: { name: 'Sleepless', ability: 'Night Owl: Draw 1 card from the Deck (+1 trick value if playing last).', acting: 'Use Night Owl and play last in the trick or win the trick.', tag: 'z17q9_sleepless' },
      8: { name: 'Midnight Poet', ability: 'Lullaby: Put target opponent\'s highest card to sleep (they discard 1, draw 1).', acting: 'Use Lullaby and win the trick (or end with more Hand cards than a rival).', tag: 'z17q8_midnight_poet' },
      7: { name: 'Nightmare', ability: 'Pull into Dream: Force target opponent to discard 1 random card from Hand.', acting: 'Use Pull into Dream to force a discard and play last or win the trick.', tag: 'z17q7_nightmare' },
      6: { name: 'Soul Assurer', ability: 'Pacify: Turn target opponent\'s next Suit Action into a neutral play, and gain +1 trick value if playing last.', acting: 'Pacify a rival Suit Action, or use Pacify & win the trick.', tag: 'z17q6_soul_assurer' },
      5: { name: 'Spirit Warlock', ability: 'Concealment: Conceal your Bag—immune to Swords, peeks & swaps this round.', acting: 'Use Concealment and end the round losing 0 Bag cards.', tag: 'z17q5_spirit_warlock' },
      4: { name: 'Nightwatcher', ability: 'Horror Aura: Gain +2 trick value and reverse turn priority for ties.', acting: 'Use Horror Aura and win the trick.', tag: 'z17q4_nightwatcher' },
      3: { name: 'Horror Bishop', ability: 'Sleep of Concealment: Lock target opponent from Ascending this round.', acting: 'Use Sleep of Concealment and win the trick (or end with 0 Bag losses).', tag: 'z17q3_horror_bishop' },
      2: { name: 'Servant of Concealment', ability: 'Erase Presence: Your next played trick card ignores Leading Suit & counts as Trump (+1 draw if playing last).', acting: 'Use Erase Presence and win the trick.', tag: 'z17q2_servant_of_concealment' },
      1: { name: 'Knight of Misfortune', ability: 'Eternal Night: Every opponent discards 1 card; if you win the trick, draw 2!', acting: 'Use Eternal Night and win the trick.', tag: 'z17q1_knight_of_misfortune' }
    }
  },
  {
    id: 18, arcana: 'The Moon', lotm: 'Moon (Apothecary)', lever: 'Bag Swaps & Elixirs',
    playstyle: 'Fluid alchemy: swaps Hand/Bag/Grave, drains sanguine vitality from rival Bags, and beckons Face Card spirits.',
    chaosTag: 'ch_18_moon', chaosTiming: 'Anytime', chaosDesc: 'Shuffle all face-down cards from every player\'s Bag together and deal back equally.',
    seqs: {
      9: { name: 'Apothecary', ability: 'Herbalism: Swap 1 card in your Hand with 1 card in your Bag (+1 draw if ≤3 Hand).', acting: 'Use Herbalism and play the swapped card (or end with 1+ Bag card & 0 Bag losses).', tag: 'z18q9_apothecary' },
      8: { name: 'Beast Tamer', ability: 'Familiar: Draw 1 card from top of Grave (or Deck); if it is a Cup or Face Card, draw 1 extra card.', acting: 'Use Familiar and play the gained card, play a Cup/Face Card, or win the trick.', tag: 'z18q8_beast_tamer' },
      7: { name: 'Vampire', ability: 'Sanguine Drain: Reveal 1 card in target opponent\'s Bag; if it\'s a Number card, gain +2 trick value & draw 1 (if Cup, draw 2!).', acting: 'Use Sanguine Drain and win the trick (or reveal a Number & end with 3+ Hand).', tag: 'z18q7_vampire' },
      6: { name: 'Potions Professor', ability: 'Brew Elixir: Tuck 1 extra card from Hand into Bag (up to 3); reveal a Cup in Hand to draw 2 cards.', acting: 'Use Brew Elixir and draw via Cup reveal (or end with 2+ Bag cards).', tag: 'z18q6_potions_professor' },
      5: { name: 'Scarlet Scholar', ability: 'Full Moon: Your Cups count as the Trump Suit this trick!', acting: 'Use Full Moon and play a Cup or win the trick.', tag: 'z18q5_scarlet_scholar' },
      4: { name: 'Shaman King', ability: 'Moonlight Swap: Swap 1 card in your Bag with the top card of the Grave.', acting: 'Use Moonlight Swap and end with 2+ Bag cards & 0 Bag losses.', tag: 'z18q4_shaman_king' },
      3: { name: 'High Summoner', ability: 'Spirit World Pact: Peek at the top 4 cards of the Deck—take all Face Cards into Hand and put the rest back on top in order.', acting: 'Use Spirit World Pact and play a Face Card (or end with 4+ Hand cards).', tag: 'z18q3_high_summoner' },
      2: { name: 'Life-Giver', ability: 'Vitality: Draw 2 cards from the Deck (3 if you have ≤3 Hand cards).', acting: 'Use Vitality and end the round holding 4+ Hand cards.', tag: 'z18q2_life_giver' },
      1: { name: 'Beauty Goddess', ability: 'Crimson Moon: Steal 1 Bag card from target opponent and draw 1 from Deck.', acting: 'Use Crimson Moon and play/tuck a gained card or win the trick.', tag: 'z18q1_beauty_goddess' }
    }
  },
  {
    id: 19, arcana: 'The Sun', lotm: 'Sun (Bard)', lever: 'Purification & Contracts',
    playstyle: 'Radiant control: refills hands via mutual pacts, purifies traps/debuffs, and boosts Cups and Pentacles.',
    chaosTag: 'ch_19_sun', chaosTiming: 'Anytime', chaosDesc: 'Draw 1 card from the Deck, and immediately tuck 1 extra card into your Bag.',
    seqs: {
      9: { name: 'Bard', ability: 'Inspire: You and target opponent each draw 1 card from the Deck.', acting: 'Use Inspire and win the trick (or end the round with 4+ Hand cards).', tag: 'z19q9_bard' },
      8: { name: 'Light Suppliant', ability: 'Flash of Light: Reveal top of Deck—draw it (+1 more if it is a Cup or Pentacle).', acting: 'Use Flash of Light and play a Cup/Pentacle or win the trick.', tag: 'z19q8_light_suppliant' },
      7: { name: 'Solar High Priest', ability: 'Purify: Shield yourself from traps & debuffs this round.', acting: 'Use Purify and end the round taking 0 Hand or Bag losses.', tag: 'z19q7_solar_high_priest' },
      6: { name: 'Notary', ability: 'Notarized Pact: Swap 1 card with target opponent; both of you draw 1 extra card.', acting: 'Use Notarized Pact and play/tuck the traded card or win the trick.', tag: 'z19q6_notary' },
      5: { name: 'Priest of Light', ability: 'Sun\'s Protection: Your Hand cannot drop below 3 cards this round (draw 1 if ≤4 Hand).', acting: 'Use Sun\'s Protection and end the round holding 4+ Hand cards.', tag: 'z19q5_priest_of_light' },
      4: { name: 'Unshadowed', ability: 'Unshadowed Spear: Destroy 1 Bag card from target opponent (ignores Page Traps!).', acting: 'Use Unshadowed Spear to destroy a Bag card and win the trick (or lose 0 Bag cards).', tag: 'z19q4_unshadowed' },
      3: { name: 'Justice Mentor', ability: 'Radiant Law: Clear negative locks on you and every player draws 1 card.', acting: 'Use Radiant Law and win the trick (or end with 4+ Hand cards).', tag: 'z19q3_justice_mentor' },
      2: { name: 'Lightseeker', ability: 'Blazing Sun: Your Cups & Pentacles gain +3 trick value (max 9) this round.', acting: 'Use Blazing Sun and win the trick.', tag: 'z19q2_lightseeker' },
      1: { name: 'White Angel', ability: 'Purification Halo: Draw 2 cards and clear all opponent round buffs.', acting: 'Use Purification Halo and win the trick holding 4+ Hand cards.', tag: 'z19q1_white_angel' }
    }
  },
  {
    id: 20, arcana: 'Judgement', lotm: 'Justiciar (Arbiter)', lever: 'Prohibition & Laws',
    playstyle: 'Strict order: declares Forbidden Suits/Face Cards/Abilities, taxes rule-breakers, and enforces raw number tricks.',
    chaosTag: 'ch_20_judgement', chaosTiming: 'Anytime', chaosDesc: 'Every opponent with cards in their Bag must return 1 random Bag card to their Hand.',
    seqs: {
      9: { name: 'Arbiter', ability: 'Authority: Gain +1 trick value; draw 1 card if you play Trump Suit this trick.', acting: 'Use Authority and play Leading Suit, play Trump, or win the trick.', tag: 'z20q9_arbiter' },
      8: { name: 'Sheriff', ability: 'Track: Peek at target opponent\'s Hand and draw 1 card from Deck.', acting: 'Use Track and draft Trump, play Trump, or win the trick.', tag: 'z20q8_sheriff' },
      7: { name: 'Interrogator', ability: 'Psychic Piercing: Force target opponent to discard 1 card (if they have Trump Suit, they lose 2).', acting: 'Use Psychic Piercing to force 2 discards, or force 1 & win the trick.', tag: 'z20q7_interrogator' },
      6: { name: 'Judge', ability: 'Prohibition: Forbid a Suit this trick (anyone playing it gives you 1 Hand card!), gain +1 trick value, and draw 1 if ≤4 Hand.', acting: 'Tax a rule-breaker with Prohibition, or use Prohibition & win the trick.', tag: 'z20q6_judge' },
      5: { name: 'Disciplinary Paladin', ability: 'Punishment: Forbid 10-overrides & Face Cards for opponents this round, gain +1 trick value, and draw 1 card.', acting: 'Use Punishment and win the trick (or end taking 0 Hand/Bag losses).', tag: 'z20q5_disciplinary_paladin' },
      4: { name: 'Imperative Mage', ability: 'Deprivation: Disable target opponent\'s Sequence Ability for this round and draw 1.', acting: 'Use Deprivation and win the trick.', tag: 'z20q4_imperative_mage' },
      3: { name: 'Chaos Hunter', ability: 'Order Restored: Cancel Trump overrides and draw 1 card from Deck.', acting: 'Use Order Restored and win the trick.', tag: 'z20q3_chaos_hunter' },
      2: { name: 'Balancer', ability: 'Balance of Power: Every opponent with more Hand cards than you discards down to match (max 2).', acting: 'Use Balance of Power and end the round tied for or holding most Hand cards.', tag: 'z20q2_balancer' },
      1: { name: 'Hand of Order', ability: 'Supreme Verdict: Cancel Trump Suit & 10s this trick, and gain +2 trick value!', acting: 'Use Supreme Verdict and win the trick.', tag: 'z20q1_hand_of_order' }
    }
  },
  {
    id: 21, arcana: 'The World', lotm: 'Mother (Planter)', lever: 'Bag Cultivation & Growth',
    playstyle: 'Patient cultivation: grows Bag card values over time, expands Bag capacity, mutates Ascension Math, and shields a full Bag.',
    chaosTag: 'ch_21_world', chaosTiming: 'Trick', chaosDesc: 'Immediately end the trick boost—gain +3 trick value (max 10) to seize the trick right now.',
    seqs: {
      9: { name: 'Planter', ability: 'Sow: Cultivate your Bag—all your Bag cards gain +1 leeway for Ascension Math!', acting: 'Use Sow and end the round with 1+ Bag card & 0 Bag losses.', tag: 'z21q9_planter' },
      8: { name: 'Doctor', ability: 'Heal: Recover the top card of the Grave into your Hand and shield Hand once.', acting: 'Use Heal and play the recovered card (or end with 0 Hand losses).', tag: 'z21q8_doctor' },
      7: { name: 'Harvest Priest', ability: 'Bountiful Harvest: Draw 2 cards if your Bag has 3 cards (else draw 1).', acting: 'Use Bountiful Harvest and end the round holding 2+ Bag cards.', tag: 'z21q7_harvest_priest' },
      6: { name: 'Biologist', ability: 'Crossbreed: Raise your Bag limit to 4 this round and gain +1 trick value per Bag card (max +4).', acting: 'Use Crossbreed and win the trick (or end with 3+ Bag cards).', tag: 'z21q6_biologist' },
      5: { name: 'Druid', ability: 'Life\'s Shield: Shield your Hand from Wands/Kings this round.', acting: 'Use Life\'s Shield and block an attack, play a Pentacle, or lose 0 Hand cards.', tag: 'z21q5_druid' },
      4: { name: 'Classical Alchemist', ability: 'Mutate: Adjust your Bag Ascension sum by ±2 this turn.', acting: 'Use Mutate and end the round holding 2+ Bag cards.', tag: 'z21q4_classical_alchemist' },
      3: { name: 'Pallbearer', ability: 'Cycle of Life: Move the top Minor Arcana from Grave directly into your Bag.', acting: 'Use Cycle of Life and end with 2+ Bag cards & 0 Bag losses.', tag: 'z21q3_pallbearer' },
      2: { name: 'Desolate Matriarch', ability: 'Overgrowth: Tuck 1 extra card from Hand into Bag immediately.', acting: 'Use Overgrowth and end the round holding 3+ Bag cards.', tag: 'z21q2_desolate_matriarch' },
      1: { name: 'Naturewalker', ability: 'World Tree: Bag is completely immune this round AND gains ±2 Ascension leeway!', acting: 'Use World Tree and win a trick with 2+ Bag cards (or end with 3+ Bag cards).', tag: 'z21q1_naturewalker' }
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
