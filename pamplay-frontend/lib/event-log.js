/*
 * PalmPlay event logger: sends the player's own play / skip / complete / like
 * signals to POST /api/events. These are the only real preference signals the
 * recommender is trained on. The user is a random pseudonymous id kept in
 * localStorage; no account names or emails are sent.
 */
(function () {
    'use strict';

    var ENDPOINT = '/api/events';
    var FLUSH_MS = 5000;
    var MAX_BATCH = 20;
    var SKIP_MAX_SECONDS = 30;
    var SKIP_MAX_FRACTION = 0.5;

    function randomId(prefix) {
        var bytes = new Uint8Array(12);
        (window.crypto || window.msCrypto).getRandomValues(bytes);
        return prefix + Array.prototype.map.call(bytes, function (b) {
            return ('0' + b.toString(16)).slice(-2);
        }).join('');
    }

    function anonUserId() {
        try {
            var id = localStorage.getItem('pp_anon_uid');
            if (!id) {
                id = randomId('u_');
                localStorage.setItem('pp_anon_uid', id);
            }
            return id;
        } catch (e) {
            return 'u_ephemeral';
        }
    }

    var userId = anonUserId();
    var sessionId = randomId('s_');
    var queue = [];
    var timer = null;
    var current = null; // { trackId, duration, completed, context }

    function catalogId(track) {
        if (!track) return null;
        var id = track.externalId || (typeof track.id === 'string' ? track.id : null);
        if (!id || !(track.isCatalog || track.externalId)) return null;
        return String(id).slice(0, 64);
    }

    function enqueue(type, trackId, extra) {
        if (!trackId) return;
        extra = extra || {};
        queue.push({
            user_id: userId,
            session_id: sessionId,
            track_id: 'saavn:' + trackId,
            event_type: type,
            position_s: typeof extra.position === 'number' && isFinite(extra.position) ? Math.max(0, extra.position) : null,
            track_duration_s: typeof extra.duration === 'number' && isFinite(extra.duration) && extra.duration > 0 ? extra.duration : null,
            context: extra.context || null,
            client_ts: new Date().toISOString()
        });
        if (queue.length >= MAX_BATCH) flush();
        else if (!timer) timer = setTimeout(flush, FLUSH_MS);
    }

    function flush(useBeacon) {
        if (timer) { clearTimeout(timer); timer = null; }
        if (!queue.length) return;
        var batch = queue.splice(0, MAX_BATCH);
        var body = JSON.stringify({ events: batch });
        if (useBeacon && navigator.sendBeacon) {
            navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }));
        } else {
            fetch(ENDPOINT, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: body,
                keepalive: true
            }).catch(function () { /* analytics must never break playback */ });
        }
        if (queue.length) flush(useBeacon);
    }

    /** Close out the previous track; a short listen counts as a skip. */
    function closeCurrent(positionSeconds) {
        if (!current || current.completed) { current = null; return; }
        var pos = Number(positionSeconds) || 0;
        var dur = current.duration || 0;
        var isSkip = pos < SKIP_MAX_SECONDS || (dur > 0 && pos / dur < SKIP_MAX_FRACTION);
        if (isSkip) enqueue('skip', current.trackId, { position: pos, duration: dur, context: current.context });
        current = null;
    }

    window.PalmPlayEvents = {
        userId: userId,
        /** Call before a new track replaces the current one. */
        beforeSwitch: function (positionSeconds) { closeCurrent(positionSeconds); },
        /** Call once playback of a track actually starts. */
        trackStarted: function (track, context) {
            var id = catalogId(track);
            if (!id) { current = null; return; }
            if (current && current.trackId === id && !current.completed) return;
            current = { trackId: id, duration: Number(track.duration) || 0, completed: false, context: context || null };
            enqueue('play', id, { position: 0, duration: current.duration, context: current.context });
        },
        trackEnded: function (positionSeconds) {
            if (!current || current.completed) return;
            current.completed = true;
            enqueue('complete', current.trackId, { position: positionSeconds, duration: current.duration, context: current.context });
        },
        liked: function (track) { enqueue('like', catalogId(track), { duration: Number(track && track.duration) || 0 }); },
        unliked: function (track) { enqueue('unlike', catalogId(track), {}); },
        flush: flush
    };

    window.addEventListener('pagehide', function () { flush(true); });
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') flush(true);
    });
})();
