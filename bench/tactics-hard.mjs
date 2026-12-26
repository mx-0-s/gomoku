// Manual hard tier. This is NOT the 32-case regression gate and is not loaded by
// `node --test`. It contains record-derived positions that guard the quiet-setup candidate
// expansion; it should stay at 8/8. See AGENTS.md for the current status.

import { createRequire } from 'node:module';
import { hardCases } from './cases-hard.mjs';

const require = createRequire(import.meta.url);
const engine = require('../js/gomoku-engine.js');

const verbose = process.argv.includes('--verbose');
const intensities = [0, 1];
const failures = [];
const started = Date.now();

console.log(`hard tier: ${hardCases.length} cases x ${intensities.length} intensities\n`);

for (const intensity of intensities) {
    engine.setAttackIntensity(intensity);
    for (const testCase of hardCases) {
        const caseStarted = Date.now();
        let result;
        try {
            result = testCase.check(engine);
        } catch (error) {
            result = `threw: ${error.message}`;
        }
        const ok = result === true;
        const elapsed = Date.now() - caseStarted;
        if (!ok) failures.push({ intensity, name: testCase.name, reason: typeof result === 'string' ? result : 'failed' });
        if (verbose || !ok) {
            const mark = ok ? 'PASS' : 'FAIL';
            const detail = ok ? '' : `  <- ${typeof result === 'string' ? result : 'failed'}`;
            console.log(`  ${mark}  ${(intensity * 100 + '%').padStart(4)}  ${testCase.name.padEnd(56)} ${String(elapsed).padStart(5)} ms${detail}`);
        }
    }
}

const total = hardCases.length * intensities.length;
const passed = total - failures.length;
console.log(`\nhard pass rate ${passed}/${total} in ${Date.now() - started} ms`);
if (failures.length) {
    console.log('\nfailures:');
    for (const failure of failures) console.log(`  - [${failure.intensity * 100}%] ${failure.name}: ${failure.reason}`);
    console.log('\nHard tier failed; check the level-3 quiet-setup candidate expansion. This tier is not part of the 32/32 gate.');
    process.exitCode = 1;
}
