(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.PalmPlayCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    function normalizeQueueIndices(source, currentIndex, trackCount, explicit = false) {
        const count = Math.max(0, Number(trackCount) || 0);
        const valid = [];
        const seen = new Set();
        for (const value of Array.isArray(source) ? source : []) {
            const index = Number(value);
            if (!Number.isInteger(index) || index < 0 || index >= count || seen.has(index)) continue;
            seen.add(index);
            valid.push(index);
        }

        const current = Number(currentIndex);
        if (!Number.isInteger(current) || current < 0 || current >= count) return valid;
        const currentPosition = valid.indexOf(current);
        if (currentPosition < 0) {
            valid.unshift(current);
        } else if (!explicit && currentPosition > 0) {
            // Default playback queues represent the current item and future items;
            // earlier entries must not become "up next" after advancing.
            valid.splice(0, currentPosition);
        }
        return valid;
    }

    function createRequestGate() {
        let generation = 0;
        return {
            next() { generation += 1; return generation; },
            isCurrent(token) { return token === generation; },
            current() { return generation; },
            invalidate() { generation += 1; return generation; }
        };
    }

    return { normalizeQueueIndices, createRequestGate };
});
