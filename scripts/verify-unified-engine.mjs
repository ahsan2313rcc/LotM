/**
 * Comprehensive Verification Suite for the Unified Netlist-Driven LoTM Game Engine.
 *
 * Run with:
 *   node scripts/verify-unified-engine.mjs
 */
import assert from 'node:assert/strict';
import {
  ABILITY_TAGS,
  CHAOS_TAGS,
  SUIT_TAGS,
  FACE_TAGS,
  PATHWAYS
} from '../src/data/constants.js';
import {
  createInitialState,
  makeCardFromCode,
  stateToNetlist,
  netlistToState,
  verifyAbilityRegistry,
  CHAOS_HANDLERS,
  SUIT_HANDLERS,
  FACE_HANDLERS,
  step,
  runNetlistScript,
  runFullNetlistGame,
  runUnifiedScreening
} from '../src/engine/index.js';
import { makeScreeningBoard } from '../src/engine/screening.js';
import { cardCode } from '../src/utils/cards.js';

let passed = 0;
function check(label, fn) {
  fn();
  passed++;
  console.log(`PASS: ${label}`);
}

// 1. Canonical Tag Uniqueness & Handler Registry Coverage
check('Canonical unique tag counts (198 abilities, 22 chaos, 4 suits, 4 faces)', () => {
  assert.equal(ABILITY_TAGS.length, 198, 'Expected 198 ability tags');
  assert.equal(new Set(ABILITY_TAGS).size, 198, 'Ability tags must be 100% unique');
  assert.equal(CHAOS_TAGS.length, 22, 'Expected 22 chaos tags');
  assert.equal(new Set(CHAOS_TAGS).size, 22, 'Chaos tags must be 100% unique');
  assert.equal(SUIT_TAGS.length, 4, 'Expected 4 suit tags');
  assert.equal(FACE_TAGS.length, 4, 'Expected 4 face tags');

  const reg = verifyAbilityRegistry();
  assert.equal(reg.ok, true, `Registry mismatch: ${JSON.stringify(reg)}`);
  assert.equal(Object.keys(CHAOS_HANDLERS).length, 22);
  assert.equal(Object.keys(SUIT_HANDLERS).length, 4);
  assert.equal(Object.keys(FACE_HANDLERS).length, 4);
  for (const tag of CHAOS_TAGS) assert.equal(typeof CHAOS_HANDLERS[tag], 'function', `Missing chaos handler ${tag}`);
  for (const tag of SUIT_TAGS) assert.equal(typeof SUIT_HANDLERS[tag], 'function', `Missing suit handler ${tag}`);
  for (const tag of FACE_TAGS) assert.equal(typeof FACE_HANDLERS[tag], 'function', `Missing face handler ${tag}`);
});

// 2. Full 433-Check Behavioral Screening Suite (198 Abilities + 22 Chaos + 198 Acting + 15 Suits/Faces/Rules)
check('Unified Behavioral Screening Suite (198 abilities + 22 chaos + 198 acting + 15 suits/faces/rules)', () => {
  const res = runUnifiedScreening();
  if (!res.summary.allPassed) {
    const fails = res.rows.filter(r => !r.ok).map(r => `${r.id} (${r.tag || r.name}): ${r.liveNote}`);
    throw new Error(`Screening failed (${res.summary.totalPassed}/${res.summary.totalTests}):\n  ${fails.join('\n  ')}`);
  }
  assert.equal(res.summary.abilitiesPassed, 198);
  assert.equal(res.summary.chaosPassed, 22);
  assert.equal(res.summary.actingPassed, 198);
  assert.equal(res.summary.totalPassed, res.summary.totalTests);
  console.log(`      (${res.summary.totalPassed}/${res.summary.totalTests} behavioral assertions passed)`);
});

// 3. Chaos Anytime Verification across BAG, DRAFT, TRICK, ASCEND
check('Chaos events playable anytime in BAG, DRAFT, TRICK, and ASCEND phases', () => {
  for (const phase of ['BAG', 'DRAFT', 'TRICK', 'ASCEND']) {
    const b = makeScreeningBoard({ pid: 0, seq: 5 });
    b.phase = phase;
    if (phase === 'DRAFT') b.centerDraft = [makeCardFromCode('S9'), makeCardFromCode('C7')];
    b.players[0].hand.push(makeCardFromCode('X4')); // Trick-effective Chaos (Emperor)
    const r = step(b, '#1: !X4', { interactive: false });
    assert.equal(r.ok, true, `Failed to cast !X4 in ${phase}: ${r.error}`);
    assert.equal(r.state.roundMods.invertTrick, true, `X4 modifier not set in ${phase}`);
    assert.equal(r.state.deck.some(c => cardCode(c) === 'X4'), true, `X4 did not recycle to deck in ${phase}`);
  }
});

