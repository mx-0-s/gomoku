// Replays exported game records (v1 and the richer v2 format) and re-scores the AI's
// decisions with the current engine. v2 adds settings, the result line, per-move search
// telemetry and a summary; the replay still only needs the core move list and, when
// present, the settings that produced it.
//
// The point is regression, not strength measurement: an exported loss is enough to catch an
// evaluation that clamps a leaf to +/-WIN_SCORE/2 — a fake win/loss that dwarfs every real
// score and reaches the root. The table also shows whether the recorded move left the opponent
// a VCF, which is diagnostic rather than a hard gate (a "no VCF" root can still lose to a
// longer forced line). Exported records are local data (see .gitignore), so the bench scans
// `records/` plus `gomoku-*.json` at the repository root and silently ignores anything else.
//
// Usage:
//   node bench/records.mjs                    # every AI move of every record
//   node bench/records.mjs --plies 16,18,20   # only the interesting plies (fast)
//   node bench/records.mjs --depth 10 --intensity 100 --roots 12
//   node bench/records.mjs --engine bench/variants/engine-fast.js
//   node bench/records.mjs --dir path/to/records --verbose
//
// Each root search gets a cold transposition table, which is what the browser does: one root
// per worker, and a worker's table starts empty on the first task. A shared table would make
// the numbers look better than the game the user actually plays.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function argValue(name) {
    const index = process.argv.indexOf(name);
    return index === -1 ? null : process.argv[index + 1];
}

const enginePath = argValue('--engine') ? path.resolve(argValue('--engine')) : path.join(REPO, 'js/gomoku-engine.js');
const engine = require(enginePath);

const options = {
    depth: argValue('--depth') === null ? null : Number(argValue('--depth')),
    intensity: argValue('--intensity') === null ? null : Number(argValue('--intensity')),
    roots: Number(argValue('--roots') || 12),
    dir: argValue('--dir'),
    plies: argValue('--plies') ? new Set(argValue('--plies').split(',').map(Number)) : null,
    verbose: process.argv.includes('--verbose')
};

if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 16).join('\n'));
    process.exit(0);
}

// ---------------------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------------------

function jsonFilesIn(dir) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name.endsWith('.json'))
        .map(entry => path.join(dir, entry.name));
}

function loadRecords() {
    const files = options.dir
        ? jsonFilesIn(path.resolve(options.dir))
        : [
            ...jsonFilesIn(path.join(REPO, 'records')),
            ...jsonFilesIn(REPO).filter(file => path.basename(file).startsWith('gomoku-'))
        ];
    const seen = new Set();
    const records = [];
    for (const file of files) {
        const absolute = path.resolve(file);
        if (seen.has(absolute)) continue;
        seen.add(absolute);
        let data;
        try {
            data = JSON.parse(fs.readFileSync(absolute, 'utf8'));
        } catch (error) {
            continue;
        }
        if (data && data.format === 'gomoku-game-record') records.push({ file: absolute, data });
    }
    return records;
}

function snapshotsOf(record) {
    const board = engine.createBoard();
    const snapshots = [];
    for (const move of record.moves) {
        snapshots.push({
            board: board.map(row => row.slice()),
            color: move.color,
            row: move.row,
            col: move.col,
            ply: move.ply
        });
        board[move.row][move.col] = move.color === 'black' ? 1 : 2;
    }
    return snapshots;
}

function aiColours(record) {
    const colours = [];
    if (record.players && record.players.black === 'AI') colours.push(1);
    if (record.players && record.players.white === 'AI') colours.push(2);
    return colours;
}

function intensityFor(record, colour) {
    if (options.intensity !== null) return Math.max(0, Math.min(1, options.intensity / 100));
    const settings = record.settings || {};
    const own = colour === 1 ? settings.blackIntensity : settings.whiteIntensity;
    if (typeof own === 'number') return Math.max(0, Math.min(1, own / 100));
    return Math.max(0, Math.min(1, (settings.attackIntensity ?? 0) / 100));
}

function depthFor(record) {
    if (options.depth !== null) return options.depth;
    const speed = record.settings && record.settings.speed;
    if (speed === 'fast') return 8;
    if (speed === 'deep') return 12;
    return 10;
}

// Older records predate the switch; replay them with the current default (on).
function levelThreeFor(record) {
    const value = record.settings && record.settings.levelThreeExpansion;
    return value !== false;
}

// ---------------------------------------------------------------------------------------
// Search helpers (same root selection as gomoku-app.js)
// ---------------------------------------------------------------------------------------

// setAttackIntensity clears the table whenever the value really changes, so a tiny toggle in
// between wipes it without leaving the engine on the wrong weights.
function coldTable(intensity) {
    const probe = intensity === 0.999 ? 0.998 : 0.999;
    engine.setAttackIntensity(probe);
    engine.setAttackIntensity(intensity);
}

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

