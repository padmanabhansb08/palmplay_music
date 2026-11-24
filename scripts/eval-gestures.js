#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * PalmPlay gesture engine — AGGRESSIVE offline evaluation.
 *
 *   node scripts/eval-gestures.js            # full run (~20-40 s)
 *   node scripts/eval-gestures.js --quick    # fewer trials
 *   node scripts/eval-gestures.js --verbose  # list every failing scenario's worst poses
 *
 * It drives the REAL pamplay-frontend/gestures.js (Interpreter + selectHands) with synthetic 3D hands that are
 * deliberately worse than a webcam on a good day: landmark + depth noise, 75° off-axis rotation, near/far hands,
 * left/right hands, dropped detection frames, a classifier that is wrong or silent, half-formed shapes, pose-to-pose
 * transitions, phantom second hands, and — just as important — a long list of "people just being people" traps
 * (waving, reaching, scratching, typing, talking with their hands, hands entering/leaving the frame) that must NOT
 * trigger anything.
 *
 * Three families of score:
 *   RECALL      deliberate gesture held ~1 s  → the right action fires (exactly the right one, and not a wrong one)
 *   PRECISION   idle / negative behaviour      → zero actions per minute
 *   LATENCY     time from "pose settled" to the action firing
 * The process exits non-zero if any gate in GATES is missed, so this can run in CI.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ARGS = new Set(process.argv.slice(2));
const QUICK = ARGS.has('--quick');
const VERBOSE = ARGS.has('--verbose');
const N = QUICK ? 25 : 80;                       // trials per (pose × scenario)
const SRC = path.join(__dirname, '..', 'pamplay-frontend', process.env.GESTURES_FILE || 'gestures.js');

// ── deterministic randomness ─────────────────────────────────────────────────
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r) => { let u = 0; while (!u) u = r(); const v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, k) => a + (b - a) * k;
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const TAU = Math.PI / 180;

// ── load the engine under test into a fake browser ───────────────────────────
function loadModule() {
    const src = fs.readFileSync(SRC, 'utf8');
    const win = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, isSecureContext: true };
    const el = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, querySelector() { return null; }, getContext() { return {}; }, setAttribute() {} });
    const doc = { createElement: el, head: { appendChild() {} }, body: { appendChild() {} }, getElementById() { return null; }, addEventListener() {}, removeEventListener() {}, hidden: false };
    const fn = new Function('window', 'document', 'navigator', 'self', 'localStorage', 'CustomEvent', src + '\n;return window.PalmGestures;');
    return fn(win, doc, { connection: null }, win, { getItem() { return null; }, setItem() {} }, function CustomEvent() {});
}
const G = loadModule();
// Tuning hook: CFG='{"fidgetMax":0.1}' node scripts/eval-gestures.js overrides engine settings for a run (never persisted).
if (process.env.CFG) Object.assign(G.CONFIG, JSON.parse(process.env.CFG));

// ── a 3D hand model (units: wrist → middle knuckle = 1) ──────────────────────
const MCP = { index: [-0.32, -0.95, 0], middle: [0, -1, 0], ring: [0.26, -0.93, 0], pinky: [0.48, -0.8, 0] };
const SEG = { index: [0.42, 0.25, 0.2], middle: [0.47, 0.29, 0.21], ring: [0.43, 0.27, 0.2], pinky: [0.33, 0.2, 0.18] };
const FINGERS = ['index', 'middle', 'ring', 'pinky'];
function fingerPts(base, segs, c) {                       // c: 0 straight … 1 fully curled
    const flex = [c * 80, c * 95, c * 55]; let phi = 0, [x, y, z] = base; const pts = [];
    for (let i = 0; i < 3; i++) { phi += flex[i] * TAU; y += -Math.cos(phi) * segs[i]; z += Math.sin(phi) * segs[i]; pts.push([x, y, z]); }
    return pts;
}
function thumbPts(out, abd) {                              // out: 0 folded across the palm … 1 splayed
    const cmc = [-0.28, -0.22, 0], mcp = [-0.52, -0.42, 0.04], a = abd * TAU;
    const dOut = [-0.85 * Math.cos(a) + 0.53 * Math.sin(a), -0.53 * Math.cos(a) - 0.85 * Math.sin(a) * 0.3, 0.05];
    const dIn = [0.75, -0.35, 0.28];
    const d = [lerp(dIn[0], dOut[0], out), lerp(dIn[1], dOut[1], out), lerp(dIn[2], dOut[2], out)];
    const len = [lerp(0.22, 0.32, out), lerp(0.18, 0.28, out)];
    const ip = [mcp[0] + d[0] * len[0], mcp[1] + d[1] * len[0], mcp[2] + d[2] * len[0]];
    return [cmc, mcp, ip, [ip[0] + d[0] * len[1], ip[1] + d[1] * len[1], ip[2] + d[2] * len[1]]];
}
// Per-pose shape. OPEN/CURL are RANGES so every trial is a different (sloppy) hand.
const OPEN = [0.0, 0.3], CURL = [0.75, 1.0], HALF = [0.3, 0.75];
const POSES = {
    Open_Palm:     { thumb: [0.7, 1.0],  f: [OPEN, OPEN, OPEN, OPEN] },
    Closed_Fist:   { thumb: [0.0, 0.2],  f: [CURL, CURL, CURL, CURL] },
    Victory:       { thumb: [0.0, 0.25], f: [OPEN, OPEN, CURL, CURL] },
    Pointing_Up:   { thumb: [0.0, 0.25], f: [OPEN, CURL, CURL, CURL] },
    ILoveYou:      { thumb: [0.7, 1.0],  f: [OPEN, CURL, CURL, OPEN] },
    // roll that makes the splayed thumb point straight up / down (its rest direction is 58° left of up); trials then add ±20° of slop
    Thumb_Up:      { thumb: [0.75, 1.0], f: [CURL, CURL, CURL, CURL], roll: 58 },
    Thumb_Down:    { thumb: [0.75, 1.0], f: [CURL, CURL, CURL, CURL], roll: -122 },
    Shaka:         { thumb: [0.7, 1.0],  f: [CURL, CURL, CURL, OPEN] },
    Three_Fingers: { thumb: [0.0, 0.25], f: [OPEN, OPEN, OPEN, CURL] },
};
const POSE_NAMES = Object.keys(POSES);
const EXPECT = Object.fromEntries(POSE_NAMES.map((p) => [p, G.GESTURE_MAP[p].action]));
const ACTIONS = new Set(Object.values(EXPECT).concat(['playLast', 'openPlayer', 'closePlayer', 'mute', 'queue']));

let ANATOMY = false;                                   // when true every sampled hand gets its own bone proportions
function sample(r, pose) {                                  // concrete finger state for a trial
    const P = POSES[pose];
    const h = { cur: P.f.map(([a, b]) => lerp(a, b, r())), thumb: lerp(P.thumb[0], P.thumb[1], r()), abd: (r() - 0.5) * 40 };
    if (ANATOMY) h.anat = { seg: [0, 1, 2, 3].map(() => 0.82 + 0.36 * r()), palm: 0.85 + 0.35 * r(), thumbL: 0.8 + 0.4 * r(), knuckle: (r() - 0.5) * 0.12 };
    return h;
}
function randomHand(r) {                                    // any shape at all (for "people being people" traps)
    return { cur: [r(), r(), r(), r()].map((x) => x), thumb: r(), abd: (r() - 0.5) * 40 };
}
function lerpHand(a, b, k) {
    return { cur: a.cur.map((v, i) => lerp(v, b.cur[i], k)), thumb: lerp(a.thumb, b.thumb, k), abd: lerp(a.abd, b.abd, k) };
}
function rot(p, yaw, pitch, roll) {
    let [x, y, z] = p; const cy = Math.cos(yaw * TAU), sy = Math.sin(yaw * TAU), cx = Math.cos(pitch * TAU), sx = Math.sin(pitch * TAU), cz = Math.cos(roll * TAU), sz = Math.sin(roll * TAU);
    [x, z] = [x * cy + z * sy, -x * sy + z * cy]; [y, z] = [y * cx - z * sx, y * sx + z * cx]; [x, y] = [x * cz - y * sz, x * sz + y * cz]; return [x, y, z];
}
/** 21 landmarks in image space. noise = xy jitter (hand sizes); zNoise = depth jitter. */
function project(h, v, r, noise, zNoise) {
    const pts = new Array(21); pts[0] = [0, 0, 0];
    const an = h.anat;
    thumbPts(h.thumb, h.abd).forEach((p, i) => { pts[1 + i] = an && i > 0 ? [p[0] * an.thumbL, p[1] * an.thumbL, p[2] * an.thumbL] : p; });
    FINGERS.forEach((n, k) => {
        const b = 5 + 4 * k, base = an ? [MCP[n][0] * an.palm, MCP[n][1] + (k === 1 ? 0 : an.knuckle * (k - 1)), MCP[n][2]] : MCP[n];
        pts[b] = base;
        fingerPts(base, an ? SEG[n].map((x) => x * an.seg[k]) : SEG[n], clamp(h.cur[k], 0, 1)).forEach((p, i) => { pts[b + 1 + i] = p; });
    });
    if (h.pinchGap !== undefined) {                       // thumb tip brought to the index tip (gap in hand sizes)
        const it = pts[8], tm = pts[2], g = h.pinchGap;
        pts[4] = [it[0] - g * 0.7, it[1] + g * 0.5, it[2] + g * 0.5];
        pts[3] = [(tm[0] + pts[4][0]) / 2 - 0.1, (tm[1] + pts[4][1]) / 2, (tm[2] + pts[4][2]) / 2 + 0.05];
    }
    return pts.map(([x, y, z]) => {
        if (v.mirror) x = -x;
        const q = rot([x, y, z], v.yaw, v.pitch, v.roll);
        // MediaPipe reports x as a fraction of the frame WIDTH and y of the HEIGHT (z ~ x's scale), so on a 4:3 or 16:9
        // camera a hand is squashed horizontally in the raw numbers by 1/aspect.
        return { x: v.cx + (q[0] + gauss(r) * noise) * v.scale / ASPECT, y: v.cy + (q[1] + gauss(r) * noise) * v.scale, z: (q[2] + gauss(r) * zNoise) * v.scale / ASPECT };
    });
}

