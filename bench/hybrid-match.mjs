// Direct-game comparison for selective root deepening.
//
//   plain:  all eight roots are searched once at the base depth (default D10).
//   hybrid: after that same search, if the best and second-best scores are within the close
//           margin, every root within the margin is re-searched `extra` plies deeper and the
//           move is chosen only from those deeper results.
//
// Both profiles load the current repository engine as independent instances. They use the
// same style, shortcuts, app-like root list and opening book; only the hybrid rule differs.
// This is a manual benchmark, not part of `node --test`.

import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const ENGINE_PATH = '../js/gomoku-engine.js';
const OPENINGS = [[6, 7], [7, 6], [6, 6], [8, 8], [6, 8], [8, 6]];

function argValue(name) {
    const index = process.argv.indexOf(name);
    return index === -1 ? null : process.argv[index + 1];
}

function integerArg(name, fallback, min = 1) {
    const value = Number(argValue(name) ?? fallback);
    if (!Number.isInteger(value) || value < min) {
        throw new Error(`${name} must be an integer >= ${min}`);
    }
    return value;
}

function loadEngine() {
    const resolved = require.resolve(ENGINE_PATH);
    delete require.cache[resolved];
    return require(resolved);
}

function createRandom(seed) {
    let state = (seed >>> 0) || 1;
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0x1_0000_0000;
    };
}

function emptyStats() {
    return { searches: 0, deepened: 0, deepRoots: 0, nodes: 0, ms: 0 };
}

function addStats(target, source) {
    for (const key of Object.keys(target)) target[key] += source[key] || 0;
}

// Mirrors the app: forcing moves first, then full-board scores up to the root limit.
function rootsFor(engine, board, player, limit) {
    const seen = new Set();
    const roots = [];
    const forced = engine.getSearchMoves(board, player, limit);
    const ranked = engine.listEmptyPoints(board)
        .map(move => ({ row: move.row, col: move.col, score: engine.scoreMove(board, move.row, move.col, player) }))
        .sort((a, b) => b.score - a.score);
    for (const move of [...forced, ...ranked]) {
        const key = move.row * engine.SIZE + move.col;
        if (seen.has(key)) continue;
        seen.add(key);
        roots.push({ row: move.row, col: move.col });
        if (roots.length >= limit) break;
    }
    return roots;
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('usage: node bench/hybrid-match.mjs [--openings N] [--depth N] [--extra N] [--margin N] [--roots N] [--max-plies N] [--seed N] [--intensity 0-100]');
    console.log('  --openings  openings per colour (1-6, default 3 -> 6 games)');
    console.log('  --depth     base search depth (default 10)');
    console.log('  --extra     extra plies for close finalists (default 2)');
    console.log('  --margin    close-score margin in evaluation points (default engine HYBRID_CLOSE_MARGIN)');
    console.log('  --roots     root moves per search (default 8)');
    process.exit(0);
}

const baseEngine = loadEngine();
const options = {
    openings: integerArg('--openings', 3),
    depth: integerArg('--depth', 10),
    extra: integerArg('--extra', baseEngine.HYBRID_EXTRA_PLIES),
    margin: integerArg('--margin', baseEngine.HYBRID_CLOSE_MARGIN, 0),
    roots: integerArg('--roots', 8),
    maxPlies: integerArg('--max-plies', 80),
    seed: integerArg('--seed', 1),
    intensity: Math.max(0, Math.min(100, Number(argValue('--intensity') ?? 0) || 0))
};

const hybridEngine = loadEngine();
baseEngine.setAttackIntensity(options.intensity / 100);
hybridEngine.setAttackIntensity(options.intensity / 100);
const plain = {
    name: `plain D${options.depth}`,
    engine: baseEngine,
    hybrid: false
};
const hybrid = {
    name: `hybrid D${options.depth}→D${options.depth + options.extra}`,
    engine: hybridEngine,
    hybrid: true
};

function chooseMove(profile, board, player, random) {
    const engine = profile.engine;
    const opponent = player === 1 ? 2 : 1;

    const opening = engine.findOpeningMove(board, player);
    if (opening) return { move: opening, source: 'book' };
    const win = engine.findImmediateMove(board, player);
    if (win) return { move: win, source: 'win' };
    const block = engine.findImmediateMove(board, opponent);
    if (block) return { move: block, source: 'block' };

    const vcf = engine.findVcfWin(board, player);
    if (vcf) return { move: vcf.move, source: 'vcf' };
    const vct = engine.findVctWin(board, player);
    if (vct) return { move: vct.move, source: 'vct' };

    const roots = rootsFor(engine, board, player, options.roots);
    if (roots.length === 0) return { move: null, source: 'none' };

    const started = performance.now();
    const initialRanked = engine.orderRootResults(
        roots.map(move => engine.searchRootMove(board, move, player, options.depth)),
        player
    );
    let finalRanked = initialRanked;
    let deepRoots = 0;
    let totalNodes = initialRanked.reduce((sum, result) => sum + (result.nodes || 0), 0);
    let deepened = false;

    if (profile.hybrid) {
        const finalists = engine.closeRootFinalists(initialRanked, player, options.margin);
        if (finalists) {
            finalRanked = engine.orderRootResults(
                finalists.map(move => engine.searchRootMove(board, move, player, options.depth + options.extra)),
                player
            );
            deepRoots = finalists.length;
            totalNodes += finalRanked.reduce((sum, result) => sum + (result.nodes || 0), 0);
            deepened = true;
        }
    }
    const ms = performance.now() - started;

    const best = finalRanked[0].score;
    const ties = finalRanked.filter(result => result.score === best);
    const pick = ties[Math.floor(random() * ties.length)];
    return {
        move: { row: pick.row, col: pick.col },
        source: 'search',
        stats: {
            searches: 1,
            deepened: deepened ? 1 : 0,
            deepRoots,
            nodes: totalNodes,
            ms
        }
    };
}

