// Hard tier: positions taken from real exported games. These are deliberately NOT part of
// the fast 31-case regression gate in bench/cases.mjs. They were red before the level-3
// candidate expansion and now guard it: the search must keep the opponent's quiet VCF setup
// move in the top plies (see AGENTS.md).
//
// Run with `node bench/tactics-hard.mjs`. Each case returns `true` or a short reason string.
// The fixed move scores below use D10, the standard application tier.

function board(engine, stones) {
    const result = engine.createBoard();
    for (const [row, col, player] of stones) result[row][col] = player;
    return result;
}

// Game 2026-12-12, after Black 17 (4,4), before White 18 (3,3). Black's winning setup is
// (4,6): it is the fifth candidate by static order, so the current four-candidate search drops
// it. After White (3,3), Black (4,6) starts a VCF; White (3,3) is not safe.
const GAME_1_BEFORE_WHITE_18 = [
    [7, 7, 1], [6, 6, 1], [5, 5, 1], [6, 8, 1], [5, 7, 1],
    [5, 8, 1], [4, 8, 1], [3, 9, 1], [4, 4, 1],
    [7, 6, 2], [7, 5, 2], [8, 8, 2], [6, 9, 2], [6, 7, 2],
    [5, 9, 2], [3, 8, 2], [2, 10, 2]
];

// Game 2026-12-10, after Black 17 (11,9), before White 18 (8,10). Black's winning setup is
// (6,6): it is only the seventh candidate by static order. After White (8,10), Black (6,6)
// starts a VCF; White (8,10) is not safe.
const GAME_2_BEFORE_WHITE_18 = [
    [7, 7, 1], [8, 8, 1], [8, 7, 1], [7, 9, 1], [6, 7, 1],
    [9, 8, 1], [5, 7, 1], [6, 8, 1], [11, 9, 1],
    [7, 8, 2], [9, 9, 2], [8, 9, 2], [9, 10, 2], [9, 7, 2],
    [10, 9, 2], [4, 7, 2], [12, 9, 2]
];

export const hardCases = [
    {
        name: 'G1: Black (4,6) survives the four-candidate cap',
        check(engine) {
            const current = board(engine, GAME_1_BEFORE_WHITE_18);
            current[3][3] = 2;
            const moves = engine.getSearchMoves(current, 1, 4, { expandLevelThree: true });
            return moves.some(move => move.row === 4 && move.col === 6)
                ? true
                : 'Black (4,6), the quiet VCF setup, was pruned from the four candidates';
        }
    },
    {
        name: 'G2: Black (6,6) survives the four-candidate cap',
        check(engine) {
            const current = board(engine, GAME_2_BEFORE_WHITE_18);
            current[8][10] = 2;
            const moves = engine.getSearchMoves(current, 1, 4, { expandLevelThree: true });
            return moves.some(move => move.row === 6 && move.col === 6)
                ? true
                : 'Black (6,6), the quiet VCF setup, was pruned from the four candidates';
        }
    },
    {
        name: 'G1: White (3,3) is recognized as a loss',
        check(engine) {
            const current = board(engine, GAME_1_BEFORE_WHITE_18);
            const result = engine.searchRootMove(current, { row: 3, col: 3 }, 2, 10);
            return result.score <= -engine.WIN_SCORE / 2
                ? true
                : `expected a loss, got ${Math.round(result.score)} (Black (4,6) is not searched)`;
        }
    },
    {
        name: 'G2: White (8,10) is recognized as a loss',
        check(engine) {
            const current = board(engine, GAME_2_BEFORE_WHITE_18);
            const result = engine.searchRootMove(current, { row: 8, col: 10 }, 2, 10);
            return result.score <= -engine.WIN_SCORE / 2
                ? true
                : `expected a loss, got ${Math.round(result.score)} (Black (6,6) is not searched)`;
        }
    }
];
