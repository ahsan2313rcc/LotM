/**
 * Unified Option-A Netlist Replay Builder (src/engine/replay.js)
 *
 * Accepts EITHER:
 *   1. Option A Unified Netlist (S=v2 ... board snapshot header + netlist command stream,
 *      including formatted "[#1 R1 BAG] CMD: #1: +/W9 => ..." lines copied from NetlistSimViewer)
 *      -> Executes EVERY command through the real deterministic engine (netlistToState + step)
 *         to produce 100% lossless visual replay frames!
 *   2. Legacy shorthand chronicle netlist (G= #1: z0..., R1=, D1=, T1=, A1&)
 *      -> Delegates cleanly to parseNetlistToFrames().
 */
import { parseNetlistToFrames } from '../utils/netlist.js';
import { netlistToState } from './state.js';
import { step } from './engine.js';

function toReplayBoardState(st) {
  return {
    round: st.round ?? 1,
    phase: st.phase || 'BAG',
    banner: `Round ${st.round ?? 1} • ${st.phase}`,
    trumpCard: st.trumpCard ? { ...st.trumpCard } : null,
    winnerId: st.winnerId ?? null,
    players: (st.players || []).map(p => ({
      id: p.id,
      name: p.name || `#${p.id + 1}`,
      pathwayId: p.pathwayId ?? 0,
      seq: p.seq ?? 9,
      digested: !!p.actingDone,
      inactive: !!p.skippedThisRound,
      hand: (p.hand || []).map(c => ({ ...c })),
      bag: (p.bag || []).map(c => ({ ...c }))
    })),
    centerDraft: (st.centerDraft || []).map(c => ({ ...c })),
    trickPlays: (st.trickPlays || []).map(tp => ({
      playerId: tp.playerId,
      card: tp.card ? { ...tp.card } : tp.card,
      tvTag: tp.effValue != null ? `(${tp.effValue})` : ''
    })),
    grave: (st.grave || []).map(c => ({ ...c })),
    deckTop: (st.deck || []).slice(0, 6).map(c => ({ ...c }))
  };
}

/**
 * Parse an Option A Unified Netlist (S=v2 header + command stream) OR a legacy G=... netlist
 * into ReplayScreen-compatible visual frames.
 */
export function parseAnyNetlistToReplayFrames(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return [];

  // Detect Option A Unified Netlist (contains S= R<n> PH=... header)
  if (/^S=\s*R\d+\b/m.test(text)) {
    const lines = text.split(/\r?\n/);
    const snapLines = [];
    const cmdLines = [];
    let inSnapshot = false;

    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('//')) {
        if (inSnapshot && !line) inSnapshot = false;
        continue;
      }
      if (/^S=\s*R\d+\b/.test(line)) {
        inSnapshot = true;
        snapLines.push(line);
        continue;
      }
      if (inSnapshot && /^(P\d+=|K=|G=|T=|D=|TP=|RM=|WAIT=|PQ=)/.test(line)) {
        snapLines.push(line);
        continue;
      }
      inSnapshot = false;

      // Support annotated stream lines: "[#1 R1 BAG] CMD: #1: +/W9  =>  #1: +/W9"
      const annM = line.match(/CMD:\s*(.+?)(?:\s+=>.*)?$/);
      if (annM) {
        cmdLines.push(annM[1].trim());
      } else if (/^(#\d+:|!\[#\d+:)/.test(line)) {
        cmdLines.push(line);
      }
    }

    if (snapLines.length > 0) {
      try {
        let state = netlistToState(snapLines.join('\n'));
        const frames = [
          {
            token: snapLines[0],
            desc: `Initial Unified Board Snapshot (seed=${state.seed}, ${state.players.length}P)`,
            roundKey: 0,
            roundLabel: 'Setup',
            phase: state.phase,
            state: toReplayBoardState(state)
          }
        ];

        for (let i = 0; i < cmdLines.length; i++) {
          const cmd = cmdLines[i];
          const res = step(state, cmd, { interactive: false });
          if (!res.ok) {
            frames.push({
              token: cmd,
              desc: `Replay halted at step ${i + 1}: ${res.error}`,
              roundKey: state.round,
              roundLabel: `Round ${state.round}`,
              phase: state.phase,
              state: toReplayBoardState(state)
            });
            break;
          }
          const prevRound = state.round;
          const prevPhase = state.phase;
          state = res.state;
          const outText = res.outNetlist.join(' | ');
          frames.push({
            token: cmd,
            desc: outText || `${prevPhase} → ${state.phase}`,
            roundKey: prevRound,
            roundLabel: `Round ${prevRound}`,
            phase: prevPhase,
            state: toReplayBoardState(state)
          });
        }
        return frames;
      } catch (_) {
        // Fall through to legacy parser if snapshot was malformed
      }
    }
  }

  return parseNetlistToFrames(text);
}