// ── the (imperfect) classifier ───────────────────────────────────────────────
const CONFUSE = { Victory: ['Pointing_Up', 'Open_Palm', 'None'], Pointing_Up: ['Victory', 'None'], Thumb_Up: ['Closed_Fist', 'None'], Thumb_Down: ['Closed_Fist', 'None'],
    Closed_Fist: ['Thumb_Up', 'None', 'Pointing_Up'], Open_Palm: ['None', 'Victory'], ILoveYou: ['Open_Palm', 'Pointing_Up', 'None'],
    Shaka: ['Thumb_Up', 'ILoveYou', 'None'], Three_Fingers: ['Victory', 'Open_Palm', 'None'] };
const HAS_LABEL = { Open_Palm: 1, Closed_Fist: 1, Victory: 1, Pointing_Up: 1, ILoveYou: 1, Thumb_Up: 1, Thumb_Down: 1 };
const ANY_LABEL = ['Open_Palm', 'Closed_Fist', 'Victory', 'Pointing_Up', 'ILoveYou', 'Thumb_Up', 'Thumb_Down', 'None'];
/** acc.base = P(correct label) at 0° off-axis; acc.slope = loss per degree beyond 15°; acc.silent = P(classifier returns None regardless). */
function classify(r, pose, rotDeg, acc) {
    if (r() < (acc.silent || 0)) return { gesture: 'None', score: 0.5 + 0.4 * r() };
    const pc = clamp(acc.base - Math.max(0, rotDeg - 15) * acc.slope, 0.2, 0.99);
    if (HAS_LABEL[pose] && r() < pc) return { gesture: pose, score: clamp(0.72 + 0.26 * r() - rotDeg * 0.0018, 0.5, 0.99) };
    const g = pick(r, CONFUSE[pose]);
    return { gesture: g, score: g === 'None' ? 0.5 + 0.4 * r() : 0.55 + 0.35 * r() };
}
/** classifier on a hand that is NOT a deliberate pose: mostly "None", sometimes a confident wrong guess */
function classifyIdle(r, acc) {
    if (r() < (acc.idleWrong ?? 0.2)) return { gesture: pick(r, ANY_LABEL), score: 0.55 + 0.4 * r() };
    return { gesture: 'None', score: 0.6 + 0.35 * r() };
}

// ── frame builders ───────────────────────────────────────────────────────────
let DT = 1000 / 30;                                  // frame interval; scenarios may change it (low-light webcams / TVs run at 10-15 fps)
const withFps = (fps, fn) => { const old = DT; DT = 1000 / (fps || 30); try { return fn(); } finally { DT = old; } };
let ASPECT = 4 / 3;                                         // camera width / height (16:9 on most laptops)
const frame = (t, lm, cls, extra) => ({ t, gesture: cls ? cls.gesture : null, score: cls ? cls.score : 0, wrist: lm ? { x: lm[0].x, y: lm[0].y } : null, landmarks: lm || null, others: [], aspect: ASPECT, ...extra });

function makeView(r, rollBase, maxRot, o = {}) {
    const rotMag = maxRot * Math.sqrt(r()), ang = r() * 2 * Math.PI, mirror = r() < 0.5;
    // a mirrored (left) hand must be rolled the opposite way to point its thumb the same way
    return { yaw: rotMag * Math.cos(ang), pitch: rotMag * Math.sin(ang) * 0.8, roll: (mirror ? -1 : 1) * (rollBase || 0) + (r() - 0.5) * (o.rollSpread ?? 40),
        scale: o.scale ?? (0.09 + 0.2 * r()), cx: 0.5 + (r() - 0.5) * 0.3, cy: 0.58 + (r() - 0.5) * 0.2, mirror, rot: rotMag };
}

/** A person raises a hand into view (moving), settles, holds the pose, lowers it. */
function gestureTrial(r, pose, sc) {
    const h = sample(r, pose), view = makeView(r, POSES[pose].roll, sc.maxRot, sc);
    const frames = []; let t = 0;
    const enterMs = sc.enterMs ?? 250, holdMs = sc.holdMs ?? 1200, noise = sc.noise ?? 0.006, zn = sc.zNoise ?? 0.03;
    const from = pick(r, [[0.85, 0.98], [0.15, 0.98], [0.5, 1.0]]);
    // the hand is assembling its shape while it rises (people don't pre-form the pose)
    const start = sc.messyEntry ? randomHand(r) : h;
    for (; t < enterMs; t += DT) {
        const k = t / enterMs, v = { ...view, cx: lerp(from[0], view.cx, k), cy: lerp(from[1], view.cy, k) };
        const lm = project(lerpHand(start, h, clamp(k * 1.4, 0, 1)), v, r, noise, zn);
        frames.push(frame(t, lm, { gesture: 'None', score: 0.6 }, { _phase: 'enter' }));
    }
    const settleT = t;
    const swayF = 0.5 + r() * 0.7, swayP = r() * 6.28;
    for (; t < enterMs + holdMs; t += DT) {
        const sw = sc.sway ? Math.sin((t / 1000) * swayF * 6.283 + swayP) * sc.sway : 0;
        const v = { ...view, yaw: view.yaw + gauss(r) * (sc.tremor ?? 1.5), pitch: view.pitch + gauss(r) * (sc.tremor ?? 1.5), cx: view.cx + sw + gauss(r) * 0.003, cy: view.cy + sw * 0.5 + gauss(r) * 0.003 };
        // tracker shape jitter: the fitted finger bends wobble frame to frame even when the real hand is still
        const hh = sc.shapeJitter ? { ...h, cur: h.cur.map((c) => clamp(c + gauss(r) * sc.shapeJitter, 0, 1)), thumb: clamp(h.thumb + gauss(r) * sc.shapeJitter, 0, 1) } : h;
        const lm = project(hh, v, r, noise, zn);
        // a single landmark mis-located for one frame (a fingertip snapping onto a neighbour, a knuckle jumping)
        if (sc.outliers && r() < sc.outliers) { const i = 1 + Math.floor(r() * 20), a = r() * 6.283, d = (0.3 + 0.4 * r()) * v.scale; lm[i] = { x: lm[i].x + Math.cos(a) * d, y: lm[i].y + Math.sin(a) * d, z: lm[i].z + gauss(r) * d }; }
        frames.push(frame(t, lm, classify(r, pose, view.rot, sc.acc), { _phase: 'hold' }));
    }
    return { frames, h, view, pose, endT: t, settleT };
}
const withDrops = (r, frames, p) => { if (!p) return frames; let gone = 0; return frames.map((f) => { if (gone > 0) { gone--; return frame(f.t, null, null, { _phase: f._phase }); } if (f._phase === 'hold' && r() < p) { gone = r() < 0.3 ? 1 + Math.floor(r() * 3) : 0; return frame(f.t, null, null, { _phase: f._phase }); } return f; }); };
function addPhantoms(r, frames, prob) {
    for (const f of frames) if (f._phase === 'hold' && f.landmarks && r() < prob) {
        const lm2 = project(randomHand(r), makeView(r, 0, 40), r, 0.02, 0.05).map((p) => ({ x: p.x + (r() - 0.5) * 0.6, y: p.y + (r() - 0.5) * 0.4, z: p.z }));
        f._phantom = { lm: lm2, hscore: 0.35 + 0.5 * r() };
    }
}
/** the person drops their hand out of frame (down or sideways) after the gesture */
function addWithdrawal(r, tr, kind) {
    const { frames, h, view } = tr; let t = tr.endT; const dur = 200 + r() * 220;
    for (let tt = 0; tt < dur; tt += DT, t += DT) {
        const k = tt / dur;
        const v = { ...view, cx: kind === 'side' ? view.cx + (r() < 0.5 ? 1 : -1) * 0.7 * k : view.cx, cy: kind === 'down' ? view.cy + 0.6 * k : view.cy };
        frames.push(frame(t, project(h, v, r, 0.006, 0.03), { gesture: pick(r, ANY_LABEL), score: 0.7 }, { _phase: 'withdraw' }));
    }
    for (let i = 0; i < 12; i++, t += DT) frames.push(frame(t, null, null, { _phase: 'gone' }));
}