function playGame(blackProfile, whiteProfile, opening, seed, maxPlies) {
    const board = blackProfile.engine.createBoard();
    board[7][7] = 1;
    board[opening[0]][opening[1]] = 2;
    const random = createRandom(seed);
    const started = performance.now();
    const stats = { black: emptyStats(), white: emptyStats() };
    let turn = 1;

    for (let ply = 3; ply <= maxPlies; ply++) {
        const profile = turn === 1 ? blackProfile : whiteProfile;
        const colour = turn === 1 ? 'black' : 'white';
        const result = chooseMove(profile, board, turn, random);
        if (result.stats) addStats(stats[colour], result.stats);
        if (!result.move || board[result.move.row][result.move.col] !== 0) {
            throw new Error(`illegal move at ply ${ply} for ${profile.name}: ${JSON.stringify(result)}`);
        }
        board[result.move.row][result.move.col] = turn;
        if (blackProfile.engine.checkWin(board, result.move.row, result.move.col, turn)) {
            return { winner: turn, plies: ply, ms: performance.now() - started, stats };
        }
        turn = turn === 1 ? 2 : 1;
    }
    return { winner: 0, plies: maxPlies, ms: performance.now() - started, stats };
}

function main() {
    if (options.openings > OPENINGS.length) {
        throw new Error(`--openings cannot exceed ${OPENINGS.length}`);
    }
    const first = plain;
    const second = hybrid;
    const stats = new Map([first, second].map(profile => [profile, {
        ...emptyStats(),
        wins: 0,
        asBlack: 0,
        asWhite: 0
    }]));
    let draws = 0;
    let games = 0;
    let totalPlies = 0;
    let totalMs = 0;

    console.log(`hybrid match: ${plain.name} vs ${hybrid.name}`);
    console.log(`both use ${ENGINE_PATH}; only the hybrid profile re-searches close finalists`);
    console.log(`margin ${options.margin}, roots ${options.roots}, intensity ${options.intensity}%, max ${options.maxPlies} plies`);
    console.log(`${options.openings * 2} games, colours swapped per opening\n`);

    for (const opening of OPENINGS.slice(0, options.openings)) {
        for (const hybridIsBlack of [true, false]) {
            const black = hybridIsBlack ? hybrid : plain;
            const white = hybridIsBlack ? plain : hybrid;
            const result = playGame(black, white, opening, options.seed + games, options.maxPlies);
            games++;
            totalPlies += result.plies;
            totalMs += result.ms;

            for (const colour of ['black', 'white']) {
                const profile = colour === 'black' ? black : white;
                const target = stats.get(profile);
                addStats(target, result.stats[colour]);
            }

            const hybridColour = hybridIsBlack ? 'black' : 'white';
            const hybridStats = result.stats[hybridColour];
            const label = `${hybrid.name} as ${hybridColour}`;
            const outcome = result.winner === 0
                ? 'draw'
                : `${result.winner === 1 ? black.name : white.name} wins`;
            if (result.winner !== 0) {
                const winner = result.winner === 1 ? black : white;
                const entry = stats.get(winner);
                entry.wins++;
                if (result.winner === 1) entry.asBlack++;
                else entry.asWhite++;
            } else {
                draws++;
            }
            console.log(
                `game ${games}: opening (${opening[0]},${opening[1]})  ${label}  -> ${outcome}  ` +
                `${result.plies} plies  ${(result.ms / 1000).toFixed(0)} s  ` +
                `[hybrid deepened ${hybridStats.deepened}/${hybridStats.searches}]`
            );
        }
    }

    console.log(`\n${games} games in ${(totalMs / 1000).toFixed(0)} s, avg ${(totalMs / games / 1000).toFixed(0)} s/game, avg ${(totalPlies / games).toFixed(0)} plies`);
    for (const [profile, entry] of stats) {
        const rate = entry.searches ? (entry.deepened / entry.searches * 100).toFixed(0) : '0';
        const avgNodes = entry.searches ? Math.round(entry.nodes / entry.searches) : 0;
        console.log(`${profile.name}: ${entry.wins} wins  (as black ${entry.asBlack}, as white ${entry.asWhite})`);
        console.log(`  searches ${entry.searches}; deepened ${entry.deepened} (${rate}%); deep roots ${entry.deepRoots}; ` +
            `avg nodes/search ${avgNodes}; search time ${(entry.ms / 1000).toFixed(0)} s`);
    }
    console.log(`draws ${draws}`);
    console.log('\nfirst-player advantage dominates raw totals; compare as-black/as-white columns, not just total wins.');
}

main();