function boardAfter(board, row, col, player) {
    const after = board.map(line => line.slice());
    after[row][col] = player;
    return after;
}

function fmt(score) {
    if (Math.abs(Math.abs(score) - engine.WIN_SCORE / 2) < 1) return score > 0 ? '+WIN/2' : '-WIN/2';
    if (Math.abs(score) >= engine.WIN_SCORE / 2) return score > 0 ? 'WIN+' : 'LOSS';
    return Math.round(score).toString();
}

function isClamped(score) {
    return Math.abs(Math.abs(score) - engine.WIN_SCORE / 2) < 1;
}

// ---------------------------------------------------------------------------------------
// Replay
// ---------------------------------------------------------------------------------------

const records = loadRecords();
if (records.length === 0) {
    console.log('no gomoku-game-record JSON found (looked in records/ and the repository root)');
    process.exit(0);
}

let clampHits = 0;
let analysed = 0;
const started = Date.now();

for (const { file, data } of records) {
    const depth = depthFor(data);
    const colours = aiColours(data);
    const name = path.basename(file);
    console.log(`\n${name}  (v${data.version || 1}, ${data.mode || 'unknown'}, depth ${depth}, level3 ${levelThreeFor(data) ? 'on' : 'off'}, ` +
        `black ${data.players ? data.players.black : '?'}, white ${data.players ? data.players.white : '?'})`);
    if (colours.length === 0) {
        console.log('  no AI side in this record, skipped');
        continue;
    }
    if (typeof engine.setLevelThreeExpansion === 'function') {
        engine.setLevelThreeExpansion(levelThreeFor(data));
    }
    if (data.result) console.log(`  result: ${data.result.status}${data.result.winner ? ' / ' + data.result.winner : ''}`);

    console.log(`  ${'ply'.padStart(4)}  ${'actual'.padEnd(9)} ${'score'.padStart(10)}  ${'best'.padEnd(9)} ${'score'.padStart(10)}  ${'loss'.padStart(10)}  ${'opponent VCF after actual'.padEnd(29)} clamped`);
    for (const snapshot of snapshotsOf(data)) {
        const colour = snapshot.color === 'black' ? 1 : 2;
        if (!colours.includes(colour)) continue;
        if (options.plies && !options.plies.has(snapshot.ply)) continue;

        const intensity = intensityFor(data, colour);
        coldTable(intensity);
        const results = rootsFor(snapshot.board, colour, options.roots)
            .map(move => {
                coldTable(intensity);
                return engine.searchRootMove(snapshot.board, move, colour, depth);
            })
            .sort((a, b) => (colour === 2 ? b.score - a.score : a.score - b.score));
        const best = results[0];
        let actual = results.find(result => result.row === snapshot.row && result.col === snapshot.col);
        if (!actual) {
            coldTable(intensity);
            actual = engine.searchRootMove(snapshot.board, { row: snapshot.row, col: snapshot.col }, colour, depth);
        }
        const toMover = score => (colour === 2 ? score : -score);
        const loss = toMover(best.score) - toMover(actual.score);
        const opponent = colour === 1 ? 2 : 1;
        const vcfAfterActual = engine.findVcfWin(boardAfter(snapshot.board, snapshot.row, snapshot.col, colour), opponent);
        const clamped = results.filter(result => isClamped(result.score)).length;
        const agrees = best.row === snapshot.row && best.col === snapshot.col;

        if (clamped > 0) clampHits += clamped;
        analysed++;

        const actualTag = `(${snapshot.row},${snapshot.col})`;
        const bestTag = `(${best.row},${best.col})`;
        console.log(
            `  ${String(snapshot.ply).padStart(4)}  ${actualTag.padEnd(9)} ${fmt(actual.score).padStart(10)}  ` +
            `${bestTag.padEnd(9)} ${fmt(best.score).padStart(10)}  ${fmt(loss).padStart(10)}  ` +
            `${(vcfAfterActual ? 'YES(' + vcfAfterActual.line.length + ')' : 'no').padEnd(23)} ${clamped}${agrees ? '  [agrees]' : ''}`
        );
        if (options.verbose && clamped > 0) {
            for (const result of results.filter(entry => isClamped(entry.score))) {
                console.log(`        clamped root (${result.row},${result.col}) ${fmt(result.score)}`);
            }
        }
    }
}

console.log(`\n${analysed} AI decision(s) replayed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
console.log(`clamped root scores: ${clampHits}`);
if (clampHits > 0) console.log('FAIL: a root score sat on the +/-WIN/2 clamp; the quiescence is handing a five point to the static evaluation again.');
if (clampHits > 0) process.exitCode = 1;