// the glue between a recognizer result and the Interpreter, mirroring handleResult()
/** Like runFrames, but also sums the cursor movement and counts pinch presses. */
function runCursor(frames, aspect = ASPECT) {
    const it = new G.Interpreter(); const acts = []; let sx = 0, sy = 0, downs = 0;
    for (const f of frames) {
        const out = it.update({ t: f.t, gesture: f.gesture, score: f.score, wrist: f.wrist, landmarks: f.landmarks, others: [], close: [], aspect });
        if (out.action) acts.push({ a: out.action, t: f.t, phase: f._phase, via: out.via });
        if (out.cursor) { sx += out.cursor.dx; sy += out.cursor.dy; if (out.cursor.phase === 'down') downs++; if (f._phase === 'tap') f._tapCursor = true; }
    }
    return { acts, sx, sy, downs };
}

function runFrames(frames, aspect = ASPECT) {
    const it = new G.Interpreter(); const acts = []; let last = null;
    for (const f of frames) {
        const fr = { t: f.t, gesture: f.gesture, score: f.score, wrist: f.wrist, landmarks: f.landmarks, others: f.others || [], aspect };
        if (f.landmarks && (f._phantom || (f.others && f.others.length) || f._second)) {
            const hands = [{ lm: f.landmarks, gesture: { categoryName: f.gesture, score: f.score }, hscore: f._hscore ?? 0.95 }];
            if (f._phantom) hands.push({ lm: f._phantom.lm, gesture: null, hscore: f._phantom.hscore });
            if (f._second) hands.push({ lm: f._second.lm, gesture: f._second.gesture ? { categoryName: f._second.gesture, score: f._second.score } : null, hscore: f._second.hscore ?? 0.95 });
            const sel = G.selectHands(hands, last, aspect);
            fr.landmarks = sel.primary.lm; fr.wrist = { x: sel.primary.lm[0].x, y: sel.primary.lm[0].y }; fr.others = sel.others; fr.close = sel.close;
            const top = sel.primary.gesture; fr.gesture = top ? top.categoryName : null; fr.score = top ? top.score : 0;
        } else fr.others = [];
        last = fr.wrist ? { x: fr.wrist.x, y: fr.wrist.y } : null;
        const out = it.update(fr);
        if (out.action) acts.push({ a: out.action, t: f.t, phase: f._phase, via: out.via });
    }
    return acts;
}

// ── scenario catalogue: RECALL ───────────────────────────────────────────────
const GOOD = { base: 0.92, slope: 0.004 }, MEH = { base: 0.7, slope: 0.008 }, BAD = { base: 0.4, slope: 0.012 }, SILENT = { base: 0.7, slope: 0.008, silent: 0.5 };
const RECALL = [
    // name, scenario, gate (min success %), max wrong %
    ['textbook',                { maxRot: 15, acc: GOOD, noise: 0.003, zNoise: 0.01, tremor: 0.5 },                                         { ok: 98, wrong: 1 }],
    ['normal webcam',           { maxRot: 35, acc: GOOD },                                                                                  { ok: 96, wrong: 1 }],
    ['off-axis 60°',            { maxRot: 60, acc: MEH },                                                                                   { ok: 95, wrong: 2 }],
    ['off-axis 75°',            { maxRot: 75, acc: MEH },                                                                                   { ok: 92, wrong: 2 }],
    ['noisy landmarks',         { maxRot: 35, acc: MEH, noise: 0.018, zNoise: 0.08, tremor: 3 },                                            { ok: 95, wrong: 2 }],
    ['very noisy landmarks',    { maxRot: 40, acc: MEH, noise: 0.03, zNoise: 0.14, tremor: 5 },                                             { ok: 86, wrong: 2 }],
    ['far away (tiny hand)',    { maxRot: 35, acc: MEH, scale: 0.05, noise: 0.012, zNoise: 0.05 },                                          { ok: 97, wrong: 2 }],
    ['very close (huge hand)',  { maxRot: 35, acc: GOOD, scale: 0.42 },                                                                     { ok: 97, wrong: 1 }],
    ['bad classifier (40%)',    { maxRot: 35, acc: BAD },                                                                                   { ok: 97, wrong: 1 }],
    ['classifier silent 50%',   { maxRot: 35, acc: SILENT },                                                                                { ok: 96, wrong: 1 }],
    ['classifier dead',         { maxRot: 35, acc: { base: 0, slope: 0, silent: 1 } },                                                      { ok: 96, wrong: 1 }],
    ['dropped frames 15%',      { maxRot: 35, acc: MEH, drops: 0.15 },                                                                      { ok: 96, wrong: 2 }],
    ['dropped frames 35%',      { maxRot: 35, acc: MEH, drops: 0.35 },                                                                      { ok: 95, wrong: 2 }],
    ['phantom 2nd hand 40%',    { maxRot: 35, acc: MEH, phantoms: 0.4 },                                                                    { ok: 97, wrong: 2 }],
    ['phantom 2nd hand 80%',    { maxRot: 35, acc: MEH, phantoms: 0.8 },                                                                    { ok: 97, wrong: 2 }],
    ['messy entry (shape forms while rising)', { maxRot: 35, acc: MEH, messyEntry: true, enterMs: 450 },                                    { ok: 96, wrong: 1 }],
    ['short hold 600 ms',       { maxRot: 35, acc: GOOD, holdMs: 600 },                                                                     { ok: 97, wrong: 1 }],
    ['pulls hand out sideways', { maxRot: 35, acc: GOOD, withdraw: 'side' },                                                                { ok: 97, wrong: 1, spurious: 3 }],
    ['pulls hand out downward', { maxRot: 35, acc: GOOD, withdraw: 'down' },                                                                { ok: 97, wrong: 1, spurious: 3 }],
    ['different hand anatomy',  { maxRot: 35, acc: MEH, anatomy: true },                                                                 { ok: 97, wrong: 1 }],
    ['anatomy + noise + off-axis', { maxRot: 55, acc: SILENT, anatomy: true, noise: 0.02, zNoise: 0.1, tremor: 2.5 },                  { ok: 88, wrong: 2 }],
    ['low frame rate 15 fps',   { maxRot: 35, acc: MEH, fps: 15 },                                                                      { ok: 97, wrong: 1 }],
    ['very low frame rate 8 fps',{ maxRot: 35, acc: MEH, fps: 8 },                                                                     { ok: 97, wrong: 2 }],
    ['landmark outliers 15% of frames', { maxRot: 35, acc: MEH, outliers: 0.15 },                                                      { ok: 97, wrong: 1 }],
    ['landmark outliers 40% of frames', { maxRot: 35, acc: MEH, outliers: 0.4 },                                                       { ok: 97, wrong: 1 }],
    ['tracker shape jitter',    { maxRot: 35, acc: MEH, shapeJitter: 0.12 },                                                            { ok: 96, wrong: 2 }],
    ['heavy shape jitter',      { maxRot: 35, acc: MEH, shapeJitter: 0.2 },                                                             { ok: 93, wrong: 2 }],
    ['arm swaying while holding', { maxRot: 35, acc: MEH, sway: 0.03 },                                                                 { ok: 97, wrong: 2 }],
    ['widescreen 16:9 camera',  { maxRot: 35, acc: MEH, aspect: 16 / 9 },                                                             { ok: 97, wrong: 1 }],
    ['16:9 + off-axis 60°',     { maxRot: 60, acc: MEH, aspect: 16 / 9 },                                                             { ok: 94, wrong: 3 }],
    ['NIGHTMARE (all of the above)', { maxRot: 60, acc: BAD, anatomy: true, noise: 0.02, zNoise: 0.1, tremor: 2.5, drops: 0.2, phantoms: 0.4, outliers: 0.2, shapeJitter: 0.12, sway: 0.02, fps: 15, aspect: 16 / 9 }, { ok: 81, wrong: 2 }],
    ['EVERYTHING WRONG AT ONCE',{ maxRot: 55, acc: SILENT, noise: 0.02, zNoise: 0.1, tremor: 3.5, drops: 0.2, phantoms: 0.4, scale: 0.07, messyEntry: true, withdraw: 'side' }, { ok: 88, wrong: 2, spurious: 7 }],
];

