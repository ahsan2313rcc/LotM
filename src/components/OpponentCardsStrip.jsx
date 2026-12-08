import { Eye, Layers, Lock, Sparkles } from 'lucide-react';
import { SUIT_META } from '../data/constants.js';
import { cardCode, cardShortName } from '../utils/cards.js';
import { SuitIcon } from './SuitIcon.jsx';
import { TarotCard } from './TarotCard.jsx';

/**
 * Collects the sets of cardCodes currently revealed to `viewerSeat`
 * for a given opponent's Hand and Bag from `state.revealed`.
 */
export function getOpponentRevealedSets(state, oppId, viewerSeat = 0) {
  const handCodes = new Set();
  const bagCodes = new Set();
  const rev = state?.revealed;
  if (!rev || typeof rev !== 'object') return { handCodes, bagCodes };

  const suffix = `_for_${viewerSeat}`;
  const handPrefixes = [
    `hand_${oppId}`,
    `hand1_${oppId}`,
    `telepath_${oppId}`,
    `detective_${oppId}`,
    `songster_${oppId}`
  ];
  const bagPrefixes = [
    `bag_${oppId}`,
    `bag1_${oppId}`
  ];

  for (const prefix of handPrefixes) {
    const arr = rev[`${prefix}${suffix}`];
    if (Array.isArray(arr)) arr.forEach(code => handCodes.add(code));
  }
  for (const prefix of bagPrefixes) {
    const arr = rev[`${prefix}${suffix}`];
    if (Array.isArray(arr)) arr.forEach(code => bagCodes.add(code));
  }
  return { handCodes, bagCodes };
}

function MiniCard({ card, revealed, zone, onInspect }) {
  if (!revealed) {
    return (
      <div
        title={zone === 'bag' ? 'Hidden Bag card (face-down)' : 'Hidden Hand card (face-down)'}
        className={`w-7 h-10 rounded-md border flex items-center justify-center shrink-0 select-none ${
          zone === 'bag'
            ? 'border-amber-500/40 bg-gradient-to-br from-[#23192b] to-[#110c19]'
            : 'border-violet-500/35 bg-gradient-to-br from-[#19162d] to-[#0d0a18]'
        }`}
      >
        <div className="w-5 h-8 rounded-[4px] border border-white/10 flex items-center justify-center">
          <Sparkles className={`w-2.5 h-2.5 ${zone === 'bag' ? 'text-amber-400/55' : 'text-violet-400/50'}`} />
        </div>
      </div>
    );
  }

  if (card.type === 'major') {
    return (
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onInspect?.(card); }}
        title={`Revealed: ${cardShortName(card)}`}
        className="w-8 h-10 rounded-md border border-amber-400 bg-gradient-to-b from-amber-950/90 to-[#16100a] flex flex-col items-center justify-between py-0.5 px-0.5 shrink-0 hover:scale-105 transition shadow shadow-amber-500/20"
      >
        <span className="text-[8px] font-serif font-bold text-amber-300 leading-none">{card.roman}</span>
        <Sparkles className="w-2.5 h-2.5 text-amber-400" />
        <span className="text-[7px] font-mono text-amber-200/90 leading-none">X{card.majorId}</span>
      </button>
    );
  }

  const meta = SUIT_META[card.suit] || SUIT_META.swords;
  const shortRank = card.rank === 14 ? 'K' : card.rank === 13 ? 'Q' : card.rank === 12 ? 'N' : card.rank === 11 ? 'P' : card.label;
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onInspect?.(card); }}
      title={`Revealed: ${cardShortName(card)}`}
      className={`w-8 h-10 rounded-md border border-sky-400/80 ${meta.bg} flex flex-col items-center justify-between py-0.5 px-0.5 shrink-0 hover:scale-105 transition shadow shadow-sky-500/20`}
    >
      <span className="text-[9px] font-serif font-bold text-slate-100 leading-none">{shortRank}</span>
      <SuitIcon suit={card.suit} className="w-3 h-3" />
      <span className={`text-[7px] font-bold uppercase leading-none ${meta.color}`}>
        {zone === 'bag' && card.rank === 11 ? 'TRP' : meta.short}
      </span>
    </button>
  );
}

/**
 * Compact Hand + Bag mini-card strip rendered directly inside each opponent panel.
 * Revealed cards appear face-up; unrevealed cards appear face-down.
 */
