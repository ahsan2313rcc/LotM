import { useState, useMemo } from 'react';
import {
  Zap, ChevronLeft, ChevronRight, X, BookOpen, Shuffle, Eye, Crown, Skull, Layers, RotateCcw, Play, Check, Terminal, Lock, ScrollText
} from 'lucide-react';
import { PATHWAYS, ROMAN, TARGETED_ABILITY_TAGS, SUITS, SUIT_META, getCardSuit } from '../data/constants.js';
import { buildMajorCard, cardCode, cardShortName, isNumberCard, isFaceCard } from '../utils/cards.js';
import { instantCastCode, pCode, fogNetlistAction, boardState } from '../utils/netlist.js';
import { findValidAscensionSubset, checkAscensionMath, getHandLimit, evaluateTrickWinner } from '../utils/rules.js';
import { runUnifiedScreening, testActingCondition } from '../engine/screening.js';
import { stateToNetlist, cloneState } from '../engine/state.js';
import { evaluatePlayerActing, evaluateEndOfRoundActing } from '../engine/acting.js';
import { getLegalCommands } from '../engine/protocol.js';
import { SuitIcon } from './SuitIcon.jsx';
import { TarotCard } from './TarotCard.jsx';
import { UnifiedPendingModal } from './UnifiedPendingModal.jsx';
import { RevealedIntelBanner } from './RevealedIntelBanner.jsx';
import { OpponentCardsStrip } from './OpponentCardsStrip.jsx';

