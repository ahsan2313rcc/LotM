import { useEffect, useMemo, useState } from 'react';
import { Sparkles, Shield, Layers, Shuffle, ArrowRightLeft, Lock, AlertTriangle, Eye } from 'lucide-react';
import { SUITS, SUIT_META } from '../data/constants.js';
import { cardCode, suitCode } from '../utils/cards.js';
import { pCode } from '../utils/netlist.js';
import { makeCardFromCode } from '../engine/state.js';
import { getLegalCommands } from '../engine/protocol.js';
import { TarotCard } from './TarotCard.jsx';
import { SuitIcon } from './SuitIcon.jsx';

/**
 * Universal Netlist-Driven Pending Interaction Modal.
 * Renders ANY pending interaction emitted by the unified game engine
 * (INTERRUPT, CHOOSE_DISCARD, CHOOSE_CARD, DECK_REORDER, DECK_TOP_OR_BOTTOM,
 *  FORBID_SUIT, CHOOSE_SUIT, MODE_CHOICE, FIGURINE_SWAP) and dispatches canonical Netlist commands!
 */
export function UnifiedPendingModal({ state, pending, onCommand }) {
  const [selectedCodes, setSelectedCodes] = useState([]);
  const [reorderList, setReorderList] = useState([]);
  const [swapBagCode, setSwapBagCode] = useState(null);
  const [swapHandCode, setSwapHandCode] = useState(null);

  useEffect(() => {
    setSelectedCodes([]);
    setReorderList(pending?.cards ? [...pending.cards] : []);
    setSwapBagCode(null);
    setSwapHandCode(null);
  }, [pending]);

  const legal = useMemo(() => {
    if (!state || !pending) return { commands: [] };
    return getLegalCommands({ ...state, pending });
  }, [state, pending]);

  if (!pending) return null;

  const seat = pending.seat ?? 0;
  const sc = pCode(seat);
  const pl = state?.players?.[seat];
  const bagCards = pl?.bag || [];
  const handCards = pl?.hand || [];

  const lookupCard = (code) => {
    if (!code) return null;
    const pools = [
      handCards,
      bagCards,
      ...(state?.players || []).flatMap(p => [p.hand || [], p.bag || []]),
      state?.grave || [],
      state?.deck || [],
      state?.centerDraft || [],
      state?.trumpCard ? [state.trumpCard] : []
    ];
    for (const pool of pools) {
      const found = pool.find(c => cardCode(c) === code);
      if (found) return found;
    }
    return makeCardFromCode(code);
  };

  // 1. INTERRUPT
  if (pending.type === 'INTERRUPT') {
    const attackerName = state?.players?.[pending.attackerId]?.name || pCode(pending.attackerId ?? 1);
    const atkLabel = pending.attackType === 'sword' ? 'Bag Attack' : 'Hand Discard Attack';
    return (
      <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="bg-slate-900 border-2 border-rose-500/70 rounded-2xl max-w-2xl w-full p-5 shadow-2xl space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-rose-300 flex items-center gap-2">
              <Shield className="w-5 h-5" /> Incoming {atkLabel} from {attackerName}!
            </h3>
            <span className="text-xs font-mono text-slate-400">WAIT {sc}:INT</span>
          </div>
          <p className="text-xs text-slate-300">
            React with a matching Knight/Queen, Paper Figurine, Instant Sequence Ability, or Major Arcana Chaos Event — or Pass to take the hit.
          </p>
          <div className="flex flex-wrap gap-2 max-h-64 overflow-y-auto">
            {legal.commands.map(opt => {
              const isPass = opt.cmd.includes('PASS');
              return (
                <button
                  key={opt.cmd}
                  onClick={() => onCommand(opt.cmd)}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold border transition flex flex-col items-start ${
                    isPass
                      ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200'
                      : 'bg-indigo-950/70 hover:bg-indigo-800/80 border-indigo-400/60 text-indigo-100'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className="text-[10px] font-mono text-amber-300/90 mt-0.5">{opt.cmd}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // 2. DECK_TOP_OR_BOTTOM
  if (pending.type === 'DECK_TOP_OR_BOTTOM') {
    const topCard = lookupCard(pending.card);
    return (
      <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-indigo-500/70 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4">
          <h3 className="text-base font-bold text-indigo-200 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-400" /> {pending.title || 'Divination — Top Deck Card'}
          </h3>
          {topCard && (
            <div className="flex justify-center py-2">
              <TarotCard card={topCard} highlight />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => onCommand(`${sc}: TOP(keep)`)}
              className="py-2.5 px-3 rounded-xl bg-emerald-700/80 hover:bg-emerald-600 text-white text-xs font-bold"
            >
              Keep on Top <div className="text-[10px] font-mono opacity-80">{sc}: TOP(keep)</div>
            </button>
            <button
              onClick={() => onCommand(`${sc}: TOP(bot)`)}
              className="py-2.5 px-3 rounded-xl bg-amber-700/80 hover:bg-amber-600 text-white text-xs font-bold"
            >
              Move to Bottom <div className="text-[10px] font-mono opacity-80">{sc}: TOP(bot)</div>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3. DECK_REORDER
  if (pending.type === 'DECK_REORDER') {
    const swapIdx = (i, j) => {
      const next = [...reorderList];
      [next[i], next[j]] = [next[j], next[i]];
      setReorderList(next);
    };
    const moveToTop = (idx) => {
      if (idx === 0) return;
      const next = [...reorderList];
      const [picked] = next.splice(idx, 1);
      next.unshift(picked);
      setReorderList(next);
    };
    const cmdStr = `${sc}: ORD(${reorderList.join(',')})`;
    return (
      <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-indigo-500/70 rounded-2xl max-w-xl w-full p-5 shadow-2xl space-y-4">
          <h3 className="text-base font-bold text-indigo-200 flex items-center gap-2">
            <Shuffle className="w-4 h-4 text-amber-400" /> {pending.title || 'Reorder Top Deck Cards (Left = Top)'}
          </h3>
          <p className="text-[11px] text-slate-400">Use arrows to fine-tune order, or click any card to bring it straight to #1 (Top).</p>
          <div className="flex items-center justify-center gap-3 flex-wrap">
            {reorderList.map((code, idx) => {
              const card = lookupCard(code);
              return (
                <div key={`${code}_${idx}`} className="flex flex-col items-center gap-1.5">
                  <span className="text-[10px] font-mono text-amber-300">#{idx + 1} {idx === 0 ? '(Top)' : ''}</span>
                  {card && (
                    <TarotCard
                      card={card}
                      small
                      highlight={idx === 0}
                      onClick={() => moveToTop(idx)}
                    />
                  )}
                  <div className="flex gap-1">
                    {idx > 0 && (
                      <button onClick={() => swapIdx(idx, idx - 1)} className="px-2 py-0.5 text-[10px] bg-slate-800 hover:bg-slate-700 rounded border border-slate-600">
                        ←
                      </button>
                    )}
                    {idx < reorderList.length - 1 && (
                      <button onClick={() => swapIdx(idx, idx + 1)} className="px-2 py-0.5 text-[10px] bg-slate-800 hover:bg-slate-700 rounded border border-slate-600">
                        →
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <button
            onClick={() => onCommand(cmdStr)}
            className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold text-xs"
          >
            Confirm Deck Order — <span className="font-mono">{cmdStr}</span>
          </button>
        </div>
      </div>
    );
  }

  // 4. FORBID_SUIT & CHOOSE_SUIT
  if (pending.type === 'FORBID_SUIT' || pending.type === 'CHOOSE_SUIT') {
    const isForbid = pending.type === 'FORBID_SUIT';
    const suitsList = pending.suits?.length ? pending.suits : SUITS;
    const revealedHand = pending.targetId != null
      ? state?.revealed?.[`hand_${pending.targetId}_for_${seat}`]
      : null;
    const tgtName = pending.targetId != null ? state?.players?.[pending.targetId]?.name : null;
    return (
      <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-amber-500/70 rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-4">
          <h3 className="text-base font-bold text-amber-200 flex items-center gap-2">
            <Lock className="w-4 h-4" /> {pending.title || (isForbid ? 'Judge — Forbid a Suit' : 'Choose a Suit')}
          </h3>
          {revealedHand && revealedHand.length > 0 && (
            <div className="rounded-xl bg-slate-950/70 border border-sky-500/35 p-3 space-y-2">
              <div className="text-[11px] font-bold text-sky-300 flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5" /> Revealed {tgtName ? `${tgtName}'s` : "Rival's"} Hand ({revealedHand.length})
              </div>
              <div className="flex flex-wrap gap-2 justify-center">
                {revealedHand.map((code, idx) => {
                  const card = lookupCard(code);
                  return card ? <TarotCard key={`${code}_${idx}`} card={card} small /> : null;
                })}
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            {suitsList.map(s => {
              const cmd = `${sc}: ${isForbid ? 'FORBID' : 'SUIT'}(${suitCode(s)})`;
              return (
                <button
                  key={s}
                  onClick={() => onCommand(cmd)}
                  className="py-3 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 flex flex-col items-center gap-1"
                >
                  <div className="flex items-center gap-1.5 text-sm font-bold text-slate-100">
                    <SuitIcon suit={s} className="w-4 h-4" /> {SUIT_META[s]?.name || SUIT_META[s]?.label || s}
                  </div>
                  <span className="text-[10px] font-mono text-amber-300">{cmd}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // 5. MODE_CHOICE
  if (pending.type === 'MODE_CHOICE') {
    const oppCardObj = pending.oppCard ? lookupCard(pending.oppCard) : null;
    const topCardObj = pending.topCard ? lookupCard(pending.topCard) : null;
    const oppName = pending.targetId != null ? (state?.players?.[pending.targetId]?.name || 'Opponent') : 'Opponent';
    return (
      <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-amber-500/70 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4">
          <h3 className="text-base font-bold text-amber-200 flex items-center gap-2">
            <Sparkles className="w-4 h-4" /> {pending.title || 'Choose Effect'}
          </h3>
          {oppCardObj && topCardObj && (
            <div className="grid grid-cols-2 gap-3 py-1 bg-slate-950/60 rounded-xl p-3 border border-white/10">
              <div className="flex flex-col items-center gap-1.5">
                <span className="text-[10px] font-bold text-rose-300">{oppName}&apos;s Card</span>
                <TarotCard card={oppCardObj} small highlight onClick={() => onCommand(`${sc}: MODE(opp)`)} />
              </div>
              <div className="flex flex-col items-center gap-1.5">
                <span className="text-[10px] font-bold text-sky-300">Top of Deck</span>
                <TarotCard card={topCardObj} small highlight onClick={() => onCommand(`${sc}: MODE(top)`)} />
              </div>
            </div>
          )}
          <div className="flex flex-col gap-2">
            {(pending.options || []).map(opt => {
              const cmd = `${sc}: MODE(${opt.key})`;
              return (
                <button
                  key={opt.key}
                  onClick={() => onCommand(cmd)}
                  className="py-2.5 px-4 rounded-xl bg-indigo-950/70 hover:bg-indigo-800/80 border border-indigo-400/60 text-left"
                >
                  <div className="text-xs font-bold text-indigo-100">{opt.label}</div>
                  <div className="text-[10px] font-mono text-amber-300">{cmd}</div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // 6. FIGURINE_SWAP (Hand ↔ Bag)
  if (pending.type === 'FIGURINE_SWAP') {
    const canConfirm = swapBagCode && swapHandCode;
    const cmdStr = canConfirm ? `${sc}: FIG(${swapBagCode}↔${swapHandCode})` : '';
    return (
      <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-emerald-500/70 rounded-2xl max-w-2xl w-full p-5 shadow-2xl space-y-4">
          <h3 className="text-base font-bold text-emerald-300 flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4" /> {pending.title || 'Swap 1 Bag Card with 1 Hand Card'}
          </h3>
          <div>
            <div className="text-[11px] font-semibold text-amber-300 mb-1.5">1. Pick Bag Card</div>
            <div className="flex flex-wrap gap-2">
              {bagCards.map(c => {
                const code = cardCode(c);
                return (
                  <TarotCard
                    key={c.uid || code}
                    card={c}
                    small
                    selected={swapBagCode === code}
                    highlight={swapBagCode === code}
                    onClick={() => setSwapBagCode(code)}
                  />
                );
              })}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold text-indigo-300 mb-1.5">2. Pick Hand Card</div>
            <div className="flex flex-wrap gap-2">
              {handCards.map(c => {
                const code = cardCode(c);
                return (
                  <TarotCard
                    key={c.uid || code}
                    card={c}
                    small
                    selected={swapHandCode === code}
                    highlight={swapHandCode === code}
                    onClick={() => setSwapHandCode(code)}
                  />
                );
              })}
            </div>
          </div>
          <button
            disabled={!canConfirm}
            onClick={() => canConfirm && onCommand(cmdStr)}
            className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-xs"
          >
            {canConfirm ? `Confirm Swap — ${cmdStr}` : 'Select 1 Bag card and 1 Hand card'}
          </button>
        </div>
      </div>
    );
  }

  // 7. CHOOSE_DISCARD & CHOOSE_CARD
  const candidates = pending.candidates || handCards.map(cardCode);
  const need = Math.min(pending.count || 1, candidates.length);
  const revealCards = pending.revealCards || null;
  const takeCode = pending.takeCode || null;
  const toggleCode = (code) => {
    if (need === 1) {
      onCommand(`${sc}: CHO(${code})`);
      return;
    }
    setSelectedCodes(prev => {
      if (prev.includes(code)) return prev.filter(x => x !== code);
      if (prev.length >= need) return [...prev.slice(1), code];
      return [...prev, code];
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-amber-500/70 rounded-2xl max-w-2xl w-full p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-amber-200 flex items-center gap-2">
            {pending.type === 'CHOOSE_DISCARD' ? <AlertTriangle className="w-4 h-4 text-rose-400" /> : <Layers className="w-4 h-4 text-amber-400" />}
            {pending.title || pending.reason || `Choose ${need} Card(s)`}
          </h3>
          <span className="text-xs font-mono text-slate-400">
            {need > 1 ? `${selectedCodes.length}/${need}` : `${sc}: CHO(...)`}
          </span>
        </div>

        {/* Optional Revealed Rival Cards strip (e.g. Discerner P11S2) */}
        {revealCards && revealCards.length > 0 && (
          <div className="rounded-xl bg-slate-950/75 border border-sky-500/40 p-3 space-y-2">
            <div className="text-[11px] font-bold text-sky-300 flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5" />
              Revealed {pending.targetId != null ? `${state?.players?.[pending.targetId]?.name || 'Rival'}'s` : "Rival's"} Hand
              {takeCode && <span className="text-emerald-300 ml-1">(You will receive {takeCode})</span>}
            </div>
            <div className="flex flex-wrap gap-2 justify-center">
              {revealCards.map((code, idx) => {
                const card = lookupCard(code);
                const isGain = takeCode && code === takeCode;
                return card ? (
                  <TarotCard
                    key={`rev_${code}_${idx}`}
                    card={card}
                    small
                    highlight={isGain}
                    badge={isGain ? 'GAIN' : null}
                  />
                ) : null;
              })}
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2.5 justify-center max-h-72 overflow-y-auto py-1">
          {candidates.map((code, idx) => {
            const card = lookupCard(code);
            const active = selectedCodes.includes(code);
            return card ? (
              <TarotCard
                key={`${code}_${idx}`}
                card={card}
                small
                selected={active}
                highlight={active || need === 1}
                onClick={() => toggleCode(code)}
              />
            ) : (
              <button
                key={`${code}_${idx}`}
                onClick={() => toggleCode(code)}
                className={`px-3 py-2 bg-slate-800 border rounded-lg font-mono text-xs ${active ? 'border-amber-400 ring-2 ring-amber-400' : 'border-slate-600'}`}
              >
                {code}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          {need > 1 && (
            <button
              disabled={selectedCodes.length !== need}
              onClick={() => onCommand(`${sc}: CHO(${selectedCodes.join(',')})`)}
              className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-slate-950 font-bold text-xs"
            >
              Confirm ({selectedCodes.length}/{need}) — <span className="font-mono">{sc}: CHO({selectedCodes.join(',')})</span>
            </button>
          )}
          {(pending.optional || need === 0) && (
            <button
              onClick={() => onCommand(`${sc}: CHO(PASS)`)}
              className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-bold"
            >
              Skip / Pass ({sc}: CHO(PASS))
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
