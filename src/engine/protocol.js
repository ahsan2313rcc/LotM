/**
 * Unified LoTM Netlist Command Protocol:
 *   - parseCommand(cmdStr)      : Parse any single-line Human/AI netlist command
 *   - getLegalCommands(state)   : Enumerate legal netlist commands for the current acting/waiting seat
 *   - fogNetlistForSeat(lines, viewerSeat) : Apply display/observation fog of war
 */
import {
  PATHWAYS,
  SUITS,
  TARGETED_ABILITY_TAGS,
  TARGETED_CHAOS_TAGS
} from '../data/constants.js';
import { cardCode, cardShortName, suitCode } from '../utils/cards.js';
import { checkAscensionMath, getHandLimit } from '../utils/rules.js';
import { pCode, fogNetlistText } from '../utils/netlist.js';
import { getActiveOpponents } from './state.js';

const SUIT_BY_CODE = { S: 'swords', W: 'wands', P: 'pentacles', C: 'cups' };

/**
 * Parse a netlist command string into a structured action object.
 *
 * Supported Input Netlist Commands:
 *   Bag Phase:
 *     #1: +/S7                   Tuck S7 from Hand into Bag/Bag
 *     #1: -/S7                   Evict S7 from Bag/Bag to Grave
 *     #1: >D                     Finish Bag phase for seat #1
 *   Draft Phase:
 *     #1: D+W9                   Draft W9 from Center Draft
 *   Trick / Anytime Actions:
 *     #1: z0q9                   Activate Sequence Ability (untargeted)
 *     #1: z3q7(#2)               Activate Sequence Ability targeting #2
 *     #1: !X1                    Invoke Major Arcana Chaos Event (instant/pre-trick)
 *     #1: !X1(#2)                Invoke targeted Major Arcana Chaos Event targeting #2
 *     #1: S6                     Play Minor/Major card into Trick
 *     #1: S6(#2)                 Play targeted Trick card (Sword/Wand/King/targeted Major) targeting #2
 *   Interrupt Reactions (when state.pending.type === 'INTERRUPT'):
 *     ![#2: SN]                  Block with Knight SN
 *     ![#2: WQ]                  Block with Queen WQ
 *     ![#2: FIG(C8↔W4)]          Clown Paper Figurine swap Bag C8 ↔ Hand W4
 *     ![#2: X14] / ![#2: X14(#1)] Instant Major Arcana interrupt
 *     ![#2: z0q8] / ![#2: z3q7(#1)] Instant Sequence Ability interrupt
 *     ![#2: PASS]                Pass interrupt and take hit
 *   Pending Choices (when state.pending is set):
 *     #1: CHO(S4,C2)             Choose card(s) (discard, tuck, grave pick, swap, give, excavate)
 *     #1: CHO(PASS)              Decline optional choice (e.g. Author optional tuck, Plague optional take)
 *     #1: ORD(S10,S6)            Reorder top deck cards (top to bottom)
 *     #1: TOP(keep) | TOP(bot)   Deck top-or-bottom decision (Reader / Astrologer)
 *     #1: FORBID(S)              Judge forbid suit (S/W/P/C)
 *     #1: MODE(skip|disc|hand|bag|swap|keep|opp|top)  Mode choice (Worm/Devil/MysteryPryer/Student)
 *     #1: FIG(C8↔W4)             Hand↔Bag swap (Apothecary / Figurine)
 *   Trick Reward:
 *     #1: ?0                     Claim center Trump Card
 *     #1: ?S | #1: ?S/C          Suit-Guess Gamble (1 suit, or 2 suits with Lucky One)
 *   Ascension & Round End:
 *     #1: @q8(-/S3,-/P5)         Ascend to Sequence 8 spending listed cards
 *     #1: >N                     Done with Ascension phase / proceed
 *     #1: TRIM(-S9,-W2)          End-of-round Hand limit discard
 */
