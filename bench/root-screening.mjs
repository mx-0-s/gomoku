// Experimental root-screening benchmark. This does not change the app: it measures
// whether a cheap D6 pass can safely discard some of the eight root moves before D10.
//
// Two policies are compared on the same positions and with the same active style:
//   baseline: search all root moves at the target depth;
//   screen:   search all root moves at the screening depth, keep the top K (ties included),
//             then re-search the survivors at the target depth.
//
// The baseline's best target-depth root is the reference. A positive loss therefore means
// the screening pass discarded a move that the same engine preferred at full depth.
// Each root search starts with an empty transposition table so the cost and result do not
// depend on the order in which roots happen to be searched.

import { createRequire } from 'node:module';
import { generatePositions } from './positions.mjs';

const require = createRequire(import.meta.url);
const engine = require('../js/gomoku-engine.js');
const ROOT_LIMIT = 8;

function argValue(name, fallback) {
    const index = process.argv.indexOf(name);
    return index === -1 ? fallback : process.argv[index + 1];
}

function integerArg(name, fallback) {
    const value = Number(argValue(name, fallback));
    if (!Number.isInteger(value) || value < 1) {
        throw new Error(`${name} must be a positive integer`);
    }
    return value;
}

function formatScore(score) {
    return Math.round(score).toString();
}

function moveLabel(move) {
    return `(${move.row},${move.col})`;
}

// The app handles immediate wins/blocks and its own VCF/VCT before it enters the parallel
// root search. Those positions would never exercise the policy being tested here.
function reachesRootSearch(board, player) {
    const opponent = player === 1 ? 2 : 1;
    if (engine.findImmediateMove(board, player) || engine.findImmediateMove(board, opponent)) return false;
    if (engine.findVcfWin(board, player)) return false;
    if (engine.findVctWin(board, player)) return false;
    return true;
}