// 4. Ability Attack Blockable by Knight/Queen Interrupt
check('Ability-based Bag/Hand attacks are blocked by Knight/Queen', () => {
  // 4A. Hand discard ability (Hunter S8 Provoker z7q8) blocked by Pentacles Queen (PQ)
  const b1 = makeScreeningBoard({ pid: 7, seq: 8 });
  b1.players[1].hand.push(makeCardFromCode('PQ'));
  const hBefore = b1.players[1].hand.length;
  const r1 = step(b1, '#1: z7q8(#2)', { interactive: false });
  assert.equal(r1.ok, true, `z7q8 failed: ${r1.error}`);
  assert.equal(r1.state.players[1].faceCounts.Q, 1, 'Expected Queen counter to increment');
  assert.equal(r1.state.players[1].lostCardThisRound, false, 'Queen should block ability Hand discard');
  assert.equal(r1.state.players[1].hand.length, hBefore, 'PQ spent (-1) + Pentacle draw (+1) = net 0');
  assert.equal(r1.state.grave.some(c => cardCode(c) === 'PQ'), true, 'PQ should be in Grave');

  // 4B. Bag destruction ability (Hunter S5 Reaper z7q5) blocked by Pentacles Knight (PN)
  const b2 = makeScreeningBoard({ pid: 7, seq: 5 });
  b2.players[1].hand.push(makeCardFromCode('PN'));
  const bagBefore = b2.players[1].bag.length;
  const r2 = step(b2, '#1: z7q5(#2)', { interactive: false });
  assert.equal(r2.ok, true, `z7q5 failed: ${r2.error}`);
  assert.equal(r2.state.players[1].faceCounts.N, 1, 'Expected Knight counter to increment');
  assert.equal(r2.state.players[1].bagLostThisRound, false, 'Knight should block ability Bag attack');
  assert.equal(r2.state.players[1].bag.length, bagBefore, 'Bag should be intact after Knight block');
  assert.equal(r2.state.grave.some(c => cardCode(c) === 'PN'), true, 'PN should be in Grave');
});

// 5. Lossless Board Snapshot Round-Trip
check('FEN-style Netlist Board Snapshot round-trip (stateToNetlist <-> netlistToState)', () => {
  const s0 = createInitialState({ playerCount: 3, seed: 202604, pathways: [0, 7, 14] });
  const snap1 = stateToNetlist(s0);
  const restored = netlistToState(snap1);
  const snap2 = stateToNetlist(restored);
  assert.equal(snap2, snap1, 'Snapshot round-trip mismatch');
});

// 6. Deterministic Netlist Reproducibility (Option A) & Multi-Player Headless Games
check('Deterministic netlist replay & 2P/3P/4P full headless netlist games', () => {
  const configs = [
    { playerCount: 2, seed: 101, pathways: [0, 1] },
    { playerCount: 3, seed: 202, pathways: [2, 7, 13] },
    { playerCount: 4, seed: 303, pathways: [4, 9, 15, 20] },
    { playerCount: 3, seed: 404, pathways: [5, 11, 18] },
    { playerCount: 2, seed: 505, pathways: [8, 21] }
  ];

  for (const cfg of configs) {
    const run1 = runFullNetlistGame({ ...cfg, maxSteps: 600, maxRounds: 25 });
    assert.equal(run1.ok, true, `Game failed (seed=${cfg.seed}): ${run1.error}`);
    assert.ok(run1.steps > 20, `Expected meaningful steps, got ${run1.steps}`);

    // Replay exact netlist command script from fresh initial state with same seed -> MUST match bit-for-bit!
    const init = createInitialState({
      playerCount: cfg.playerCount,
      pathways: cfg.pathways,
      humanSeats: [],
      seed: cfg.seed,
      handLimitMode: '10-7'
    });
    const replay = runNetlistScript(init, run1.commands, { interactive: false });
    assert.equal(replay.ok, true, `Replay failed (seed=${cfg.seed}): ${replay.error}`);
    assert.equal(
      stateToNetlist(replay.state),
      stateToNetlist(run1.state),
      `Non-deterministic replay divergence on seed=${cfg.seed}`
    );
  }
  console.log(`      (All ${configs.length} multi-player games + exact netlist replays matched bit-for-bit)`);
});

console.log(`\nALL ${passed} UNIFIED ENGINE VERIFICATION SUITES PASSED!`);
