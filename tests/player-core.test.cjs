const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeQueueIndices, createRequestGate } = require('../pamplay-frontend/lib/player-core.js');

test('default queue drops played entries when advancing', () => {
    assert.deepEqual(normalizeQueueIndices([0, 1, 2, 3], 2, 4, false), [2, 3]);
});

test('explicit queue retains earlier items for Previous while current position advances', () => {
    assert.deepEqual(normalizeQueueIndices([0, 1, 2, 3], 2, 4, true), [0, 1, 2, 3]);
});

test('queue normalization removes duplicates and invalid indices, and inserts a missing current item', () => {
    assert.deepEqual(normalizeQueueIndices([1, 1, -1, 5, 3], 2, 4, true), [2, 1, 3]);
});

test('latest playback request supersedes older asynchronous work', () => {
    const gate = createRequestGate();
    const first = gate.next();
    const second = gate.next();
    assert.equal(gate.isCurrent(first), false);
    assert.equal(gate.isCurrent(second), true);
    assert.equal(gate.current(), second);
});

test('invalidating the request gate makes in-flight work stale', () => {
    const gate = createRequestGate();
    const request = gate.next();
    gate.invalidate();
    assert.equal(gate.isCurrent(request), false);
});