export function OpponentCardsStrip({ state, opp, viewerSeat = 0, forceRevealAll = false, onInspectCard }) {
  const { handCodes, bagCodes } = getOpponentRevealedSets(state, opp.id, viewerSeat);
  const handRevCount = forceRevealAll
    ? opp.hand.length
    : opp.hand.filter(c => handCodes.has(cardCode(c))).length;
  const bagRevCount = forceRevealAll
    ? opp.bag.length
    : opp.bag.filter(c => bagCodes.has(cardCode(c))).length;
  const maxBag = opp.mods?.maxBag || 3;

  // Sort revealed cards first within each zone so revealed intel is immediately readable
  const orderedHand = [...opp.hand].sort((a, b) => {
    const ar = forceRevealAll || handCodes.has(cardCode(a)) ? 0 : 1;
    const br = forceRevealAll || handCodes.has(cardCode(b)) ? 0 : 1;
    return ar - br;
  });
  const orderedBag = [...opp.bag].sort((a, b) => {
    const ar = forceRevealAll || bagCodes.has(cardCode(a)) ? 0 : 1;
    const br = forceRevealAll || bagCodes.has(cardCode(b)) ? 0 : 1;
    return ar - br;
  });

  return (
    <div className="mt-2 space-y-1.5 bg-slate-950/65 rounded-lg p-2 border border-white/5">
      {/* Hand Row */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px]">
          <span className={`flex items-center gap-1 font-semibold ${opp.hand.length <= 1 ? 'text-rose-400 font-bold' : 'text-slate-300'}`}>
            <Layers className="w-3 h-3 text-violet-400" /> Hand ({opp.hand.length})
          </span>
          {handRevCount > 0 && !forceRevealAll && (
            <span className="flex items-center gap-0.5 text-sky-300 font-bold">
              <Eye className="w-2.5 h-2.5" /> {handRevCount} Revealed
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1 min-h-[40px] items-center">
          {orderedHand.length === 0 ? (
            <span className="text-[10px] text-slate-600 italic">Empty Hand</span>
          ) : (
            orderedHand.map((c, idx) => (
              <MiniCard
                key={`${c.uid || cardCode(c)}_${idx}`}
                card={c}
                revealed={forceRevealAll || handCodes.has(cardCode(c))}
                zone="hand"
                onInspect={(card) => onInspectCard?.(card, `${opp.name}'s Revealed Hand Card`)}
              />
            ))
          )}
        </div>
      </div>

      {/* Bag Row */}
      <div className="space-y-1 pt-1 border-t border-white/5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="flex items-center gap-1 font-semibold text-slate-300">
            <Lock className="w-3 h-3 text-amber-400" /> Bag ({opp.bag.length}/{maxBag})
          </span>
          {bagRevCount > 0 && !forceRevealAll && (
            <span className="flex items-center gap-0.5 text-sky-300 font-bold">
              <Eye className="w-2.5 h-2.5" /> {bagRevCount} Revealed
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1 min-h-[40px] items-center">
          {orderedBag.length === 0 ? (
            <span className="text-[10px] text-slate-600 italic">Empty Bag</span>
          ) : (
            orderedBag.map((c, idx) => (
              <MiniCard
                key={`${c.uid || cardCode(c)}_${idx}`}
                card={c}
                revealed={forceRevealAll || bagCodes.has(cardCode(c))}
                zone="bag"
                onInspect={(card) => onInspectCard?.(card, `${opp.name}'s Revealed Bag Card`)}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Expanded Opponent Hand & Bag card viewer rendered inside the Board Inspector
 * when clicking an opponent panel. Shows full TarotCard visuals (face-up if revealed, face-down otherwise).
 */
export function OpponentCardsInspector({ state, opp, viewerSeat = 0, forceRevealAll = false, onInspectCard }) {
  const { handCodes, bagCodes } = getOpponentRevealedSets(state, opp.id, viewerSeat);
  const maxBag = opp.mods?.maxBag || 3;

  const orderedHand = [...opp.hand].sort((a, b) => {
    const ar = forceRevealAll || handCodes.has(cardCode(a)) ? 0 : 1;
    const br = forceRevealAll || handCodes.has(cardCode(b)) ? 0 : 1;
    return ar - br;
  });
  const orderedBag = [...opp.bag].sort((a, b) => {
    const ar = forceRevealAll || bagCodes.has(cardCode(a)) ? 0 : 1;
    const br = forceRevealAll || bagCodes.has(cardCode(b)) ? 0 : 1;
    return ar - br;
  });

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 mt-2 border-t border-white/10">
      <div className="space-y-1.5">
        <div className="text-[11px] font-bold text-violet-300 flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5" /> {opp.name}&apos;s Hand ({opp.hand.length})
        </div>
        <div className="flex flex-wrap gap-1.5">
          {orderedHand.length === 0 ? (
            <span className="text-[11px] text-slate-500 italic">No cards in Hand.</span>
          ) : (
            orderedHand.map((c, idx) => {
              const rev = forceRevealAll || handCodes.has(cardCode(c));
              return (
                <TarotCard
                  key={`insp_h_${c.uid || cardCode(c)}_${idx}`}
                  card={c}
                  small
                  faceDown={!rev}
                  highlight={rev}
                  badge={rev && !forceRevealAll ? 'SEEN' : null}
                  onClick={rev ? () => onInspectCard?.(c, `${opp.name}'s Revealed Hand Card`) : undefined}
                />
              );
            })
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-[11px] font-bold text-amber-300 flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5" /> {opp.name}&apos;s Bag ({opp.bag.length}/{maxBag})
        </div>
        <div className="flex flex-wrap gap-1.5">
          {orderedBag.length === 0 ? (
            <span className="text-[11px] text-slate-500 italic">No cards in Bag.</span>
          ) : (
            orderedBag.map((c, idx) => {
              const rev = forceRevealAll || bagCodes.has(cardCode(c));
              return (
                <TarotCard
                  key={`insp_b_${c.uid || cardCode(c)}_${idx}`}
                  card={c}
                  small
                  faceDown={!rev}
                  highlight={rev}
                  badge={rev ? (c.rank === 11 ? 'TRAP' : !forceRevealAll ? 'SEEN' : null) : null}
                  onClick={rev ? () => onInspectCard?.(c, `${opp.name}'s Revealed Bag Card`) : undefined}
                />
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