function runRecall(name, sc, gate) {
    ANATOMY = !!sc.anatomy;
    ASPECT = sc.aspect || 4 / 3;
    return withFps(sc.fps, () => runRecall0(name, sc, gate));
}
function runRecall0(name, sc, gate) {
    const res = { name, trials: 0, ok: 0, wrong: 0, miss: 0, spurious: 0, perPose: {}, lat: [] };
    POSE_NAMES.forEach((pose, pi) => {
        const pp = res.perPose[pose] = { ok: 0, wrong: 0, miss: 0, n: 0 };
        for (let i = 0; i < N; i++) {
            const r = rng(7919 * (pi + 1) + 31 * i + name.length * 101);
            const tr = gestureTrial(r, pose, sc);
            if (sc.phantoms) addPhantoms(r, tr.frames, sc.phantoms);
            if (sc.withdraw) addWithdrawal(r, tr, sc.withdraw);
            const frames = sc.drops ? withDrops(r, tr.frames, sc.drops) : tr.frames;
            const acts = runFrames(frames);
            const hold = acts.filter((a) => a.phase === 'hold' || a.phase === 'enter');
            const want = EXPECT[pose];
            const good = hold.find((a) => a.a === want), bad = hold.some((a) => a.a !== want && !(G.GESTURE_MAP[pose].repeat && a.a === want));
            res.trials++; pp.n++;
            if (bad) { res.wrong++; pp.wrong++; } else if (good) { res.ok++; pp.ok++; res.lat.push(good.t - tr.settleT); } else { res.miss++; pp.miss++; }
            res.spurious += acts.filter((a) => a.phase === 'withdraw' || a.phase === 'gone').length;
        }
    });
    res.okPct = 100 * res.ok / res.trials; res.wrongPct = 100 * res.wrong / res.trials; res.spuriousPct = 100 * res.spurious / res.trials;
    res.gate = gate; res.pass = res.okPct >= gate.ok && res.wrongPct <= gate.wrong && (gate.spurious === undefined || res.spuriousPct <= gate.spurious);
    return res;
}

// ── scenario catalogue: TRANSITIONS (morphing between poses must not fire the in-between ones) ──
function runTransitions() {
    const res = { name: 'pose → pose transitions', trials: 0, ok: 0, wrong: 0, miss: 0, perPose: {}, lat: [] };
    const pairs = [];
    for (const a of POSE_NAMES) for (const b of POSE_NAMES) if (a !== b) pairs.push([a, b]);
    pairs.forEach(([a, b], pi) => {
        for (let i = 0; i < Math.ceil(N / 4); i++) {
            const r = rng(104729 * (pi + 1) + i);
            const ha = sample(r, a), hb = sample(r, b), view = makeView(r, POSES[a].roll, 35);
            const rollB = ((POSES[b].roll || 0) - (POSES[a].roll || 0)) * (view.mirror ? -1 : 1);   // a left hand rolls the other way
            const frames = []; let t = 0;
            for (; t < 1000; t += DT) frames.push(frame(t, project(ha, { ...view, yaw: view.yaw + gauss(r) * 1.5, pitch: view.pitch + gauss(r) * 1.5 }, r, 0.006, 0.03), classify(r, a, view.rot, MEH), { _phase: 'A' }));
            const morphMs = 120 + r() * 300;
            for (let tt = 0; tt < morphMs; tt += DT, t += DT) {
                const k = tt / morphMs;
                frames.push(frame(t, project(lerpHand(ha, hb, k), { ...view, roll: view.roll + rollB * k }, r, 0.006, 0.03), classifyIdle(r, { idleWrong: 0.5 }), { _phase: 'morph' }));
            }
            const bView = { ...view, roll: view.roll + rollB };
            for (let tt = 0; tt < 1100; tt += DT, t += DT) frames.push(frame(t, project(hb, { ...bView, yaw: view.yaw + gauss(r) * 1.5, pitch: view.pitch + gauss(r) * 1.5 }, r, 0.006, 0.03), classify(r, b, view.rot, MEH), { _phase: 'B' }));
            const acts = runFrames(frames);
            // Allowed: A's action during A/early-morph, B's during B. NOT allowed: any third action, or B missing.
            const allowed = new Set([EXPECT[a], EXPECT[b]]);
            const third = acts.some((x) => !allowed.has(x.a));
            const gotB = acts.some((x) => x.a === EXPECT[b] && (x.phase === 'B' || x.phase === 'morph'));
            res.trials++;
            if (third) res.wrong++; else if (gotB) res.ok++; else res.miss++;
            const pp = res.perPose[`${a}→${b}`] = { ok: +(!third && gotB), wrong: +third, miss: +(!third && !gotB), n: 1 };
            if (gotB && !third) res.lat.push(acts.find((x) => x.a === EXPECT[b]).t - (1000 + morphMs));
        }
    });
    res.okPct = 100 * res.ok / res.trials; res.wrongPct = 100 * res.wrong / res.trials; res.spuriousPct = 0;
    res.gate = { ok: 96, wrong: 1.5 }; res.pass = res.okPct >= res.gate.ok && res.wrongPct <= res.gate.wrong;
    return res;
}

// ── scenario catalogue: MOTION GESTURES (swipe, clap) ────────────────────────
function swipeTrial(r, dir, sc) {                                       // dir: 'left' | 'right' (user's) | 'up' | 'down'
    const pose = (dir === 'up' || dir === 'down') ? 'Open_Palm' : pick(r, ['Open_Palm', 'Open_Palm', 'Victory', 'Closed_Fist', 'Pointing_Up']);
    const h = sample(r, pose), view = makeView(r, 0, sc.maxRot ?? 30, { scale: 0.12 + 0.12 * r() });
    const frames = []; let t = 0; const rest = 500 + r() * 400;
    const flick0 = 0;
    const flick = sc.flickMs ?? (120 + r() * 180), travel = (sc.travel ?? 0.34) + (r() - 0.5) * 0.06;
    const mirrorSign = 1;   // raw camera x DEcreases when the USER moves right
    const dx = dir === 'right' ? -travel : dir === 'left' ? travel : 0, dy = dir === 'up' ? -travel * 1.1 : dir === 'down' ? travel * 1.1 : 0;      // an arm swung up/down covers more of the frame than a wrist flick
    const cx0 = 0.5 - dx / 2 + (r() - 0.5) * 0.04, cy0 = 0.55 - dy / 2 + (r() - 0.5) * 0.04;     // centre the travel in the frame
    const cls = () => classify(r, pose, view.rot, GOOD);
    for (; t < rest; t += DT) frames.push(frame(t, project(h, { ...view, cx: cx0 + gauss(r) * 0.002, cy: cy0 + gauss(r) * 0.002 }, r, 0.006, 0.03), cls(), { _phase: 'rest' }));
    const t0 = t;
    for (; t < t0 + flick; t += DT) { const k = clamp((t - t0) / flick, 0, 1); const e = k * k * (3 - 2 * k); frames.push(frame(t, project(h, { ...view, cx: cx0 + dx * e * mirrorSign, cy: cy0 + dy * e }, r, 0.006, 0.03), cls(), { _phase: 'flick' })); }
    const ex = cx0 + dx, ey = cy0 + dy;
    if (sc.ret) {                                         // the hand comes back to where it started: must NOT trigger the opposite swipe
        const { delay, dur } = sc.ret;
        for (let tt = 0; tt < delay; tt += DT, t += DT) frames.push(frame(t, project(h, { ...view, cx: ex, cy: ey }, r, 0.006, 0.03), cls(), { _phase: 'after' }));
        const t1 = t;
        for (; t < t1 + dur; t += DT) { const k = clamp((t - t1) / dur, 0, 1), e = k * k * (3 - 2 * k); frames.push(frame(t, project(h, { ...view, cx: lerp(ex, cx0, e), cy: lerp(ey, cy0, e) }, r, 0.006, 0.03), cls(), { _phase: 'return' })); }
    }
    for (let tt = 0; tt < 700; tt += DT, t += DT) frames.push(frame(t, project(h, { ...view, cx: ex + gauss(r) * 0.002, cy: ey + gauss(r) * 0.002 }, r, 0.006, 0.03), cls(), { _phase: 'after' }));
    return { frames, pose };
}
function runSwipes(fps = 30, ret = null) { return withFps(fps, () => runSwipes0(fps, ret)); }
function runSwipes0(fps, ret) {
    const res = { name: `swipes${ret ? ` + hand comes back (${ret})` : ' (next/prev/open/close player)'}${fps === 30 ? '' : ` @ ${fps} fps`}`, trials: 0, ok: 0, wrong: 0, miss: 0, perPose: {}, lat: [], spurious: 0 };
    const want = { right: 'next', left: 'prev', up: 'openPlayer', down: 'closePlayer' };
    for (const dir of Object.keys(want)) {
        const pp = res.perPose[dir] = { ok: 0, wrong: 0, miss: 0, n: 0 };
        for (let i = 0; i < N; i++) {
            const r = rng(15485863 + i * 7 + dir.length * 13 + dir.charCodeAt(0));
            const rr = !ret ? null : ret === 'snap back' ? { delay: r() * 100, dur: 200 + r() * 200 } : { delay: r() * 300, dur: 700 + r() * 500 };
            const { frames, pose } = swipeTrial(r, dir, { ret: rr });
            const acts = runFrames(frames).filter((a) => a.via === 'swipe');
            const poseActs = runFrames(frames).filter((a) => a.via !== 'swipe' && a.phase !== 'rest');   // the held pose must not fire AGAIN after the swipe (✌️-swipe skipping two tracks)
            res.trials++; pp.n++;
            const bad = acts.some((a) => a.a !== want[dir]) || acts.length > 1 || poseActs.length > 0;
            if (bad) { res.wrong++; pp.wrong++; } else if (acts.length === 1) { res.ok++; pp.ok++; } else { res.miss++; pp.miss++; }
        }
    }
    res.okPct = 100 * res.ok / res.trials; res.wrongPct = 100 * res.wrong / res.trials; res.spuriousPct = 0;
    res.gate = { ok: 96, wrong: 1 }; res.pass = res.okPct >= res.gate.ok && res.wrongPct <= res.gate.wrong;
    return res;
}

