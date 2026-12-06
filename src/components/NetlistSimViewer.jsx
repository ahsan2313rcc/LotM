import { useEffect, useState } from 'react';
import {
  Terminal, Play, Pause, SkipBack, SkipForward, ChevronLeft, ChevronRight,
  Copy, Check, Shuffle, Layers, Sparkles
} from 'lucide-react';
import { runNetlistAIMatch, formatBrainLabel } from '../engine/aiPolicy.js';
import { pCode } from '../utils/netlist.js';

const PHASE_BADGE = {
  BAG: 'bg-sky-900/70 text-sky-200 border-sky-500/40',
  DRAFT: 'bg-violet-900/70 text-violet-200 border-violet-500/40',
  TRICK: 'bg-amber-900/70 text-amber-200 border-amber-500/40',
  TRICK_REWARD: 'bg-emerald-900/70 text-emerald-200 border-emerald-500/40',
  ASCEND: 'bg-rose-900/70 text-rose-200 border-rose-500/40',
  TRIM: 'bg-slate-800 text-slate-200 border-slate-500/40',
  GAME_OVER: 'bg-amber-500/30 text-amber-100 border-amber-400'
};

export function NetlistSimViewer({
  playerCount = 2,
  seatBrains = ['nn_small', 'heuristic_6', 'heuristic_5', 'heuristic_4'],
  handLimitMode = '10-7',
  roundLimit = 45,
  nnBank = null,
  openReplayWithNetlist = null,
  inspectConfig = null
}) {
  const [seed, setSeed] = useState(() => inspectConfig?.seed ?? (Math.floor(Math.random() * 900000) + 100000));
  const [activePathways, setActivePathways] = useState(() => inspectConfig?.pathways || null);
  const [activePlayerCount, setActivePlayerCount] = useState(() => inspectConfig?.playerCount || playerCount);
  const [activeBrains, setActiveBrains] = useState(() => inspectConfig?.seatBrains || seatBrains);
  const [match, setMatch] = useState(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(450);
  const [showSnapshots, setShowSnapshots] = useState(true);
  const [copied, setCopied] = useState(false);

  const launchMatch = (nextSeed = seed, override = null) => {
    setPlaying(false);
    const numSeed = Number(nextSeed) || 42;
    const pc = override?.playerCount ?? playerCount;
    const br = override?.seatBrains ?? seatBrains;
    const pw = override ? (override.pathways ?? null) : null;
    const hlm = override?.handLimitMode ?? handLimitMode;
    setActivePlayerCount(pc);
    setActiveBrains(br);
    setActivePathways(pw);
    const res = runNetlistAIMatch({
      playerCount: pc,
      seatBrains: br,
      pathways: pw,
      nnBank,
      seed: numSeed,
      handLimitMode: hlm,
      maxRounds: Math.max(10, Math.min(75, Number(roundLimit) || 75)),
      maxSteps: 1600
    });
    setMatch(res);
    setStepIdx(0);
  };

  // Load requested simulated game whenever inspectConfig changes, or run initial random match
  useEffect(() => {
    if (inspectConfig?.seed != null) {
      setSeed(inspectConfig.seed);
      launchMatch(inspectConfig.seed, inspectConfig);
    } else if (!match) {
      launchMatch(seed);
    }
  }, [inspectConfig?.reqId]);

  // Auto-play timer
  useEffect(() => {
    if (!playing || !match || !match.frames?.length) return;
    if (stepIdx >= match.frames.length - 1) {
      setPlaying(false);
      return;
    }
    const id = setTimeout(() => {
      setStepIdx(i => Math.min(match.frames.length - 1, i + 1));
    }, speedMs);
    return () => clearTimeout(id);
  }, [playing, stepIdx, speedMs, match]);

  const frames = match?.frames || [];
  const frame = frames[stepIdx] || null;
  const totalSteps = frames.length;

  const buildUnifiedNetlistText = () => {
    if (!match) return '';
    return [
      `// LoTM Unified Netlist Match (seed=${match.seed}, players=${match.playerCount})`,
      match.initialSnapshot,
      '',
      '// Command & Output Stream',
      ...frames.map(f => `[#${f.stepNum} R${f.round} ${f.phase}${f.pendingType ? ':' + f.pendingType : ''}] CMD: ${f.chosenCmd}  =>  ${f.outNetlist.join(' | ') || '(phase advance)'}`)
    ].join('\n');
  };

  const copyNetlist = () => {
    if (!match) return;
    const text = buildUnifiedNetlistText();
    try {
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text);
    } catch (_) {}
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="space-y-4">
      {/* TOP TOOLBAR */}
      <div className="rounded-2xl border border-indigo-500/40 bg-[#121020] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span className="font-bold text-indigo-300 flex items-center gap-1.5">
            <Terminal className="w-4 h-4" /> Pure Netlist AI Simulation ({activePlayerCount}P)
          </span>
          <span className="text-slate-400">
            {activeBrains.slice(0, activePlayerCount).map((b, i) => `P${i + 1}:${formatBrainLabel(b)}`).join(' • ')}
          </span>
          {activePathways && (
            <span className="px-2 py-0.5 rounded bg-violet-950/70 border border-violet-500/40 text-violet-200 font-mono text-[10px]">
              Locked Matchup
            </span>
          )}
          <label className="flex items-center gap-1.5 ml-2">
            <span className="text-slate-400 font-semibold">Seed:</span>
            <input
              type="number"
              value={seed}
              onChange={e => setSeed(Number(e.target.value) || 1)}
              className="w-24 bg-slate-950 border border-indigo-500/40 rounded-lg px-2 py-1 text-amber-300 font-mono font-bold outline-none"
            />
          </label>
          <button
            onClick={() => launchMatch(seed)}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold flex items-center gap-1"
          >
            <Play className="w-3.5 h-3.5" /> Run Seed
          </button>
          <button
            onClick={() => {
              const s = Math.floor(Math.random() * 900000) + 100000;
              setSeed(s);
              launchMatch(s);
            }}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1"
          >
            <Shuffle className="w-3.5 h-3.5" /> New Random Match
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {openReplayWithNetlist && match && (
            <button
              onClick={() => openReplayWithNetlist(buildUnifiedNetlistText(), `Unified Netlist Match (seed=${match.seed})`)}
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold flex items-center gap-1"
              title="Load this exact Option A netlist into the Visual Board Replay Studio"
            >
              <Play className="w-3.5 h-3.5" /> Replay on Visual Board
            </button>
          )}
          <button
            onClick={() => setShowSnapshots(v => !v)}
            className={`px-2.5 py-1.5 rounded-lg border font-bold flex items-center gap-1 ${showSnapshots ? 'bg-amber-500/20 border-amber-400/60 text-amber-200' : 'bg-slate-900 border-white/10 text-slate-400'}`}
          >
            <Layers className="w-3.5 h-3.5" /> Board Snapshot
          </button>
          <button
            onClick={copyNetlist}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/10 text-slate-200 font-bold flex items-center gap-1"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied!' : 'Copy Full Netlist'}
          </button>
        </div>
      </div>

      {/* MATCH SUMMARY + PLAYBACK CONTROLS */}
      {match && (
        <div className="rounded-2xl border border-white/10 bg-[#13111f] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-2 py-0.5 rounded font-bold border ${match.ok ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300' : 'bg-rose-950/70 border-rose-500/40 text-rose-300'}`}>
                {match.ok ? 'Engine OK (0 Errors)' : `Error: ${match.error}`}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-900 border border-white/10 font-mono text-slate-300">
                Steps: <strong className="text-amber-300">{stepIdx + 1}</strong> / {totalSteps}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-900 border border-white/10 font-mono text-slate-300">
                Rounds: <strong className="text-sky-300">{match.rounds}</strong>
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-900 border border-white/10 text-slate-200">
                Result: <strong className="text-amber-300">
                  {match.winnerId != null
                    ? `${match.players[match.winnerId]?.name} (${match.players[match.winnerId]?.arcana}) — Seq 0 Apotheosis!`
                    : 'Round Cap Reached'}
                </strong>
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button onClick={() => { setPlaying(false); setStepIdx(0); }} className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200" title="Start">
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => { setPlaying(false); setStepIdx(i => Math.max(0, i - 1)); }} className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200" title="Previous Step">
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setPlaying(p => !p)}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold flex items-center gap-1"
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {playing ? 'Pause' : 'Auto-Step'}
              </button>
              <button onClick={() => { setPlaying(false); setStepIdx(i => Math.min(totalSteps - 1, i + 1)); }} className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200" title="Next Step">
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => { setPlaying(false); setStepIdx(Math.max(0, totalSteps - 1)); }} className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200" title="End">
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <select
                value={speedMs}
                onChange={e => setSpeedMs(Number(e.target.value))}
                className="ml-1 bg-slate-900 border border-white/10 rounded-lg px-2 py-1 text-[11px] text-slate-200 font-mono"
              >
                <option value={900}>0.5×</option>
                <option value={450}>1×</option>
                <option value={180}>2.5×</option>
                <option value={60}>8×</option>
              </select>
            </div>
          </div>

          {totalSteps > 1 && (
            <input
              type="range"
              min={0}
              max={totalSteps - 1}
              value={stepIdx}
              onChange={e => { setPlaying(false); setStepIdx(Number(e.target.value)); }}
              className="w-full accent-amber-400 cursor-pointer"
            />
          )}
        </div>
      )}

      {/* MAIN NETLIST INSPECTOR GRID */}
      {frame && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* LEFT: CURRENT STEP DETAILS (PHASE, SEAT, OPTIONS, COMMAND, OUTPUT, SNAPSHOT) */}
          <div className="lg:col-span-7 space-y-3">
            {/* STEP HEADER & SEAT STATUS */}
            <div className="rounded-2xl border border-amber-500/30 bg-[#141222] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-slate-950 border border-white/10 font-mono text-xs font-bold text-amber-300">
                    STEP #{frame.stepNum}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-950 border border-white/10 font-mono text-xs text-sky-300">
                    Round {frame.round}
                  </span>
                  <span className={`px-2 py-0.5 rounded border text-xs font-bold font-mono ${PHASE_BADGE[frame.phase] || 'bg-slate-800 text-slate-200 border-white/10'}`}>
                    PHASE: {frame.phase}{frame.pendingType ? ` (${frame.pendingType})` : ''}
                  </span>
                </div>
                <span className="text-xs font-mono text-indigo-300">
                  Actor: <strong className="text-white">{pCode(frame.seat)} {frame.actorName}</strong> • {frame.actorPathway} (Seq {frame.actorSeq})
                </span>
              </div>

              {/* COMPACT SEAT TABLE */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {frame.playersSummary.map(ps => (
                  <div
                    key={ps.id}
                    className={`rounded-xl p-2 border text-[11px] font-mono ${
                      ps.id === frame.seat
                        ? 'bg-indigo-950/50 border-indigo-400/60'
                        : 'bg-slate-950/70 border-white/10'
                    }`}
                  >
                    <div className="font-bold text-amber-200 truncate">{pCode(ps.id)} {ps.arcana}</div>
                    <div className="text-slate-300">
                      Seq <strong className="text-amber-300">{ps.seq}</strong> {ps.digested ? <span className="text-emerald-400">✓Dig</span> : ''}
                    </div>
                    <div className="text-slate-400">
                      H:{ps.hand} • B:{ps.bag}{ps.skipped ? ' • SKIP' : ''}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* COMMAND & ENGINE OUTPUT DELTA */}
            <div className="rounded-2xl border border-emerald-500/35 bg-[#101420] p-4 space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> Executed Action (Input Command → Output Netlist)
              </div>
              <div className="grid grid-cols-1 gap-2 font-mono text-xs">
                <div className="rounded-xl bg-slate-950 border border-sky-500/30 px-3 py-2">
                  <div className="text-[10px] uppercase text-sky-400 font-bold mb-0.5">AI Netlist Command ({frame.brainLabel} • score {frame.chosenScore})</div>
                  <div className="text-amber-200 font-bold text-sm">{frame.chosenCmd}</div>
                  <div className="text-[11px] font-sans text-slate-400 mt-0.5">{frame.chosenLabel}</div>
                </div>
                <div className="rounded-xl bg-slate-950 border border-emerald-500/30 px-3 py-2">
                  <div className="text-[10px] uppercase text-emerald-400 font-bold mb-0.5">Engine Output Netlist</div>
                  <pre className="text-emerald-300 whitespace-pre-wrap text-xs">
                    {frame.outNetlist.length > 0 ? frame.outNetlist.join('\n') : '(phase / turn transition — no delta emitted)'}
                  </pre>
                </div>
              </div>
            </div>

            {/* LEGAL OPTIONS PANEL */}
            <div className="rounded-2xl border border-indigo-500/30 bg-[#12101e] p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold uppercase tracking-wider text-indigo-300">
                  Legal Netlist Options ({frame.totalOptions} available — top {frame.options.length} ranked)
                </span>
                <span className="text-[10px] font-mono text-slate-400">Ranked by {frame.brainLabel}</span>
              </div>
              <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                {frame.options.map((opt, idx) => {
                  const isChosen = opt.cmd === frame.chosenCmd;
                  return (
                    <div
                      key={`${opt.cmd}_${idx}`}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 ${
                        isChosen
                          ? 'bg-emerald-950/60 border-emerald-400/70 text-emerald-100'
                          : 'bg-slate-950/70 border-white/5 text-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-bold text-amber-300 shrink-0">{opt.cmd}</span>
                        <span className="text-slate-400 truncate">{opt.label}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono text-[10px]">
                        <span className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-400">{opt.category}</span>
                        <span className={isChosen ? 'text-emerald-300 font-bold' : 'text-slate-400'}>
                          {opt.score}
                        </span>
                        {isChosen && <span className="px-1.5 py-0.5 rounded bg-emerald-500 text-slate-950 font-extrabold">CHOSEN</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* REPRODUCIBLE BOARD STATE SNAPSHOT */}
            {showSnapshots && (
              <div className="rounded-2xl border border-amber-500/25 bg-[#100e1a] p-3.5 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                  Full Reproducible Board State Snapshot (After Step #{frame.stepNum})
                </div>
                <pre className="bg-slate-950 border border-white/10 rounded-xl p-2.5 text-[10px] font-mono text-amber-100/90 overflow-x-auto whitespace-pre leading-relaxed">
                  {frame.snapshotAfter}
                </pre>
              </div>
            )}
          </div>

          {/* RIGHT: PURE NETLIST STREAM (CLICK ANY LINE TO JUMP) */}
          <div className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#0d0c16] p-3.5 flex flex-col max-h-[760px]">
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/10">
              <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                Complete Netlist Stream (Click step to inspect)
              </span>
              <span className="text-[10px] font-mono text-slate-400">seed={match.seed}</span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1 font-mono text-[11px] pr-1">
              {frames.map((f, idx) => {
                const active = idx === stepIdx;
                const past = idx < stepIdx;
                return (
                  <button
                    key={f.stepNum}
                    type="button"
                    onClick={() => { setPlaying(false); setStepIdx(idx); }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg border transition ${
                      active
                        ? 'bg-indigo-950/80 border-indigo-400 text-white shadow'
                        : past
                          ? 'bg-slate-950/60 border-white/5 text-slate-300 hover:bg-slate-900'
                          : 'bg-slate-950/25 border-transparent text-slate-500 hover:bg-slate-900/60 hover:text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="text-sky-400">#{f.stepNum} R{f.round} {f.phase}{f.pendingType ? `:${f.pendingType}` : ''}</span>
                      <span className="text-amber-300 font-bold">{f.chosenCmd}</span>
                    </div>
                    {f.outNetlist.length > 0 && (
                      <div className="text-[10px] text-emerald-300/90 truncate mt-0.5">
                        → {f.outNetlist.join(' | ')}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