export function LabScreen({
  labState,
  setLabState,
  labPathwayId,
  setLabPathwayId,
  labSeq,
  setLabSeq,
  labChaosId,
  setLabChaosId,
  labAudit,
  setLabAudit,
  labAuditTab,
  setLabAuditTab,
  labAuditSearch,
  setLabAuditSearch,
  setScreen,
  setShowCodex,
  setCodexTab,
  setCodexPathwayId,
  buildLabSandbox,
  executeSequenceAbility,
  resolveChaosEvent,
  beginRoundDraw,
  startDraftPhase,
  startTrickPhase,
  advanceToNextRound,
  playTrickCard,
  addLog,
  applyInstantFaceSuitAction,
  performAscension,
  markActed,
  exportLogsToNetlist,
  dispatchNetlistCommand,
  hasActiveGame
}) {
    const [showNetlistConsole, setShowNetlistConsole] = useState(false);
    const [cmdInput, setCmdInput] = useState('');
    const [netlistCopied, setNetlistCopied] = useState(false);
    const [logViewMode, setLogViewMode] = useState('both');
    const [labActingResult, setLabActingResult] = useState(null);
    const [labRevealAll, setLabRevealAll] = useState(false);
    const lp = PATHWAYS[labPathwayId];
    const lSeq = lp.seqs[labSeq];
    const labHuman = labState.players[0];
    const labOpps = labState.players.filter(p => !p.isHuman);

    const unifiedView = useMemo(() => {
      try {
        const mappedPhase = labState.phase === 'BAG_ADD' ? 'BAG' : labState.phase;
        const u = {
          ...labState,
          phase: mappedPhase,
          activeSeat: labState.activeSeat ?? 0,
          pending: labState.pendingInteraction?.type === 'UNIFIED_PENDING' ? labState.pendingInteraction.pending : null
        };
        return {
          snapshot: stateToNetlist(u),
          legal: getLegalCommands(u)
        };
      } catch {
        return { snapshot: '', legal: { commands: [] } };
      }
    }, [labState]);
    const labNeedsTarget = TARGETED_ABILITY_TAGS.has(lSeq.tag);

    const applyLabPathwayChange = (newPId, newSeq) => {
      setLabPathwayId(newPId);
      setLabSeq(newSeq);
      setLabActingResult(null);
      setLabState(buildLabSandbox(newPId, newSeq));
    };

    const runLabActingTest = (pid = labPathwayId, seq = labSeq) => {
      const res = testActingCondition(pid, seq);
      setLabActingResult(res);
      setLabState(prev => ({
        ...prev,
        players: prev.players.map((p, i) => i === 0 && pid === labPathwayId && seq === labSeq
          ? { ...p, actingDone: res.ok ? true : p.actingDone }
          : p),
        logs: addLog(
          prev.logs,
          res.ok
            ? `ACTING CHECK PASS (${res.name}): ${res.digestReason} | Steps: ${res.steps.join(' → ')}`
            : `ACTING CHECK FAIL (${res.name}): ${res.error}`,
          res.ok ? 'emerald' : 'danger',
          res.netlist
        )
      }));
    };

    const runLabEvalEndRoundActing = () => {
      setLabState(prev => {
        const cloned = cloneState(prev);
        const tokens = [];
        const wasDone = !!cloned.players[0].actingDone;
        evaluateEndOfRoundActing(cloned, tokens);
        const nowDone = !!cloned.players[0].actingDone;
        const msg = nowDone
          ? (wasDone ? `Already Digested Seq ${cloned.players[0].seq} ✓` : `END-OF-ROUND ACTING DIGESTED Seq ${cloned.players[0].seq}! (${tokens.join(', ') || 'Condition Met ✓'})`)
          : `End-of-Round Acting Check: Not yet digested for Seq ${cloned.players[0].seq} (${PATHWAYS[cloned.players[0].pathwayId]?.seqs[cloned.players[0].seq]?.acting})`;
        return {
          ...prev,
          players: cloned.players,
          logs: addLog(prev.logs, msg, nowDone ? 'emerald' : 'muted', tokens.length > 0 ? `E${prev.round}: ${tokens.join(', ')}` : undefined)
        };
      });
    };

    const runLabAbility = () => {
      setLabState(prev => {
        const ready = {
          ...prev,
          players: prev.players.map((p, i) => i === 0 ? { ...p, pathwayId: labPathwayId, seq: labSeq, abilityUsed: false } : p)
        };
        if (labNeedsTarget) {
          return { ...ready, pendingInteraction: { type: 'LAB_TARGET_ABILITY' } };
        }
        return executeSequenceAbility(ready, 0, null);
      });
    };

    const runLabChaos = () => {
      setLabState(prev => {
        const major = buildMajorCard(labChaosId);
        const ready = {
          ...prev,
          players: prev.players.map((p, i) => i === 0 ? { ...p, hand: [...p.hand, major] } : p)
        };
        return resolveChaosEvent(ready, 0, major, 1);
      });
    };

    const stepLabPhase = (targetPhase) => {
      setLabState(prev => {
        if (targetPhase === 'BAG_ADD') return beginRoundDraw({ ...prev, round: prev.round });
        if (targetPhase === 'DRAFT') return startDraftPhase(prev);
        if (targetPhase === 'TRICK') {
          let s = prev.centerDraft.length === 0 ? startDraftPhase(prev) : prev;
          while (s.centerDraft.length > 1) s = { ...s, centerDraft: s.centerDraft.slice(1) };
          return startTrickPhase(s);
        }
        if (targetPhase === 'ASCEND') return { ...prev, phase: 'ASCEND', logs: addLog(prev.logs, `Phase 5: Ascension Phase — spend Bag ingredients to Ascend.`, 'info', `A${prev.round}=`, { newPhase: true }) };
        if (targetPhase === 'NEXT_ROUND') return advanceToNextRound(prev);
        return prev;
      });
    };

    const handleLabHandCardClick = (card) => {
      if (labState.pendingInteraction) return;
      if (labState.phase === 'BAG_ADD') {
        setLabState(prev => {
          const h = prev.players[0];
          const maxP = h.mods.maxBag || 3;
          if (h.bag.length >= maxP) return { ...prev, logs: addLog(prev.logs, `Bag is full (${maxP}/${maxP}) — advance to Draft!`, 'danger') };
          const cloned = cloneState(prev);
          const p0 = cloned.players[0];
          p0.hand = p0.hand.filter(c => c.uid !== card.uid);
          p0.bag.push(card);
          p0.mods.tuckedThisRound = (p0.mods.tuckedThisRound || 0) + 1;
          const tuckToks = [];
          evaluatePlayerActing(cloned, p0, 'BAG_TUCK', { card }, tuckToks);
          const suf = tuckToks.length > 0 ? ` (${tuckToks.join(', ')})` : '';
          return {
            ...prev,
            players: cloned.players,
            logs: addLog(prev.logs, `You tucked ${cardShortName(card)} into your Bag (${p0.bag.length}/${maxP}).${tuckToks.length > 0 ? ' DIGESTED ✓!' : ''}`, tuckToks.length > 0 ? 'emerald' : 'info', `#1: +/${cardCode(card)}${suf}`)
          };
        });
        return;
      }
      if (card.type === 'major') {
        setLabState(prev => resolveChaosEvent(prev, 0, card, 1));
        return;
      }
      // Play Minor Arcana into the real Trick sequence, then let AI opponents finish the trick!
      setLabState(prev => {
        let next = playTrickCard(prev, 0, card, 1, true);
        if (next.pendingInteraction) return next;
        let guard = 0;
        while (next.phase === 'TRICK' && !next.pendingInteraction && guard < 4) {
          const actorId = next.trickOrder[next.trickTurnIdx];
          const actor = next.players[actorId];
          if (!actor || actor.isHuman || actor.hand.length === 0) break;
          const aiCard = actor.hand.find(c => c.type === 'minor') || actor.hand[0];
          next = playTrickCard(next, actorId, aiCard, 0, true);
          guard++;
        }
        return next;
      });
    };

    const runLabScenario = (scenario) => {
      if (scenario === 'page_trap') {
        setLabState(prev => {
          const swordCard = { uid: `test_swd_${Date.now()}`, type: 'minor', suit: 'swords', rank: 6, label: '6' };
          let s = {
            ...prev,
            players: prev.players.map((p, i) => i === 0 ? { ...p, bag: [{ uid: `test_pg_${Date.now()}`, type: 'minor', suit: 'swords', rank: 11, label: 'Page' }] } : i === 1 ? { ...p, hand: [...p.hand, swordCard] } : p)
          };
          return playTrickCard(s, 1, swordCard, 0, true);
        });
      } else if (scenario === 'knight_interrupt') {
        setLabState(prev => {
          const swordCard = { uid: `test_swd2_${Date.now()}`, type: 'minor', suit: 'swords', rank: 8, label: '8' };
          let s = { ...prev, players: prev.players.map((p, i) => i === 1 ? { ...p, hand: [...p.hand, swordCard] } : p) };
          return playTrickCard(s, 1, swordCard, 0, false);
        });
      } else if (scenario === 'king_steal') {
        setLabState(prev => {
          const kingCard = prev.players[0].hand.find(c => c.rank === 14) || { uid: `test_k_${Date.now()}`, type: 'minor', suit: 'pentacles', rank: 14, label: 'King' };
          return playTrickCard(prev, 0, kingCard, 1, true);
        });
      } else if (scenario === 'ace_vs_10') {
        const plays = [
          { playerId: 1, card: { uid: 't1', type: 'minor', suit: 'wands', rank: 9, label: '9' }, effValue: 9, effSuit: 'wands', isTenOverride: false, countsAsTrump: false },
          { playerId: 2, card: { uid: 't2', type: 'minor', suit: 'swords', rank: 10, label: '10' }, effValue: 10, effSuit: 'swords', isTenOverride: true, countsAsTrump: false },
          { playerId: 0, card: { uid: 't3', type: 'minor', suit: 'swords', rank: 1, label: 'A' }, effValue: 1, effSuit: 'swords', isTenOverride: false, countsAsTrump: false }
        ];
        const win = evaluateTrickWinner(plays, labState.trumpCard, labState.roundMods);
        setLabState(prev => ({
          ...prev,
          trickPlays: plays,
          logs: addLog(prev.logs, `TRICK TEST (9 Wands vs 10 Swords [Trump Override] vs Ace Swords): Winner = ${prev.players[win.playerId].name} with ${cardShortName(win.card)}!`, 'emerald')
        }));
      } else if (scenario === 'ascend_safe' || scenario === 'ascend_reckless') {
        const isSafe = scenario === 'ascend_safe';
        setLabState(prev => {
          const c1 = { uid: `asc_4_${Date.now()}`, type: 'minor', suit: 'cups', rank: 4, label: '4' };
          const c2 = { uid: `asc_5_${Date.now()}`, type: 'minor', suit: 'pentacles', rank: 5, label: '5' };
          let s = {
            ...prev,
            players: prev.players.map((p, i) => i === 0 ? { ...p, seq: 9, actingDone: isSafe, ascendedThisRound: false, bag: [c1, c2] } : p)
          };
          return performAscension(s, 0, [c1.uid, c2.uid]);
        });
        setLabSeq(8);
      } else if (scenario === 'clear_trick') {
        setLabState(prev => ({
          ...prev,
          grave: [...prev.trickPlays.map(p => p.card), ...prev.grave],
          trickPlays: [],
          roundMods: {},
          logs: addLog(prev.logs, 'Cleared played trick cards to the Grave.', 'muted')
        }));
      }
    };

    return (
      <div className="min-h-screen bg-[#09080f] text-slate-100 font-sans flex flex-col">
        {/* TOP SANDBOX HEADER */}
        <header className="sticky top-0 z-30 bg-[#141022]/95 backdrop-blur border-b border-violet-500/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className="w-5 h-5 text-violet-400" />
            <div>
              <div className="text-sm font-serif font-bold text-amber-100 leading-none">Playable Demo Board — Ability & Rules Lab</div>
              <div className="text-[11px] text-violet-300">Click cards in your Hand to play them onto the table, or run the full Live + Headless Rules Audit</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                const res = runUnifiedScreening();
                const rows = res.rows.map(r => ({
                  id: r.id,
                  tag: r.tag || r.id,
                  category: r.category,
                  loadCfg: r.loadCfg || null,
                  name: r.name,
                  rule: r.rule,
                  cmd: r.cmd || '',
                  liveOk: r.ok,
                  liveNote: r.netlist || r.liveNote || (r.ok ? 'PASS' : 'FAIL'),
                  headlessOk: r.ok,
                  headlessNote: r.headlessNote || 'Unified Engine Verified',
                  parity: r.ok
                }));
                setLabAudit({
                  rows,
                  registry: { abilityCount: 198, chaosCount: 22, actingCount: 198, suitCount: 4, faceCount: 4 },
                  total: res.summary.totalTests,
                  livePass: res.summary.totalPassed,
                  headlessPass: res.summary.totalPassed,
                  parityPass: res.summary.totalPassed,
                  ts: new Date().toLocaleTimeString()
                });
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 shadow-lg shadow-emerald-500/20"
            >
              <Check className="w-3.5 h-3.5" /> Screen All 433 (Abilities · Chaos · Acting)
            </button>
            <button
              onClick={() => setShowNetlistConsole(v => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 border ${showNetlistConsole ? 'bg-indigo-600 border-indigo-400 text-white' : 'bg-slate-800 hover:bg-slate-700 border-white/10 text-indigo-200'}`}
            >
              <Terminal className="w-3.5 h-3.5" /> Netlist Console
            </button>
            <button onClick={() => { setLabActingResult(null); setLabState(buildLabSandbox(labPathwayId, labSeq)); }} className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1">
              <RotateCcw className="w-3.5 h-3.5" /> Reset Board
            </button>
            <button onClick={() => setScreen(hasActiveGame ? 'playing' : 'setup')} className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold">
              {hasActiveGame ? 'Return to Match' : 'Back to Setup'}
            </button>
          </div>
        </header>

        {/* INTERACTIVE NETLIST ENGINE CONSOLE */}
        {showNetlistConsole && (
          <div className="bg-[#0b0d18] border-b border-indigo-500/40 px-3 py-3">
            <div className="max-w-7xl mx-auto space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-indigo-300 flex items-center gap-1.5">
                  <Terminal className="w-4 h-4" /> Unified Netlist Engine Console — Live Board Snapshot &amp; Legal Commands
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!cmdInput.trim() || !dispatchNetlistCommand) return;
                    const cmd = cmdInput.trim();
                    setLabState(prev => dispatchNetlistCommand(prev, cmd));
                    setCmdInput('');
                  }}
                  className="flex items-center gap-1.5 flex-1 max-w-md"
                >
                  <input
                    value={cmdInput}
                    onChange={e => setCmdInput(e.target.value)}
                    placeholder="Run netlist command, e.g. #1: z0q9 or #1: S6(#2)"
                    className="flex-1 bg-slate-950 border border-indigo-500/40 rounded-lg px-2.5 py-1 text-xs font-mono text-amber-200 outline-none focus:border-amber-400"
                  />
                  <button type="submit" className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold">
                    Execute
                  </button>
                </form>
              </div>
              <pre className="bg-slate-950/90 border border-white/10 rounded-xl p-2.5 text-[10px] font-mono text-emerald-300/90 overflow-x-auto max-h-36 whitespace-pre">
                {unifiedView.snapshot || '(No snapshot)'}
              </pre>
              <div className="flex flex-wrap items-center gap-1.5 max-h-24 overflow-y-auto">
                <span className="text-[10px] font-bold uppercase text-slate-400 mr-1">Legal ({unifiedView.legal.commands.length}):</span>
                {unifiedView.legal.commands.slice(0, 32).map(opt => (
                  <button
                    key={opt.cmd}
                    onClick={() => dispatchNetlistCommand && setLabState(prev => dispatchNetlistCommand(prev, opt.cmd))}
                    title={opt.label}
                    className="px-2 py-0.5 rounded bg-slate-900 hover:bg-indigo-900/80 border border-indigo-500/30 text-[10px] font-mono text-amber-200 transition"
                  >
                    {opt.cmd}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* FULL UNIFIED ENGINE SCREENING SUMMARY TABLE */}
        {labAudit && (
          <div className="bg-[#0e0c1a] border-b border-emerald-500/35 px-3 py-3">
            <div className="max-w-7xl mx-auto space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-300">Unified Netlist Screening ({labAudit.total} Checks • {labAudit.ts})</span>
                  <span className="px-2 py-0.5 rounded bg-emerald-950/80 border border-emerald-500/40 text-[11px] font-bold text-emerald-300">Passed: {labAudit.parityPass}/{labAudit.total}</span>
                  {labAudit.registry && (
                    <span className="px-2 py-0.5 rounded bg-indigo-950/80 border border-indigo-500/40 text-[11px] font-mono text-indigo-200">
                      {labAudit.registry.abilityCount} ab • {labAudit.registry.chaosCount} ch • {labAudit.registry.actingCount || 198} act • {labAudit.registry.suitCount} suits • {labAudit.registry.faceCount} faces
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[['all', 'All'], ['ability', '198 Abilities'], ['chaos', '22 Chaos'], ['acting', '198 Acting'], ['core', 'Suits / Faces / Core'], ['fail', 'Issues Only']].map(([k, lbl]) => (
                    <button key={k} onClick={() => setLabAuditTab(k)} className={`px-2 py-1 rounded text-[11px] font-bold ${labAuditTab === k ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}>{lbl}</button>
                  ))}
                  <input
                    value={labAuditSearch}
                    onChange={e => setLabAuditSearch(e.target.value)}
                    placeholder="Filter tag/ability/acting..."
                    className="bg-slate-900 border border-white/15 rounded px-2 py-1 text-[11px] text-slate-200 w-40 outline-none focus:border-amber-400"
                  />
                  <button onClick={() => setLabAudit(null)} className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300">Close</button>
                </div>
              </div>
              <div className="max-h-80 overflow-y-auto rounded-xl border border-white/10 bg-slate-950/80">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead className="sticky top-0 bg-slate-900 text-slate-300 uppercase text-[10px] border-b border-white/10">
                    <tr>
                      <th className="p-2">Tag</th>
                      <th className="p-2">Item / Ability / Acting</th>
                      <th className="p-2">Written Rule</th>
                      <th className="p-2">Command(s)</th>
                      <th className="p-2">Netlist / Digest Output</th>
                      <th className="p-2 text-center">Status</th>
                      <th className="p-2 text-center">Try</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {labAudit.rows
                      .filter(r => labAuditTab === 'all' ? true : labAuditTab === 'fail' ? !r.parity : r.category === labAuditTab)
                      .filter(r => !labAuditSearch.trim() || `${r.tag || ''} ${r.name} ${r.rule} ${r.cmd || ''} ${r.liveNote}`.toLowerCase().includes(labAuditSearch.toLowerCase()))
                      .map(r => (
                        <tr key={r.id} className={r.parity ? 'hover:bg-white/[0.02]' : 'bg-rose-950/30 hover:bg-rose-950/40'}>
                          <td className="p-2 font-mono text-[10px] text-indigo-300 whitespace-nowrap">{r.tag}</td>
                          <td className="p-2 font-bold text-amber-200 whitespace-nowrap">{r.name}</td>
                          <td className="p-2 text-slate-300 max-w-xs">{r.rule}</td>
                          <td className="p-2 font-mono text-[10px] text-sky-300 max-w-[180px] truncate" title={r.cmd}>{r.cmd}</td>
                          <td className="p-2 text-slate-400 font-mono text-[10px] max-w-xs truncate" title={r.liveNote}>{r.liveNote}</td>
                          <td className="p-2 text-center font-bold">{r.parity ? <span className="text-emerald-400">PASS</span> : <span className="text-rose-400">FAIL</span>}</td>
                          <td className="p-2 text-center">
                            {r.loadCfg && (
                              <button
                                onClick={() => {
                                  if (r.loadCfg.type === 'ability') {
                                    applyLabPathwayChange(r.loadCfg.pid, r.loadCfg.seq);
                                  } else if (r.loadCfg.type === 'acting') {
                                    applyLabPathwayChange(r.loadCfg.pid, r.loadCfg.seq);
                                    const aRes = testActingCondition(r.loadCfg.pid, r.loadCfg.seq);
                                    setLabActingResult(aRes);
                                  } else if (r.loadCfg.type === 'chaos') {
                                    setLabState(prev => {
                                      const maj = { uid: `lab_m_${r.loadCfg.cid}_${Date.now()}`, type: 'major', majorId: r.loadCfg.cid, roman: ROMAN[r.loadCfg.cid], name: PATHWAYS[r.loadCfg.cid].arcana };
                                      return { ...prev, players: prev.players.map((pl, idx) => idx === 0 ? { ...pl, hand: [maj, ...pl.hand] } : pl), logs: addLog(prev.logs, `Loaded Chaos #${r.loadCfg.cid} (${maj.name}) into your Hand.`, 'chaos') };
                                    });
                                  }
                                  setLabAudit(null);
                                }}
                                className="px-2 py-0.5 rounded bg-violet-600 hover:bg-violet-500 text-white text-[10px] font-bold"
                              >
                                Load
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* COMPACT SANDBOX CONTROLS BAR */}
        <div className="bg-[#12101e] border-b border-white/10 px-3 py-2.5">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center gap-2">
            {/* Pathway & Sequence Picker */}
            <div className="flex items-center gap-1.5 bg-slate-900/90 border border-amber-500/30 rounded-lg p-1">
              <select
                value={labPathwayId}
                onChange={e => applyLabPathwayChange(Number(e.target.value), labSeq)}
                className="bg-transparent text-xs font-semibold text-amber-200 px-1.5 py-1 outline-none"
              >
                {PATHWAYS.map(p => <option key={p.id} value={p.id} className="bg-slate-900">{ROMAN[p.id]}. {p.arcana} ({p.lotm})</option>)}
              </select>
              <select
                value={labSeq}
                onChange={e => applyLabPathwayChange(labPathwayId, Number(e.target.value))}
                className="bg-slate-800 rounded text-xs font-bold text-amber-300 px-2 py-1 outline-none"
              >
                {[9, 8, 7, 6, 5, 4, 3, 2, 1].map(sq => <option key={sq} value={sq}>Seq {sq}: {lp.seqs[sq].name}</option>)}
              </select>
            </div>

            {/* Chaos Event Launcher */}
            <div className="flex items-center gap-1.5 bg-slate-900/90 border border-violet-500/30 rounded-lg p-1">
              <select
                value={labChaosId}
                onChange={e => setLabChaosId(Number(e.target.value))}
                className="bg-transparent text-xs text-violet-200 px-1.5 py-1 outline-none max-w-[180px]"
              >
                {PATHWAYS.map(p => <option key={p.id} value={p.id} className="bg-slate-900">{ROMAN[p.id]}. {p.arcana} (X={p.id})</option>)}
              </select>
              <button onClick={runLabChaos} className="px-2.5 py-1 rounded bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold">
                Invoke Chaos
              </button>
            </div>

            {/* Quick Scenario Buttons */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button onClick={() => runLabScenario('page_trap')} className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/70 border border-white/10 text-[11px] font-semibold">Page Trap</button>
              <button onClick={() => runLabScenario('knight_interrupt')} className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-emerald-950/70 border border-white/10 text-[11px] font-semibold">Knight Block</button>
              <button onClick={() => runLabScenario('king_steal')} className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-amber-950/70 border border-white/10 text-[11px] font-semibold">King Steal</button>
              <button onClick={() => runLabScenario('ace_vs_10')} className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-sky-950/70 border border-white/10 text-[11px] font-semibold">Ace vs 10</button>
              <button onClick={() => runLabScenario('ascend_safe')} className="px-2 py-1.5 rounded-lg bg-emerald-950/60 hover:bg-emerald-900/70 border border-emerald-500/30 text-[11px] font-bold text-emerald-300">Safe Ascend</button>
              <button onClick={() => runLabScenario('ascend_reckless')} className="px-2 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/30 text-[11px] font-bold text-rose-300">Undigested (-3)</button>
            </div>
          </div>
        </div>

        {/* PLAYABLE GAME TABLE (IDENTICAL VISUAL STRUCTURE TO REAL MATCH) */}
        <main className="flex-1 max-w-7xl w-full mx-auto p-3 md:p-4 grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-9 flex flex-col gap-3">
            {/* OPPONENTS ROW */}
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Opponents (Face-down unless revealed by an ability/chaos)</span>
              <button
                type="button"
                onClick={() => setLabRevealAll(v => !v)}
                className={`px-2 py-0.5 rounded border text-[10px] font-bold flex items-center gap-1 transition ${
                  labRevealAll
                    ? 'bg-sky-600/30 border-sky-400/60 text-sky-200'
                    : 'bg-slate-900 border-white/15 text-slate-300 hover:border-sky-400/50'
                }`}
              >
                <Eye className="w-3 h-3" /> {labRevealAll ? 'Debug: All Cards Visible' : 'Fog of War (Click to Peek All)'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {labOpps.map(opp => {
                const op = PATHWAYS[opp.pathwayId];
                return (
                  <div key={opp.id} className="rounded-xl border border-white/10 p-2.5 bg-[#141220]">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-bold text-sm text-slate-100">{opp.name}</div>
                        <div className="text-[11px] text-amber-300/90">{ROMAN[op.id]}. {op.arcana} • {op.seqs[opp.seq]?.name}</div>
                      </div>
                      <span className="px-2 py-0.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 font-serif font-bold text-xs">
                        Seq {opp.seq}
                      </span>
                    </div>
                    <OpponentCardsStrip
                      state={labState}
                      opp={opp}
                      viewerSeat={0}
                      forceRevealAll={labRevealAll}
                    />
                  </div>
                );
              })}
            </div>

            {/* DIVINED DECK TOP BANNER */}
            <RevealedIntelBanner
              state={labState}
              viewerSeat={0}
              deckOnly
              onDismiss={() => setLabState(prev => {
                const nextRev = { ...(prev.revealed || {}) };
                delete nextRev.deck_top_for_0;
                return { ...prev, revealed: nextRev };
              })}
            />

            {/* CENTER ARENA (DECK + TRUMP + PLAYED TRICK CARDS + GRAVE) */}
            <div className="rounded-2xl border border-amber-500/25 bg-gradient-to-b from-[#161324] to-[#0f0d1a] p-4 shadow-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-slate-900 border border-white/10">Deck Top: <strong className="text-sky-300">{cardShortName(labState.deck[0])}</strong> ({labState.deck.length})</span>
                  <span className="px-2 py-0.5 rounded bg-slate-900 border border-white/10">Grave Top: <strong className="text-rose-300">{cardShortName(labState.grave[0])}</strong> ({labState.grave.length})</span>
                </div>
                {labState.trickPlays.length > 0 && (
                  <button onClick={() => runLabScenario('clear_trick')} className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300">
                    Clear Trick to Grave
                  </button>
                )}
              </div>

              <div className="flex flex-col md:flex-row items-center justify-between gap-4 py-1">
                {/* Trump Card */}
                <div className="flex flex-col items-center gap-1 shrink-0">
                  <span className="text-[10px] uppercase tracking-widest text-amber-400 font-bold">Trump Card</span>
                  <TarotCard card={labState.trumpCard} small highlight />
                </div>

                {/* Played Trick Area */}
                <div className="flex-1 flex flex-wrap items-center justify-center gap-3 min-h-[120px]">
                  {labState.trickPlays.length === 0 ? (
                    <div className="text-center text-xs text-slate-400 max-w-md">
                      Click any card in your <span className="text-amber-300 font-semibold">Hand below</span> to play it into this trick, or click <span className="text-amber-300 font-semibold">Activate {lSeq.name}</span> to test your current Sequence ability live!
                    </div>
                  ) : (
                    labState.trickPlays.map((play, idx) => (
                      <div key={`${play.playerId}_${idx}`} className="flex flex-col items-center gap-1">
                        <span className="text-[11px] font-semibold text-slate-300">
                          {labState.players[play.playerId].name} <span className="text-amber-300">({play.effValue})</span>
                        </span>
                        <TarotCard card={play.card} small badge={play.countsAsTrump ? 'TRUMP' : play.isTenOverride ? '10!' : null} />
                      </div>
                    ))
                  )}
                </div>

                {/* Top of Grave Visual */}
                <div className="flex flex-col items-center gap-1 shrink-0">
                  <span className="text-[10px] uppercase tracking-widest text-sky-400 font-bold">Top of Grave</span>
                  {labState.grave[0] ? <TarotCard card={labState.grave[0]} small /> : <div className="w-20 h-28 rounded-xl border border-dashed border-slate-700 flex items-center justify-center text-[10px] text-slate-500">Empty</div>}
                </div>
              </div>
            </div>

            {/* HUMAN LAB DASHBOARD (PATHWAY + ABILITY + BAG + HAND) */}
            <div className="rounded-2xl border border-amber-500/30 bg-[#13111f] p-3.5 space-y-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 pb-2.5 border-b border-white/10">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded-lg bg-amber-500 text-slate-950 font-serif font-bold text-xs">Seq {labHuman.seq}</span>
                    <span className="font-serif font-bold text-base text-amber-100">{ROMAN[lp.id]}. {lp.arcana} — {lSeq.name}</span>
                    <button
                      onClick={() => setLabState(prev => ({
                        ...prev,
                        players: prev.players.map((p, i) => i === 0 ? { ...p, actingDone: !p.actingDone } : p)
                      }))}
                      className={`text-[11px] px-2 py-0.5 rounded-full font-bold border ${
                        labHuman.actingDone ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                      title="Click to toggle Digested status for testing"
                    >
                      {labHuman.actingDone ? 'Digested ✓ (Click to Toggle)' : 'Undigested (Click to Toggle)'}
                    </button>
                  </div>
                  <div className="text-xs text-slate-300">
                    <span className="text-amber-400 font-bold">Ability:</span> {lSeq.ability}
                  </div>
                  <div className="text-xs text-emerald-400">
                    <span className="font-semibold">Acting:</span> {lSeq.acting}
                  </div>
                  {/* Live Acting Condition Telemetry Strip */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] font-mono">
                    <span className={`px-1.5 py-0.5 rounded border ${(labHuman.abilityUsed || labHuman.mods?.usedAbil) ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300' : 'bg-slate-900 border-white/10 text-slate-400'}`}>
                      Abil:{(labHuman.abilityUsed || labHuman.mods?.usedAbil) ? '✓' : '✗'}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded border ${labHuman.mods?.wonTrick ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300' : 'bg-slate-900 border-white/10 text-slate-400'}`}>
                      WonTrick:{labHuman.mods?.wonTrick ? '✓' : '✗'}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded border ${(labHuman.mods?.landedBagHit || 0) > 0 ? 'bg-amber-950/60 border-amber-500/40 text-amber-300' : 'bg-slate-900 border-white/10 text-slate-400'}`}>
                      BagHit:{labHuman.mods?.landedBagHit || 0}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded border ${(labHuman.mods?.landedHandHit || 0) > 0 ? 'bg-amber-950/60 border-amber-500/40 text-amber-300' : 'bg-slate-900 border-white/10 text-slate-400'}`}>
                      HandHit:{labHuman.mods?.landedHandHit || 0}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded border ${labHuman.bagLostThisRound ? 'bg-rose-950/60 border-rose-500/40 text-rose-300' : 'bg-slate-900 border-white/10 text-slate-400'}`}>
                      BagLost:{labHuman.bagLostThisRound ? 'YES' : '0'}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded border ${labHuman.lostCardThisRound ? 'bg-rose-950/60 border-rose-500/40 text-rose-300' : 'bg-slate-900 border-white/10 text-slate-400'}`}>
                      HandLost:{labHuman.lostCardThisRound ? 'YES' : '0'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded border bg-slate-900 border-white/10 text-slate-300">
                      Tuck:{labHuman.mods?.tuckedThisRound || 0} · Suits:{labHuman.mods?.suitActions || 0}
                    </span>
                    {labHuman.mods?.playedChaos && (
                      <span className="px-1.5 py-0.5 rounded border bg-violet-950/60 border-violet-500/40 text-violet-300">Chaos:✓</span>
                    )}
                    {labHuman.mods?.gainedCodes?.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded border bg-sky-950/60 border-sky-500/40 text-sky-300">
                        Gained:{labHuman.mods.gainedCodes.join(',')}{labHuman.mods?.usedGainedCard ? ' (Used ✓)' : ''}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    onClick={runLabAbility}
                    className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-amber-500/20"
                  >
                    <Zap className="w-4 h-4" /> Activate {lSeq.name}
                  </button>
                  <button
                    onClick={() => runLabActingTest(labPathwayId, labSeq)}
                    className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-emerald-500/20"
                    title="Run automated Unified Engine Acting Condition verification for this Pathway & Sequence"
                  >
                    <Check className="w-3.5 h-3.5" /> Test Acting Check
                  </button>
                  <button
                    onClick={runLabEvalEndRoundActing}
                    className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-emerald-500/35 text-emerald-200 font-bold text-xs flex items-center gap-1"
                    title="Evaluate End-of-Round Acting Condition right now against the live Demo Board state"
                  >
                    <Play className="w-3.5 h-3.5" /> Eval End-of-Round
                  </button>
                </div>
              </div>

              {labActingResult && (
                <div className={`rounded-xl px-3 py-2 border text-xs flex flex-wrap items-center justify-between gap-2 ${
                  labActingResult.ok
                    ? 'bg-emerald-950/45 border-emerald-500/40 text-emerald-200'
                    : 'bg-rose-950/45 border-rose-500/40 text-rose-200'
                }`}>
                  <div className="space-y-0.5">
                    <div className="font-bold">
                      {labActingResult.ok ? '✓ ACTING CHECK PASSED' : '✗ ACTING CHECK FAILED'} — {labActingResult.name}
                    </div>
                    <div className="font-mono text-[10px] text-slate-300">
                      Steps: {labActingResult.steps.join(' → ')}
                    </div>
                    <div className="font-mono text-[10px] text-emerald-300/90 break-all">
                      {labActingResult.ok ? (labActingResult.digestReason || labActingResult.netlist) : labActingResult.error}
                    </div>
                  </div>
                  <button onClick={() => setLabActingResult(null)} className="text-slate-400 hover:text-white p-1">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              <div className="flex flex-col md:flex-row gap-4">
                {/* Visual Bag */}
                <div className="md:w-64 shrink-0 bg-slate-950/60 rounded-xl p-2.5 border border-amber-500/20 space-y-2">
                  <div className="text-xs font-bold text-amber-300 flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5" /> Your Bag ({labHuman.bag.length}/{labHuman.mods.maxBag || 3})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {labHuman.bag.map(c => (
                      <TarotCard key={c.uid} card={c} small badge={c.rank === 11 ? 'TRAP' : null} />
                    ))}
                  </div>
                </div>

                {/* Visual Clickable Hand */}
                <div className="flex-1 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-200">Your Hand ({labHuman.hand.length} cards — Click any card to play!)</span>
                    <span className="text-[11px] text-slate-400">
                      Mods: {Object.keys(labHuman.mods).filter(k => labHuman.mods[k]).join(', ') || 'None'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {labHuman.hand.map(card => (
                      <TarotCard key={card.uid} card={card} small highlight onClick={() => handleLabHandCardClick(card)} />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT SIDEBAR: LIVE DEMO NETLIST & TRACE */}
          <aside className="lg:col-span-3 rounded-2xl border border-white/10 bg-[#12101c] p-3 flex flex-col max-h-[680px]">
            <div className="flex items-center justify-between gap-1.5 pb-2 border-b border-white/10">
              <div className="text-xs font-bold uppercase tracking-wider text-violet-300 flex items-center gap-1.5">
                <ScrollText className="w-4 h-4" /> Lab Netlist
              </div>
              <button
                type="button"
                onClick={() => {
                  const chron = exportLogsToNetlist(labState.logs, { fog: true, viewerSeat: 1 });
                  try {
                    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(chron);
                    else {
                      const ta = document.createElement('textarea');
                      ta.value = chron;
                      document.body.appendChild(ta);
                      ta.select();
                      document.execCommand('copy');
                      document.body.removeChild(ta);
                    }
                  } catch (_) {}
                  setNetlistCopied(true);
                  setTimeout(() => setNetlistCopied(false), 1800);
                }}
                className="px-2 py-0.5 rounded bg-violet-500/20 hover:bg-violet-500/35 border border-violet-400/40 text-[10px] font-bold text-violet-200"
              >
                {netlistCopied ? 'Copied ✓' : 'Copy Netlist'}
              </button>
            </div>
            <div className="flex flex-wrap gap-1 py-1.5 border-b border-white/10">
              {[['BAG_ADD', 'Bag'], ['DRAFT', 'Draft'], ['TRICK', 'Trick'], ['ASCEND', 'Ascend'], ['NEXT_ROUND', 'Next Rnd']].map(([pk, lbl]) => (
                <button key={pk} type="button" onClick={() => stepLabPhase(pk)} className={`px-2 py-0.5 rounded text-[10px] font-bold border ${labState.phase === pk ? 'bg-amber-500 text-slate-950 border-amber-400' : 'bg-slate-900 text-slate-300 border-white/10 hover:border-amber-400/50'}`}>
                  {lbl}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 py-1 border-b border-white/5">
              {[['both', 'Both'], ['netlist', 'Netlist'], ['detailed', 'Detailed']].map(([k, lbl]) => (
                <button key={k} type="button" onClick={() => setLogViewMode(k)} className={`flex-1 py-0.5 rounded text-[10px] font-bold ${logViewMode === k ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-400'}`}>{lbl}</button>
              ))}
            </div>
            <div className="flex-1 overflow-y-auto pt-2 space-y-2 text-xs">
              {labState.logs.map(entry => {
                const detailLines = entry.details && entry.details.length > 0 ? entry.details : [{ text: entry.text, tone: entry.tone }];
                const hasPhaseNetlist = entry.headerCode !== undefined;
                return (
                  <div key={entry.id} className="p-2 rounded-lg bg-slate-900/80 border border-white/10 text-slate-200 leading-snug space-y-1.5">
                    {logViewMode !== 'detailed' && (hasPhaseNetlist || entry.code) && (
                      <div className="font-mono text-[11px] font-bold text-amber-100 bg-black/45 px-2 py-1 rounded space-y-0.5 break-words">
                        {hasPhaseNetlist ? (
                          <>
                            <div className="text-amber-300">{entry.headerCode}</div>
                            {entry.actions && entry.actions.length > 0 && (
                              <div className="text-slate-100 whitespace-pre-wrap">{entry.actions.map(a => fogNetlistAction(a, 1)).join(',\n')}</div>
                            )}
                          </>
                        ) : <div className="whitespace-pre-wrap">{fogNetlistAction(entry.code, 1)}</div>}
                      </div>
                    )}
                    {logViewMode !== 'netlist' && (
                      <div className="space-y-0.5 border-t border-white/10 pt-1">
                        {detailLines.map((dl, di) => <div key={di} className="text-[11px] text-slate-300">• {dl.text}</div>)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>
        </main>

        {/* LAB INTERACTIVE MODALS */}
        {labState.pendingInteraction?.type === 'CHOOSE_DISCARD' && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="max-w-lg w-full rounded-2xl border-2 border-rose-500/80 bg-[#1a1220] p-5 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between">
                <h3 className="font-serif font-bold text-lg text-rose-200">
                  Choose {labState.pendingInteraction.count} Card{labState.pendingInteraction.count > 1 ? 's' : ''} to Discard
                </h3>
                <span className="text-xs font-bold text-amber-300">
                  {(labState.pendingInteraction.selectedUids || []).length} / {labState.pendingInteraction.count} selected
                </span>
              </div>
              <p className="text-xs text-slate-300">{labState.pendingInteraction.reason}</p>
              <div className="flex flex-wrap gap-2 justify-center max-h-60 overflow-y-auto py-1">
                {labHuman.hand.map(c => {
                  const isSel = (labState.pendingInteraction.selectedUids || []).includes(c.uid);
                  return (
                    <TarotCard
                      key={c.uid}
                      card={c}
                      small
                      highlight={isSel}
                      onClick={() => {
                        setLabState(prev => {
                          const pi = prev.pendingInteraction;
                          if (!pi || pi.type !== 'CHOOSE_DISCARD') return prev;
                          const sel = pi.selectedUids || [];
                          let nextSel = sel.includes(c.uid) ? sel.filter(u => u !== c.uid) : (sel.length < pi.count ? [...sel, c.uid] : sel);
                          return { ...prev, pendingInteraction: { ...pi, selectedUids: nextSel } };
                        });
                      }}
                    />
                  );
                })}
              </div>
              <button
                disabled={(labState.pendingInteraction.selectedUids || []).length !== labState.pendingInteraction.count}
                onClick={() => {
                  const pi = labState.pendingInteraction;
                  setLabState(prev => {
                    const chosenSet = new Set(pi.selectedUids || []);
                    const discarded = prev.players[0].hand.filter(c => chosenSet.has(c.uid));
                    return {
                      ...prev,
                      pendingInteraction: null,
                      players: prev.players.map((p, idx) => idx === 0 ? { ...p, hand: p.hand.filter(c => !chosenSet.has(c.uid)), lostCardThisRound: true } : { ...p }),
                      grave: [...discarded, ...prev.grave],
                      logs: addLog(
                        prev.logs,
                        `You discarded ${discarded.map(cardShortName).join(', ')} to the Grave.`,
                        'muted',
                        pi.appendEffect ? `${pi.effectPrefix ?? ''}${discarded.map(c => '-' + cardCode(c)).join(',')}` : `#1: (${discarded.map(c => '-' + cardCode(c)).join(',')})`,
                        pi.appendEffect ? { appendEffect: true } : {}
                      )
                    };
                  });
                }}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-bold text-sm transition"
              >
                Confirm Discard ({(labState.pendingInteraction.selectedUids || []).length}/{labState.pendingInteraction.count})
              </button>
            </div>
          </div>
        )}

        {labState.pendingInteraction?.type === 'LAB_TARGET_ABILITY' && (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
            <div className="max-w-sm w-full rounded-2xl border-2 border-amber-400 bg-[#171425] p-5 space-y-3">
              <h3 className="font-serif font-bold text-lg text-amber-200">Choose Target for {lSeq.name}</h3>
              {labOpps.map(opp => (
                <button key={opp.id} onClick={() => setLabState(prev => executeSequenceAbility({ ...prev, pendingInteraction: null }, 0, opp.id))} className="w-full p-3 rounded-xl bg-slate-900 hover:bg-amber-950/50 border border-white/10 text-left text-xs font-bold flex justify-between">
                  <span>{opp.name} (Seq {opp.seq})</span>
                  <ChevronRight className="w-4 h-4 text-amber-400" />
                </button>
              ))}
            </div>
          </div>
        )}

        {labState.pendingInteraction?.type === 'DECK_REORDER' && (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-2xl border-2 border-amber-400 bg-[#171425] p-5 space-y-4">
              <h3 className="font-serif font-bold text-lg text-amber-200">{labState.pendingInteraction.title}</h3>
              <p className="text-xs text-slate-300">Click any card to move it to #1 TOP, then confirm.</p>
              <div className="flex justify-center gap-3">
                {labState.pendingInteraction.cards.map((c, idx) => (
                  <div key={c.uid} className="flex flex-col items-center gap-1">
                    <span className="text-[10px] font-bold text-amber-300">{idx === 0 ? '#1 TOP' : `#${idx+1}`}</span>
                    <TarotCard card={c} small highlight={idx === 0} onClick={() => {
                      const arr = [...labState.pendingInteraction.cards];
                      const [picked] = arr.splice(idx, 1);
                      arr.unshift(picked);
                      setLabState(prev => ({ ...prev, pendingInteraction: { ...prev.pendingInteraction, cards: arr } }));
                    }} />
                  </div>
                ))}
              </div>
              <button onClick={() => {
                const { cards, count } = labState.pendingInteraction;
                setLabState(prev => ({
                  ...prev,
                  deck: [...cards, ...prev.deck.slice(count)],
                  pendingInteraction: null,
                  logs: (() => {
                    const beforeCodes = prev.deck.slice(0, count).map(cardCode).join(',');
                    const afterCodes = cards.map(cardCode).join(',');
                    const code = beforeCodes !== afterCodes ? `k^${boardState(`${beforeCodes}>${afterCodes}`)}` : `k^: V(${afterCodes})`;
                    return addLog(prev.logs, `Reordered Deck top to: ${cards.map(cardShortName).join(' → ')}`, 'emerald', code, { appendEffect: true });
                  })()
                }));
              }} className="w-full py-2 rounded-xl bg-amber-500 text-slate-950 font-bold text-sm">Confirm Order</button>
            </div>
          </div>
        )}

        {labState.pendingInteraction?.type === 'DECK_TOP_OR_BOTTOM' && (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
            <div className="max-w-sm w-full rounded-2xl border-2 border-sky-400 bg-[#141425] p-5 space-y-4 text-center">
              <h3 className="font-serif font-bold text-lg text-sky-200">{labState.pendingInteraction.title}</h3>
              <div className="flex justify-center"><TarotCard card={labState.pendingInteraction.card} highlight /></div>
              <div className="flex gap-2 justify-center">
                <button onClick={() => setLabState(prev => ({ ...prev, pendingInteraction: null, logs: addLog(prev.logs, `Kept ${cardShortName(prev.pendingInteraction.card)} on top.`, 'info', `k^: V(${cardCode(prev.pendingInteraction.card)})`, { appendEffect: true }) }))} className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs">Keep on Top</button>
                <button onClick={() => setLabState(prev => { const d = [...prev.deck]; const t = d.shift(); if (t) d.push(t); return { ...prev, deck: d, pendingInteraction: null, logs: addLog(prev.logs, `Moved ${cardShortName(t)} to bottom of Deck.`, 'info', `k^: V(${cardCode(t)}>k_)`, { appendEffect: true }) }; })} className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-bold text-xs">Send to Bottom</button>
              </div>
            </div>
          </div>
        )}

        {labState.pendingInteraction?.type === 'GRAVE_PICK' && (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-2xl border-2 border-sky-400 bg-[#131424] p-5 space-y-4 text-center">
              <h3 className="font-serif font-bold text-lg text-sky-200">{labState.pendingInteraction.title}</h3>
              <div className="flex flex-wrap justify-center gap-3">
                {labState.pendingInteraction.cards.map(c => (
                  <TarotCard key={c.uid} card={c} small highlight onClick={() => setLabState(prev => {
                    let s = { ...prev, players: prev.players.map(p => ({ ...p, hand: [...p.hand] })), grave: prev.grave.filter(x => x.uid !== c.uid), pendingInteraction: null };
                    s.players[0].hand.push(c);
                    s.logs = addLog(s.logs, `Picked ${cardShortName(c)} from Grave!`, 'emerald');
                    s.logs = markActed(s.players[0], s.logs, 'Retrieved card from Grave');
                    return s;
                  })} />
                ))}
              </div>
            </div>
          </div>
        )}

        {labState.pendingInteraction?.type === 'HAND_SWAP_TRUMP' && (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
            <div className="max-w-lg w-full rounded-2xl border-2 border-amber-400 bg-[#171425] p-5 space-y-4 text-center">
              <h3 className="font-serif font-bold text-lg text-amber-200">{labState.pendingInteraction.title}</h3>
              <div className="flex flex-wrap justify-center gap-2">
                {labState.pendingInteraction.cards.map(c => (
                  <TarotCard key={c.uid} card={c} small highlight onClick={() => setLabState(prev => {
                    let s = { ...prev, players: prev.players.map(p => ({ ...p, hand: [...p.hand] })), roundMods: { ...prev.roundMods, trumpChanged: true }, pendingInteraction: null };
                    s.players[0].hand = s.players[0].hand.filter(x => x.uid !== c.uid);
                    if (s.trumpCard) s.players[0].hand.push(s.trumpCard);
                    s.trumpCard = c;
                    s.logs = addLog(s.logs, `Swapped Trump Card to ${cardShortName(c)}!`, 'gold');
                    return s;
                  })} />
                ))}
              </div>
            </div>
          </div>
        )}

        {labState.pendingInteraction?.type === 'FORBID_SUIT' && (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
            <div className="max-w-sm w-full rounded-2xl border-2 border-amber-400 bg-[#171425] p-5 space-y-4 text-center">
              <h3 className="font-serif font-bold text-lg text-amber-200">{labState.pendingInteraction.title}</h3>
              <div className="grid grid-cols-2 gap-2">
                {SUITS.map(suit => (
                  <button key={suit} onClick={() => setLabState(prev => {
                    let s = { ...prev, roundMods: { ...prev.roundMods, forbidSuit: suit, forbidOwner: 0 }, pendingInteraction: null };
                    s.logs = addLog(s.logs, `PROHIBITION! Forbade ${SUIT_META[suit].name}!`, 'gold');
                    s.logs = markActed(s.players[0], s.logs, `Prohibited ${SUIT_META[suit].name}`);
                    return s;
                  })} className={`p-3 rounded-xl border flex items-center justify-center gap-2 font-bold text-xs ${SUIT_META[suit].bg} ${SUIT_META[suit].border}`}>
                    <SuitIcon suit={suit} className="w-4 h-4" /> {SUIT_META[suit].name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {labState.pendingInteraction?.type === 'INTERRUPT' && (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-2xl border-2 border-rose-500 bg-[#1a1220] p-5 space-y-4 text-center">
              <h3 className="font-serif font-bold text-lg text-amber-100">Incoming Attack — Interrupt?</h3>
              <p className="text-xs text-slate-300">Dummy A played {cardShortName(labState.pendingInteraction.card)}! Play {cardShortName(labState.pendingInteraction.blockCard)} to block?</p>
              <div className="flex gap-2 justify-center">
                <button onClick={() => {
                  const { attackerId, card, blockCard, attackType } = labState.pendingInteraction;
                  setLabState(prev => {
                    let s = { ...prev, pendingInteraction: null, players: prev.players.map(p => ({ ...p, hand: [...p.hand], bag: [...p.bag], mods: { ...p.mods } })), deck: [...prev.deck], grave: [...prev.grave] };
                    s.players[0].hand = s.players[0].hand.filter(c => c.uid !== blockCard.uid);
                    if (attackType === 'sword') s.players[0].mods.bagImmune = true;
                    if (attackType === 'wand') s.players[0].mods.handImmune = true;
                    s.logs = addLog(s.logs, `INTERRUPT! Blocked with ${cardShortName(blockCard)}!`, 'emerald', instantCastCode(s.players[0], cardCode(blockCard), `block ${pCode(attackerId)}`));
                    applyInstantFaceSuitAction(s, s.players[0], s.players[attackerId], blockCard);
                    s.grave.unshift(blockCard);
                    return playTrickCard(s, attackerId, card, 0, true);
                  });
                }} className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs">Block!</button>
                <button onClick={() => {
                  const { attackerId, card } = labState.pendingInteraction;
                  setLabState(prev => playTrickCard({ ...prev, pendingInteraction: null }, attackerId, card, 0, true));
                }} className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200 font-bold text-xs">Take Hit</button>
              </div>
            </div>
          </div>
        )}
        {labState.pendingInteraction?.type === 'UNIFIED_PENDING' && dispatchNetlistCommand && (
          <UnifiedPendingModal
            state={labState}
            pending={labState.pendingInteraction.pending}
            onCommand={(cmd) => setLabState(prev => dispatchNetlistCommand(prev, cmd))}
          />
        )}
      </div>
    );
}
