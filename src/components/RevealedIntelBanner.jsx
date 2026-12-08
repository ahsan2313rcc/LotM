import { Eye, X } from 'lucide-react';
import { cardCode } from '../utils/cards.js';
import { makeCardFromCode } from '../engine/state.js';
import { TarotCard } from './TarotCard.jsx';

/**
 * Displays all active Revealed / Divined Intel entries stored in `state.revealed`
 * for the human viewer (seat 0), rendering actual TarotCard visuals for every
 * peek/reveal ability (Hunter, Telepathist, Detective, Demon Hunter, Cognizer,
 * Wisdom Angel, High Summoner, Vampire, Sheriff, King Steal, X17 The Star, etc.).
 */
export function RevealedIntelBanner({ state, viewerSeat = 0, deckOnly = false, onDismiss }) {
  const revealed = state?.revealed;
  if (!revealed || typeof revealed !== 'object') return null;

  const suffix = `_for_${viewerSeat}`;
  const entries = Object.entries(revealed).filter(
    ([key, codes]) =>
      key.endsWith(suffix) &&
      (!deckOnly || key === `deck_top${suffix}`) &&
      Array.isArray(codes) &&
      codes.length > 0
  );
  if (entries.length === 0) return null;

  const playerName = (idStr) => {
    const idx = Number(idStr);
    return state?.players?.[idx]?.name || `Player ${idx + 1}`;
  };

  const formatTitle = (key) => {
    const base = key.slice(0, -suffix.length);
    if (base === 'deck_top') return 'Divined Top of Deck (Left = Top)';
    const m = base.match(/^(hand|hand1|bag|bag1|telepath|detective|songster)_(\d+)$/);
    if (!m) return base;
    const [, kind, tid] = m;
    const name = playerName(tid);
    if (kind === 'hand') return `${name}'s Revealed Hand`;
    if (kind === 'hand1') return `${name}'s Peeked Hand Card`;
    if (kind === 'bag') return `${name}'s Revealed Bag`;
    if (kind === 'bag1') return `${name}'s Peeked Bag Card`;
    if (kind === 'telepath') return `Telepathist Peek — ${name}'s Hand`;
    if (kind === 'detective') return `Detective Reveal — ${name}'s Hand`;
    if (kind === 'songster') return `Ocean Songster — ${name}'s Cards`;
    return `${name}'s Revealed Cards`;
  };

  const lookupCard = (code) => {
    const pools = [
      ...(state?.players || []).flatMap(p => [p.hand || [], p.bag || []]),
      state?.deck || [],
      state?.grave || [],
      state?.centerDraft || [],
      state?.trumpCard ? [state.trumpCard] : []
    ];
    for (const pool of pools) {
      const hit = pool.find(c => cardCode(c) === code);
      if (hit) return hit;
    }
    return makeCardFromCode(code);
  };

  return (
    <div className="rounded-xl border border-sky-400/50 bg-[#101829] p-3 space-y-2.5 shadow-lg">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-bold text-sky-200 flex items-center gap-1.5">
          <Eye className="w-4 h-4 text-sky-400" /> Divined &amp; Revealed Intel ({entries.length})
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="text-[11px] px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1"
            title="Clear revealed intel banner"
          >
            <X className="w-3 h-3" /> Dismiss
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-3">
        {entries.map(([key, codes]) => (
          <div key={key} className="rounded-lg bg-slate-950/75 border border-sky-500/25 px-2.5 py-2 space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
              {formatTitle(key)} ({codes.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {codes.map((code, idx) => {
                const card = lookupCard(code);
                return card ? (
                  <TarotCard
                    key={`${key}_${code}_${idx}`}
                    card={card}
                    small
                    badge={key.startsWith('deck_top') && idx === 0 ? 'TOP' : null}
                  />
                ) : (
                  <span key={`${key}_${code}_${idx}`} className="px-2 py-1 rounded bg-slate-800 font-mono text-[11px] text-amber-200">
                    {code}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
