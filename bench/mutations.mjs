// Mutation check for the fast 32-case regression suite. This does not measure playing
// strength: it answers a narrower question — if a whole subsystem is broken, does at least one
// case notice? A mutation with no expected failure is reported as a coverage gap, not as a
// failed engine.
//
// The broken engines are generated from js/gomoku-engine.js at runtime into the git-ignored
// bench/variants/ directory, so no 55 KB copies are committed. Run with `node bench/mutations.mjs`;
// add `--keep` to inspect the generated variants.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { cases } from './cases.mjs';

const require = createRequire(import.meta.url);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_SOURCE = fs.readFileSync(path.join(REPO, 'js/gomoku-engine.js'), 'utf8');
const KEEP = process.argv.includes('--keep');
const MUTATION_DIR = path.join(REPO, 'bench/variants', `.mutations-${process.pid}`);

// `expect` lists cases that must fail when this subsystem is broken. `knownGap` means the
// current 32 cases do not isolate the subsystem; it is reported, but it does not fail the run.
const mutations = [
    {
        name: 'no-vct',
        edits: [[
            'function findVctWin(board, player, maxDepth = VCT_MAX_DEPTH, maxNodes = activeStyle.vctNodes, options = {}) {',
            'function findVctWin(board, player, maxDepth = VCT_MAX_DEPTH, maxNodes = activeStyle.vctNodes, options = {}) {\n        return null;'
        ]],
        expect: [
            'VCT finds the double open three win'
        ]
    },
    {
        name: 'no-vcf',
        edits: [[
            'function findVcfWin(board, player, maxDepth = VCF_MAX_DEPTH) {',
            'function findVcfWin(board, player, maxDepth = VCF_MAX_DEPTH) {\n        return null;'
        ]],
        expect: [
            'VCF finds a double four in one move',
            'VCF plays the shortest forcing win and the line replays cleanly',
            'a root move that allows an opponent VCF is scored as a loss',
            'VCF does not claim a win when the opponent strikes first'
        ]
    },
    {
        name: 'top1-eval',
        edits: [[
            /const own = ownBest \+ 0\.2 \* ownSecond \+ 0\.05 \* ownThird[\s\S]*?Math\.min\(opponentThreatPoints, 20\);/,
            'const own = ownBest;\n        const threat = opponentBest;'
        ]],
        expect: ['two separate open threes outrank one open three']
    },
    {
        name: 'no-forced',
        edits: [[
            /const forced = points\.filter\(point =>[\s\S]*?\);/,
            'const forced = [];'
        ]],
        expect: ['forced moves are not truncated down to the branch limit']
    },
    {
        name: 'no-root-vcf-defense',
        edits: [[
            'const counter = findVcfWin(searchBoard, opponent);',
            'const counter = null;'
        ]],
        expect: [],
        knownGap: 'the existing root-VCF case is also caught by quiescence/static scoring; no case isolates the root defense itself'
    },
    {
        name: 'no-root-vct-defense',
        edits: [[
            /const threats = rootQuiet[\s\S]*?\{ handleDefenderThreats: true \}\s*\);/,
            'const threats = null;'
        ]],
        expect: [],
        knownGap: 'the root forced-block extension now catches the existing shallow root-VCT case; root VCT defense remains for longer lines the two-ply extension cannot see'
    },
    {
        name: 'no-root-vct-threat-handling',
        edits: [[
            '{ handleDefenderThreats: true }',
            '{}'
        ]],
        expect: [],
        knownGap: 'the root forced-block extension now catches the existing shallow root-VCT case; defender-threat handling remains for longer counter-attacks'
    },
    {
        name: 'no-leaf-quiescence',
        edits: [[
            'return resolveThreats(board, sideToMove, ply, QUIESCE_PLIES, { nodes: 0 });',
            'return score;'
        ]],
        expect: [],
        knownGap: 'the quiescence case calls resolveThreats directly; disabling the leafScore call is not noticed by any 32-case'
    }
];

function makeVariant(name, edits) {
    let source = BASE_SOURCE;
    for (const [from, to] of edits) {
        if (typeof from === 'string') {
            if (!source.includes(from)) throw new Error(`${name}: anchor not found: ${from.slice(0, 70)}`);
            source = source.replace(from, to);
        } else {
            if (!from.test(source)) throw new Error(`${name}: regex anchor not found: ${from}`);
            source = source.replace(from, to);
        }
    }
    const file = path.join(MUTATION_DIR, `${name}.js`);
    fs.writeFileSync(file, source);
    return require(file);
}

function runCases(engine) {
    const failed = new Set();
    for (const testCase of cases) {
        let result;
        try {
            result = testCase.check(engine);
        } catch (error) {
            result = `threw: ${error.message}`;
        }
        if (result !== true) failed.add(testCase.name);
    }
    return failed;
}

function fmtList(list) {
    return list.length ? list.join(' | ') : '-';
}

fs.mkdirSync(MUTATION_DIR, { recursive: true });
let coverageRegressions = 0;
let baselineFailures = 0;
const gapNotes = [];

try {
    // The real engine must pass its own fast suite before the mutations mean anything.
    const baseline = require(path.join(REPO, 'js/gomoku-engine.js'));
    for (const intensity of [0, 1]) {
        baseline.setAttackIntensity(intensity);
        const failed = runCases(baseline);
        if (failed.size) {
            baselineFailures += failed.size;
            console.log(`BASELINE FAIL at ${intensity * 100}%: ${fmtList([...failed])}`);
        }
    }

    console.log(`\n${'mutation'.padEnd(24)} ${'failed'.padStart(6)}  ${'expected'.padStart(8)}  status`);
    for (const mutation of mutations) {
        const engine = makeVariant(mutation.name, mutation.edits);
        const failed = new Set();
        for (const intensity of [0, 1]) {
            engine.setAttackIntensity(intensity);
            for (const name of runCases(engine)) failed.add(name);
        }
        const missing = mutation.expect.filter(name => !failed.has(name));
        const unexpected = [...failed].filter(name => !mutation.expect.includes(name));
        let status = 'ok';
        if (mutation.knownGap) {
            status = 'KNOWN GAP';
            gapNotes.push(`${mutation.name}: ${mutation.knownGap}`);
        } else if (missing.length) {
            status = 'COVERAGE REGRESSION';
            coverageRegressions++;
        }
        console.log(`${mutation.name.padEnd(24)} ${String(failed.size).padStart(6)}  ${String(mutation.expect.length).padStart(8)}  ${status}`);
        if (missing.length) console.log(`  missing expected failures: ${fmtList(missing)}`);
        if (unexpected.length) console.log(`  other failures: ${fmtList(unexpected)}`);
    }
} finally {
    if (KEEP) {
        console.log(`\ngenerated variants kept in ${path.relative(REPO, MUTATION_DIR)}`);
    } else {
        fs.rmSync(MUTATION_DIR, { recursive: true, force: true });
    }
}

if (gapNotes.length) {
    console.log('\nknown coverage gaps (not run failures):');
    for (const note of gapNotes) console.log(`  - ${note}`);
}
if (baselineFailures || coverageRegressions) {
    console.log(`\n${baselineFailures} baseline failure(s), ${coverageRegressions} coverage regression(s).`);
    process.exitCode = 1;
} else {
    console.log('\nfast suite mutation check passed (known gaps are reported above).');
}