function clapTrial(r, sc) {
    const frames = []; let t = 0; const h1 = sample(r, 'Open_Palm'), h2 = sample(r, 'Open_Palm');
    const scale = 0.1 + 0.1 * r(), cy = 0.55, speed = sc.speed ?? (1.2 + r() * 1.2);          // m/s-ish, in frame widths
    const gap0 = sc.gap0 ?? (0.45 + r() * 0.2);                                               // initial centre-to-centre distance (frame width)
    const vanish = !!sc.vanish;
    const approachMs = sc.dur ?? (200 + r() * 140);                                          // hands travel for ~0.2-0.35 s (a real clap)
    const viewBase = (side) => ({ yaw: gauss(r) * 8, pitch: gauss(r) * 8, roll: side * 90 * 0 + gauss(r) * 8, scale, cy, mirror: side > 0, rot: 10 });
    for (; t < 700 + r() * 300; t += DT) { // hands up, apart
        const g = gap0 / 2;
        const lm1 = project(h1, { ...viewBase(-1), cx: 0.5 - g + gauss(r) * 0.004 }, r, 0.006, 0.03), lm2 = project(h2, { ...viewBase(1), cx: 0.5 + g + gauss(r) * 0.004 }, r, 0.006, 0.03);
        frames.push(frame(t, lm1, classify(r, 'Open_Palm', 10, GOOD), { _second: { lm: lm2, gesture: 'Open_Palm', score: 0.9, hscore: 0.95 }, _phase: 'apart' }));
    }
    const t0 = t, tot = approachMs;
    for (let first = true; first || t < t0 + tot + DT; t += DT) {
        first = false;
        const k = clamp((t - t0) / tot, 0, 1), g = lerp(gap0 / 2, 0.012, Math.pow(k, 1.6));
        const lm1 = project(h1, { ...viewBase(-1), cx: 0.5 - g }, r, 0.006, 0.03), lm2 = project(h2, { ...viewBase(1), cx: 0.5 + g }, r, 0.006, 0.03);
        const lastFrames = vanish && (2 * g * 4 / 3) / scale < 1.7;   // the detector loses one hand once the palms nearly touch
        frames.push(frame(t, lm1, classify(r, 'Open_Palm', 10, GOOD), { _second: lastFrames ? undefined : { lm: lm2, gesture: 'Open_Palm', score: 0.9, hscore: 0.95 }, _phase: 'approach' }));
    }
    for (let tt = 0; tt < 500; tt += DT, t += DT) frames.push(frame(t, null, null, { _phase: 'after' }));
    return frames;
}
function runClaps(fps = 30) { return withFps(fps, () => runClaps0(fps)); }
function runClaps0(fps) {
    const res = { name: `two-hand clap → playLast${fps === 30 ? '' : ` @ ${fps} fps`}`, trials: 0, ok: 0, wrong: 0, miss: 0, perPose: {}, lat: [], spurious: 0 };
    const variants = [['normal', {}], ['fast (110-150 ms)', { dur: 130 }], ['slow-ish (400 ms)', { dur: 400 }], ['hands vanish on contact', { vanish: true }], ['small gap', { gap0: 0.5 }], ['wide gap', { gap0: 0.8 }]];
    for (const [name, sc] of variants) {
        const pp = res.perPose[name] = { ok: 0, wrong: 0, miss: 0, n: 0 };
        for (let i = 0; i < N; i++) {
            const r = rng(982451653 + i * 17 + name.length);
            const acts = runFrames(clapTrial(r, sc));
            res.trials++; pp.n++;
            const claps = acts.filter((a) => a.via === 'clap'), others = acts.filter((a) => a.via !== 'clap');
            if (others.length) { res.wrong++; pp.wrong++; } else if (claps.length === 1) { res.ok++; pp.ok++; } else { res.miss++; pp.miss++; }
        }
    }
    res.okPct = 100 * res.ok / res.trials; res.wrongPct = 100 * res.wrong / res.trials; res.spuriousPct = 0;
    res.gate = { ok: 94, wrong: 1.5 }; res.pass = res.okPct >= res.gate.ok && res.wrongPct <= res.gate.wrong;
    return res;
}