// Same root construction as gomoku-app.js: forcing moves first, then full-board scores.
function rootsFor(board, player, limit) {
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

function compareResults(player, a, b) {
    // White maximises the White-perspective score; Black minimises it.
    return player === 2 ? b.score - a.score : a.score - b.score;
}

function sortedResults(results, player) {
    return results.slice().sort((a, b) => compareResults(player, a, b));
}

function keepSurvivors(results, keep, player) {
    const sorted = sortedResults(results, player);
    if (sorted.length <= keep) return sorted;
    const cutoff = sorted[keep - 1].score;
    return sorted.filter((result, index) => index < keep || result.score === cutoff);
}

const intensity = Math.max(0, Math.min(1, Number(argValue('--intensity', 0)) / 100 || 0));
engine.setAttackIntensity(intensity);
const options = {
    positions: integerArg('--positions', 4),
    depth: integerArg('--depth', 10),
    screenDepth: integerArg('--screen-depth', 6),
    keep: integerArg('--keep', 4),
    colors: argValue('--colors', 'white'),
    verbose: process.argv.includes('--verbose')
};

if (options.screenDepth >= options.depth) {
    throw new Error('--screen-depth must be smaller than --depth');
}
if (options.keep > ROOT_LIMIT) {
    throw new Error(`--keep cannot exceed ${ROOT_LIMIT}`);
}
if (!['white', 'black', 'both'].includes(options.colors)) {
    throw new Error('--colors must be white, black, or both');
}

// Clear the table before every root as if each root ran in its own fresh Worker.
function searchRoots(board, player, roots, depth) {
    const results = [];
    let nodes = 0;
    let ms = 0;
    for (const move of roots) {
        const probe = intensity > 0.5 ? intensity - 0.001 : intensity + 0.001;
        engine.setAttackIntensity(probe);
        engine.setAttackIntensity(intensity);
        const started = process.hrtime.bigint();
        const result = engine.searchRootMove(board, move, player, depth);
        const elapsed = Number(process.hrtime.bigint() - started) / 1e6;
        results.push({ ...result, nodes: result.nodes || 0, ms: elapsed });
        nodes += result.nodes || 0;
        ms += elapsed;
    }
    return { results, nodes, ms };
}

function analyse(board, player) {
    const roots = rootsFor(board, player, ROOT_LIMIT);
    const baseline = searchRoots(board, player, roots, options.depth);
    const baselineOrder = sortedResults(baseline.results, player);
    const baselineBest = baselineOrder[0];

    const shallow = searchRoots(board, player, roots, options.screenDepth);
    const shallowOrder = sortedResults(shallow.results, player);
    const survivingRoots = keepSurvivors(shallow.results, options.keep, player);
    const deep = searchRoots(board, player, survivingRoots, options.depth);
    const finalOrder = sortedResults(deep.results, player);
    const chosen = finalOrder[0];

    const baselineForChosen = baseline.results.find(result =>
        result.row === chosen.row && result.col === chosen.col
    );
    const mismatch = baselineForChosen && baselineForChosen.score !== chosen.score;
    const bestKept = survivingRoots.some(move => move.row === baselineBest.row && move.col === baselineBest.col);
    const decisive = Math.abs(baselineBest.score) > engine.WIN_SCORE / 2;
    const loss = player === 2
        ? baselineBest.score - chosen.score
        : chosen.score - baselineBest.score;

    return {
        player,
        roots,
        baseline,
        baselineBest,
        shallow,
        shallowOrder,
        survivingRoots,
        deep,
        chosen,
        mismatch,
        bestKept,
        decisive,
        loss
    };
}

const wantedColors = options.colors === 'both' ? ['white', 'black'] : [options.colors];
const pool = generatePositions(engine, Math.max(options.positions * 30, 40));
const casesByColor = { white: [], black: [] };
for (const board of pool) {
    if (wantedColors.includes('white') && casesByColor.white.length < options.positions
        && reachesRootSearch(board, 2)) {
        casesByColor.white.push({ board: board.map(row => row.slice()), player: 2 });
    }
    if (wantedColors.includes('black') && casesByColor.black.length < options.positions
        && reachesRootSearch(board, 1)) {
        casesByColor.black.push({ board: board.map(row => row.slice()), player: 1 });
    }
    if (wantedColors.every(color => casesByColor[color].length >= options.positions)) break;
}

const cases = wantedColors.flatMap(color => casesByColor[color]);
const expected = options.positions * wantedColors.length;
if (cases.length < expected) {
    console.error(`only ${cases.length} of ${expected} positions reached the root-search stage; lower --positions`);
    process.exitCode = 1;
} else {
    console.log('D6 root screening experiment (not used by the app)');
    console.log(`depth D${options.depth}, screen D${options.screenDepth}, keep ${options.keep} (+ ties), ` +
        `roots ${ROOT_LIMIT}, intensity ${Math.round(intensity * 100)}%, colours ${options.colors}`);
    console.log(`cold TT per root; baseline best at D${options.depth} is the reference for loss\n`);

    const rows = [];
    let caseNumber = 0;
    for (const { board, player } of cases) {
        caseNumber++;
        const result = analyse(board, player);
        const color = player === 2 ? 'White' : 'Black';
        const row = { color, ...result };
        rows.push(row);
        const base = result.baseline;
        const screened = {
            nodes: result.shallow.nodes + result.deep.nodes,
            ms: result.shallow.ms + result.deep.ms
        };
        const flagged = !result.bestKept || result.loss > 0 || result.mismatch;

        if (options.verbose || flagged) {
            console.log(`case ${caseNumber}  ${color} to move  roots ${result.roots.length}` +
                `${result.decisive ? '  [decisive root result]' : ''}`);
            console.log(`  D10 best ${moveLabel(result.baselineBest)} score ${formatScore(result.baselineBest.score)}`);
            console.log(`  D6 order ${result.shallowOrder.map(move =>
                `${moveLabel(move)}:${formatScore(move.score)}`).join(' ')}`);
            console.log(`  kept ${result.survivingRoots.length}/${result.roots.length} ` +
                `${result.survivingRoots.map(moveLabel).join(' ')}` +
                `  (D10-best kept: ${result.bestKept ? 'yes' : 'NO'})`);
            console.log(`  final ${moveLabel(result.chosen)} score ${formatScore(result.chosen.score)}  ` +
                `loss ${formatScore(result.loss)}${result.mismatch ? '  (score mismatch with baseline!)' : ''}`);
            console.log(`  nodes ${base.nodes} -> ${screened.nodes}  ` +
                `time ${base.ms.toFixed(0)} ms -> ${screened.ms.toFixed(0)} ms`);
        }
    }

    function report(name, group) {
        const count = group.length;
        const retained = group.filter(row => row.bestKept).length;
        const changed = group.filter(row =>
            row.chosen.row !== row.baselineBest.row || row.chosen.col !== row.baselineBest.col).length;
        const positiveLoss = group.filter(row => row.loss > 0).length;
        const losses = group.map(row => row.loss);
        const meanLoss = losses.reduce((sum, value) => sum + value, 0) / Math.max(1, count);
        const maxLoss = Math.max(0, ...losses);
        const baseNodes = group.reduce((sum, row) => sum + row.baseline.nodes, 0);
        const screenNodes = group.reduce((sum, row) => sum + row.shallow.nodes + row.deep.nodes, 0);
        const baseMs = group.reduce((sum, row) => sum + row.baseline.ms, 0);
        const screenMs = group.reduce((sum, row) => sum + row.shallow.ms + row.deep.ms, 0);
        const nodeRatio = screenNodes / Math.max(1, baseNodes);
        const timeRatio = screenMs / Math.max(1e-9, baseMs);
        console.log(`\n${name}: ${count} cases`);
        console.log(`  D10-best root kept by D6: ${retained}/${count}`);
        console.log(`  final move differs: ${changed}/${count}; positive loss: ${positiveLoss}/${count}; ` +
            `mean loss ${Math.round(meanLoss)}; max ${Math.round(maxLoss)}`);
        console.log(`  nodes: ${baseNodes} -> ${screenNodes} (${nodeRatio.toFixed(2)}x)`);
        console.log(`  cold search time: ${baseMs.toFixed(0)} ms -> ${screenMs.toFixed(0)} ms ` +
            `(${timeRatio.toFixed(2)}x)`);
    }

    const groups = new Map();
    for (const row of rows) {
        if (!groups.has(row.color)) groups.set(row.color, []);
        groups.get(row.color).push(row);
    }
    if (groups.size > 1) report('all cases', rows);
    const nonDecisive = rows.filter(row => !row.decisive);
    if (nonDecisive.length > 0 && nonDecisive.length < rows.length) {
        report('non-forced baseline subset', nonDecisive);
    }
    for (const [color, group] of groups) report(`${color} to move`, group);
    console.log('\nloss is measured against the same engine at the target depth; a zero loss can still');
    console.log('come from a different, equally rated root. Decisive cases have a baseline best above');
    console.log('WIN_SCORE/2 in magnitude and do not exercise the normal D10 ranking. This experiment');
    console.log('does not protect forcing roots; the app does not enable root screening.');
}
