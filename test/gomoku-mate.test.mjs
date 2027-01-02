import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const engine = require('../js/gomoku-engine.js');

function board(stones) {
    const result = engine.createBoard();
    for (const [row, col, player] of stones) result[row][col] = player;
    return result;
}

test('VCF returns the shortest proof and counts real plies', () => {
    const stones = [];
    for (const [row, col] of [[4, 6], [5, 7], [6, 5], [7, 5], [7, 7], [8, 7], [8, 9]]) stones.push([row, col, 1]);
    for (const [row, col] of [[5, 6], [6, 6], [6, 7], [7, 8], [8, 5], [8, 6]]) stones.push([row, col, 2]);
    const result = engine.findVcfWin(board(stones), 2);
    assert.ok(result, 'the position must still have a VCF');
    assert.deepEqual({ row: result.move.row, col: result.move.col }, { row: 7, col: 6 });
    assert.equal(result.line.length, 2, 'the old first-found line had three attacker moves');
    assert.equal(result.plies, 5, 'root move, forced block, second four, forced block, five');
});

test('VCT returns the shortest proof and counts real plies', () => {
    const stones = [
        [8, 4, 2], [8, 6, 1], [8, 7, 1], [8, 9, 2], [9, 7, 2],
        [9, 8, 1], [9, 9, 1], [9, 10, 1], [10, 8, 2], [10, 9, 2], [10, 10, 1]
    ];
    const result = engine.findVctWin(board(stones), 1);
    assert.ok(result, 'the position must still have a VCT');
    assert.deepEqual({ row: result.move.row, col: result.move.col }, { row: 7, col: 7 });
    assert.equal(result.line.length, 9, 'a nine-ply proof exists; the old first-found line was eleven');
    assert.equal(result.plies, 11, 'the final open four adds its block and five');
});

test('root VCT loss uses the same real-ply scale as minimax', () => {
    const current = board([
        [7, 6, 2], [7, 8, 2], [6, 7, 2], [8, 7, 2],
        [5, 5, 1], [6, 6, 1], [8, 8, 1], [0, 0, 1]
    ]);
    const result = engine.searchRootMove(current, { row: 9, col: 9 }, 1, 2);
    assert.equal(result.score, engine.WIN_SCORE - 6, 'root move + VCT proof + final conversion');
});

test('root immediate opponent five is scored as two plies, not one', () => {
    const current = board([
        [7, 4, 1], [7, 5, 1], [7, 6, 1], [7, 7, 1], [7, 8, 2], [0, 1, 2]
    ]);
    const result = engine.searchRootMove(current, { row: 0, col: 0 }, 2, 4);
    assert.equal(result.score, -engine.WIN_SCORE + 2, 'White root move is ply one, Black five is ply two');
});

test('D10 root search sees the counter-VCF after the forced block in the 2027-01-02 game', () => {
    // The first 38 moves of records/gomoku-2027-01-02T08-11-00-935Z.json. Black to move;
    // (6,11) makes a four, White's only block (5,11) creates a VCF, and the root extension
    // makes D10 see the resulting twelve-ply loss instead of a static +371300 score.
    const stones = [
        [7, 7, 1], [6, 7, 2], [6, 6, 1], [5, 5, 2], [7, 8, 1], [7, 9, 2],
        [8, 8, 1], [9, 8, 2], [6, 8, 1], [8, 6, 2], [4, 8, 1], [5, 8, 2],
        [7, 5, 1], [5, 7, 2], [7, 6, 1], [7, 4, 2], [5, 4, 1], [4, 3, 2],
        [5, 9, 1], [5, 10, 2], [4, 10, 1], [3, 11, 2], [9, 9, 1], [10, 10, 2],
        [7, 11, 1], [3, 7, 2], [8, 10, 1], [6, 12, 2], [8, 12, 1], [6, 10, 2],
        [11, 7, 1], [10, 8, 2], [4, 7, 1], [4, 6, 2], [4, 11, 1], [4, 9, 2],
        [8, 11, 1], [8, 9, 2]
    ];
    const current = board(stones);
    engine.setAttackIntensity(1);
    try {
        const result = engine.searchRootMove(current, { row: 6, col: 11 }, 1, 10);
        assert.equal(result.score, engine.WIN_SCORE - 12, 'White wins on the forced counter-attack');
    } finally {
        engine.setAttackIntensity(0);
    }
});

test('shortest proofs make the engine choose the longer losing defence at move 45', () => {
    const stones = [
        [7, 7, 1], [6, 7, 2], [6, 6, 1], [5, 5, 2], [7, 8, 1], [7, 9, 2],
        [8, 8, 1], [9, 8, 2], [6, 8, 1], [8, 6, 2], [4, 8, 1], [5, 8, 2],
        [7, 5, 1], [5, 7, 2], [7, 6, 1], [7, 4, 2], [5, 4, 1], [4, 3, 2],
        [5, 9, 1], [5, 10, 2], [4, 10, 1], [3, 11, 2], [9, 9, 1], [10, 10, 2],
        [7, 11, 1], [3, 7, 2], [8, 10, 1], [6, 12, 2], [8, 12, 1], [6, 10, 2],
        [11, 7, 1], [10, 8, 2], [4, 7, 1], [4, 6, 2], [4, 11, 1], [4, 9, 2],
        [8, 11, 1], [8, 9, 2], [6, 11, 1], [5, 11, 2], [10, 11, 1], [9, 11, 2],
        [8, 13, 1], [8, 14, 2]
    ];
    const current = board(stones);
    engine.setAttackIntensity(1);
    try {
        const actual = engine.searchRootMove(current, { row: 11, col: 6 }, 1, 10);
        const longer = engine.searchRootMove(current, { row: 6, col: 4 }, 1, 10);
        assert.equal(actual.score, engine.WIN_SCORE - 4);
        assert.equal(longer.score, engine.WIN_SCORE - 8);
        assert.ok(longer.score < actual.score, 'Black minimises White score, so -4 -> -8 is the longer loss');
    } finally {
        engine.setAttackIntensity(0);
    }
});