// ── scenario catalogue: 🤏 AIR CURSOR ─────────────────────────────────────────
function pinchHand(r, gap) {
    const open = r() < 0.5;                               // "OK sign" (others up) or a tight pinch (others curled)
    const o = (a, b) => lerp(a, b, r());
    return { cur: [o(0.25, 0.55), ...[0, 1, 2].map(() => (open ? o(0, 0.3) : o(0.6, 1)))], thumb: 0.6, abd: (r() - 0.5) * 20, pinchGap: gap };
}
/** rest → pinch → drag (or not) → release; returns frames + the true drag direction in the USER's view. */
function pinchTrial(r, sc) {
    const view = makeView(r, 0, sc.maxRot ?? 30, { scale: 0.12 + 0.1 * r() });
    const rest = relaxedHand(r), ph = pinchHand(r, r() * 0.08);
    const frames = []; let t = 0; const nz = sc.noise ?? 0.006, zn = sc.zNoise ?? 0.03;
    const push = (h, cx, cy, phase) => { frames.push(frame(t, project(h, { ...view, cx, cy, yaw: view.yaw + gauss(r), pitch: view.pitch + gauss(r) }, r, nz, zn), { gesture: 'None', score: 0.7 }, { _phase: phase })); t += DT; };
    const cx0 = 0.5 + (r() - 0.5) * 0.2, cy0 = 0.55 + (r() - 0.5) * 0.1;
    for (let k = 0; k < 400 / DT; k++) push(rest, cx0, cy0, 'rest');
    const ang = r() * 2 * Math.PI, travel = sc.travel ?? (0.1 + r() * 0.12);
    // user's direction (ux right, uy down) → raw camera x is mirrored
    // travel is physical (frame widths); raw y is a fraction of the HEIGHT, so it moves ASPECT times more
    const ux = Math.cos(ang), uy = Math.sin(ang), rdx = -ux * travel, rdy = uy * travel * ASPECT;
    const drag = sc.tapOnly ? 0 : 1;
    if (sc.armFirst || !sc.tapOnly) {
        for (let k = 0; k < 200 / DT; k++) push(ph, cx0, cy0, 'press');
        const dur = 450 + r() * 450;
        for (let tt = 0; tt < dur; tt += DT) { const e = clamp(tt / dur, 0, 1); const s2 = e * e * (3 - 2 * e); push(ph, cx0 + rdx * s2, cy0 + rdy * s2, 'drag'); }
        for (let k = 0; k < 150 / DT; k++) push(ph, cx0 + rdx, cy0 + rdy, 'drag');
        for (let k = 0; k < 500 / DT; k++) push(rest, cx0 + rdx, cy0 + rdy, 'after');
    }
    if (sc.tapOnly) {
        const bx = sc.armFirst ? cx0 + rdx : cx0, by = sc.armFirst ? cy0 + rdy : cy0;
        const tap = 120 + r() * 180;
        for (let tt = 0; tt < tap; tt += DT) push(ph, bx + gauss(r) * 0.001, by + gauss(r) * 0.001, 'tap');
        for (let k = 0; k < 700 / DT; k++) push(rest, bx, by, 'after');
    }
    return { frames, ux: ux * drag, uy: uy * drag, travel };
}
function runPinch(name, sc, gate) {
    ASPECT = sc.aspect || 4 / 3;
    return withFps(sc.fps, () => {
        const res = { name, trials: 0, ok: 0, wrong: 0, miss: 0, perPose: {}, lat: [], spurious: 0 };
        for (let i = 0; i < N * 2; i++) {
            const r = rng(5003 * (i + 1) + name.length * 7);
            const tr = pinchTrial(r, sc);
            const out = runCursor(tr.frames);
            res.trials++;
            if (sc.tapOnly) {
                const clicks = out.acts.filter((a) => a.a === 'click');
                const other = out.acts.filter((a) => a.a !== 'click');
                const want = sc.armFirst ? 1 : 0;      // an unarmed first tap only SHOWS the cursor
                if (other.length || clicks.length > want) res.wrong++; else if (clicks.length === want) res.ok++; else res.miss++;
            } else {
                const mag = Math.hypot(out.sx, out.sy);
                // cursor direction should match the hand's direction as the USER sees it
                const cos = mag > 1e-6 ? (out.sx * tr.ux + out.sy * tr.uy) / mag : 0;
                if (out.acts.length) res.wrong++;
                else if (out.downs >= 1 && cos > Math.cos(25 * Math.PI / 180) && mag > 0.6 * tr.travel && mag < 1.4 * tr.travel) res.ok++;
                else res.miss++;
            }
        }
        res.okPct = 100 * res.ok / res.trials; res.wrongPct = 100 * res.wrong / res.trials; res.spuriousPct = 0;
        res.gate = gate; res.pass = res.okPct >= gate.ok && res.wrongPct <= gate.wrong;
        ASPECT = 4 / 3;
        return res;
    });
}
const PINCH = [
    ['🤏 pinch & drag → cursor follows',       {},                                         { ok: 98, wrong: 1 }],
    ['🤏 pinch & drag, 16:9 + noise + 60°',    { aspect: 16 / 9, noise: 0.015, zNoise: 0.08, maxRot: 60 }, { ok: 98, wrong: 1 }],
    ['🤏 pinch & drag @ 15 fps',               { fps: 15 },                                { ok: 98, wrong: 1 }],
    ['🤏 quick pinch after cursor shown → 1 click', { tapOnly: true, armFirst: true },     { ok: 96, wrong: 1 }],
    ['🤏 first quick pinch only shows cursor (0 clicks)', { tapOnly: true },               { ok: 98, wrong: 1 }],
    ['🤏 quick pinch click, noisy 16:9 @ 15 fps', { tapOnly: true, armFirst: true, aspect: 16 / 9, noise: 0.018, zNoise: 0.1, fps: 15, maxRot: 50 }, { ok: 93, wrong: 1 }],
    ['🤏 pinch & drag NIGHTMARE (8 fps, 75°, very noisy)', { fps: 8, maxRot: 75, noise: 0.025, zNoise: 0.14, aspect: 16 / 9 }, { ok: 95, wrong: 2 }],
];

// ── scenario catalogue: NEGATIVES — nothing may fire (the harsh part) ────────
/** Each generator returns frames of ~20–40 s equivalent of aimless human behaviour; every action = a false positive. */
// a natural resting hand: every finger loosely, similarly bent (never a decisive pose)
const relaxedHand = (r) => ({ cur: [0.3 + r() * 0.4, 0.3 + r() * 0.4, 0.3 + r() * 0.4, 0.3 + r() * 0.4], thumb: 0.1 + r() * 0.4, abd: (r() - 0.5) * 30 });
const walk = (r, state, step, lo = 0.12, hi = 0.88) => { state.x = clamp(state.x + gauss(r) * step, lo, hi); state.y = clamp(state.y + gauss(r) * step, lo, hi); };
const IDLE_ACC = { idleWrong: 0.25 };
function mkFrames(seconds, fn) { const frames = []; for (let t = 0, i = 0; t < seconds * 1000; t += DT, i++) frames.push(fn(t, i)); return frames; }