export function parseCommand(raw) {
  const text = String(raw || '').trim();
  if (!text) return { ok: false, error: 'Empty command' };

  // 1. Interrupt command: ![#2: ...]
  const intM = text.match(/^!\[#(\d+):\s*(.+)\]$/);
  if (intM) {
    const seat = parseInt(intM[1], 10) - 1;
    const body = intM[2].trim();
    if (/^PASS$/i.test(body)) {
      return { ok: true, type: 'INTERRUPT_PASS', seat, raw: text };
    }
    const figM = body.match(/^FIG\(([SWPC](?:10|[1-9]|[PNQK])|X\d+)(?:↔|<->|,)([SWPC](?:10|[1-9]|[PNQK])|X\d+)\)$/i);
    if (figM) {
      return { ok: true, type: 'INTERRUPT_FIGURINE', seat, bagCode: figM[1].toUpperCase(), handCode: figM[2].toUpperCase(), raw: text };
    }
    const abM = body.match(/^z(\d+)q(\d+)(?:\(#(\d+)\))?$/i);
    if (abM) {
      return {
        ok: true,
        type: 'INTERRUPT_ABILITY',
        seat,
        pathwayId: parseInt(abM[1], 10),
        seq: parseInt(abM[2], 10),
        targetId: abM[3] ? parseInt(abM[3], 10) - 1 : null,
        raw: text
      };
    }
    const chM = body.match(/^X(\d+)(?:\(#(\d+)\))?$/i);
    if (chM) {
      return {
        ok: true,
        type: 'INTERRUPT_CHAOS',
        seat,
        majorId: parseInt(chM[1], 10),
        targetId: chM[2] ? parseInt(chM[2], 10) - 1 : null,
        raw: text
      };
    }
    const faceM = body.match(/^([SWPC][NQ])$/i);
    if (faceM) {
      return { ok: true, type: 'INTERRUPT_FACE', seat, cardCode: faceM[1].toUpperCase(), raw: text };
    }
    return { ok: false, error: `Unrecognized interrupt command: ${text}` };
  }

  // 2. Standard seated command: #1: ...
  const seatM = text.match(/^#(\d+):\s*(.+)$/);
  if (!seatM) return { ok: false, error: `Command must start with "#seat:" or "![#seat: ...]": ${text}` };
  const seat = parseInt(seatM[1], 10) - 1;
  const body = seatM[2].trim();

  // Phase advance commands
  if (body === '>D') return { ok: true, type: 'BAG_DONE', seat, raw: text };
  if (body === '>N') return { ok: true, type: 'ASCEND_DONE', seat, raw: text };

  // Bag tuck / evict
  const tuckM = body.match(/^\+\/([SWPC](?:10|[1-9]|[PNQK])|X\d+)$/i);
  if (tuckM) return { ok: true, type: 'BAG_TUCK', seat, cardCode: tuckM[1].toUpperCase(), raw: text };

  const evictM = body.match(/^\-\/([SWPC](?:10|[1-9]|[PNQK])|X\d+)$/i);
  if (evictM) return { ok: true, type: 'BAG_EVICT', seat, cardCode: evictM[1].toUpperCase(), raw: text };

  // Draft
  const draftM = body.match(/^D\+([SWPC](?:10|[1-9]|[PNQK])|X\d+)$/i);
  if (draftM) return { ok: true, type: 'DRAFT_PICK', seat, cardCode: draftM[1].toUpperCase(), raw: text };

  // Pending choice commands
  const choM = body.match(/^CHO\(([^)]*)\)$/i);
  if (choM) {
    const inner = choM[1].trim();
    if (/^PASS$/i.test(inner) || inner === '') {
      return { ok: true, type: 'CHOICE_CARDS', seat, cards: [], pass: true, raw: text };
    }
    const cards = inner.split(',').map(x => x.trim().replace(/^[-+/]+/, '').toUpperCase()).filter(Boolean);
    return { ok: true, type: 'CHOICE_CARDS', seat, cards, pass: false, raw: text };
  }

  const ordM = body.match(/^ORD\(([^)]+)\)$/i);
  if (ordM) {
    const cards = ordM[1].split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
    return { ok: true, type: 'CHOICE_REORDER', seat, cards, raw: text };
  }

  const topM = body.match(/^TOP\((keep|bot)\)$/i);
  if (topM) return { ok: true, type: 'CHOICE_TOP_BOTTOM', seat, choice: topM[1].toLowerCase(), raw: text };

  const forbM = body.match(/^FORBID\(([SWPC])\)$/i);
  if (forbM) return { ok: true, type: 'CHOICE_FORBID_SUIT', seat, suit: SUIT_BY_CODE[forbM[1].toUpperCase()], raw: text };

  const suitM = body.match(/^SUIT\(([SWPC])\)$/i);
  if (suitM) return { ok: true, type: 'CHOICE_SUIT', seat, suit: SUIT_BY_CODE[suitM[1].toUpperCase()], raw: text };

  const modeM = body.match(/^MODE\(([a-z0-9_]+)\)$/i);
  if (modeM) return { ok: true, type: 'CHOICE_MODE', seat, mode: modeM[1].toLowerCase(), raw: text };

  const figSwapM = body.match(/^FIG\(([SWPC](?:10|[1-9]|[PNQK])|X\d+)(?:↔|<->|,)([SWPC](?:10|[1-9]|[PNQK])|X\d+)\)$/i);
  if (figSwapM) {
    return { ok: true, type: 'CHOICE_SWAP_BAG_HAND', seat, bagCode: figSwapM[1].toUpperCase(), handCode: figSwapM[2].toUpperCase(), raw: text };
  }

  // Trick reward
  if (body === '?0') return { ok: true, type: 'REWARD_TRUMP', seat, raw: text };
  const gambM = body.match(/^\?([SWPC](?:\/[SWPC])?)$/i);
  if (gambM) {
    const suits = gambM[1].toUpperCase().split('/').map(s => SUIT_BY_CODE[s]).filter(Boolean);
    return { ok: true, type: 'REWARD_GAMBLE', seat, suits, raw: text };
  }

  // Ascension: @q8(-/S3,-/P5) or @q8(-/S3,-P5)
  const ascM = body.match(/^@q(\d+)\(([^)]+)\)$/i);
  if (ascM) {
    const targetSeq = parseInt(ascM[1], 10);
    const cards = ascM[2].split(',').map(x => x.trim().replace(/^[-+/]+/, '').replace(/=\d+$/, '').toUpperCase()).filter(Boolean);
    return { ok: true, type: 'ASCEND', seat, targetSeq, cards, raw: text };
  }

  // End-of-round trim: TRIM(-S9,-W2)
  const trimM = body.match(/^TRIM\(([^)]+)\)$/i);
  if (trimM) {
    const cards = trimM[1].split(',').map(x => x.trim().replace(/^-/, '').toUpperCase()).filter(Boolean);
    return { ok: true, type: 'TRIM_HAND', seat, cards, raw: text };
  }

  // Instant Chaos: !X1 or !X1(#2)
  const chaosM = body.match(/^!X(\d+)(?:\(#(\d+)\))?$/i);
  if (chaosM) {
    return {
      ok: true,
      type: 'CAST_CHAOS',
      seat,
      majorId: parseInt(chaosM[1], 10),
      targetId: chaosM[2] ? parseInt(chaosM[2], 10) - 1 : null,
      raw: text
    };
  }

  // Sequence Ability: z0q9 or z3q7(#2)
  const abM = body.match(/^z(\d+)q(\d+)(?:\(#(\d+)\))?$/i);
  if (abM) {
    return {
      ok: true,
      type: 'CAST_ABILITY',
      seat,
      pathwayId: parseInt(abM[1], 10),
      seq: parseInt(abM[2], 10),
      targetId: abM[3] ? parseInt(abM[3], 10) - 1 : null,
      raw: text
    };
  }

  // Trick Card Play: S6 or S6(#2) or X4 or X1(#2)
  const playM = body.match(/^([SWPC](?:10|[1-9]|[PNQK])|X\d+)(?:\(#(\d+)\))?$/i);
  if (playM) {
    return {
      ok: true,
      type: 'PLAY_TRICK',
      seat,
      cardCode: playM[1].toUpperCase(),
      targetId: playM[2] ? parseInt(playM[2], 10) - 1 : null,
      raw: text
    };
  }

  return { ok: false, error: `Unrecognized command syntax: ${text}` };
}

/**
 * Enumerate all legal netlist commands for the current acting or waiting seat.
 * Both UI controls and AI policies consume this exact structure!
 */
export function getLegalCommands(state) {
  if (!state || state.phase === 'GAME_OVER' || state.winnerId != null) {
    return { seat: null, phase: 'GAME_OVER', pendingType: null, commands: [] };
  }

  const commands = [];

  // 1. Pending interaction takes absolute priority!
  if (state.pending) {
    const pi = state.pending;
    const seat = pi.seat;
    const pl = state.players[seat];
    const sc = pCode(seat);

    if (pi.type === 'INTERRUPT') {
      const handSet = new Set((pl?.hand || []).map(cardCode));
      const faceCodes = (pi.attackType === 'sword' ? (pi.knights || []) : (pi.queens || [])).filter(fc => handSet.has(fc));
      for (const fc of faceCodes) {
        commands.push({ cmd: `![${sc}: ${fc}]`, label: `Block with ${fc}`, category: 'interrupt', meta: { cardCode: fc } });
      }
      if (pi.canFigurine && pl && pl.bag.length > 0 && pl.hand.length > 0) {
        for (const bc of pl.bag) {
          for (const hc of pl.hand) {
            const bCode = cardCode(bc);
            const hCode = cardCode(hc);
            commands.push({
              cmd: `![${sc}: FIG(${bCode}↔${hCode})]`,
              label: `Paper Figurine (${bCode} ↔ ${hCode})`,
              category: 'interrupt',
              meta: { bagCode: bCode, handCode: hCode }
            });
          }
        }
      }
      if (pl && !pl.abilityUsed && pl.seq > 0) {
        const tag = PATHWAYS[pl.pathwayId]?.seqs[pl.seq]?.tag;
        const canPay = !pl.actingDone || pl.hand.length > 0;
        if (canPay && tag) {
          if (TARGETED_ABILITY_TAGS.has(tag) && pi.attackerId != null) {
            commands.push({
              cmd: `![${sc}: z${pl.pathwayId}q${pl.seq}(${pCode(pi.attackerId)})]`,
              label: `Instant Seq ${pl.seq} Ability`,
              category: 'interrupt'
            });
          } else {
            commands.push({
              cmd: `![${sc}: z${pl.pathwayId}q${pl.seq}]`,
              label: `Instant Seq ${pl.seq} Ability`,
              category: 'interrupt'
            });
          }
        }
      }
      for (const mc of (pl?.hand || []).filter(c => c.type === 'major')) {
        const pw = PATHWAYS[mc.majorId];
        const tgt = TARGETED_CHAOS_TAGS.has(pw.chaosTag) && pi.attackerId != null ? `(${pCode(pi.attackerId)})` : '';
        commands.push({ cmd: `![${sc}: X${mc.majorId}${tgt}]`, label: `Instant ${pw.arcana}`, category: 'interrupt' });
      }
      commands.push({ cmd: `![${sc}: PASS]`, label: 'Pass & Take Hit', category: 'interrupt' });
      return { seat, phase: state.phase, pendingType: pi.type, commands };
    }

    if (pi.type === 'DECK_TOP_OR_BOTTOM') {
      commands.push({ cmd: `${sc}: TOP(keep)`, label: `Keep ${pi.card} on Top`, category: 'choice' });
      commands.push({ cmd: `${sc}: TOP(bot)`, label: `Move ${pi.card} to Bottom`, category: 'choice' });
      return { seat, phase: state.phase, pendingType: pi.type, commands };
    }

    if (pi.type === 'DECK_REORDER') {
      const cards = pi.cards || [];
      // Generate all permutations (2! = 2, 3! = 6)
      const perms = [];
      const permute = (arr, cur = []) => {
        if (arr.length === 0) { perms.push(cur); return; }
        for (let i = 0; i < arr.length; i++) {
          permute([...arr.slice(0, i), ...arr.slice(i + 1)], [...cur, arr[i]]);
        }
      };
      permute(cards);
      for (const perm of perms) {
        commands.push({ cmd: `${sc}: ORD(${perm.join(',')})`, label: `Order: ${perm.join(' → ')}`, category: 'choice', meta: { order: perm } });
      }
      return { seat, phase: state.phase, pendingType: pi.type, commands };
    }

    if (pi.type === 'FORBID_SUIT') {
      for (const s of SUITS) {
        commands.push({ cmd: `${sc}: FORBID(${suitCode(s)})`, label: `Forbid ${s}`, category: 'choice', meta: { suit: s } });
      }
      return { seat, phase: state.phase, pendingType: pi.type, commands };
    }

    if (pi.type === 'CHOOSE_SUIT') {
      const list = pi.allowedSuits?.length ? pi.allowedSuits : SUITS;
      for (const s of list) {
        commands.push({ cmd: `${sc}: SUIT(${suitCode(s)})`, label: `Choose ${s}`, category: 'choice', meta: { suit: s } });
      }
      return { seat, phase: state.phase, pendingType: pi.type, commands };
    }

    if (pi.type === 'MODE_CHOICE') {
      for (const opt of pi.options || []) {
        commands.push({ cmd: `${sc}: MODE(${opt.key})`, label: opt.label, category: 'choice', meta: { mode: opt.key } });
      }
      return { seat, phase: state.phase, pendingType: pi.type, commands };
    }

    if (pi.type === 'FIGURINE_SWAP') {
      for (const bc of (pl?.bag || [])) {
        for (const hc of (pl?.hand || [])) {
          const bCode = cardCode(bc);
          const hCode = cardCode(hc);
          commands.push({
            cmd: `${sc}: FIG(${bCode}↔${hCode})`,
            label: `Swap Bag ${bCode} ↔ Hand ${hCode}`,
            category: 'choice',
            meta: { bagCode: bCode, handCode: hCode }
          });
        }
      }
      return { seat, phase: state.phase, pendingType: pi.type, commands };
    }

    if (pi.type === 'CHOOSE_DISCARD' || pi.type === 'CHOOSE_CARD') {
      const cands = pi.candidates || (pl?.hand || []).map(cardCode);
      const need = Math.min(pi.count || 1, cands.length);
      if (pi.optional || need === 0) {
        commands.push({ cmd: `${sc}: CHO(PASS)`, label: 'Pass / Skip', category: 'choice' });
      }
      if (need === 1) {
        for (const code of cands) {
          commands.push({ cmd: `${sc}: CHO(${code})`, label: `Choose ${code}`, category: 'choice', meta: { cards: [code] } });
        }
      } else if (need === 2) {
        for (let i = 0; i < cands.length; i++) {
          for (let j = i + 1; j < cands.length; j++) {
            commands.push({
              cmd: `${sc}: CHO(${cands[i]},${cands[j]})`,
              label: `Choose ${cands[i]}, ${cands[j]}`,
              category: 'choice',
              meta: { cards: [cands[i], cands[j]] }
            });
          }
        }
      } else if (need >= 3) {
        // Provide exact-size subset combinations (capped at 40 for UI ergonomics; parser accepts ANY valid combo!)
        const pickCombos = (start, cur) => {
          if (commands.length >= 40) return;
          if (cur.length === need) {
            commands.push({
              cmd: `${sc}: CHO(${cur.join(',')})`,
              label: `Choose ${cur.join(', ')}`,
              category: 'choice',
              meta: { cards: [...cur] }
            });
            return;
          }
          for (let i = start; i < cands.length; i++) {
            pickCombos(i + 1, [...cur, cands[i]]);
          }
        };
        pickCombos(0, []);
      }
      return { seat, phase: state.phase, pendingType: pi.type, commands };
    }
  }

  // 2. Normal Phase Commands
  const seat = state.activeSeat;
  const pl = state.players[seat];
  if (!pl) return { seat, phase: state.phase, pendingType: null, commands: [] };
  const sc = pCode(seat);
  const opps = getActiveOpponents(state, seat);

  if (state.phase === 'BAG') {
    const maxP = pl.mods?.maxBag || 3;
    if (pl.bag.length < maxP) {
      for (const c of pl.hand) {
        commands.push({ cmd: `${sc}: +/${cardCode(c)}`, label: `Tuck ${cardShortName(c)}`, category: 'bag', meta: { cardCode: cardCode(c) } });
      }
    }
    for (const c of pl.bag) {
      commands.push({ cmd: `${sc}: -/${cardCode(c)}`, label: `Discard Bag ${cardShortName(c)}`, category: 'bag', meta: { cardCode: cardCode(c) } });
    }
    // Any Major Arcana Chaos Event can be invoked anytime (even if Trick-effective)
    for (const c of pl.hand.filter(x => x.type === 'major')) {
      const pw = PATHWAYS[c.majorId];
      if (TARGETED_CHAOS_TAGS.has(pw.chaosTag) && opps.length > 0) {
        for (const o of opps) {
          commands.push({ cmd: `${sc}: !X${c.majorId}(${pCode(o.id)})`, label: `Chaos ${pw.arcana} → ${o.name}`, category: 'chaos' });
        }
      } else {
        commands.push({ cmd: `${sc}: !X${c.majorId}`, label: `Chaos ${pw.arcana}`, category: 'chaos' });
      }
    }
    commands.push({ cmd: `${sc}: >D`, label: 'Finish Bag Phase', category: 'phase' });
    return { seat, phase: state.phase, pendingType: null, commands };
  }

  if (state.phase === 'DRAFT') {
    for (const c of state.centerDraft) {
      commands.push({ cmd: `${sc}: D+${cardCode(c)}`, label: `Draft ${cardShortName(c)}`, category: 'draft', meta: { cardCode: cardCode(c) } });
    }
    for (const c of pl.hand.filter(x => x.type === 'major')) {
      const pw = PATHWAYS[c.majorId];
      if (TARGETED_CHAOS_TAGS.has(pw.chaosTag) && opps.length > 0) {
        for (const o of opps) {
          commands.push({ cmd: `${sc}: !X${c.majorId}(${pCode(o.id)})`, label: `Chaos ${pw.arcana} → ${o.name}`, category: 'chaos' });
        }
      } else {
        commands.push({ cmd: `${sc}: !X${c.majorId}`, label: `Chaos ${pw.arcana}`, category: 'chaos' });
      }
    }
    return { seat, phase: state.phase, pendingType: null, commands };
  }

  if (state.phase === 'TRICK') {
    // Sequence Ability (1/turn)
    if (!pl.abilityUsed && pl.seq > 0 && (!pl.actingDone || pl.hand.length > 0)) {
      const seqObj = PATHWAYS[pl.pathwayId]?.seqs[pl.seq];
      if (seqObj) {
        if (TARGETED_ABILITY_TAGS.has(seqObj.tag) && opps.length > 0) {
          for (const o of opps) {
            commands.push({
              cmd: `${sc}: z${pl.pathwayId}q${pl.seq}(${pCode(o.id)})`,
              label: `Seq ${pl.seq} ${seqObj.name} → ${o.name}`,
              category: 'ability',
              meta: { tag: seqObj.tag, targetId: o.id }
            });
          }
        } else {
          commands.push({
            cmd: `${sc}: z${pl.pathwayId}q${pl.seq}`,
            label: `Seq ${pl.seq} ${seqObj.name}`,
            category: 'ability',
            meta: { tag: seqObj.tag }
          });
        }
      }
    }

    // Instant Chaos (does not consume trick play!)
    for (const c of pl.hand.filter(x => x.type === 'major')) {
      const pw = PATHWAYS[c.majorId];
      if (TARGETED_CHAOS_TAGS.has(pw.chaosTag) && opps.length > 0) {
        for (const o of opps) {
          commands.push({ cmd: `${sc}: !X${c.majorId}(${pCode(o.id)})`, label: `Instant Chaos ${pw.arcana} → ${o.name}`, category: 'chaos' });
        }
      } else {
        commands.push({ cmd: `${sc}: !X${c.majorId}`, label: `Instant Chaos ${pw.arcana}`, category: 'chaos' });
      }
    }

    // Play a card into the Trick (respect Ocean Songster P5S5 forced card if still in Hand)
    const forcedCard = pl.mods?.forcedTrickCardUid
      ? pl.hand.find(c => c.uid === pl.mods.forcedTrickCardUid || cardCode(c) === pl.mods.forcedTrickCardUid)
      : null;
    const playableHand = forcedCard ? [forcedCard] : pl.hand;
    for (const c of playableHand) {
      const code = cardCode(c);
      const needsTarget = c.type === 'major'
        ? TARGETED_CHAOS_TAGS.has(PATHWAYS[c.majorId]?.chaosTag)
        : (c.suit === 'swords' || c.suit === 'wands' || c.rank === 14);
      if (needsTarget && opps.length > 0) {
        for (const o of opps) {
          commands.push({ cmd: `${sc}: ${code}(${pCode(o.id)})`, label: `Play ${cardShortName(c)} → ${o.name}`, category: 'play', meta: { cardCode: code, targetId: o.id } });
        }
      } else {
        commands.push({ cmd: `${sc}: ${code}`, label: `Play ${cardShortName(c)}`, category: 'play', meta: { cardCode: code } });
      }
    }
    return { seat, phase: state.phase, pendingType: null, commands };
  }

  if (state.phase === 'TRICK_REWARD') {
    commands.push({ cmd: `${sc}: ?0`, label: 'Claim Trump Card', category: 'reward' });
    if (state.deck.length > 0) {
      if (pl.mods?.luckyTwoSuits) {
        for (let i = 0; i < SUITS.length; i++) {
          for (let j = i + 1; j < SUITS.length; j++) {
            const pair = `${suitCode(SUITS[i])}/${suitCode(SUITS[j])}`;
            commands.push({ cmd: `${sc}: ?${pair}`, label: `Lucky Gamble ${pair}`, category: 'reward' });
          }
        }
      } else {
        for (const s of SUITS) {
          commands.push({ cmd: `${sc}: ?${suitCode(s)}`, label: `Gamble ${s}`, category: 'reward' });
        }
      }
    }
    return { seat, phase: state.phase, pendingType: null, commands };
  }

  if (state.phase === 'ASCEND') {
    if (!pl.ascendedThisRound && !pl.mods?.ascendLocked && pl.seq > 0) {
      const pool = pl.mods?.handAscend ? [...pl.bag, ...pl.hand] : pl.bag;
      const n = Math.min(pool.length, 10);
      for (let mask = 1; mask < (1 << n); mask++) {
        const sub = [];
        for (let b = 0; b < n; b++) if (mask & (1 << b)) sub.push(pool[b]);
        if (checkAscensionMath(sub, pl.seq, pl.mods).valid) {
          const codes = sub.map(c => (pl.bag.some(x => x.uid === c.uid) ? '-/' : '-') + cardCode(c)).join(',');
          commands.push({
            cmd: `${sc}: @q${pl.seq - 1}(${codes})`,
            label: `Ascend to Seq ${pl.seq - 1} (${sub.map(cardCode).join('+')})`,
            category: 'ascend',
            meta: { cards: sub.map(cardCode) }
          });
          if (commands.length >= 25) break;
        }
      }
    }
    for (const c of pl.hand.filter(x => x.type === 'major')) {
      const pw = PATHWAYS[c.majorId];
      if (TARGETED_CHAOS_TAGS.has(pw.chaosTag) && opps.length > 0) {
        for (const o of opps) {
          commands.push({ cmd: `${sc}: !X${c.majorId}(${pCode(o.id)})`, label: `Chaos ${pw.arcana} → ${o.name}`, category: 'chaos' });
        }
      } else {
        commands.push({ cmd: `${sc}: !X${c.majorId}`, label: `Chaos ${pw.arcana}`, category: 'chaos' });
      }
    }
    commands.push({ cmd: `${sc}: >N`, label: 'End Ascension / Next Round', category: 'phase' });
    return { seat, phase: state.phase, pendingType: null, commands };
  }

  if (state.phase === 'TRIM') {
    const cap = getHandLimit(pl.seq, state.handLimitMode);
    const excess = Math.max(0, pl.hand.length - cap);
    const cands = pl.hand.map(cardCode);
    const pickCombos = (start, cur) => {
      if (commands.length >= 30) return;
      if (cur.length === excess) {
        commands.push({
          cmd: `${sc}: TRIM(${cur.map(c => '-' + c).join(',')})`,
          label: `Trim ${cur.join(', ')}`,
          category: 'trim'
        });
        return;
      }
      for (let i = start; i < cands.length; i++) pickCombos(i + 1, [...cur, cands[i]]);
    };
    if (excess > 0) pickCombos(0, []);
    return { seat, phase: state.phase, pendingType: null, commands };
  }

  return { seat, phase: state.phase, pendingType: null, commands };
}

export function fogNetlistForSeat(lines, viewerSeat = 1) {
  const joined = Array.isArray(lines) ? lines.join('\n') : String(lines || '');
  return fogNetlistText(joined, viewerSeat);
}