const NEGATIVES = {
    'thumb resting near the index, almost pinching (fidgeting)': (r) => {
        const view = makeView(r, 0, 35); const s2 = { x: 0.5, y: 0.55 };
        return mkFrames(30, (t, i) => { walk(r, s2, 0.004); const h = pinchHand(r, 0.3 + 0.25 * Math.abs(Math.sin(t / 900 + i * 0.01))); return frame(t, project(h, { ...view, cx: s2.x, cy: s2.y }, r, 0.01, 0.05), classifyIdle(r, IDLE_ACC)); });
    },
    'hand resting in frame (relaxed, random shape)': (r) => {
        const base = randomHand(r), view = makeView(r, 0, 40); let h = base;
        return mkFrames(30, (t, i) => { if (i % 45 === 0) h = lerpHand(base, randomHand(r), 0.25); return frame(t, project(h, { ...view, yaw: view.yaw + gauss(r) * 3, pitch: view.pitch + gauss(r) * 3 }, r, 0.01, 0.05), classifyIdle(r, IDLE_ACC)); });
    },
    'relaxed hand, classifier hallucinating 60% of frames': (r) => {
        const base = lerpHand(randomHand(r), { cur: [0.45, 0.5, 0.55, 0.6], thumb: 0.3, abd: 0 }, 0.5), view = makeView(r, 0, 40);
        return mkFrames(30, (t) => frame(t, project(base, { ...view, yaw: view.yaw + gauss(r) * 4 }, r, 0.012, 0.06), classifyIdle(r, { idleWrong: 0.6 })));
    },
    'loosely curled fist / half-open hand': (r) => {
        const h = { cur: [0.45 + r() * 0.2, 0.45 + r() * 0.2, 0.45 + r() * 0.2, 0.45 + r() * 0.2], thumb: r() * 0.5, abd: 0 }, view = makeView(r, 0, 40);
        return mkFrames(30, (t) => frame(t, project(h, { ...view, yaw: view.yaw + gauss(r) * 3 }, r, 0.012, 0.06), classifyIdle(r, { idleWrong: 0.4 })));
    },
    'waving (continuous side-to-side)': (r) => {
        const h = sample(r, 'Open_Palm'), view = makeView(r, 0, 30), f0 = 1.2 + r() * 2, amp = 0.1 + r() * 0.2;
        return mkFrames(20, (t) => frame(t, project(h, { ...view, cx: 0.5 + Math.sin(t / 1000 * f0 * 2 * Math.PI) * amp, roll: view.roll + Math.sin(t / 1000 * f0 * 2 * Math.PI) * 20 }, r, 0.008, 0.04), classify(r, 'Open_Palm', 20, MEH)));
    },
    'hand wandering (reaching, fidgeting, random speed)': (r) => {
        const s = { x: 0.5, y: 0.55 }; let h = randomHand(r); const view = makeView(r, 0, 40);
        return mkFrames(40, (t, i) => { walk(r, s, 0.035); if (i % 20 === 0) h = lerpHand(h, randomHand(r), 0.6); return frame(t, project(h, { ...view, cx: s.x, cy: s.y, yaw: view.yaw + gauss(r) * 4 }, r, 0.012, 0.06), classifyIdle(r, IDLE_ACC)); });
    },
    'hand wandering SLOWLY (reading, resting on chin)': (r) => {
        const s = { x: 0.5, y: 0.55 }; const h = relaxedHand(r), view = makeView(r, 0, 40);
        return mkFrames(40, (t) => { walk(r, s, 0.004); return frame(t, project(h, { ...view, cx: s.x, cy: s.y }, r, 0.01, 0.05), classifyIdle(r, IDLE_ACC)); });
    },
    'scratching face / touching hair (jerky, partial)': (r) => {
        const s = { x: 0.5, y: 0.35 }; let h = randomHand(r); const view = makeView(r, 0, 55);
        return mkFrames(30, (t, i) => { if (i % 6 === 0) { s.x = 0.4 + r() * 0.2; s.y = 0.2 + r() * 0.2; h = lerpHand(h, randomHand(r), 0.5); } return frame(t, project(h, { ...view, cx: s.x + gauss(r) * 0.01, cy: s.y + gauss(r) * 0.01, yaw: view.yaw + gauss(r) * 8 }, r, 0.015, 0.08), classifyIdle(r, IDLE_ACC)); });
    },
    'typing / mouse (hand low at the frame bottom, fingers busy)': (r) => {
        const view = makeView(r, 0, 50); let h = randomHand(r);
        return mkFrames(40, (t, i) => { if (i % 4 === 0) h = { ...h, cur: h.cur.map((v) => clamp(v + gauss(r) * 0.3, 0, 1)) }; return frame(t, project(h, { ...view, cx: 0.5 + Math.sin(t / 800) * 0.05, cy: 0.88 + gauss(r) * 0.01 }, r, 0.012, 0.06), classifyIdle(r, IDLE_ACC)); });
    },
    'talking with the hands (random shapes + big motion)': (r) => {
        const s = { x: 0.5, y: 0.55 }; let h = randomHand(r), tgt = randomHand(r); const view = makeView(r, 0, 50);
        return mkFrames(40, (t, i) => { if (i % 25 === 0) { tgt = randomHand(r); s.x = 0.25 + r() * 0.5; s.y = 0.3 + r() * 0.4; } h = lerpHand(h, tgt, 0.2); const px = lerp(s.x, s.x, 0); return frame(t, project(h, { ...view, cx: lerp(0.5, px, 1) + Math.sin(t / 300) * 0.05, cy: s.y, yaw: view.yaw + gauss(r) * 6 }, r, 0.012, 0.06), classifyIdle(r, IDLE_ACC)); });
    },
    'hands entering and leaving the frame (all directions, random shapes)': (r) => {
        const frames = []; let t = 0;
        for (let n = 0; n < 12; n++) {
            const h = randomHand(r), view = makeView(r, 0, 40), dir = pick(r, ['left', 'right', 'bottom']), dur = 350 + r() * 500;
            const enter = (k) => dir === 'left' ? { cx: lerp(-0.1, 0.5, k), cy: 0.55 } : dir === 'right' ? { cx: lerp(1.1, 0.5, k), cy: 0.55 } : { cx: 0.5, cy: lerp(1.1, 0.55, k) };
            for (let tt = 0; tt < dur; tt += DT, t += DT) frames.push(frame(t, project(h, { ...view, ...enter(tt / dur) }, r, 0.01, 0.05), classifyIdle(r, IDLE_ACC)));
            const hold = r() * 500; for (let tt = 0; tt < hold; tt += DT, t += DT) frames.push(frame(t, project(h, { ...view, cx: 0.5, cy: 0.55 }, r, 0.01, 0.05), classifyIdle(r, IDLE_ACC)));
            const ex = pick(r, ['left', 'right', 'bottom', 'top']), dur2 = 150 + r() * 350;
            const leave = (k) => ex === 'left' ? { cx: lerp(0.5, -0.15, k), cy: 0.55 } : ex === 'right' ? { cx: lerp(0.5, 1.15, k), cy: 0.55 } : ex === 'bottom' ? { cx: 0.5, cy: lerp(0.55, 1.15, k) } : { cx: 0.5, cy: lerp(0.55, -0.15, k) };
            for (let tt = 0; tt < dur2; tt += DT, t += DT) frames.push(frame(t, project(h, { ...view, ...leave(tt / dur2) }, r, 0.01, 0.05), classifyIdle(r, IDLE_ACC)));
            for (let tt = 0; tt < 500 + r() * 800; tt += DT, t += DT) frames.push(frame(t, null, null));
        }
        return frames;
    },
    'two hands wandering (no clap)': (r) => {
        const a = { x: 0.3, y: 0.55 }, b = { x: 0.7, y: 0.55 }; const h1 = randomHand(r), h2 = randomHand(r), v1 = makeView(r, 0, 30, { scale: 0.14 }), v2 = makeView(r, 0, 30, { scale: 0.14 });
        return mkFrames(40, (t) => {
            walk(r, a, 0.012, 0.1, 0.9); walk(r, b, 0.012, 0.1, 0.9);
            const lm1 = project(h1, { ...v1, cx: a.x, cy: a.y }, r, 0.01, 0.05), lm2 = project(h2, { ...v2, cx: b.x, cy: b.y }, r, 0.01, 0.05);
            return frame(t, lm1, classifyIdle(r, IDLE_ACC), { _second: { lm: lm2, gesture: pick(r, ANY_LABEL), score: 0.8, hscore: 0.9 } });
        });
    },
    'two hands rubbing / wringing / interlacing': (r) => {
        const h1 = randomHand(r), h2 = randomHand(r), v1 = makeView(r, 0, 40, { scale: 0.15 }), v2 = makeView(r, 0, 40, { scale: 0.15 });
        return mkFrames(30, (t) => {
            const wob = Math.sin(t / 220) * 0.04, lm1 = project(h1, { ...v1, cx: 0.46 + wob, cy: 0.58 }, r, 0.012, 0.06), lm2 = project(h2, { ...v2, cx: 0.54 - wob, cy: 0.58 + Math.cos(t / 260) * 0.02 }, r, 0.012, 0.06);
            return frame(t, lm1, classifyIdle(r, IDLE_ACC), { _second: { lm: lm2, gesture: pick(r, ANY_LABEL), score: 0.85, hscore: 0.9 } });
        });
    },
    'one hand slides in beside a STILL hand (not a clap)': (r) => {
        const h1 = sample(r, 'Open_Palm'), h2 = sample(r, 'Open_Palm'), v = makeView(r, 0, 20, { scale: 0.15 });
        return mkFrames(30, (t) => {
            const k = (Math.sin(t / 1500) + 1) / 2, lm1 = project(h1, { ...v, cx: 0.3, cy: 0.55 }, r, 0.008, 0.04), lm2 = project(h2, { ...v, cx: lerp(0.75, 0.38, k * k), cy: 0.55 }, r, 0.008, 0.04);
            return frame(t, lm1, classify(r, 'Open_Palm', 20, MEH), { _second: { lm: lm2, gesture: 'Open_Palm', score: 0.9, hscore: 0.95 } });
        });
    },
    'hands slowly drifting together (not a clap)': (r) => {
        const h1 = sample(r, 'Open_Palm'), h2 = sample(r, 'Open_Palm'), v = makeView(r, 0, 20, { scale: 0.15 });
        return mkFrames(30, (t) => {
            const k = (Math.sin(t / 2500) + 1) / 2, g = lerp(0.5, 0.03, k), lm1 = project(h1, { ...v, cx: 0.5 - g / 2, cy: 0.55 }, r, 0.008, 0.04), lm2 = project(h2, { ...v, cx: 0.5 + g / 2, cy: 0.55 }, r, 0.008, 0.04);
            return frame(t, lm1, classify(r, 'Open_Palm', 20, MEH), { _second: { lm: lm2, gesture: 'Open_Palm', score: 0.9, hscore: 0.95 } });
        });
    },
    'phantom hands flickering around a resting hand': (r) => {
        const base = randomHand(r), view = makeView(r, 0, 35);
        return mkFrames(30, (t) => {
            const f = frame(t, project(base, { ...view }, r, 0.01, 0.05), classifyIdle(r, IDLE_ACC));
            if (r() < 0.5) f._phantom = { lm: project(randomHand(r), makeView(r, 0, 40), r, 0.02, 0.08).map((p) => ({ x: p.x + (r() - 0.5) * 0.6, y: p.y + (r() - 0.5) * 0.4, z: p.z })), hscore: 0.3 + 0.65 * r() };
            return f;
        });
    },
    'a second person walking behind (far, small, fast)': (r) => {
        const base = relaxedHand(r), view = makeView(r, 0, 35);
        return mkFrames(30, (t) => {
            const f = frame(t, project(base, view, r, 0.01, 0.05), classifyIdle(r, IDLE_ACC));
            if (r() < 0.7) f._second = { lm: project(randomHand(r), { ...makeView(r, 0, 40, { scale: 0.04 }), cx: ((t / 1000) * 0.35) % 1, cy: 0.5 }, r, 0.01, 0.05), gesture: pick(r, ANY_LABEL), score: 0.9, hscore: 0.9 };
            return f;
        });
    },
    'brief flicker of a perfect pose while moving (e.g. mid-gesture)': (r) => {
        const frames = []; let t = 0;
        for (let n = 0; n < 14; n++) {
            const pose = pick(r, POSE_NAMES), h = sample(r, pose), view = makeView(r, POSES[pose].roll, 30), dur = 60 + r() * 80;     // 60-140 ms: shorter than ANY hold (the fastest fires at 160 ms)
            const rh = relaxedHand(r);
            for (let tt = 0; tt < 800; tt += DT, t += DT) frames.push(frame(t, project(rh, { ...view, cx: 0.5 + Math.sin(t / 400) * 0.1 }, r, 0.01, 0.05), classifyIdle(r, IDLE_ACC)));
            for (let tt = 0; tt < dur; tt += DT, t += DT) frames.push(frame(t, project(h, { ...view }, r, 0.006, 0.03), classify(r, pose, view.rot, GOOD)));
        }
        return frames;
    },
    'camera hiccups (hand teleports, size jumps, null frames)': (r) => {
        const h = relaxedHand(r), view = makeView(r, 0, 30); const s = { x: 0.5, y: 0.55 };
        return mkFrames(30, (t) => {
            if (r() < 0.05) { s.x = 0.2 + r() * 0.6; s.y = 0.3 + r() * 0.4; }
            if (r() < 0.06) return frame(t, null, null);
            return frame(t, project(h, { ...view, cx: s.x, cy: s.y, scale: view.scale * (r() < 0.05 ? 0.4 + r() * 1.6 : 1) }, r, 0.01, 0.05), classifyIdle(r, IDLE_ACC));
        });
    },
};

// Stress traps use uniformly-random finger shapes (some of which ARE a deliberate-looking gesture held for a second),
// so zero is not achievable; they get a looser gate. Everything else is a natural behaviour and must stay near zero.
const STRESS = /random shape|random speed|typing|talking|rubbing|flicker of a perfect pose/;
const gateFor = (name) => (STRESS.test(name) ? 8.0 : 0.5);

function runNegatives() {
    const out = [];
    const reps = QUICK ? 6 : 16;
    for (const [name, gen] of Object.entries(NEGATIVES)) {
        let acts = 0, seconds = 0; const byAction = {};
        for (let i = 0; i < reps; i++) {
            const r = rng(2750159 + i * 977 + name.length * 31);
            const frames = gen(r); seconds += (frames[frames.length - 1].t - frames[0].t) / 1000;
            const a = runFrames(frames);
            for (const x of a) byAction[x.a] = (byAction[x.a] || 0) + 1;
            acts += a.length;
        }
        out.push({ name, acts, minutes: seconds / 60, perMin: acts / (seconds / 60), byAction });
    }
    return out;
}

// ── report ───────────────────────────────────────────────────────────────────
const pad = (s, n) => String(s).padEnd(n), padL = (s, n) => String(s).padStart(n);
const pct = (x) => `${x.toFixed(1)}%`;
const median = (a) => { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const p90 = (a) => { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length * 0.9)]; };

function main() {
    const t0 = Date.now();
    const results = RECALL.map(([name, sc, gate]) => runRecall(name, sc, gate));
    results.push(...PINCH.map(([n, sc, g]) => runPinch(n, sc, g)));
    results.push(runTransitions(), runSwipes(), runClaps(), runSwipes(15), runClaps(15), runSwipes(30, 'snap back'), runSwipes(30, 'slow return'));

    console.log(`\nPalmPlay gesture eval  —  ${path.relative(process.cwd(), SRC)}  —  ${N} trials per pose per scenario\n`);
    console.log(pad('SCENARIO', 46) + padL('trials', 7) + padL('OK', 8) + padL('WRONG', 8) + padL('MISS', 8) + padL('spur.', 8) + padL('lat p50/p90', 14) + '  gate');
    let failures = 0;
    for (const r of results) {
        const lat = r.lat.length ? `${Math.round(median(r.lat))}/${Math.round(p90(r.lat))}ms` : '-';
        if (!r.pass) failures++;
        console.log(pad(r.name, 46) + padL(r.trials, 7) + padL(pct(r.okPct), 8) + padL(pct(r.wrongPct), 8) + padL(pct(100 * r.miss / r.trials), 8) + padL(pct(r.spuriousPct), 8) + padL(lat, 14) +
            `  ${r.pass ? 'PASS' : 'FAIL'} (≥${r.gate.ok}% ok, ≤${r.gate.wrong}% wrong${r.gate.spurious !== undefined ? `, ≤${r.gate.spurious}% spur.` : ''})`);
    }

    // Per-pose view (averaged across all RECALL scenarios): who is the weak link?
    const agg = {};
    for (const r of results.slice(0, RECALL.length)) for (const [p, v] of Object.entries(r.perPose)) { const a = agg[p] = agg[p] || { ok: 0, wrong: 0, miss: 0, n: 0 }; a.ok += v.ok; a.wrong += v.wrong; a.miss += v.miss; a.n += v.n; }
    console.log('\nPER POSE (all recall scenarios pooled)');
    for (const [p, a] of Object.entries(agg)) console.log('  ' + pad(p, 15) + padL(pct(100 * a.ok / a.n), 8) + ' ok ' + padL(pct(100 * a.wrong / a.n), 7) + ' wrong ' + padL(pct(100 * a.miss / a.n), 7) + ' miss');

    if (VERBOSE) {
        console.log('\nWORST CELLS (scenario × pose)');
        const cells = [];
        for (const r of results) for (const [p, v] of Object.entries(r.perPose)) cells.push({ s: r.name, p, ok: 100 * v.ok / Math.max(1, v.n), wrong: 100 * v.wrong / Math.max(1, v.n) });
        cells.sort((a, b) => a.ok - b.ok).slice(0, 25).forEach((c) => console.log(`  ${pad(c.s, 44)} ${pad(c.p, 28)} ok ${pct(c.ok)}  wrong ${pct(c.wrong)}`));
    }

    const neg = runNegatives();
    console.log('\nNEGATIVES — idle / "people being people". Every action here is a FALSE POSITIVE.  (gate: ≤ 0.5/min each, ≤ 8/min for the stress traps, ≤ 0.2/min pooled over the natural ones)');
    let totalActs = 0, totalMin = 0, negFail = 0;
    for (const n of neg) {
        if (!STRESS.test(n.name)) { totalActs += n.acts; totalMin += n.minutes; } const ok = n.perMin <= gateFor(n.name); if (!ok) negFail++;
        console.log('  ' + pad(n.name, 66) + padL(n.perMin.toFixed(2) + '/min', 10) + '  ' + (ok ? 'PASS' : 'FAIL') + (n.acts ? '  ' + Object.entries(n.byAction).map(([k, v]) => `${k}×${v}`).join(' ') : ''));
    }
    const pooled = totalActs / totalMin; const pooledOk = pooled <= 0.2;
    console.log(`  ${pad('POOLED (natural behaviours only)', 66)}${padL(pooled.toFixed(2) + '/min', 10)}  ${pooledOk ? 'PASS' : 'FAIL'}   (${totalActs} false actions in ${totalMin.toFixed(1)} simulated minutes)`);

    const allOk = failures === 0 && negFail === 0 && pooledOk;
    console.log(`\n${allOk ? 'ALL GATES PASSED' : `GATES MISSED: ${failures} recall scenario(s), ${negFail} negative scenario(s)${pooledOk ? '' : ', pooled false-positive rate'}`}   (${((Date.now() - t0) / 1000).toFixed(1)} s)\n`);

    // Headline numbers to track over time
    const hs = results.slice(0, RECALL.length);
    const meanOk = hs.reduce((s, r) => s + r.okPct, 0) / hs.length, meanWrong = hs.reduce((s, r) => s + r.wrongPct, 0) / hs.length;
    console.log(`HEADLINE  mean recall ${meanOk.toFixed(1)}%   mean wrong-action ${meanWrong.toFixed(2)}%   false positives ${pooled.toFixed(2)}/min   median latency ${Math.round(median(hs.flatMap((r) => r.lat)))} ms`);
    if (ARGS.has('--json')) fs.writeFileSync(path.join(__dirname, 'eval-gestures.last.json'), JSON.stringify({ results, neg, meanOk, meanWrong, pooled }, null, 2));
    process.exit(allOk ? 0 : 1);
}
main();
