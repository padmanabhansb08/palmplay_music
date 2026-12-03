
// API config (public: env-config.js; catalog URL: gitignored catalog-config.js only)
const _env = (typeof window !== 'undefined' && window.PALMPLAY_ENV) ? window.PALMPLAY_ENV : {};
const _catalog = (typeof window !== 'undefined' && window.PALMPLAY_CATALOG) ? window.PALMPLAY_CATALOG : {};
const MUSIC_CATALOG_API_BASE = (_catalog.apiBase || '').trim().replace(/\/$/, '');
const DEFAULT_ART_URL = _env.DEFAULT_ART_URL || 'https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17?w=300&h=300&fit=crop';

// Catalog Traffic Monitoring stub to prevent ReferenceErrors
const catalogTraffic = {
    recordStart() {},
    recordEnd() {}
};

// Shared mood taxonomy — single source used by both the Explore language pages
// (mood chips/rows within a chosen language) and the Home mood-tiles row, so the
// two surfaces never drift into separate lists.
const PALMPLAY_MOODS = {
    'Romantic':   { icon: 'fa-heart',        grad: 'linear-gradient(135deg, #F472B6, #BE185D)' },
    'Party':      { icon: 'fa-glass-cheers', grad: 'linear-gradient(135deg, #F97316, #C2410C)' },
    'Chill':      { icon: 'fa-cloud-moon',   grad: 'linear-gradient(135deg, #22D3EE, #0E7490)' },
    'Devotional': { icon: 'fa-pray',         grad: 'linear-gradient(135deg, #FBBF24, #B45309)' },
    'Workout':    { icon: 'fa-dumbbell',     grad: 'linear-gradient(135deg, #34D399, #047857)' },
    'Sad':        { icon: 'fa-cloud-rain',   grad: 'linear-gradient(135deg, #818CF8, #4338CA)' },
    'Kuthu':      { icon: 'fa-drum',         grad: 'linear-gradient(135deg, #FB923C, #9A3412)' },
    'Melody':     { icon: 'fa-music',        grad: 'linear-gradient(135deg, #A78BFA, #6D28D9)' },
    'Mass':       { icon: 'fa-bolt',         grad: 'linear-gradient(135deg, #F43F5E, #9F1239)' },
    'Folk':       { icon: 'fa-leaf',         grad: 'linear-gradient(135deg, #4ADE80, #15803D)' },
    'Bhangra':    { icon: 'fa-drum',         grad: 'linear-gradient(135deg, #FDE047, #A16207)' },
    'Pop':        { icon: 'fa-star',         grad: 'linear-gradient(135deg, #60A5FA, #1D4ED8)' },
    'Hip-Hop':    { icon: 'fa-microphone',   grad: 'linear-gradient(135deg, #FB7185, #BE123C)' },
    'Rock':       { icon: 'fa-guitar',       grad: 'linear-gradient(135deg, #F87171, #7F1D1D)' },
    'R&B':        { icon: 'fa-heart',        grad: 'linear-gradient(135deg, #E879F9, #86198F)' },
    'EDM':        { icon: 'fa-bolt',         grad: 'linear-gradient(135deg, #38BDF8, #075985)' },
    'K-Pop':      { icon: 'fa-star',         grad: 'linear-gradient(135deg, #F0ABFC, #A21CAF)' },
    'Ballad':     { icon: 'fa-feather',      grad: 'linear-gradient(135deg, #93C5FD, #1E40AF)' },
    'Dance':      { icon: 'fa-shoe-prints',  grad: 'linear-gradient(135deg, #FCA5A5, #B91C1C)' },
    'Reggaeton':  { icon: 'fa-fire',         grad: 'linear-gradient(135deg, #FDBA74, #C2410C)' },
    'Latin Pop':  { icon: 'fa-sun',          grad: 'linear-gradient(135deg, #FDE68A, #B45309)' },
    'Bachata':    { icon: 'fa-heart',        grad: 'linear-gradient(135deg, #FCA5A5, #9F1239)' },
    'Classic':    { icon: 'fa-landmark',     grad: 'linear-gradient(135deg, #CBD5E1, #475569)' },
    'Focus':      { icon: 'fa-brain',        grad: 'linear-gradient(135deg, #67E8F9, #155E75)' },
};

// Curated subset surfaced directly on Home (Gaana/Wynk-style 1-tap mood browsing).
const HOME_MOOD_PICKS = ['Party', 'Chill', 'Romantic', 'Workout', 'Devotional', 'Sad', 'Melody', 'Pop'];

// Local Music Database & State
let playlists = []; // Array of { name: string, tracks: [] }
let likedSongs = []; // Array of liked track references
const state = {
    currentPlaylistIndex: -1,
    currentTrackIndex: -1,
    isPlaying: false,
    isShuffle: false,
    volume: 0.7,
    progress: 0,
    currentView: 'home', // 'home', 'explore', 'playlist'
    activePlaylistId: null,
    isLiked: false,
    repeatMode: 0, // 0: None, 1: All, 2: One
    isMuted: false,
    playbackSpeed: 1.0,
    gestureMode: false,
    isBuffering: false,
    recentPlayback: [],
    queueIndices: [],
    queuePlaylistKey: null,
    queueExplicit: false
};

// Database Initialization
const db = new Dexie("PalmPlayDB");
db.version(2).stores({
    playlists: "++id, userId, name",
    tracks: "++id, userId, playlistId, name, artist"
});
db.version(3).stores({
    playlists: "++id, userId, name",
    tracks: "++id, userId, playlistId, name, artist",
    likedSongs: "++id, userId, trackName, artist"
}).upgrade(tx => {
    // Migration: nothing to migrate, new table
    console.log('Upgraded to DB version 3 with likedSongs store');
});
db.version(4).stores({
    playlists: "++id, userId, name",
    tracks: "++id, userId, playlistId, source, externalId, name, artist",
    likedSongs: "++id, userId, trackName, artist"
});
db.version(5).stores({
    playlists: "++id, userId, name",
    tracks: "++id, userId, playlistId, source, externalId, name, artist",
    likedSongs: "++id, userId, trackName, artist",
    searchCache: "query, results, timestamp"
});

window.PalmPlayDB = db;

function getSavedUser() {
    if (window.PalmPlayAuth?.getUser) return window.PalmPlayAuth.getUser();
    try {
        return JSON.parse(localStorage.getItem('palmplay_user') || '{}');
    } catch (e) {
        return {};
    }
}

function getUserId(user) {
    const u = user || getSavedUser();
    return u.id || u.email || null;
}

function isUserLoggedIn() {
    const u = getSavedUser();
    return !!(u.isLoggedIn && getUserId(u));
}

/** @returns {typeof window.PalmPlayRoutes} */
function ppRoutes() {
    return window.PalmPlayRoutes;
}

// ─── Audio Engine with Crossfade Support ─────────────────────────────────────
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
const masterGain = audioCtx.createGain();
masterGain.connect(audioCtx.destination);

const audio = new Audio();
audio.id = 'palmplay-audio';
audio.crossOrigin = 'anonymous';
audio.preload = 'auto';
audio.setAttribute('aria-hidden', 'true');
audio.tabIndex = -1;
audio.style.display = 'none';
document.body.appendChild(audio);
const currentSource = { node: null, gain: null, audio: audio };

const fadeAudio = new Audio();
fadeAudio.crossOrigin = 'anonymous';
fadeAudio.preload = 'none';
const fadeSource = { node: null, gain: null, audio: fadeAudio };

const CROSSFADE_DURATION = 2.5; // seconds

function connectAudioNode(src) {
    if (src.node) { try { src.node.disconnect(); } catch(e){} }
    const mediaNode = audioCtx.createMediaElementSource(src.audio);
    const gainNode = audioCtx.createGain();
    mediaNode.connect(gainNode);
    gainNode.connect(masterGain);
    src.node = mediaNode;
    src.gain = gainNode;
}

// Initialise both sources
connectAudioNode(currentSource);
connectAudioNode(fadeSource);

function setMasterVolume(vol) {
    masterGain.gain.value = vol;
}
// ─────────────────────────────────────────────────────────────────────────────

function getTimeGreeting() {
    const hour = new Date().getHours();
    if (hour < 12) return "Morning";
    if (hour < 18) return "Afternoon";
    return "Evening";
}

function formatTime(sec) {
    if (!sec || isNaN(sec)) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
}

// Custom UI Helpers
function showToast(message, icon = 'fa-info-circle') {
    const container = document.getElementById('toast-container');

    // Limit to 3 toasts
    while (container.children.length >= 3) {
        container.children[0].remove();
    }

    const toast = document.createElement('div');
    toast.className = 'toast';
    const iconEl = document.createElement('i');
    iconEl.className = `fas ${icon}`;
    toast.append(iconEl, ` ${message}`);
    container.appendChild(toast);

    // Total wait time (visible time + fade time)
    const visibleTime = 2500;
    const fadeTime = 2000;

    setTimeout(() => {
        toast.classList.add('fade-out');
        setTimeout(() => {
            if (toast.parentElement) toast.remove();
        }, fadeTime);
    }, visibleTime);
}

function showModal(title, message, onConfirm, showInput = false, defaultValue = '') {
    const container = document.getElementById('modal-container');
    const titleEl = document.getElementById('modal-title');
    const messageEl = document.getElementById('modal-message');
    const inputEl = document.getElementById('modal-input');
    const confirmBtn = document.getElementById('modal-confirm');
    const cancelBtn = document.getElementById('modal-cancel');

    titleEl.textContent = title;
    messageEl.textContent = message;

    if (confirmBtn) {
        confirmBtn.style.display = '';
        confirmBtn.textContent = 'Confirm';
        confirmBtn.disabled = false;
    }

    if (showInput) {
        inputEl.style.display = 'block';
        inputEl.value = defaultValue;
        setTimeout(() => inputEl.focus(), 100);
    } else {
        inputEl.style.display = 'none';
    }

    container.style.display = 'flex';

    confirmBtn.onclick = () => {
        const val = inputEl.value;
        onConfirm(val);
        container.style.display = 'none';
    };
    cancelBtn.onclick = () => {
        container.style.display = 'none';
    };
}

function parseDelimitedLine(line) {
    const parts = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            inQuotes = !inQuotes;
            continue;
        }
        if ((ch === ',' || ch === ';') && !inQuotes) {
            parts.push(cur.trim());
            cur = '';
            continue;
        }
        cur += ch;
    }
    parts.push(cur.trim());
    return parts.filter(Boolean);
}

function parseImportedTrackEntries(rawText) {
    const lines = String(rawText || '')
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean);
    const entries = [];
    const seen = new Set();

    // Auto-detect format: sample first 5 'X - Y' lines and check if the part before
    // the dash looks like a known artist pattern (short, no common song keywords).
    // YouTube Music exports are "Artist - Title"; TuneMyMusic/CSV exports are "Title - Artist".
    const sampleLines = lines.filter(l => l.includes(' - ')).slice(0, 8);
    let artistFirstVotes = 0;
    let titleFirstVotes = 0;
    const songKeywords = /\b(love|heart|night|dream|feel|know|wanna|gonna|baby|song|road|sky|light|rain|eyes|time|way|life|world|back|day|girl|boy|man|woman|get|take|make|come|stay|run|fall|rise|fire|home|mind|soul|wait|need)\b/i;
    sampleLines.forEach(l => {
        const [a, b] = l.split(' - ').map(s => s.trim());
        // If the FIRST part is short and title-case and the SECOND part has song-like words,
        // it's probably "Artist - Title" (YouTube Music format)
        if (a && b && a.length < 35 && !songKeywords.test(a) && songKeywords.test(b)) artistFirstVotes++;
        else titleFirstVotes++;
    });
    const artistFirst = artistFirstVotes > titleFirstVotes;

    const pushEntry = (name, artist = '', altName = '', altArtist = '') => {
        const cleanName = String(name || '').replace(/^\d+[\)\.\-\s]+/, '').trim();
        const cleanArtist = String(artist || '').trim();
        if (!cleanName || /^https?:\/\//i.test(cleanName)) return;
        const key = `${cleanName.toLowerCase()}::${cleanArtist.toLowerCase()}`;
        if (seen.has(key)) return;
        seen.add(key);
        entries.push({
            name: cleanName,
            artist: cleanArtist,
            // Store alternate interpretation so resolver can try both orders
            altName: altName || '',
            altArtist: altArtist || '',
            query: `${cleanName} ${cleanArtist}`.trim()
        });
    };

    lines.forEach((line) => {
        const cols = parseDelimitedLine(line);
        if (cols.length >= 2) {
            const joined = cols.join(' ').toLowerCase();
            if (/(track|title|song).*(artist)|(artist).*(track|title|song)/.test(joined) && cols.length <= 4) return;
            if (/^#?$/.test(cols[0]) || /^\d+$/.test(cols[0])) cols.shift();
            if (cols.length >= 2) {
                // CSV columns are usually Title, Artist order
                pushEntry(cols[0], cols[1], cols[1], cols[0]);
                return;
            }
        }

        if (line.includes(' - ')) {
            const parts = line.split(' - ').map(s => s.trim()).filter(Boolean);
            if (parts.length >= 2) {
                const a = parts[0];
                const b = parts.slice(1).join(' - '); // Rejoin in case title has ' - ' in it
                if (artistFirst) {
                    // YouTube Music: Artist - Title
                    pushEntry(b, a, a, b);
                } else {
                    // Standard: Title - Artist
                    pushEntry(a, b, b, a);
                }
                return;
            }
        }
        pushEntry(line, '');
    });

    return entries;
}

function randomToken(size = 64) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    const bytes = new Uint8Array(size);
    crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
        out += chars[bytes[i] % chars.length];
    }
    return out;
}

function base64UrlFromBytes(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function pkceChallenge(verifier) {
    const data = new TextEncoder().encode(verifier);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return base64UrlFromBytes(new Uint8Array(digest));
}

// Adaptive Ambient Light logic
function initAtmosphere() {
    const orbs = [
        document.getElementById('orb-1'),
        document.getElementById('orb-2'),
        document.getElementById('orb-3')
    ];

    window.addEventListener('mousemove', (e) => {
        const x = (e.clientX / window.innerWidth) - 0.5;
        const y = (e.clientY / window.innerHeight) - 0.5;

        orbs.forEach((orb, i) => {
            const factor = (i + 1) * 20;
            orb.style.transform = `translate(${x * factor}px, ${y * factor}px)`;
        });
    });
}

// ─── Hand-gesture mode (engine: gestures.js, runs fully in the browser) ──────
let gestureLoading = false;   // true from the click until the camera + model are ready (or it fails / is cancelled)

function setGestureButton(mode, pct) { // mode: 'on' | 'off' | 'loading'
    const label = mode === 'on' ? 'Gestures: ON'
        : mode === 'loading' ? (pct != null ? `Loading ${pct}% · tap to cancel` : 'Starting… tap to cancel')
        : 'Gestures: OFF';
    const iconCls = mode === 'on' ? 'fas fa-hand-sparkles' : mode === 'loading' ? 'fas fa-spinner fa-spin' : 'fas fa-hand-paper';

    // Top-bar button (hidden by palmplay-ux.js on most layouts, kept in sync anyway)
    const btn = document.getElementById('gesture-toggle');
    if (btn) {
        btn.classList.toggle('active', mode === 'on');
        btn.disabled = false;   // stays clickable while loading: a second click cancels
        btn.innerHTML = `<i class="${iconCls}" aria-hidden="true"></i><span>${label}</span>`;
    }
    // Settings-menu entry (palmplay-ux.js)
    const menuBtn = document.getElementById('settings-gestures');
    if (menuBtn) {
        menuBtn.disabled = false;
        menuBtn.innerHTML = `<i class="${iconCls}"${mode === 'on' ? ' style="color:var(--accent)"' : ''}></i> ${label}`;
    }
}

async function toggleGestureMode() {
    if (!window.PalmGestures) {
        showToast('Gesture module failed to load', 'fa-exclamation-triangle');
        return;
    }
    // This click is a real user activation: unlock audio now, because later
    // gesture-triggered play() calls are NOT user activations.
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});

    if (gestureLoading) {            // a second click while loading = cancel (it used to be stuck "loading")
        window.PalmGestures.cancel();
        return;
    }

    if (state.gestureMode) {
        window.PalmGestures.stop();
        state.gestureMode = false;
        setGestureButton('off');
        showToast('Gesture Mode Deactivated', 'fa-ghost');
        return;
    }

    gestureLoading = true;
    setGestureButton('loading');
    let res;
    try {
        res = await window.PalmGestures.start();
    } catch (e) {
        res = { ok: false, error: 'Could not start gestures. Please try again.' };
    }
    gestureLoading = false;
    if (res.ok) {
        state.gestureMode = true;
        setGestureButton('on');
        showToast('Gestures on — hold ✋ to play, ✊ to pause', 'fa-hand-sparkles');
    } else {
        state.gestureMode = false;
        setGestureButton('off');
        showToast(res.error === 'cancelled' ? 'Gesture loading cancelled' : res.error,
            res.error === 'cancelled' ? 'fa-ban' : 'fa-video-slash');
    }
}

// Live % on the button while the hand model downloads.
window.addEventListener('palmgestures:progress', (e) => {
    if (gestureLoading && e.detail && e.detail.phase === 'download') setGestureButton('loading', e.detail.pct);
    else if (gestureLoading && e.detail && e.detail.phase === 'init') setGestureButton('loading');
});

// Start fetching the model as soon as the user shows intent (hover / focus / touch on the
// Gestures button or the Settings menu), so by the time they click it is often already cached.
['pointerover', 'focusin', 'touchstart'].forEach((ev) => document.addEventListener(ev, (e) => {
    if (e.target && e.target.closest && e.target.closest('#gesture-toggle, #settings-gestures, #settings-btn')) {
        window.PalmGestures?.preload?.();
    }
}, { passive: true }));

// Camera unplugged / revoked while running → reflect it in the UI.
window.addEventListener('palmgestures:stopped', () => {
    state.gestureMode = false;
    setGestureButton('off');
});



document.addEventListener('DOMContentLoaded', () => {
    const prefetchStreamCache = new Map();

    // ─── Bridge for gestures.js (player functions live in this closure) ──────
    // Defined first so it exists even if later setup code throws.
    window.PalmPlayer = {
        hasTrack: () => !!audio.src && state.currentPlaylistIndex !== -1,
        // Read the real element: the state flag can lag behind (buffering, errors).
        isPlaying: () => !!audio.src && !audio.paused,
        play() {
            if (!audio.src || !audio.paused) return;
            state.isPlaying = false;   // togglePlay() branches on this flag
            togglePlay();
        },
        pause() {
            if (!audio.src || audio.paused) return;
            state.isPlaying = true;
            togglePlay();
        },
        next: () => playNext(true),    // same call the ⏭ button makes
        prev: () => playPrev(),
        changeVolume(delta) {
            state.volume = Math.max(0, Math.min(1, state.volume + delta));
            if (delta > 0 && state.isMuted) {
                state.isMuted = false;
                audio.muted = false;
                const muteIcon = document.getElementById('mute-btn');
                if (muteIcon) { muteIcon.className = 'fas fa-volume-up'; muteIcon.style.color = ''; }
            }
            audio.volume = state.isMuted ? 0 : state.volume;
            setMasterVolume(state.isMuted ? 0 : state.volume);
            if (currentSource.gain) {
                currentSource.gain.gain.setValueAtTime(state.isMuted ? 0 : state.volume, audioCtx.currentTime);
            }
            const fill = document.querySelector('.volume-fill');
            if (fill) fill.style.width = `${state.volume * 100}%`;
            document.getElementById('volume-slider')?.setAttribute('aria-valuenow', Math.round(state.volume * 100));
            return Math.round(state.volume * 100);
        },
        toggleLike() {
            if (state.currentPlaylistIndex === -1) return;
            const t = playlists[state.currentPlaylistIndex]?.tracks?.[state.currentTrackIndex];
            if (t) toggleLike(t, state.currentPlaylistIndex, state.currentTrackIndex);
        },

        // ── Overlays & mute (same actions as the buttons / keyboard shortcuts) ──
        /** Clicks the real mute button so icon, state and toast stay identical. */
        toggleMute() {
            const btn = document.getElementById('mute-btn');
            if (btn) btn.click();
            return state.isMuted;
        },
        isNowPlayingOpen: () => document.body.classList.contains('now-playing-open'),
        openNowPlaying() {
            if (!document.body.classList.contains('now-playing-open')) window.openNowPlaying?.();
        },
        isQueueOpen: () => !!document.getElementById('queue-drawer')?.classList.contains('open'),
        toggleQueue() {
            // The queue drawer sits underneath the full-screen player, so close that first.
            if (document.body.classList.contains('now-playing-open')) window.closeNowPlaying?.();
            window.toggleQueue?.();
        },
        /**
         * 👏 Clap: play the last song that played.
         *  - something loaded and paused → resume it
         *  - something already playing   → leave it ('already')
         *  - nothing loaded (fresh page) → start the most recent song from play history
         * @returns {'resumed'|'started'|'already'|'none'}
         */
        playLast() {
            const loaded = !!audio.src && !String(audio.src).startsWith('data:') && state.currentPlaylistIndex !== -1;
            if (loaded) {
                if (!audio.paused) return 'already';
                window.PalmPlayer.play();
                return 'resumed';
            }
            const last = getPlayHistory()[0];
            if (!last || !last.name) return 'none';
            const plIndex = upsertTempPlaylist('home_last_played', 'Last played', [last]);
            playTrack(plIndex, 0);
            return 'started';
        },

        /** Dismiss the top-most overlay: full-screen player first, then the queue. */
        dismissOverlay() {
            if (document.body.classList.contains('now-playing-open')) { window.closeNowPlaying?.(); return 'player'; }
            if (document.getElementById('queue-drawer')?.classList.contains('open')) { window.toggleQueue?.(false); return 'queue'; }
            return null;
        },
    };

    // UI Elements
    const mainView = document.querySelector('.main-view');
    const header = document.querySelector('.top-header');
    const playBtn = document.querySelector('.play-pause-btn');
    const playIcon = playBtn.querySelector('i');
    const prevBtn = document.querySelector('.fa-step-backward');
    const nextBtn = document.querySelector('.fa-step-forward');
    const progressBar = document.querySelector('.progress-bar');
    const progressFill = document.querySelector('.progress-fill');
    const volumeBar = document.querySelector('.volume-bar');
    const volumeFill = document.querySelector('.volume-fill');
    const trackNameEl = document.querySelector('.track-name');
    const artistNameEl = document.querySelector('.artist-name');
    const albumArtEl = document.querySelector('.album-art');
    const timeCurrent = document.getElementById('time-current') || document.querySelector('.progress-time:first-child');
    const timeTotal = document.getElementById('time-total') || document.querySelector('.progress-time:last-child');
    const cardGrid = document.querySelector('.card-grid');
    const localTracksList = document.querySelector('#local-tracks-list');
    const greetingEl = document.querySelector('.greeting');
    const sectionTitleEl = document.querySelector('.section-title');
    const viewHeader = document.querySelector('#view-header') || document.querySelector('.greeting');
    const searchContainer = document.querySelector('.search-container');
    const exploreHero = document.querySelector('.hero-section');
    const categoryChips = document.querySelector('.category-chips');
    const heroArt = document.getElementById('home-hero-art');
    const heroBlur = document.getElementById('home-hero-blur');

    // Add Music Elements
    const addMusicBtn = document.querySelector('#add-music-btn');
    const addOptions = document.querySelector('#add-options');
    const addFilesBtn = document.querySelector('#add-files-btn');
    const addFolderBtn = document.querySelector('#add-folder-btn');
    const fileInput = document.querySelector('#file-input');
    const folderInput = document.querySelector('#folder-input');

    function setHeaderSearchVisible(visible) {
        if (!searchContainer) return;
        if (visible) {
            searchContainer.style.removeProperty('display');
            searchContainer.style.display = 'flex';
            searchContainer.classList.add('header-search--always');
        } else {
            searchContainer.style.setProperty('display', 'none', 'important');
            searchContainer.classList.remove('header-search--always');
        }
    }

    // Global Dropdown Helpers
    window.handleProfileAction = (action) => {
        const dropdown = document.getElementById('profile-dropdown');
        if (dropdown) dropdown.classList.remove('active');

        switch (action) {
            case 'logout':
                showModal('Log Out', 'Are you sure you want to log out of PalmPlay?', async () => {
                    const savedUser = getSavedUser();
                    if (window.PalmPlayAuth?.signOut) {
                        await window.PalmPlayAuth.signOut();
                    } else {
                        localStorage.removeItem('palmplay_user');
                    }
                    if (savedUser.provider === 'local' && savedUser.email) {
                        const accounts = JSON.parse(localStorage.getItem('palmplay_accounts') || '[]');
                        const filtered = accounts.filter(a => a.email !== savedUser.email);
                        localStorage.setItem('palmplay_accounts', JSON.stringify(filtered));
                    }
                    window.location.reload();
                });
                break;
            case 'profile':
                showToast('Profile settings coming soon!', 'fa-user');
                break;
            case 'tour':
                startInteractiveTour();
                break;
            case 'switch':
                showSwitchUserModal();
                break;
            case 'support':
                showToast('Contacting support...', 'fa-headset');
                break;
        }
    };

    function showSwitchUserModal() {
        const accounts = JSON.parse(localStorage.getItem('palmplay_accounts') || '[]');
        const container = document.getElementById('modal-container');
        const titleEl = document.getElementById('modal-title');
        const messageEl = document.getElementById('modal-message');
        const confirmBtn = document.getElementById('modal-confirm');
        const cancelBtn = document.getElementById('modal-cancel');

        titleEl.textContent = "Switch Account";
        confirmBtn.style.display = 'none'; // We'll use our own list
        cancelBtn.textContent = "Cancel";

        const closeModal = () => {
            container.style.display = 'none';
            confirmBtn.style.display = 'block'; // Reset for other modals
        };

        cancelBtn.onclick = closeModal;

        let listHtml = `<div style="display:flex; flex-direction:column; gap:12px; margin-top:20px; text-align:left;">`;
        accounts.forEach(acc => {
            listHtml += `
                <div class="dropdown-item" onclick="switchAccount('${acc.email}')" style="background:rgba(255,255,255,0.05); padding:16px; border:1px solid rgba(255,255,255,0.1);">
                    <img src="https://ui-avatars.com/api/?name=${acc.name}&background=FF0000&color=fff" style="width:32px; border-radius:50%; margin-right:12px;">
                    <div>
                        <div style="font-weight:700; color:white;">${acc.name}</div>
                        <div style="font-size:12px; opacity:0.6;">${acc.email}</div>
                    </div>
                </div>
            `;
        });
        listHtml += `
            <div class="dropdown-item" onclick="window.PalmPlayRoutes.go('login')" style="border: 1px dashed rgba(255,255,255,0.2); justify-content:center; padding:16px;">
                <i class="fas fa-user-plus"></i> Add New Account
            </div>
        </div>`;

        messageEl.innerHTML = listHtml;
        container.style.display = 'flex';
    }

    window.switchAccount = (email) => {
        const accounts = JSON.parse(localStorage.getItem('palmplay_accounts') || '[]');
        const user = accounts.find(a => a.email === email);
        if (user) {
            localStorage.setItem('palmplay_user', JSON.stringify(user));
            window.location.reload();
        }
    };

    window.renamePlaylist = async (index) => {
        const pl = playlists[index];
        showModal('Rename Folder', 'Choose a new name for your collection:', async (newName) => {
            const trimmed = newName.trim();
            if (trimmed && trimmed !== pl.name) {
                try {
                    if (!pl.isTemporary) {
                        await db.playlists.update(pl.id, {
                            name: trimmed,
                            updatedAt: new Date().toISOString()
                        });
                    }
                    pl.name = trimmed;
                    showToast("Folder renamed", 'fa-check');
                    renderSidebar();
                    renderHome();
                    
                    if (!pl.isTemporary && pl.cloudId) {
                        window.PalmPlaySync?.pushPlaylist?.(pl).catch((e) => console.warn('Cloud rename', e));
                    }
                } catch (err) {
                    console.error("Rename failed:", err);
                    showToast("Failed to rename", 'fa-exclamation-triangle');
                }
            }
        }, true, pl.name);
    };

    window.deletePlaylist = (index) => {
        const pl = playlists[index];
        showModal('Delete Folder', `Are you sure you want to delete "${pl.name}"? This will remove all songs inside it.`, async () => {
            try {
                if (!pl.isTemporary) {
                    const row = await db.playlists.get(pl.id);
                    if (row?.cloudId) {
                        try {
                            await window.PalmPlaySync?.deleteCloudPlaylist?.({ cloudId: row.cloudId });
                        } catch (cloudErr) {
                            console.warn('Failed to delete cloud playlist:', cloudErr);
                        }
                    }
                    await db.tracks.where('playlistId').equals(pl.id).delete();
                    await db.playlists.delete(pl.id);
                }

                if (state.currentPlaylistIndex === index) {
                    audio.pause();
                    state.isPlaying = false;
                    state.currentPlaylistIndex = -1;
                    state.currentTrackIndex = -1;
                } else if (state.currentPlaylistIndex > index) {
                    state.currentPlaylistIndex--;
                }
                
                state.recentPlayback = state.recentPlayback
                    .filter(r => r.plIndex !== index)
                    .map(r => {
                        if (r.plIndex > index) r.plIndex--;
                        return r;
                    });
                saveState();

                playlists.splice(index, 1);
                showToast(`Deleted "${pl.name}"`, 'fa-trash');
                renderSidebar();
                renderHome(); // Back to main view
            } catch (err) {
                console.error("Delete failed:", err);
                showToast("Failed to delete: " + (err.message || err), 'fa-exclamation-triangle');
            }
        });
    };

    // Close dropdowns on outside click
    document.addEventListener('click', () => {
        const dropdown = document.getElementById('profile-dropdown');
        if (dropdown) dropdown.classList.remove('active');
    });

    // Initialization
    function skeletonCardGrid(count = 6) {
        return `<div class="skeleton-grid">${Array(count).fill(0).map(() => `
            <div class="skeleton-card">
                <div class="skeleton-shimmer skeleton-card-art"></div>
                <div class="skeleton-shimmer skeleton-card-line"></div>
                <div class="skeleton-shimmer skeleton-card-line short"></div>
            </div>`).join('')}</div>`;
    }

    window.skeletonCardGrid = skeletonCardGrid;

    const navHistory = [];

    window.PalmPlayNav = {
        push(view) {
            if (navHistory[navHistory.length - 1] !== view) navHistory.push(view);
        },
        back() {
            if (navHistory.length > 1) {
                navHistory.pop();
                const prev = navHistory[navHistory.length - 1];
                this.go(prev, true);
                return;
            }
            if (state.currentView === 'artist' || state.currentView === 'album') {
                this.go('explore', true);
                return;
            }
            if (state.currentView === 'language') {
                this.go('explore', true);
                return;
            }
            if (state.currentView === 'library') {
                this.go('home', true);
                return;
            }
            this.go(ppRoutes().isExplorePage() ? 'explore' : 'home', true);
        },
        go(view, fromHistory = false) {
            const onExplore = ppRoutes().isExplorePage();

            // Home ↔ Explore switch IN PLACE (same document → the <audio> element is never
            // touched, so the song keeps playing). A fresh history entry for a normal
            // navigation; replace the current one when stepping "back" inside the app.
            if ((view === 'explore' && !onExplore) || (view === 'home' && onExplore)) {
                if (spaGo(view, { history: fromHistory ? 'replace' : 'push' })) return;
            }

            if (!fromHistory) this.push(view);

            if (view === 'explore' && onExplore) {
                state.currentView = 'explore';
                setHeaderSearchVisible(true);
                if (viewHeader) viewHeader.style.display = 'none';
                if (exploreHero) exploreHero.style.display = 'none';
                if (categoryChips) categoryChips.style.display = 'none';
                greetingEl && (greetingEl.style.display = 'none');
                renderExplore();
                window.PalmPlayUX?.activateBottomNav?.('explore');
                return;
            }
            if (view === 'library') {
                state.currentView = 'library';
                setHeaderSearchVisible(true);
                if (viewHeader) viewHeader.style.display = 'block';
                if (exploreHero) exploreHero.style.display = 'none';
                if (categoryChips) categoryChips.style.display = 'none';
                greetingEl && (greetingEl.style.display = 'none');
                
                cardGrid.innerHTML = `
                    <div class="browse-section-title" style="margin-bottom:20px; font-size:24px;">Your Library</div>
                    <div class="mobile-library-list" style="display:flex; flex-direction:column; gap:12px;"></div>
                `;
                const list = cardGrid.querySelector('.mobile-library-list');
                
                // Render Liked Songs
                const likedItem = document.createElement('a');
                likedItem.href = '#';
                likedItem.className = 'playlist-item liked-songs-item';
                likedItem.style.background = 'rgba(255,255,255,0.05)';
                likedItem.innerHTML = `<i class="fas fa-heart" style="margin-right:12px; font-size:20px; color:var(--primary);"></i> <div style="flex:1">Liked Songs</div> <span class="liked-count" style="opacity:0.7">${likedSongs.length}</span>`;
                likedItem.onclick = (e) => { e.preventDefault(); showLikedSongs(); };
                list.appendChild(likedItem);

                // Render User Playlists
                playlists.forEach((pl, index) => {
                    if (!isUserPlaylist(pl)) return;
                    const item = document.createElement('a');
                    item.href = '#';
                    item.className = 'playlist-item';
                    item.style.background = 'rgba(255,255,255,0.03)';
                    item.innerHTML = `<i class="fas fa-music" style="margin-right:12px; font-size:18px; opacity:0.7"></i> <div style="flex:1">${escapeHtml(pl.name)}</div> <span class="liked-count" style="opacity:0.7">${pl.tracks.length}</span>`;
                    item.onclick = (e) => { e.preventDefault(); showPlaylist(index); };
                    list.appendChild(item);
                });
                
                window.PalmPlayUX?.activateBottomNav?.('library');
                return;
            }
            state.currentView = 'home';
            if (!onExplore) setHeaderSearchVisible(false);
            if (viewHeader) viewHeader.style.display = 'block';
            renderHome();
            window.PalmPlayUX?.activateBottomNav?.('home');
        }
    };

    // ─── Persistent-layout navigation ──────────────────────────────────────────
    // Home and Explore render in this document. Account and premium pages retain
    // their existing standalone HTML/CSS inside a same-origin frame, while this
    // document (and its single audio engine) stays mounted underneath.
    const SPA_TITLES = {
        home: 'PalmPlay - Personalized Player',
        explore: 'PalmPlay - Explore',
        login: 'PalmPlay - Login',
        signup: 'PalmPlay - Sign Up',
        premium: 'PalmPlay Premium - Upgrade Your Sound'
    };
    const ROUTE_FRAME_KEYS = new Set(['login', 'signup', 'premium']);
    const normPath = (p) => (p || '/').replace(/\/+$/, '') || '/';
    let routeFrameShell = null;
    let routeFrame = null;
    let activeEmbeddedRouteKey = null;

    function routeKeyForPath(pathname) {
        const path = normPath(pathname);
        const routes = ppRoutes();
        for (const [key, url] of Object.entries(routes.pages)) {
            if (normPath(new URL(url, window.location.origin).pathname) === path) return key;
        }
        if (path === '/' || path === '/index.html' || path.endsWith('/home.html')) return 'home';
        if (path.endsWith('/explore.html')) return 'explore';
        if (path.endsWith('/login.html')) return 'login';
        if (path.endsWith('/signup.html')) return 'signup';
        if (path.endsWith('/premium.html')) return 'premium';
        return 'home';
    }

    function syncRouteFrameBounds() {
        if (!routeFrameShell) return;
        const playerBar = document.getElementById('player-bar');
        const rect = playerBar?.getBoundingClientRect();
        const hidden = !playerBar || getComputedStyle(playerBar).display === 'none' || rect.bottom <= 0;
        const overlap = hidden ? 0 : Math.max(0, window.innerHeight - rect.top);
        routeFrameShell.style.setProperty('--pp-player-overlap', `${overlap}px`);
    }

    function ensureRouteFrame() {
        if (routeFrameShell) return;
        routeFrameShell = document.createElement('div');
        routeFrameShell.className = 'pp-route-frame-shell';
        routeFrameShell.hidden = true;
        routeFrame = document.createElement('iframe');
        routeFrame.className = 'pp-route-frame';
        routeFrame.title = 'PalmPlay account and plan page';
        routeFrame.setAttribute('loading', 'eager');
        routeFrame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        routeFrame.addEventListener('load', () => {
            try {
                if (routeFrame.contentWindow.location.href === 'about:blank') return;
                const loadedKey = routeKeyForPath(routeFrame.contentWindow.location.pathname);
                if (loadedKey && loadedKey !== activeEmbeddedRouteKey) {
                    // Auth scripts may redirect with window.location; mirror that
                    // route in the parent history instead of replacing the player.
                    spaGo(loadedKey, { history: 'push' });
                }
            } catch (e) {
                console.warn('PalmPlay route frame could not be inspected', e);
            }
        });
        routeFrameShell.appendChild(routeFrame);
        document.body.appendChild(routeFrameShell);
        window.addEventListener('resize', syncRouteFrameBounds, { passive: true });
    }

    function showRouteFrame(key) {
        ensureRouteFrame();
        activeEmbeddedRouteKey = key;
        routeFrameShell.hidden = false;
        document.body.classList.add('route-frame-active');
        const target = ppRoutes().page(key);
        let currentPath = '';
        try { currentPath = routeFrame.contentWindow.location.pathname; } catch (e) {}
        if (normPath(currentPath) !== normPath(new URL(target, window.location.origin).pathname)) {
            // The parent SPA owns route history. Replacing the iframe document
            // avoids adding a second joint-session-history entry per transition.
            try {
                routeFrame.contentWindow.location.replace(target);
            } catch (e) {
                routeFrame.src = target;
            }
        }
        syncRouteFrameBounds();
    }

    function hideRouteFrame() {
        activeEmbeddedRouteKey = null;
        if (routeFrameShell) routeFrameShell.hidden = true;
        document.body.classList.remove('route-frame-active');
    }

    /** @param {keyof typeof SPA_TITLES} key @param {{history?: 'push'|'replace'|'none'}} opts */
    function spaGo(key, opts = {}) {
        if (!ppRoutes().pages[key]) return false;
        const mode = opts.history || 'push';
        const routes = ppRoutes();
        const targetPath = new URL(routes.page(key), window.location.origin).pathname;
        const sameUrl = normPath(window.location.pathname) === normPath(targetPath);
        const wasEmbedded = !!activeEmbeddedRouteKey;
        const alreadyThere = sameUrl && !wasEmbedded && state.currentView === key;

        if (mode !== 'none' && !sameUrl) {
            try {
                history[mode === 'replace' ? 'replaceState' : 'pushState']({ ppView: key }, '', routes.page(key));
            } catch (e) {
                return false;
            }
        }
        if (mode === 'push') window.PalmPlayNav.push(key);

        document.title = SPA_TITLES[key] || SPA_TITLES.home;
        document.querySelector('link[rel="canonical"]')?.setAttribute('href', `${window.location.origin}${routes.page(key)}`);
        document.querySelectorAll('.nav-item[data-pp-route]').forEach((a) => {
            a.classList.toggle('active', a.getAttribute('data-pp-route') === key);
        });

        if (ROUTE_FRAME_KEYS.has(key)) {
            document.body.classList.remove('view-explore');
            showRouteFrame(key);
            return true;
        }

        hideRouteFrame();
        document.body.classList.toggle('view-explore', key === 'explore');
        if (alreadyThere) {
            if (mode !== 'none') document.querySelector('.main-view')?.scrollTo?.({ top: 0 });
            return true;
        }
        window.PalmPlayNav.go(key, true);
        window.PalmPlayUX?.activateBottomNav?.(key);
        document.querySelector('.main-view')?.scrollTo?.({ top: 0 });
        return true;
    }

    window.PalmPlaySPA = { go: spaGo, current: () => routeKeyForPath(window.location.pathname) };

    // Browser Back / Forward updates the visible route without unloading audio.
    window.addEventListener('popstate', () => {
        spaGo(window.PalmPlaySPA.current(), { history: 'none' });
    });

    window.PalmPlayQueue = {
        getUpNext() {
            if (state.currentPlaylistIndex < 0) return [];
            const pl = playlists[state.currentPlaylistIndex];
            if (!pl?.tracks?.length) return [];
            const current = state.currentTrackIndex;
            ensureQueueForCurrentTrack(state.currentPlaylistIndex, current, { keepExisting: true });
            let sourceIndices = state.queueIndices?.length ? state.queueIndices : buildDefaultQueueIndices(state.currentPlaylistIndex, current);
            const pos = sourceIndices.indexOf(current);
            const results = [];
            for (let i = Math.max(0, pos); i < sourceIndices.length; i++) {
                const ti = sourceIndices[i];
                if (ti >= 0 && ti < pl.tracks.length) {
                    const t = pl.tracks[ti];
                    results.push({
                        plIndex: state.currentPlaylistIndex,
                        qPos: i,
                        tIndex: ti,
                        name: t.name,
                        artist: t.artist,
                        art: t.art || DEFAULT_ART_URL,
                        isCurrent: results.length === 0
                    });
                }
            }
            return results;
        },
        playAt(plIndex, tIndex) {
            if (plIndex !== state.currentPlaylistIndex) {
                playTrack(plIndex, tIndex);
                return;
            }
            const pos = state.queueIndices.indexOf(tIndex);
            if (pos > 0) {
                setQueueIndices(plIndex, tIndex, state.queueIndices.slice(pos), true);
                playTrack(plIndex, tIndex, { fromQueue: true });
                return;
            }
            playTrack(plIndex, tIndex, { fromQueue: true });
        },
        removeAt(queuePos) {
            if (state.currentPlaylistIndex < 0) return false;
            const currentPos = state.queueIndices.indexOf(state.currentTrackIndex);
            if (queuePos <= currentPos || queuePos < 0) return false; // don't remove currently playing item or history
            const next = state.queueIndices.filter((_, i) => i !== queuePos);
            setQueueIndices(state.currentPlaylistIndex, state.currentTrackIndex, next, true);
            return true;
        },
        clearUpcoming() {
            if (state.currentPlaylistIndex < 0) return;
            setQueueIndices(state.currentPlaylistIndex, state.currentTrackIndex, [state.currentTrackIndex], true);
        },
        reorder(fromPos, toPos) {
            if (state.currentPlaylistIndex < 0) return false;
            const len = state.queueIndices.length;
            const currentPos = state.queueIndices.indexOf(state.currentTrackIndex);
            if (fromPos <= currentPos || toPos <= currentPos || fromPos >= len || toPos >= len) return false;
            const copy = state.queueIndices.slice();
            const [moved] = copy.splice(fromPos, 1);
            copy.splice(toPos, 0, moved);
            setQueueIndices(state.currentPlaylistIndex, state.currentTrackIndex, copy, true);
            return true;
        }
    };

    function routeInitialView() {
        if (ppRoutes().isExplorePage()) {
            window.PalmPlayNav.go('explore', true);
        } else {
            renderHome();
        }
    }

    function setupMediaSession() {
        if (!('mediaSession' in navigator)) return;

        const safeHandler = (action, fn) => {
            try {
                navigator.mediaSession.setActionHandler(action, fn);
            } catch (err) {
                console.warn('MediaSession action not supported:', action, err);
            }
        };

        safeHandler('play', () => {
            if (audio.src && !state.isPlaying) togglePlay();
        });
        safeHandler('pause', () => {
            if (state.isPlaying) togglePlay();
        });
        safeHandler('previoustrack', () => playPrev());
        safeHandler('nexttrack', () => playNext());
        safeHandler('seekbackward', (details) => {
            if (!audio.src || !audio.duration) return;
            const offset = details?.seekOffset ?? 10;
            audio.currentTime = Math.max(0, audio.currentTime - offset);
        });
        safeHandler('seekforward', (details) => {
            if (!audio.src || !audio.duration) return;
            const offset = details?.seekOffset ?? 10;
            audio.currentTime = Math.min(audio.duration, audio.currentTime + offset);
        });
        safeHandler('seekto', (details) => {
            if (!audio.src || !audio.duration) return;
            audio.currentTime = details.seekTime || 0;
        });
    }

    function updateMediaSession(track) {
        if (!('mediaSession' in navigator)) return;

        if (!track || state.currentPlaylistIndex < 0) {
            try {
                navigator.mediaSession.metadata = null;
                navigator.mediaSession.playbackState = 'none';
            } catch (e) { /* ignore */ }
            return;
        }

        const art = track.art || DEFAULT_ART_URL;
        const artwork = [];
        if (art) {
            artwork.push({ src: art, sizes: '96x96', type: 'image/png' });
            artwork.push({ src: art, sizes: '256x256', type: 'image/png' });
            artwork.push({ src: art, sizes: '512x512', type: 'image/png' });
        }

        try {
            navigator.mediaSession.metadata = new MediaMetadata({
                title: track.name || 'PalmPlay',
                artist: track.artist || 'Unknown artist',
                album: (track.album && track.album !== 'Stream') ? track.album : 'PalmPlay',
                artwork: artwork.length ? artwork : undefined
            });
            navigator.mediaSession.playbackState = state.isPlaying ? 'playing' : 'paused';
        } catch (e) {
            console.warn('MediaSession metadata failed', e);
        }
    }

    async function init() {
        setupConnectivityBanner();
        setupMediaSession();
        setupEventListeners();
        setupKeyboardShortcuts();

        // Start the first-visit home feed NOW, in parallel with auth + cloud sync
        // (which can take seconds for signed-in users). renderHome() later joins
        // this same request instead of waiting for it to start.
        if (!ppRoutes().isExplorePage() && !readHomeFeedCache()) {
            fetchHomeFeed().catch((e) => console.warn('Home feed prefetch failed', e));
        }

        if (window.PalmPlayAuth) await window.PalmPlayAuth.init();
        const user = getSavedUser();
        const uid = getUserId(user);
        if (uid && window.PalmPlaySync?.enabled?.()) {
            try {
                await window.PalmPlaySync.pullAndMerge(uid, user.email);
            } catch (e) {
                console.warn('Cloud sync pull failed', e);
            }
        }
        await loadFromDatabase();
        setMasterVolume(state.isMuted ? 0 : state.volume);
        if (currentSource.gain) {
            currentSource.gain.gain.setValueAtTime(state.isMuted ? 0 : state.volume, audioCtx.currentTime);
        }
        updatePlayerUI();

        routeInitialView();
        const params = new URLSearchParams(window.location.search);
        if (params.get('q') && ppRoutes().isExplorePage()) {
            const q = decodeURIComponent(params.get('q'));
            window.PalmPlayNav?.go('explore', true);
            const input = document.querySelector('.premium-search-input');
            if (input) {
                input.value = q;
                setTimeout(() => filterCards(q), 300);
            }
            history.replaceState(null, '', window.location.pathname + (window.location.hash || ''));
        } else {
            await handlePlaybackDeepLink();
        }
    }

    async function loadFromDatabase() {
        console.log('Loading from database fresh...');
        playlists = []; // Clear existing state to prevent duplicates
        likedSongs = []; // Clear liked songs
        const savedUser = getSavedUser();
        const uid = getUserId(savedUser);
        if (!uid) {
            console.log('No user logged in, skipping database load.');
            routeInitialView();
            return;
        }

        try {
            const savedPlaylists = await db.playlists.where('userId').equals(uid).toArray();
            for (const pl of savedPlaylists) {
                const plTracks = await db.tracks.where('playlistId').equals(pl.id).toArray();

                const tracksWithUrls = [];
                for (const t of plTracks) {
                    let url = null;
                    let art = DEFAULT_ART_URL;

                    if (t.audioBlob) {
                        url = URL.createObjectURL(t.audioBlob);
                        art = t.artBlob ? URL.createObjectURL(t.artBlob) : DEFAULT_ART_URL;
                    } else if (t.url || t.streamUrl) {
                        // It's a saved string URL. If it's catalog, don't use it, let it fetch fresh.
                        if (t.source === 'catalog') {
                            url = null;
                        } else {
                            url = t.url || t.streamUrl;
                        }
                        art = t.art || t.artUrl || DEFAULT_ART_URL;
                    } else {
                        continue;
                    }

                    let duration = t.duration || 0;
                    if (!duration && t.audioBlob) {
                        duration = await getAudioDuration(t.audioBlob);
                    }

                    tracksWithUrls.push({
                        ...t,
                        id: t.externalId || t.id,
                        url,
                        duration,
                        art,
                        isCatalog: t.source === 'catalog'
                    });
                }

                playlists.push({
                    id: pl.id,
                    name: pl.name,
                    tracks: tracksWithUrls,
                    cloudId: pl.cloudId || null
                });
            }

            // Load liked songs from DB
            try {
                const savedLiked = await db.likedSongs.where('userId').equals(uid).toArray();
                likedSongs = savedLiked.map(ls => ({
                    ...ls,
                    art: ls.artBlob ? URL.createObjectURL(ls.artBlob) : (ls.artUrl || ls.art || DEFAULT_ART_URL)
                }));
                ensureLikedSongsPlaylist();


            } catch (likedErr) {
                console.log('Liked songs table not ready yet:', likedErr);
                likedSongs = [];
            }

            renderSidebar();
        } catch (error) {
            console.error('Failed to load songs:', error);
        }
    }

    // ─── Dynamic Theme from Album Art ──────────────────────────────────────────
    function applyDynamicTheme(artUrl) {
        if (!artUrl || artUrl.includes('unsplash')) return;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = 16; canvas.height = 16; // tiny for speed
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, 16, 16);
                const d = ctx.getImageData(0, 0, 16, 16).data;
                let r = 0, g = 0, b = 0, count = 0;
                for (let i = 0; i < d.length; i += 4) {
                    // Skip near-black and near-white pixels
                    const brightness = (d[i] + d[i+1] + d[i+2]) / 3;
                    if (brightness > 20 && brightness < 235) {
                        r += d[i]; g += d[i+1]; b += d[i+2]; count++;
                    }
                }
                if (count === 0) return;
                r = Math.round(r / count);
                g = Math.round(g / count);
                b = Math.round(b / count);

                // Boost saturation: push dominant channel
                const max = Math.max(r, g, b);
                const boost = 1.4;
                r = Math.min(255, max === r ? Math.round(r * boost) : Math.round(r * 0.7));
                g = Math.min(255, max === g ? Math.round(g * boost) : Math.round(g * 0.7));
                b = Math.min(255, max === b ? Math.round(b * boost) : Math.round(b * 0.7));

                // Apply to CSS variables with smooth transition
                const root = document.documentElement;
                root.style.setProperty('--primary', `rgb(${r},${g},${b})`);
                root.style.setProperty('--primary-hover', `rgba(${r},${g},${b},0.8)`);

                // Also update the ambient background orb
                const orb1 = document.getElementById('orb-1');
                if (orb1) orb1.style.background = `radial-gradient(circle, rgba(${r},${g},${b},0.15) 0%, transparent 70%)`;
            } catch(e) { /* CORS or canvas issue, skip */ }
        };
        img.src = artUrl;
    }
    // ─────────────────────────────────────────────────────────────────────────────

    // ─── Keyboard Shortcuts ───────────────────────────────────────────────────────
    function setupKeyboardShortcuts() {
        document.addEventListener('keydown', (e) => {
            // Don't fire when typing in input fields
            if (e.target.matches('input, textarea')) return;

            switch (e.key) {
                case ' ': // Space = Play/Pause
                    e.preventDefault();
                    if (audio.src) {
                        togglePlay();
                        showToast(state.isPlaying ? 'Paused' : 'Playing', state.isPlaying ? 'fa-pause' : 'fa-play');
                    }
                    break;
                case 'ArrowRight': // → = Next track
                    e.preventDefault();
                    playNext();
                    showToast('Next Track', 'fa-step-forward');
                    break;
                case 'ArrowLeft': // ← = Previous track
                    e.preventDefault();
                    playPrev();
                    showToast('Previous Track', 'fa-step-backward');
                    break;
                case 'ArrowUp': // ↑ = Volume up
                    e.preventDefault();
                    state.volume = Math.min(1, state.volume + 0.1);
                    audio.volume = state.isMuted ? 0 : state.volume;
                    setMasterVolume(state.isMuted ? 0 : state.volume);
                    document.querySelector('.volume-fill').style.width = `${state.volume * 100}%`;
                    showToast(`Volume: ${Math.round(state.volume * 100)}%`, 'fa-volume-up');
                    break;
                case 'ArrowDown': // ↓ = Volume down
                    e.preventDefault();
                    state.volume = Math.max(0, state.volume - 0.1);
                    audio.volume = state.isMuted ? 0 : state.volume;
                    setMasterVolume(state.isMuted ? 0 : state.volume);
                    document.querySelector('.volume-fill').style.width = `${state.volume * 100}%`;
                    showToast(`Volume: ${Math.round(state.volume * 100)}%`, 'fa-volume-down');
                    break;
                case 'm': case 'M': // M = Mute toggle
                    e.preventDefault();
                    state.isMuted = !state.isMuted;
                    audio.muted = state.isMuted;
                    audio.volume = state.isMuted ? 0 : state.volume;
                    setMasterVolume(state.isMuted ? 0 : state.volume);
                    const muteIcon = document.getElementById('mute-btn');
                    if (muteIcon) {
                        muteIcon.className = state.isMuted ? 'fas fa-volume-mute' : 'fas fa-volume-up';
                        muteIcon.style.color = state.isMuted ? 'var(--primary)' : '';
                    }
                    showToast(state.isMuted ? 'Muted' : 'Unmuted', state.isMuted ? 'fa-volume-mute' : 'fa-volume-up');
                    break;
                case 'l': case 'L': // L = Like current track
                    e.preventDefault();
                    if (state.currentPlaylistIndex !== -1) {
                        const t = playlists[state.currentPlaylistIndex].tracks[state.currentTrackIndex];
                        if (t) { toggleLike(t, state.currentPlaylistIndex, state.currentTrackIndex); }
                    }
                    break;
                case 's': case 'S': // S = Shuffle
                    e.preventDefault();
                    toggleShuffle();
                    showToast(state.isShuffle ? 'Shuffle On' : 'Shuffle Off', 'fa-random');
                    break;
                case 'q': case 'Q':
                    e.preventDefault();
                    if (typeof window.toggleQueue === 'function') window.toggleQueue();
                    break;
            }
        });

        // Scroll wheel on player bar = volume
        document.querySelector('.player-bar')?.addEventListener('wheel', (e) => {
            e.preventDefault();
            state.volume = Math.max(0, Math.min(1, state.volume - e.deltaY * 0.001));
            audio.volume = state.volume;
            document.querySelector('.volume-fill').style.width = `${state.volume * 100}%`;
        }, { passive: false });
    }
    // ─────────────────────────────────────────────────────────────────────────────

    function setupEventListeners() {
        // Toggle Add Music Menu
        addMusicBtn.onclick = (e) => {
            e.stopPropagation();
            addOptions.style.display = addOptions.style.display === 'none' ? 'block' : 'none';
        };

        window.onclick = () => {
            addOptions.style.display = 'none';
        };

        // File/Folder Picking
        addFilesBtn.onclick = () => fileInput.click();
        addFolderBtn.onclick = () => folderInput.click();

        const newPlaylistBtn = document.querySelector('#new-playlist-btn');
        const importAppsBtn = document.querySelector('#import-apps-btn');
        if (newPlaylistBtn) {
            newPlaylistBtn.onclick = (e) => {
                e.stopPropagation();
                addOptions.style.display = 'none';
                showModal('New playlist', 'Name your playlist:', async (name) => {
                    await createUserPlaylist(name);
                }, true, '');
            };
        }
        if (importAppsBtn) {
            importAppsBtn.onclick = (e) => {
                e.stopPropagation();
                addOptions.style.display = 'none';
                showImportFromAppsModal();
            };
        }

        fileInput.onchange = (e) => handleFiles(e.target.files, false);
        folderInput.onchange = (e) => handleFiles(e.target.files, true);

        cardGrid.addEventListener('click', (e) => {
            const albumBtn = e.target.closest('[data-album-id]');
            if (albumBtn) {
                e.preventDefault();
                e.stopPropagation();
                openAlbumPage(
                    albumBtn.getAttribute('data-album-id'),
                    albumBtn.getAttribute('data-album-name'),
                    albumBtn.getAttribute('data-album-art')
                );
                return;
            }
            const artistBtn = e.target.closest('[data-artist-id], [data-artist-name].meta-link, .meta-link--name');
            if (artistBtn) {
                e.preventDefault();
                e.stopPropagation();
                openArtistPage(
                    artistBtn.getAttribute('data-artist-id') || null,
                    artistBtn.getAttribute('data-artist-name')
                );
            }
        });

        // Navigation Links
        const navLinks = document.querySelectorAll('.nav-item');
        navLinks.forEach(link => {
            link.addEventListener('click', (e) => {
                const href = link.getAttribute('href') || '';
                const routeKey = link.getAttribute('data-pp-route') || '';
                const key = routeKey || (href.includes('explore') ? 'explore' : (href.includes('home') ? 'home' : ''));
                if (key !== 'home' && key !== 'explore') return;     // e.g. Search: handled elsewhere
                // Switch in place so the song keeps playing; if that's impossible, the browser
                // follows the link normally.
                if (spaGo(key)) e.preventDefault();
            });
        });

        // Search Filtering
        const searchInput = searchContainer.querySelector('input');
        searchInput.addEventListener('input', (e) => {
            filterCards(e.target.value);
        });
        searchInput.addEventListener('focus', () => {
            if (ppRoutes().isHomePage() && state.currentView !== 'explore') {
                if (!spaGo('explore')) window.location.href = ppRoutes().page('explore');
            }
        });

        // Back Navigation
        const backBtn = document.querySelector('.header-back') || document.querySelector('.top-header .fa-chevron-left')?.closest('button');
        if (backBtn) backBtn.onclick = () => window.PalmPlayNav.back();

        // Shuffle Control
        const playerShuffle = document.querySelector('.player-bar .fa-random');
        if (playerShuffle) playerShuffle.addEventListener('click', toggleShuffle);

        // Play/Pause
        playBtn.addEventListener('click', togglePlay);

        // Skip/Prev
        nextBtn.addEventListener('click', playNext);
        prevBtn.addEventListener('click', playPrev);

        // Bars
        progressBar.addEventListener('click', seek);
        let isScrubbing = false;
        const scrubToClientX = (clientX) => {
            if (!audio.src || !audio.duration) return;
            const rect = progressBar.getBoundingClientRect();
            const pos = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
            audio.currentTime = pos * audio.duration;
        };
        const startScrub = (clientX) => {
            if (!audio.src || !audio.duration) return;
            isScrubbing = true;
            scrubToClientX(clientX);
        };
        const moveScrub = (clientX) => {
            if (!isScrubbing) return;
            scrubToClientX(clientX);
        };
        const endScrub = () => {
            isScrubbing = false;
        };

        // Pointer events (modern browsers)
        progressBar.addEventListener('pointerdown', (e) => {
            startScrub(e.clientX);
            progressBar.setPointerCapture?.(e.pointerId);
            e.preventDefault();
        });
        progressBar.addEventListener('pointermove', (e) => moveScrub(e.clientX));
        progressBar.addEventListener('pointerup', () => endScrub());
        progressBar.addEventListener('pointercancel', () => endScrub());
        progressBar.addEventListener('lostpointercapture', () => endScrub());

        // Mouse fallback (ensures drag works even if pointer events are flaky)
        progressBar.addEventListener('mousedown', (e) => {
            startScrub(e.clientX);
            e.preventDefault();
        });
        window.addEventListener('mousemove', (e) => moveScrub(e.clientX));
        window.addEventListener('mouseup', () => endScrub());

        // Touch fallback for mobile drag
        progressBar.addEventListener('touchstart', (e) => {
            const t = e.touches?.[0];
            if (!t) return;
            startScrub(t.clientX);
            e.preventDefault();
        }, { passive: false });
        window.addEventListener('touchmove', (e) => {
            if (!isScrubbing) return;
            const t = e.touches?.[0];
            if (!t) return;
            moveScrub(t.clientX);
            e.preventDefault();
        }, { passive: false });
        window.addEventListener('touchend', () => endScrub());
        window.addEventListener('touchcancel', () => endScrub());

        // Optional desktop wheel scrubbing: scroll over timeline to seek.
        progressBar.addEventListener('wheel', (e) => {
            if (!audio.src || !audio.duration) return;
            e.preventDefault();
            const delta = e.deltaY > 0 ? 5 : -5;
            audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + delta));
        }, { passive: false });
        volumeBar.addEventListener('click', setVolume);

        // Heart / Like Control
        const heartBtn = document.querySelector('.player-like-btn') || document.querySelector('.track-info .control-btn');
        if (heartBtn) {
            heartBtn.addEventListener('click', async () => {
                if (state.currentPlaylistIndex === -1) return;
                const track = playlists[state.currentPlaylistIndex].tracks[state.currentTrackIndex];
                await toggleLike(track, state.currentPlaylistIndex, state.currentTrackIndex);
                const icon = heartBtn.querySelector('i');
                const liked = isTrackLiked(track);
                icon.className = liked ? 'fas fa-heart' : 'far fa-heart';
                icon.style.color = liked ? 'var(--primary)' : '';
            });
        }

        // Repeat Control
        const repeatBtn = document.querySelector('.fa-redo-alt');
        if (repeatBtn) {
            repeatBtn.addEventListener('click', () => {
                state.repeatMode = (state.repeatMode + 1) % 3;
                const colors = ['', 'var(--primary)', 'var(--primary)'];
                repeatBtn.style.color = colors[state.repeatMode];

                // Change icon appearance if needed, but redo-alt is fine
                // Logic is handled in audio.onended
                const labels = ['Repeat Off', 'Repeat All', 'Repeat One'];
                showToast(labels[state.repeatMode], 'fa-redo-alt');
            });
        }

        // Speed Control
        const speedBtn = document.getElementById('speed-btn');
        if (speedBtn) {
            const speeds = [1.0, 1.2, 1.5, 2.0, 0.5];
            let speedIdx = 0;
            speedBtn.addEventListener('click', () => {
                speedIdx = (speedIdx + 1) % speeds.length;
                state.playbackSpeed = speeds[speedIdx];
                audio.playbackRate = state.playbackSpeed;
                speedBtn.textContent = state.playbackSpeed + 'x';
                showToast(`Speed: ${state.playbackSpeed}x`, 'fa-tachometer-alt');
            });
        }

        // Mute Control
        const muteBtn = document.getElementById('mute-btn');
        if (muteBtn) {
            muteBtn.addEventListener('click', () => {
                state.isMuted = !state.isMuted;
                audio.muted = state.isMuted;
                audio.volume = state.isMuted ? 0 : state.volume;
                setMasterVolume(state.isMuted ? 0 : state.volume);
                muteBtn.className = state.isMuted ? 'fas fa-volume-mute' : 'fas fa-volume-up';
                muteBtn.style.color = state.isMuted ? 'var(--primary)' : '';
                showToast(state.isMuted ? 'Muted' : 'Unmuted', state.isMuted ? 'fa-volume-mute' : 'fa-volume-up');
            });
        }

        // Volume Slider (revised)
        const volumeSlider = document.getElementById('volume-slider');
        if (volumeSlider) {
            volumeSlider.addEventListener('click', (e) => {
                const rect = volumeSlider.getBoundingClientRect();
                const pos = (e.clientX - rect.left) / rect.width;
                state.volume = Math.max(0, Math.min(1, pos));
                volumeFill.style.width = `${state.volume * 100}%`;

                if (state.isMuted && state.volume > 0) {
                    state.isMuted = false;
                    audio.muted = false;
                    if (muteBtn) {
                        muteBtn.className = 'fas fa-volume-up';
                        muteBtn.style.color = '';
                    }
                }
                
                audio.volume = state.isMuted ? 0 : state.volume;
                setMasterVolume(state.isMuted ? 0 : state.volume);
            });
        }

        // Fullscreen Mode
        const expandBtn = document.querySelector('.fa-expand-alt');
        if (expandBtn) {
            expandBtn.addEventListener('click', () => {
                if (!document.fullscreenElement) {
                    document.documentElement.requestFullscreen().catch(err => {
                        showToast('Fullscreen not supported');
                    });
                } else {
                    document.exitFullscreen();
                }
            });
        }

        document.getElementById('share-track-btn')?.addEventListener('click', () => shareCurrentTrack());

        // Audio Events
        audio.ontimeupdate = () => {
            if (audio.duration) {
                if (audio.currentTime > playbackWatchdogPosition + 0.05) {
                    playbackWatchdogPosition = audio.currentTime;
                    playbackWatchdogProgressAt = Date.now();
                    stallRecoveryAttempts = 0;
                }
                state.progress = (audio.currentTime / audio.duration) * 100;
                progressFill.style.width = `${state.progress}%`;
                timeCurrent.textContent = formatTime(audio.currentTime);
                window.dispatchEvent(new CustomEvent('palmplay:timeupdate', {
                    detail: {
                        current: audio.currentTime,
                        duration: audio.duration,
                        progress: state.progress
                    }
                }));
            }
        };

        audio.onplay = () => {
            state.isPlaying = true;
            startPlaybackWatchdog();
            updatePlayerUI();
        };

        audio.onplaying = () => {
            state.isPlaying = true;
            state.isBuffering = false;
            activePlaybackLoaded = true;
            playbackWatchdogProgressAt = Date.now();
            playbackWatchdogPosition = audio.currentTime;
            updatePlayerUI();
        };

        audio.onwaiting = audio.onstalled = () => {
            if (!audio.src || audio.error) return;
            state.isBuffering = true;
            updatePlayerUI();
        };

        audio.oncanplay = () => {
            if (!audio.paused && !audio.error) {
                state.isBuffering = false;
                updatePlayerUI();
            }
        };

        audio.onpause = () => {
            state.isPlaying = false;
            stopPlaybackWatchdog();
            updatePlayerUI();
        };

        audio.onloadedmetadata = () => {
            if (audio.duration && isFinite(audio.duration)) {
                timeTotal.textContent = formatTime(audio.duration);
            }
        };

        audio.onerror = () => {
            if (!audio.src || !audio.error) return;
            state.isBuffering = false;
            state.isPlaying = false;
            stopPlaybackWatchdog();
            updatePlayerUI();

            if (activePlaybackLoaded && state.currentPlaylistIndex !== -1) {
                const track = playlists[state.currentPlaylistIndex]?.tracks?.[state.currentTrackIndex];
                if (track) {
                    onPlaybackFailed(track, state.currentPlaylistIndex, state.currentTrackIndex, activePlayAutoNext, playRequestToken);
                }
            }
        };

        audio.onended = () => {
            if (!audio.ended) return; // Ignore a queued ended event from a replaced source.
            window.PalmPlayEvents?.trackEnded?.(audio.currentTime);
            stopPlaybackWatchdog();
            if (state.repeatMode === 2) { // Repeat One
                audio.currentTime = 0;
                Promise.resolve(audio.play()).catch((e) => console.warn('Repeat playback failed', e));
            } else if (state.repeatMode === 1) { // Repeat All
                playNext(true);
            } else { // Repeat Off
                const pl = playlists[state.currentPlaylistIndex];
                const isLast = !pl || state.currentTrackIndex >= (pl.tracks.length - 1);
                if (isLast) {
                    state.isPlaying = false;
                    updatePlayerUI();
                } else {
                    playNext(false);
                }
            }
        };
    }

    async function handleFiles(files, isFolder) {
        console.log('Files selected:', files.length);
        const audioFiles = Array.from(files).filter(f => {
            const isAudioType = f.type.startsWith('audio/');
            const isAudioExt = /\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(f.name);
            return isAudioType || isAudioExt;
        });

        if (audioFiles.length === 0) {
            alert('No valid audio files found.');
            return;
        }

        let folderName = "My Collection";
        if (isFolder && audioFiles[0].webkitRelativePath) {
            folderName = audioFiles[0].webkitRelativePath.split('/')[0];
        }

        const newTracks = [];
        const savedUser = getSavedUser();

        const uid = getUserId(savedUser);
        if (!uid) {
            showToast('Please log in or sign up to save your music collection!', 'fa-user-lock');
            ppRoutes().go('login');
            return;
        }

        showToast(`Adding folder "${folderName}"...`, 'fa-folder-plus');

        // Save to DB first to get a playlist ID
        let plId;
        const existingPls = await db.playlists.where('userId').equals(uid).toArray();
        const existing = existingPls.find(p => p.name === folderName);
        if (existing) {
            plId = existing.id;
        } else {
            plId = await db.playlists.add({
                name: folderName,
                userId: uid
            });
        }

        // Use a loading overlay if possible, or just log
        console.log('Extracting metadata and saving to DB...');

        for (const file of audioFiles) {
            const metadata = await getMetadata(file);

            // Convert metadata art to Blob if it's base64 (from jsmediatags)
            let artBlob = null;
            if (metadata.art && metadata.art.startsWith('data:')) {
                const res = await fetch(metadata.art);
                artBlob = await res.blob();
            }

            const trackData = {
                userId: uid,
                playlistId: plId,
                name: metadata.title || parseFileName(file.name).title || "Title Not Found",
                artist: metadata.artist || "Artist Not Found",
                album: metadata.album || folderName,
                year: metadata.year || null,
                genre: metadata.genre || null,
                duration: await getAudioDuration(file),
                dateAdded: new Date().toISOString(),
                audioBlob: file, // Files are Blobs
                artBlob: artBlob
            };

            const trackId = await db.tracks.add(trackData);

            const track = {
                id: trackId,
                ...trackData,
                url: URL.createObjectURL(file),
                art: metadata.art || DEFAULT_ART_URL
            };
            newTracks.push(track);
        }

        const memPl = playlists.find(p => p.id === plId);
        if (memPl) {
            memPl.tracks.push(...newTracks);
        } else {
            playlists.push({
                id: plId,
                name: folderName,
                tracks: newTracks
            });
        }
        renderSidebar();
        renderHome();

        showToast(`Playlist "${folderName}" added successfully!`, 'fa-check-circle');
    }

    function getMetadata(file) {
        return new Promise((resolve) => {
            new jsmediatags.Reader(file)
                .read({
                    onSuccess: (tag) => {
                        const tags = tag.tags;
                        let artUrl = null;

                        if (tags.picture) {
                            const { data, format } = tags.picture;
                            let base64String = "";
                            for (let i = 0; i < data.length; i++) {
                                base64String += String.fromCharCode(data[i]);
                            }
                            artUrl = `data:${format};base64,${window.btoa(base64String)}`;
                        }

                        resolve({
                            title: tags.title,
                            artist: tags.artist,
                            album: tags.album || null,
                            year: tags.year || null,
                            genre: tags.genre || null,
                            art: artUrl
                        });
                    },
                    onError: (error) => {
                        console.log('Error reading tags:', error);
                        resolve({ title: null, artist: null, album: null, year: null, genre: null, art: null });
                    }
                });
        });
    }

    // Get actual audio duration from a file
    function getAudioDuration(file) {
        return new Promise((resolve) => {
            const tempAudio = new Audio();
            const url = URL.createObjectURL(file);
            tempAudio.src = url;
            tempAudio.addEventListener('loadedmetadata', () => {
                const dur = tempAudio.duration;
                URL.revokeObjectURL(url);
                resolve(isFinite(dur) ? dur : 0);
            });
            tempAudio.addEventListener('error', () => {
                URL.revokeObjectURL(url);
                resolve(0);
            });
        });
    }

    function parseFileName(name) {
        const cleanName = name.replace(/\.[^/.]+$/, "");
        if (cleanName.includes('-')) {
            const parts = cleanName.split('-');
            return { artist: parts[0].trim(), title: parts[1].trim() };
        }
        return { artist: "Unknown Artist", title: cleanName };
    }

    function renderSidebar() {
        localTracksList.innerHTML = '';

        // Always show Liked Songs first
        const likedItem = document.createElement('a');
        likedItem.href = '#';
        likedItem.className = 'playlist-item liked-songs-item';
        likedItem.innerHTML = `<i class="fas fa-heart" style="margin-right:8px; color:var(--primary);"></i> Liked Songs <span class="liked-count">${likedSongs.length}</span>`;
        likedItem.onclick = (e) => {
            e.preventDefault();
            showLikedSongs();
        };
        localTracksList.appendChild(likedItem);

        // Then render user playlists
        playlists.forEach((pl, index) => {
            if (!isUserPlaylist(pl)) return;
            const item = document.createElement('a');
            item.href = '#';
            item.className = 'playlist-item';
            item.innerHTML = `<i class="fas fa-music" style="margin-right:8px; opacity:0.7"></i> ${escapeHtml(pl.name)} <span class="liked-count">${pl.tracks.length}</span>`;
            item.onclick = (e) => {
                e.preventDefault();
                showPlaylist(index);
            };
            localTracksList.appendChild(item);
        });
    }

    const HOME_FEED_CACHE_KEY = 'palmplay_home_feed_v8';
    const HOME_FEED_TTL_MS = 5 * 60 * 1000;
    const CURATED_RESOLVED_CACHE_KEY = 'palmplay_curated_resolved_v2';
    const CURATED_RESOLVED_TTL_MS = 60 * 60 * 1000;
    const catalogRequestInflight = new Map();
    const PLAY_HISTORY_KEY = 'palmplay_play_history';
    const PLAY_HISTORY_MAX = 50;
    const RECENT_SEARCHES_KEY = 'palmplay_recent_searches';
    const RECENT_SEARCHES_MAX = 15;
    const PERSONAL_FEEDBACK_KEY = 'palmplay_personal_feedback_v1';
    const QUEUE_STATE_KEY = 'palmplay_queue_state_v1';
    const playbackRequestGate = window.PalmPlayCore.createRequestGate();
    let playRequestToken = 0;
    let autoSkipAttempts = 0;
    let activePlayAutoNext = false;
    let activePlaybackLoaded = false;
    let playbackWatchdogTimer = null;
    let playbackWatchdogPosition = 0;
    let playbackWatchdogProgressAt = 0;
    let stallRecoveryAttempts = 0;
    let stallRecoveryInFlight = false;
    const handledPlaybackFailures = new Set();

    function stopPlaybackWatchdog() {
        if (playbackWatchdogTimer) clearInterval(playbackWatchdogTimer);
        playbackWatchdogTimer = null;
    }

    function startPlaybackWatchdog() {
        stopPlaybackWatchdog();
        playbackWatchdogPosition = audio.currentTime || 0;
        playbackWatchdogProgressAt = Date.now();
        stallRecoveryAttempts = 0;
        playbackWatchdogTimer = setInterval(() => {
            if (audio.paused || !audio.src) {
                stopPlaybackWatchdog();
                return;
            }
            if (audio.currentTime > playbackWatchdogPosition + 0.1) {
                playbackWatchdogPosition = audio.currentTime;
                playbackWatchdogProgressAt = Date.now();
                stallRecoveryAttempts = 0;
                return;
            }
            if (Date.now() - playbackWatchdogProgressAt < 10000 || stallRecoveryInFlight) return;
            recoverStalledPlayback();
        }, 3000);
    }

    function recoverStalledPlayback() {
        if (stallRecoveryInFlight) return;
        const plIndex = state.currentPlaylistIndex;
        const tIndex = state.currentTrackIndex;
        const track = playlists[plIndex]?.tracks?.[tIndex];
        const token = playRequestToken;
        if (!track) {
            stopPlaybackWatchdog();
            return;
        }
        if (stallRecoveryAttempts > 0) {
            stopPlaybackWatchdog();
            onPlaybackFailed(track, plIndex, tIndex, true, token);
            return;
        }

        stallRecoveryAttempts += 1;
        stallRecoveryInFlight = true;
        state.isBuffering = true;
        updatePlayerUI();
        const source = audio.currentSrc || audio.src;
        const resumeAt = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
        let restored = false;
        const resume = () => {
            if (restored) return;
            restored = true;
            if (token !== playRequestToken) {
                stallRecoveryInFlight = false;
                return;
            }
            try {
                if (resumeAt > 0 && Number.isFinite(audio.duration) && audio.duration > resumeAt) {
                    audio.currentTime = resumeAt;
                }
                Promise.resolve(audio.play()).catch((e) => console.warn('Stall recovery play failed', e)).finally(() => {
                    stallRecoveryInFlight = false;
                    playbackWatchdogProgressAt = Date.now();
                });
            } catch (e) {
                stallRecoveryInFlight = false;
                console.warn('Stall recovery failed', e);
            }
        };

        audio.pause();
        audio.src = source;
        audio.load();
        audio.addEventListener('loadedmetadata', resume, { once: true });
        setTimeout(() => {
            if (token !== playRequestToken) {
                stallRecoveryInFlight = false;
                return;
            }
            if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) resume();
            else if (stallRecoveryInFlight) {
                stallRecoveryInFlight = false;
                onPlaybackFailed(track, plIndex, tIndex, true, token);
            }
        }, 4000);
    }

    function getQueuePlaylistKey(plIndex) {
        const pl = playlists[plIndex];
        if (!pl) return null;
        return String(pl.id ?? `idx_${plIndex}`);
    }

    function buildDefaultQueueIndices(plIndex, currentIndex) {
        const pl = playlists[plIndex];
        if (!pl?.tracks?.length || currentIndex < 0) return [];
        const indices = [];
        for (let i = currentIndex; i < pl.tracks.length; i++) indices.push(i);
        return indices;
    }

    function saveQueueState() {
        try {
            if (!state.queuePlaylistKey || !state.queueIndices.length) {
                localStorage.removeItem(QUEUE_STATE_KEY);
                return;
            }
            localStorage.setItem(QUEUE_STATE_KEY, JSON.stringify({
                key: state.queuePlaylistKey,
                indices: state.queueIndices,
                explicit: !!state.queueExplicit
            }));
        } catch (e) {
            console.warn('Queue state save failed', e);
        }
    }

    function loadQueueState() {
        try {
            const raw = localStorage.getItem(QUEUE_STATE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || !Array.isArray(parsed.indices) || !parsed.key) return null;
            return parsed;
        } catch {
            return null;
        }
    }

    function setQueueIndices(plIndex, currentIndex, customIndices, explicit = false) {
        const key = getQueuePlaylistKey(plIndex);
        const pl = playlists[plIndex];
        if (!key || !pl?.tracks?.length) {
            state.queuePlaylistKey = null;
            state.queueIndices = [];
            state.queueExplicit = false;
            saveQueueState();
            return;
        }
        const source = Array.isArray(customIndices) ? customIndices : buildDefaultQueueIndices(plIndex, currentIndex);
        state.queuePlaylistKey = key;
        state.queueIndices = window.PalmPlayCore.normalizeQueueIndices(source, currentIndex, pl.tracks.length, explicit);
        state.queueExplicit = !!explicit;
        saveQueueState();
    }

    function ensureQueueForCurrentTrack(plIndex, currentIndex, opts = {}) {
        const key = getQueuePlaylistKey(plIndex);
        const forceReset = !!opts.forceReset;
        const keepExisting = !!opts.keepExisting;
        if (!key) return;
        const shouldRestore = !state.queueIndices.length && !forceReset;
        if (shouldRestore) {
            const persisted = loadQueueState();
            if (persisted?.key === key) {
                setQueueIndices(plIndex, currentIndex, persisted.indices, !!persisted.explicit);
                return;
            }
        }
        if (forceReset || state.queuePlaylistKey !== key || !keepExisting) {
            setQueueIndices(plIndex, currentIndex, null, false);
            return;
        }
        if (!state.queueIndices.includes(currentIndex)) {
            if (state.queueExplicit && state.queueIndices.length > 0) {
                // Do nothing, preserve the user's custom queue even if current track was removed
            } else {
                setQueueIndices(plIndex, currentIndex, null, false);
            }
        } else {
            setQueueIndices(plIndex, currentIndex, state.queueIndices, state.queueExplicit);
        }
    }

    function escapeHtml(str) {
        const d = document.createElement('div');
        d.textContent = str == null ? '' : String(str);
        return d.innerHTML;
    }

    function showErrorState(container, { icon = 'fa-exclamation-triangle', title, message, onRetry }) {
        if (!container) return;
        const el = document.createElement('div');
        el.className = 'state-message';
        el.style.gridColumn = '1 / -1';
        el.innerHTML = `
            <i class="fas ${icon}"></i>
            <p><strong>${escapeHtml(title)}</strong><br>${escapeHtml(message)}</p>
        `;
        if (onRetry) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'upgrade-btn retry-btn';
            btn.textContent = 'Retry';
            btn.onclick = onRetry;
            el.appendChild(btn);
        }
        container.innerHTML = '';
        container.appendChild(el);
    }

    function getRecentSearches() {
        try {
            const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
            const list = raw ? JSON.parse(raw) : [];
            return Array.isArray(list) ? list.filter(q => typeof q === 'string' && q.trim()) : [];
        } catch {
            return [];
        }
    }

    function addRecentSearch(query) {
        const q = (query || '').trim();
        if (q.length < 2) return;
        let list = getRecentSearches().filter(item => item.toLowerCase() !== q.toLowerCase());
        list.unshift(q);
        list = list.slice(0, RECENT_SEARCHES_MAX);
        localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list));
    }

    function renderRecentSearchesHtml() {
        const recent = getRecentSearches();
        if (!recent.length) return '';
        const chips = recent.map(q =>
            `<button type="button" class="recent-search-chip" data-recent-q="${escapeHtml(q)}">${escapeHtml(q)}</button>`
        ).join('');
        return `
            <div class="recent-searches-block">
                <span class="recent-searches-label">Recent</span>
                <div class="recent-searches-row">${chips}</div>
            </div>
        `;
    }

    function bindRecentSearchChips(root) {
        root?.querySelectorAll('.recent-search-chip').forEach((btn) => {
            btn.addEventListener('click', () => {
                const q = btn.getAttribute('data-recent-q') || '';
                const input = document.querySelector('.premium-search-input');
                if (input) {
                    input.value = q;
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                }
            });
        });
    }

    function setupConnectivityBanner() {
        if (document.getElementById('palmplay-offline-banner')) return;
        const bar = document.createElement('div');
        bar.id = 'palmplay-offline-banner';
        bar.className = 'offline-banner';
        bar.setAttribute('role', 'status');
        bar.innerHTML = '<i class="fas fa-wifi"></i><span>You\'re offline — streaming may not work. Local files still play.</span>';
        document.body.prepend(bar);
        const update = () => bar.classList.toggle('visible', !navigator.onLine);
        window.addEventListener('online', update);
        window.addEventListener('offline', update);
        update();
    }

    // On a slow / data-saver connection use the 160 kbps stream instead of 320 kbps:
    // playback starts ~2x sooner and rebuffers far less, with little audible loss.
    function isSlowConnection() {
        const c = navigator.connection;
        return !!c && (c.saveData || /^(slow-2g|2g|3g)$/.test(c.effectiveType || ''));
    }

    function pickStreamUrl(arr) {
        if (isSlowConnection() && Array.isArray(arr) && arr.length > 2) {
            const mid = arr[arr.length - 2];
            const u = mid && (mid.url || mid.link);
            if (u) return u;
        }
        return pickMediaUrl(arr);
    }

    function parseCatalogSong(t) {
        if (!t) return null;
        const img = pickMediaUrl(t.image) || DEFAULT_ART_URL;
        const streamUrl = pickStreamUrl(t.downloadUrl);
        if (!streamUrl) return null;

        let artist = '';
        if (Array.isArray(t.artists?.primary) && t.artists.primary.length > 0) {
            artist = t.artists.primary.map(a => a?.name).filter(Boolean).join(', ');
        } else if (Array.isArray(t.artists?.all) && t.artists.all.length > 0) {
            artist = t.artists.all.map(a => a?.name).filter(Boolean).join(', ');
        } else if (typeof t.primaryArtists === 'string') {
            artist = t.primaryArtists;
        }

        const primary = Array.isArray(t.artists?.primary) ? t.artists.primary[0] : null;

        return {
            id: t.id,
            name: decodeHtmlEntities(t.name) || 'Unknown',
            artist: decodeHtmlEntities(artist) || 'Various Artists',
            album: decodeHtmlEntities(t.album?.name) || 'Single',
            albumId: t.album?.id || null,
            primaryArtistId: primary?.id || null,
            duration: parseInt(t.duration, 10) || 200,
            url: streamUrl,
            art: img,
            plays: Number(t.playCount) || 0,
            isCatalog: true
        };
    }

    /** 4485049 → "4.5M", 58231 → "58K", 920 → "920"; empty when unknown. */
    function formatPlays(n) {
        n = Number(n) || 0;
        if (n <= 0) return '';
        if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
        if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
        return String(n);
    }

    function unwrapCatalogData(data) {
        const d = data?.data;
        if (Array.isArray(d)) return d[0] || null;
        return d || null;
    }

    async function fetchCatalogJson(path) {
        if (!MUSIC_CATALOG_API_BASE) return null;
        catalogTraffic.recordStart();
        try {
            const res = await fetch(`${MUSIC_CATALOG_API_BASE}${path}`, { signal: AbortSignal.timeout(10000) });
            if (!res.ok) return null;
            return await res.json();
        } catch (e) {
            console.warn('Catalog request failed:', path, e);
            return null;
        } finally {
            catalogTraffic.recordEnd();
        }
    }

    function parseAlbumStub(a) {
        if (!a?.id) return null;
        return {
            id: a.id,
            name: decodeHtmlEntities(a.name || a.title) || 'Album',
            art: pickMediaUrl(a.image) || DEFAULT_ART_URL,
            songCount: a.songCount || a.songs?.length || null
        };
    }

    async function fetchCatalogArtist(artistId, artistName) {
        const name = (artistName || 'Artist').trim();
        if (!MUSIC_CATALOG_API_BASE || !artistId) {
            const songs = await fetchCatalogTracks(name, 30);
            return { id: artistId, name, art: songs[0]?.art || DEFAULT_ART_URL, songs, albums: [] };
        }

        let root = unwrapCatalogData(await fetchCatalogJson(`/artists/${encodeURIComponent(artistId)}`));
        if (!root?.topSongs && !root?.songs) {
            const songsPayload = unwrapCatalogData(await fetchCatalogJson(`/artists/${encodeURIComponent(artistId)}/songs`));
            if (songsPayload) {
                root = { ...root, songs: songsPayload.songs || songsPayload.topSongs || songsPayload };
            }
        }

        let songs = (root?.topSongs || root?.songs || [])
            .map(parseCatalogSong)
            .filter(Boolean);
        const albums = (root?.topAlbums || root?.albums || [])
            .map(parseAlbumStub)
            .filter(Boolean);

        if (!songs.length) {
            songs = await fetchCatalogTracks(name, 30);
        }

        return {
            id: artistId,
            name: decodeHtmlEntities(root?.name) || name,
            art: pickMediaUrl(root?.image) || songs[0]?.art || DEFAULT_ART_URL,
            songs,
            albums
        };
    }

    async function fetchCatalogAlbum(albumId, albumName) {
        const name = (albumName || 'Album').trim();
        if (!MUSIC_CATALOG_API_BASE || !albumId) {
            const songs = await fetchCatalogTracks(name, 25);
            return {
                id: albumId,
                name,
                art: songs[0]?.art || DEFAULT_ART_URL,
                artist: songs[0]?.artist || '',
                songs
            };
        }

        const root = unwrapCatalogData(await fetchCatalogJson(`/albums/${encodeURIComponent(albumId)}`));
        let songs = (root?.songs || []).map(parseCatalogSong).filter(Boolean);
        if (!songs.length) {
            songs = await fetchCatalogTracks(name, 25);
        }

        let artistLabel = '';
        if (typeof root?.primaryArtists === 'string') artistLabel = root.primaryArtists;
        else if (Array.isArray(root?.artists?.primary)) {
            artistLabel = root.artists.primary.map(a => a?.name).filter(Boolean).join(', ');
        }

        return {
            id: albumId,
            name: decodeHtmlEntities(root?.name) || name,
            art: pickMediaUrl(root?.image) || songs[0]?.art || DEFAULT_ART_URL,
            artist: decodeHtmlEntities(artistLabel) || songs[0]?.artist || '',
            year: root?.year || null,
            songs
        };
    }

    function showDetailChrome(breadcrumbLabel, title) {
        if (searchContainer) searchContainer.style.display = 'flex';
        if (viewHeader) viewHeader.style.display = 'block';
        if (greetingEl) {
            greetingEl.style.display = 'block';
            greetingEl.className = 'greeting detail-breadcrumb';
            greetingEl.innerHTML = breadcrumbLabel;
        }
        if (exploreHero) exploreHero.style.display = 'none';
        if (categoryChips) categoryChips.style.display = 'none';
        if (sectionTitleEl) sectionTitleEl.textContent = title;
        header.style.backgroundColor = 'transparent';
    }

    function buildTrackMetaLine(track) {
        const artistName = track.artist || 'Unknown';
        const aid = track.primaryArtistId || track.artistId || null;
        const albumName = track.album && track.album !== 'Single' && track.album !== 'Stream' && track.album !== 'Explore'
            ? track.album
            : '';
        const albId = track.albumId || null;

        let artistPart;
        if (aid) {
            artistPart = `<button type="button" class="meta-link" data-artist-id="${escapeHtml(String(aid))}" data-artist-name="${escapeHtml(artistName)}">${escapeHtml(artistName)}</button>`;
        } else {
            artistPart = `<button type="button" class="meta-link meta-link--name" data-artist-name="${escapeHtml(artistName)}">${escapeHtml(artistName)}</button>`;
        }

        if (!albumName) {
            return `<div class="meta-line meta-artist">${artistPart}</div>`;
        }
        
        let albumPart;
        if (albId) {
            albumPart = `<button type="button" class="meta-link" data-album-id="${escapeHtml(String(albId))}" data-album-name="${escapeHtml(albumName)}" data-album-art="${escapeHtml(track.art || '')}">${escapeHtml(albumName)}</button>`;
        } else {
            albumPart = `<span class="meta-album">${escapeHtml(albumName)}</span>`;
        }
        
        return `<div class="meta-line meta-artist">${artistPart}</div><div class="meta-line meta-album">${albumPart}</div>`;
    }

    async function renderArtistPage(artistId, artistName) {
        state.currentView = 'artist';
        showDetailChrome(
            `<button type="button" class="crumb-link" data-crumb="explore">Explore</button><span class="crumb-sep"> › </span><span>Artist</span>`,
            artistName || 'Artist'
        );

        cardGrid.className = 'card-grid detail-page';
        cardGrid.style.display = 'block';
        cardGrid.innerHTML = `<div class="detail-loading">${skeletonCardGrid(8)}</div>`;

        const data = await fetchCatalogArtist(artistId, artistName);
        if (state.currentView !== 'artist') return;

        cardGrid.innerHTML = '';

        const hero = document.createElement('section');
        hero.className = 'detail-hero';
        hero.innerHTML = `
            <div class="detail-hero-art" style="background-image:url('${escapeHtml(data.art)}')"></div>
            <div class="detail-hero-info">
                <span class="detail-hero-type">Artist</span>
                <h1 class="detail-hero-title">${escapeHtml(data.name)}</h1>
                <p class="detail-hero-meta">${data.songs.length} top songs${data.albums.length ? ` · ${data.albums.length} albums` : ''}</p>
            </div>
        `;
        cardGrid.appendChild(hero);

        if (data.albums.length) {
            const albSection = document.createElement('section');
            albSection.className = 'detail-section';
            albSection.innerHTML = `<h3 class="detail-section-title">Albums</h3>`;
            const albGrid = document.createElement('div');
            albGrid.className = 'detail-albums-row';
            data.albums.forEach((alb) => {
                const card = document.createElement('button');
                card.type = 'button';
                card.className = 'detail-album-card';
                card.innerHTML = `
                    <div class="detail-album-art" style="background-image:url('${escapeHtml(alb.art)}')"></div>
                    <span class="detail-album-name">${escapeHtml(alb.name)}</span>
                `;
                card.onclick = () => openAlbumPage(alb.id, alb.name, alb.art);
                albGrid.appendChild(card);
            });
            albSection.appendChild(albGrid);
            cardGrid.appendChild(albSection);
        }

        if (!data.songs.length) {
            showErrorState(cardGrid, {
                icon: 'fa-user-music',
                title: 'No songs found',
                message: 'Try searching for this artist on Explore.',
                onRetry: () => openArtistPage(artistId, artistName)
            });
            return;
        }

        const plIndex = upsertTempPlaylist(`artist_${artistId || encodeURIComponent(data.name)}`, data.name, data.songs);
        const grid = document.createElement('div');
        grid.className = 'home-section-grid card-grid';
        data.songs.forEach((track, tIdx) => grid.appendChild(createTrackCard(track, plIndex, tIdx)));

        const songsSection = document.createElement('section');
        songsSection.className = 'detail-section';
        songsSection.innerHTML = `<h3 class="detail-section-title">Popular tracks</h3>`;
        songsSection.appendChild(grid);
        cardGrid.appendChild(songsSection);

        bindDetailBreadcrumb(cardGrid);
        mainView.scrollTop = 0;
    }

    async function renderAlbumPage(albumId, albumName, artUrl) {
        state.currentView = 'album';
        showDetailChrome(
            `<button type="button" class="crumb-link" data-crumb="explore">Explore</button><span class="crumb-sep"> › </span><span>Album</span>`,
            albumName || 'Album'
        );

        cardGrid.className = 'card-grid detail-page';
        cardGrid.style.display = 'block';
        cardGrid.innerHTML = `<div class="detail-loading">${skeletonCardGrid(8)}</div>`;

        const data = await fetchCatalogAlbum(albumId, albumName);
        if (state.currentView !== 'album') return;

        cardGrid.innerHTML = '';

        const hero = document.createElement('section');
        hero.className = 'detail-hero';
        const art = artUrl || data.art || DEFAULT_ART_URL;
        hero.innerHTML = `
            <div class="detail-hero-art" style="background-image:url('${escapeHtml(art)}')"></div>
            <div class="detail-hero-info">
                <span class="detail-hero-type">Album</span>
                <h1 class="detail-hero-title">${escapeHtml(data.name)}</h1>
                <p class="detail-hero-meta">${escapeHtml(data.artist || '')}${data.year ? ` · ${data.year}` : ''} · ${data.songs.length} songs</p>
                ${data.artist ? `<button type="button" class="meta-link detail-hero-artist" data-artist-name="${escapeHtml(data.artist)}">View artist</button>` : ''}
            </div>
        `;
        cardGrid.appendChild(hero);

        if (!data.songs.length) {
            showErrorState(cardGrid, {
                icon: 'fa-compact-disc',
                title: 'No tracks found',
                message: 'This album could not be loaded.',
                onRetry: () => openAlbumPage(albumId, albumName, art)
            });
            return;
        }

        const plIndex = upsertTempPlaylist(`album_${albumId || encodeURIComponent(data.name)}`, data.name, data.songs);
        const grid = document.createElement('div');
        grid.className = 'home-section-grid card-grid';
        data.songs.forEach((track, tIdx) => grid.appendChild(createTrackCard(track, plIndex, tIdx)));

        const trackSection = document.createElement('section');
        trackSection.className = 'detail-section';
        trackSection.innerHTML = `<h3 class="detail-section-title">Tracks</h3>`;
        trackSection.appendChild(grid);
        cardGrid.appendChild(trackSection);

        bindDetailBreadcrumb(cardGrid);
        mainView.scrollTop = 0;
    }

    function bindDetailBreadcrumb(root) {
        root.querySelectorAll('[data-crumb="explore"]').forEach((btn) => {
            btn.onclick = () => window.PalmPlayNav.go('explore');
        });
        root.querySelectorAll('.detail-hero-artist[data-artist-name]').forEach((btn) => {
            btn.onclick = () => openArtistPage(null, btn.getAttribute('data-artist-name'));
        });
    }

    function openArtistPage(artistId, artistName) {
        PalmPlayNav.push(state.currentView);
        renderArtistPage(artistId, artistName);
    }

    function openAlbumPage(albumId, albumName, artUrl) {
        PalmPlayNav.push(state.currentView);
        renderAlbumPage(albumId, albumName, artUrl);
    }

    window.openArtistPage = openArtistPage;
    window.openAlbumPage = openAlbumPage;

    async function fetchCatalogSongById(id) {
        if (!MUSIC_CATALOG_API_BASE || !id) return null;
        catalogTraffic.recordStart();
        try {
            const res = await fetch(`${MUSIC_CATALOG_API_BASE}/songs/${encodeURIComponent(id)}`, {
                signal: AbortSignal.timeout(8000)
            });
            const data = await res.json();
            const raw = data?.data;
            const item = Array.isArray(raw) ? raw[0] : raw;
            return parseCatalogSong(item);
        } catch (e) {
            console.warn('fetchCatalogSongById failed', e);
            return null;
        } finally {
            catalogTraffic.recordEnd();
        }
    }

    async function resolveTrackStream(track, forceRefresh = false) {
        if (!track) return null;
        if (!forceRefresh && track.url && !track._unplayable) return track.url;

        const catalogId = track.externalId || (typeof track.id === 'string' ? track.id : null);
        if (track.isCatalog && catalogId) {
            const fresh = await fetchCatalogSongById(catalogId);
            if (fresh?.url) return fresh.url;
        }



        const results = await fetchCatalogTracks(`${track.name} ${track.artist}`, 6);
        const match = results.find(r =>
            r.name?.toLowerCase() === track.name?.toLowerCase() &&
            r.artist?.toLowerCase() === track.artist?.toLowerCase()
        ) || results[0];
        return match?.url || null;
    }

    async function resolveTrackStreamSafe(track, forceRefresh = false, timeoutMs = 7000) {
        let timeoutId;
        try {
            return await Promise.race([
                resolveTrackStream(track, forceRefresh),
                new Promise((resolve) => {
                    timeoutId = setTimeout(() => resolve(null), timeoutMs);
                })
            ]);
        } finally {
            clearTimeout(timeoutId);
        }
    }

    function beginPlaybackAttempt() {
        if (audioCtx.state === 'suspended') {
            audioCtx.resume().catch((e) => console.warn('AudioContext resume failed', e));
        }
    }

    function markTrackUnplayable(plIndex, tIndex) {
        const t = playlists[plIndex]?.tracks?.[tIndex];
        if (t) t._unplayable = true;
    }

    function onPlaybackFailed(track, plIndex, tIndex, autoNext = false, requestToken = null) {
        if (requestToken != null) {
            if (!playbackRequestGate.isCurrent(requestToken) || handledPlaybackFailures.has(requestToken)) return;
            handledPlaybackFailures.add(requestToken);
            if (handledPlaybackFailures.size > 32) {
                handledPlaybackFailures.delete(handledPlaybackFailures.values().next().value);
            }
        }
        markTrackUnplayable(plIndex, tIndex);
        showToast(`Can't play "${track.name}" — try another track`, 'fa-exclamation-triangle');
        state.isBuffering = false;
        state.isPlaying = false;
        stopPlaybackWatchdog();
        updatePlayerUI();

        if (!autoNext) return;
        const pl = playlists[plIndex];
        if (!pl?.tracks?.length || pl.tracks.length < 2) return;
        autoSkipAttempts += 1;
        const maxAttempts = Math.min(pl.tracks.length, 6);
        if (autoSkipAttempts >= maxAttempts) {
            showToast('Auto-next stopped: multiple tracks failed', 'fa-exclamation-circle');
            autoSkipAttempts = 0;
            return;
        }
        setTimeout(() => {
            if (requestToken == null || playbackRequestGate.isCurrent(requestToken)) playNext(true);
        }, 150);
    }

    function prefetchUpcomingTrack(plIndex, tIndex) {
        const pl = playlists[plIndex];
        if (!pl?.tracks?.length || pl.tracks.length < 2) return;
        ensureQueueForCurrentTrack(plIndex, tIndex, { keepExisting: true });
        const queuedNext = state.queueIndices.length > 1 ? state.queueIndices[1] : null;
        const nextIdx = Number.isInteger(queuedNext) ? queuedNext : (tIndex + 1) % pl.tracks.length;
        if (nextIdx === tIndex) return;
        const next = pl.tracks[nextIdx];
        if (!next || next._unplayable) return;
        const knownUrl = next.url || prefetchStreamCache.get(next.id);
        if (!knownUrl && next.audioBlob) return;

        (knownUrl ? Promise.resolve(knownUrl) : resolveTrackStream(next, false))
            .then((url) => {
                if (url) {
                    pl.tracks[nextIdx].url = url;
                    if (fadeAudio.src !== url) {
                        fadeAudio.pause();
                        fadeAudio.preload = 'auto';
                        fadeAudio.src = url;
                        fadeAudio.load();
                    }
                }
            })
            .catch((e) => {
                console.warn('Prefetch next track failed', e);
            });
    }

    function buildTrackShareUrl(track) {
        const appBase = `${location.origin}${ppRoutes().page('home')}`;
        if (track?.id && track.isCatalog) {
            return `${appBase}?play=${encodeURIComponent(track.id)}`;
        }
        const q = `${track?.name || ''} ${track?.artist || ''}`.trim();
        return `${appBase}?q=${encodeURIComponent(q)}`;
    }

    async function shareCurrentTrack() {
        if (state.currentPlaylistIndex < 0) {
            showToast('Play a song first to share', 'fa-share-alt');
            return;
        }
        const track = playlists[state.currentPlaylistIndex]?.tracks?.[state.currentTrackIndex];
        if (!track) return;

        const url = buildTrackShareUrl(track);
        const title = `${track.name} — ${track.artist}`;
        const text = `Listen on PalmPlay`;

        if (navigator.share) {
            try {
                await navigator.share({ title, text, url });
                return;
            } catch (e) {
                if (e?.name === 'AbortError') return;
            }
        }

        try {
            await navigator.clipboard.writeText(url);
            showToast('Link copied to clipboard', 'fa-link');
        } catch {
            showToast(url, 'fa-link');
        }
    }

    window.shareCurrentTrack = shareCurrentTrack;

    async function handlePlaybackDeepLink() {
        const params = new URLSearchParams(window.location.search);
        const playId = params.get('play');
        const q = params.get('q');
        if (!playId && !q) return;

        if (playId) {
            let track = await fetchCatalogSongById(playId);
            if (track) {
                const idx = upsertTempPlaylist('deeplink', 'Shared track', [track]);
                await playTrack(idx, 0);
            } else {
                showToast('Could not open shared track', 'fa-link-slash');
            }
        } else if (q) {
            const decoded = decodeURIComponent(q);
            if (!ppRoutes().isExplorePage()) {
                if (!spaGo('explore')) {
                    const redirectUrl = new URL(ppRoutes().page('explore'), window.location.origin);
                    redirectUrl.searchParams.set('q', decoded);
                    window.location.href = redirectUrl.toString();
                    return;
                }
            }
            window.PalmPlayNav?.go('explore');
            const input = document.querySelector('.premium-search-input');
            if (input) {
                input.value = decoded;
                filterCards(decoded);
            }
        }

        const clean = window.location.pathname + (window.location.hash || '');
        history.replaceState(null, '', clean);
    }

    function isAudioReadyToPlay() {
        return !!audio.src && !audio.error && !audio.paused &&
            audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    }

    async function playWithTimeout(media, timeoutMs = 4000) {
        const playPromise = media.play();
        if (!playPromise || typeof playPromise.then !== 'function') return true;
        let timeoutId;
        try {
            return await Promise.race([
                playPromise.then(() => true),
                new Promise((resolve) => {
                    timeoutId = setTimeout(() => resolve(false), timeoutMs);
                })
            ]);
        } finally {
            clearTimeout(timeoutId);
        }
    }

    function waitForPlaybackReady(timeoutMs = 4000) {
        return new Promise((resolve) => {
            if (isAudioReadyToPlay()) {
                resolve(true);
                return;
            }
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                audio.removeEventListener('playing', onReady);
                audio.removeEventListener('canplay', onReady);
                audio.removeEventListener('loadeddata', onReady);
                audio.removeEventListener('loadedmetadata', onReady);
                audio.removeEventListener('canplaythrough', onReady);
                audio.removeEventListener('error', onError);
                audio.removeEventListener('abort', onError);
                audio.removeEventListener('emptied', onError);
                resolve(isAudioReadyToPlay());
            };
            const onReady = () => finish();
            const onError = () => finish();
            const timer = setTimeout(finish, timeoutMs);
            audio.addEventListener('playing', onReady, { once: true });
            audio.addEventListener('canplay', onReady, { once: true });
            audio.addEventListener('loadeddata', onReady, { once: true });
            audio.addEventListener('loadedmetadata', onReady, { once: true });
            audio.addEventListener('canplaythrough', onReady, { once: true });
            audio.addEventListener('error', onError, { once: true });
            audio.addEventListener('abort', onError, { once: true });
            audio.addEventListener('emptied', onError, { once: true });
        });
    }

    function getPlayHistory() {
        try {
            const raw = localStorage.getItem(PLAY_HISTORY_KEY);
            const list = raw ? JSON.parse(raw) : [];
            return Array.isArray(list) ? list : [];
        } catch {
            return [];
        }
    }

    function recordPlayHistory(track) {
        if (!track?.url || !track?.name) return;
        const entry = {
            playedAt: Date.now(),
            id: track.id || null,
            name: track.name,
            artist: track.artist || 'Unknown',
            album: track.album || '',
            duration: track.duration || 0,
            url: track.url,
            art: track.art || DEFAULT_ART_URL,
            isCatalog: !!track.isCatalog
        };
        let hist = getPlayHistory().filter(h => !(h.name === entry.name && h.artist === entry.artist));
        hist.unshift(entry);
        hist = hist.slice(0, PLAY_HISTORY_MAX);
        localStorage.setItem(PLAY_HISTORY_KEY, JSON.stringify(hist));
    }

    function getTrackIdentity(track) {
        return `${normalizeTitleKey(track?.name)}::${primaryArtistKey(track?.artist)}`;
    }

    function loadPersonalFeedback() {
        try {
            const raw = localStorage.getItem(PERSONAL_FEEDBACK_KEY);
            const parsed = raw ? JSON.parse(raw) : {};
            return {
                dislikeTracks: Array.isArray(parsed.dislikeTracks) ? parsed.dislikeTracks.slice(0, 200) : [],
                boostTracks: Array.isArray(parsed.boostTracks) ? parsed.boostTracks.slice(0, 200) : [],
                boostArtists: Array.isArray(parsed.boostArtists) ? parsed.boostArtists.slice(0, 120) : []
            };
        } catch {
            return { dislikeTracks: [], boostTracks: [], boostArtists: [] };
        }
    }

    function savePersonalFeedback(data) {
        try {
            localStorage.setItem(PERSONAL_FEEDBACK_KEY, JSON.stringify(data));
        } catch (e) {
            console.warn('Personal feedback save failed', e);
        }
    }

    function buildTasteProfile(historyList, likedList, feedback) {
        const artistScores = new Map();
        const trackScores = new Map();
        const languageScores = new Map();
        const now = Date.now();

        const boost = (map, key, value) => {
            if (!key) return;
            map.set(key, (map.get(key) || 0) + value);
        };

        (historyList || []).slice(0, 40).forEach((track, idx) => {
            const ageHours = Math.max(1, (now - (track.playedAt || now)) / (1000 * 60 * 60));
            const recencyWeight = Math.max(0.35, 1.8 / Math.log2(ageHours + 2));
            const rankWeight = Math.max(0.2, 1.4 - (idx * 0.03));
            const score = recencyWeight * rankWeight;
            boost(artistScores, primaryArtistKey(track.artist), score * 1.6);
            boost(trackScores, getTrackIdentity(track), score * 1.2);
            const lang = normalizeSearchText(track.language || '');
            if (lang) boost(languageScores, lang, score);
        });

        (likedList || []).slice(0, 120).forEach((liked, idx) => {
            const score = Math.max(0.6, 2.2 - (idx * 0.01));
            boost(artistScores, primaryArtistKey(liked.artist), score * 1.8);
            boost(trackScores, getTrackIdentity({ name: liked.trackName || liked.name, artist: liked.artist }), score * 2.4);
            const lang = normalizeSearchText(liked.language || '');
            if (lang) boost(languageScores, lang, score * 1.2);
        });

        (feedback?.boostArtists || []).forEach((artistKey) => boost(artistScores, artistKey, 5));
        (feedback?.boostTracks || []).forEach((trackKey) => boost(trackScores, trackKey, 7));

        return { artistScores, trackScores, languageScores };
    }

    function scoreForYouTrack(track, profile, feedback) {
        const tKey = getTrackIdentity(track);
        if (feedback.dislikeTracks.includes(tKey)) return -99999;
        const aKey = primaryArtistKey(track.artist);
        const langKey = normalizeSearchText(track.language || '');
        let score = 0;
        score += (profile.trackScores.get(tKey) || 0) * 3.2;
        score += (profile.artistScores.get(aKey) || 0) * 2.1;
        score += (profile.languageScores.get(langKey) || 0) * 1.2;
        score += Math.min(20, Math.log10((track.plays || 0) + 10) * 3.5);
        if (feedback.boostTracks.includes(tKey)) score += 32;
        if (feedback.boostArtists.includes(aKey)) score += 20;
        return score;
    }

    async function fetchForYouTracks(feed, history) {
        const feedback = loadPersonalFeedback();
        const profile = buildTasteProfile(history, likedSongs, feedback);

        const candidateLists = [];
        candidateLists.push(feed?.picks || []);
        candidateLists.push(feed?.trending || []);
        candidateLists.push((history || []).slice(0, 12));
        candidateLists.push((feed?.trending || []).slice(0, 24));

        const topArtist = Array.from(profile.artistScores.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 1)
            .map(([artist]) => artist)
            .filter(Boolean)[0];
        if (topArtist) {
            const artistResults = await fetchCatalogTracks(topArtist, 6).catch(() => []);
            if (artistResults.length) candidateLists.push(artistResults);
        }

        const all = candidateLists.flat().filter(t => t && t.url && t.name);
        const deduped = [];
        const seen = new Set();
        all.forEach((t) => {
            const key = getTrackIdentity(t);
            if (seen.has(key)) return;
            seen.add(key);
            deduped.push(t);
        });

        const ranked = deduped
            .map((t) => ({ track: t, score: scoreForYouTrack(t, profile, feedback) }))
            .filter((x) => x.score > -1000)
            .sort((a, b) => b.score - a.score)
            .slice(0, 30)
            .map((x) => ({ ...x.track, _forYou: true }));

        return organizeTracksForSelection(ranked, 14);
    }

    function applyTrackFeedback(track, mode) {
        const data = loadPersonalFeedback();
        const tKey = getTrackIdentity(track);
        const aKey = primaryArtistKey(track.artist);
        const dislike = new Set(data.dislikeTracks);
        const boostTracks = new Set(data.boostTracks);
        const boostArtists = new Set(data.boostArtists);

        if (mode === 'hide') {
            dislike.add(tKey);
            boostTracks.delete(tKey);
            showToast('Less like this from now on', 'fa-ban');
        } else {
            boostTracks.add(tKey);
            boostArtists.add(aKey);
            dislike.delete(tKey);
            showToast('We will recommend more like this', 'fa-thumbs-up');
        }

        savePersonalFeedback({
            dislikeTracks: Array.from(dislike).slice(-200),
            boostTracks: Array.from(boostTracks).slice(-200),
            boostArtists: Array.from(boostArtists).slice(-120)
        });

        if (state.currentView === 'home') renderHome();
    }

    function upsertTempPlaylist(id, name, tracks) {
        let idx = playlists.findIndex(pl => pl.id === id);
        if (idx === -1) {
            playlists.push({ id, name, tracks, isTemporary: true });
            return playlists.length - 1;
        }
        playlists[idx].tracks = tracks;
        playlists[idx].name = name;
        return idx;
    }

    function cleanMetadataString(str) {
        if (!str) return '';
        let s = str
            // Remove bracketed/parenthetical notes with known keywords
            .replace(/\s*\[[^\]]*?(remix|lrc|lyrical|audio|video|official|film|from|feat|ft|cover|tribute|karaoke|version|mix|remaster|reprise|unplugged|live|acoustic|instrumental)[^\]]*?\]/gi, '')
            .replace(/\s*\([^)]*?(remix|lrc|lyrical|audio|video|official|film|from|feat|ft|cover|tribute|karaoke|version|mix|remaster|reprise|unplugged|live|acoustic|instrumental)[^)]*?\)/gi, '')
            // Remove soundtrack/movie markers
            .replace(/\s*\[[^\]]*?(movie|soundtrack|original|hits|pop|series|bgm|ost)[^\]]*?\]/gi, '')
            .replace(/\s*\([^)]*?(movie|soundtrack|original|hits|pop|series|bgm|ost)[^)]*?\)/gi, '')
            // Remove trailing after dash only for known non-title suffixes
            .replace(/\s+-\s*(official\s*(audio|video|lyric)|lyrics?|full\s*(song|video)|hd|hq|4k|remix|remaster|reprise|unplugged|live|acoustic|instrumental).*/gi, '')
            .trim();
        // Safety: if cleaning made it empty or very short, return original
        return s.length >= 2 ? s : str.trim();
    }

    function normalizeSearchText(value) {
        return (value || '')
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function tokenSet(value) {
        const stop = new Set(['the', 'a', 'an', 'and', 'with', 'feat', 'ft']);
        return new Set(
            normalizeSearchText(value)
                .split(' ')
                .filter(t => t && !stop.has(t))
        );
    }

    function scoreTokenOverlap(want, got) {
        if (!want.size || !got.size) return 0;
        let hit = 0;
        want.forEach((token) => {
            if (got.has(token)) hit += 1;
        });
        return hit / want.size;
    }

    function computeCuratedMatchScore(track, item) {
        if (!track) return 0;
        const targetTitle = normalizeSearchText(item.name);
        const sourceTitle = normalizeSearchText(track.name);
        
        // Spaceless comparison for joined words (e.g. churake vs chura ke)
        const targetSpaceless = targetTitle.replace(/\s+/g, '');
        const sourceSpaceless = sourceTitle.replace(/\s+/g, '');
        
        const titleTokensScore = scoreTokenOverlap(tokenSet(item.name), tokenSet(track.name));

        // Partial-token scoring: count tokens that appear as substrings in the other set
        const targetTokens = tokenSet(item.name);
        const sourceTokens = tokenSet(track.name);
        let partialHits = 0;
        targetTokens.forEach(t => {
            sourceTokens.forEach(s => {
                if (s.includes(t) || t.includes(s)) partialHits++;
            });
        });
        const partialScore = targetTokens.size > 0 ? Math.min(partialHits / targetTokens.size, 1) : 0;

        let titleScore = Math.max(titleTokensScore, partialScore * 0.8);
        
        if (sourceTitle === targetTitle || sourceSpaceless === targetSpaceless) {
            titleScore = 1.0;
        } else if (sourceTitle.includes(targetTitle) || targetTitle.includes(sourceTitle) || 
                   sourceSpaceless.includes(targetSpaceless) || targetSpaceless.includes(sourceSpaceless)) {
            titleScore = Math.max(titleScore, 0.88);
        }

        const artistTarget = item.artist ? item.artist.split(',').map(a => a.trim()).filter(Boolean) : [];
        const artistSource = String(track.artist || '').split(',').map(a => a.trim()).filter(Boolean);

        // If no artist info was provided, weight only on title
        if (!artistTarget.length || !artistTarget[0]) {
            return titleScore;
        }

        const artistScore = scoreTokenOverlap(
            tokenSet(artistTarget.join(' ')),
            tokenSet(artistSource.join(' '))
        );

        return (titleScore * 0.72) + (artistScore * 0.28);
    }

    function pickCuratedMatch(tracks, item) {
        if (!tracks?.length) return null;
        let bestTrack = null;
        let bestScore = -1;
        tracks.forEach((track) => {
            const score = computeCuratedMatchScore(track, item);
            if (score > bestScore) {
                bestScore = score;
                bestTrack = track;
            }
        });
        if (!bestTrack) return null;
        return { track: bestTrack, score: bestScore };
    }

    function getCachedCuratedTracks() {
        try {
            const raw = localStorage.getItem(CURATED_RESOLVED_CACHE_KEY);
            if (!raw) return null;
            const { ts, tracks } = JSON.parse(raw);
            if (!tracks?.length || Date.now() - ts > CURATED_RESOLVED_TTL_MS) return null;
            return tracks;
        } catch {
            return null;
        }
    }

    function setCachedCuratedTracks(tracks) {
        try {
            localStorage.setItem(CURATED_RESOLVED_CACHE_KEY, JSON.stringify({
                ts: Date.now(),
                tracks: tracks || []
            }));
        } catch (e) {
            console.warn('Curated cache write failed', e);
        }
    }

    async function fetchCuratedTrendingTracks(limit = 20) {
        const cached = getCachedCuratedTracks();
        if (cached?.length) return cached.slice(0, limit);

        const list = (window.PALMPLAY_CURATED_TRENDING || []).slice(0, limit);
        if (!list.length) return [];

        const resolveOne = async (item) => {
            const q = `${item.name} ${item.artist}`;
            try {
                // Full result width so pickCuratedMatch has enough candidates to find
                // a confident match — trimming this to save time instead trades away
                // match quality and pushes tracks into the generic-art fallback below.
                let tracks = await fetchCatalogTracks(q, 8);
                let picked = pickCuratedMatch(tracks, item);
                if (!picked || picked.score < 0.62) {
                    const retryTracks = await fetchCatalogTracks(item.name, 8);
                    const retryPicked = pickCuratedMatch(retryTracks, item);
                    if (retryPicked && (!picked || retryPicked.score > picked.score)) {
                        picked = retryPicked;
                    }
                }
                const match = picked?.track;
                if (!match?.url) return null;
                const confidentArt = (picked?.score || 0) >= 0.7;
                return {
                    ...match,
                    name: item.name,
                    artist: item.artist,
                    art: confidentArt ? (match.art || DEFAULT_ART_URL) : DEFAULT_ART_URL
                };
            } catch (e) {
                console.warn('Curated track resolve failed:', q, e);
                return null;
            }
        };

        // Resolve with a small worker pool rather than all 20 at once (a burst of
        // 20+ lookups can trip the API's rate limiting). Unlike fixed batches
        // there is NO wait-for-the-slowest barrier between waves: as soon as one
        // lookup finishes its worker takes the next song. Order is preserved.
        const POOL_SIZE = 10;
        const slots = new Array(list.length);
        let nextIdx = 0;
        await Promise.all(Array.from({ length: Math.min(POOL_SIZE, list.length) }, async () => {
            while (nextIdx < list.length) {
                const i = nextIdx++;
                slots[i] = await resolveOne(list[i]);
            }
        }));
        const resolved = slots.filter(Boolean);

        if (resolved.length) setCachedCuratedTracks(resolved);
        return resolved;
    }

    function readHomeFeedCache() {
        try {
            const cached = localStorage.getItem(HOME_FEED_CACHE_KEY);
            if (!cached) return null;
            const { data } = JSON.parse(cached);
            return data || null;
        } catch {
            return null;
        }
    }

    function getHomeFeedCacheAgeMs() {
        try {
            const cached = localStorage.getItem(HOME_FEED_CACHE_KEY);
            if (!cached) return Infinity;
            const { ts } = JSON.parse(cached);
            return Date.now() - (ts || 0);
        } catch {
            return Infinity;
        }
    }

    // One shared in-flight home-feed fetch: init() starts it early (before auth /
    // cloud sync) and renderHome() joins it instead of starting a second one.
    // `onPartial` receives the quick rows as soon as they're ready, before the
    // slower curated-trending lookups finish, so the page can paint progressively.
    let homeFeedInflight = null;
    let homeFeedPartial = null;
    const homeFeedPartialListeners = new Set();

    function fetchHomeFeed(onPartial) {
        if (typeof onPartial === 'function') {
            homeFeedPartialListeners.add(onPartial);
            if (homeFeedPartial) {
                try { onPartial(homeFeedPartial); } catch (e) { console.warn(e); }
            }
        }
        if (!homeFeedInflight) {
            homeFeedInflight = fetchHomeFeedUncached().finally(() => {
                homeFeedInflight = null;
                homeFeedPartial = null;
                homeFeedPartialListeners.clear();
            });
        }
        return homeFeedInflight;
    }

    async function fetchHomeFeedUncached() {
        try {
            const cached = localStorage.getItem(HOME_FEED_CACHE_KEY);
            if (cached) {
                const { ts, data } = JSON.parse(cached);
                if (Date.now() - ts < HOME_FEED_TTL_MS && data) return data;
            }
        } catch (e) {
            console.warn('Home feed cache read failed', e);
        }

        let trending = [];
        let picks = [];
        let artists = [];
        let albums = [];
        let allMusic = [];

        try {
            const trendingP = fetchCuratedTrendingTracks(20).catch(e => { console.warn(e); return []; });
            const rowsP = Promise.all([
                fetchCatalogTracks('latest hits', 8).catch(() => []),
                fetchCatalogTracks('top artists', 8).catch(() => []),
                fetchCatalogTracks('top albums', 8).catch(() => []),
                fetchCatalogTracks('popular tracks', 8).catch(() => [])
            ]);
            // The four simple rows return well before the 20 curated lookups
            // finish — publish them now so the page can paint immediately.
            rowsP.then(([p, a, al, am]) => {
                if (p.length || a.length || al.length || am.length) {
                    homeFeedPartial = { trending: [], picks: p, artists: a, albums: al, allMusic: am };
                    homeFeedPartialListeners.forEach((fn) => { try { fn(homeFeedPartial); } catch (e) { console.warn(e); } });
                }
            });
            let rows;
            [trending, rows] = await Promise.all([trendingP, rowsP]);
            [picks, artists, albums, allMusic] = rows;
        } catch (e) {
            console.warn('Home picks fetch failed', e);
        }
        if (!picks.length && trending.length === 0) {
            // API is down or empty, use fallback mock data from curated list
            const mockList = (window.PALMPLAY_CURATED_TRENDING || []).slice(0, 24).map((item, i) => ({
                id: 'mock_' + i,
                name: item.name,
                artist: item.artist,
                album: 'Trending Collection',
                duration: 200,
                url: '',
                art: window.DEFAULT_ART_URL || 'https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17?w=300&h=300&fit=crop'
            }));
            
            trending = mockList.slice(0, 10);
            picks = mockList.slice(10, 15);
            artists = mockList.slice(15, 20);
            albums = mockList.slice(20, 24);
            allMusic = mockList.slice(0, 8);
        } else if (!picks.length && trending.length) {
            picks = trending.slice(8, 20);
            artists = trending.slice(0, 8);
            albums = trending.slice(4, 12);
            allMusic = trending.slice(2, 10);
        }

        const data = { 
            trending: trending || [], 
            picks: picks || [],
            artists: artists || [],
            albums: albums || [],
            allMusic: allMusic || []
        };
        try {
            localStorage.setItem(HOME_FEED_CACHE_KEY, JSON.stringify({ ts: Date.now(), data }));
        } catch (e) {
            console.warn('Home feed cache write failed', e);
        }
        return data;
    }

    function normalizeStreamTrack(track) {
        return {
            id: track.id ?? track.externalId ?? null,
            name: track.name || 'Unknown',
            artist: track.artist || 'Unknown',
            album: track.album || 'Single',
            duration: track.duration || 0,
            url: track.url || track.streamUrl || null,
            art: track.art || track.artUrl || DEFAULT_ART_URL,
            isCatalog: !!(track.isCatalog || track.source === 'catalog')
        };
    }

    function getTrackSource(track) {
        if (track.audioBlob) return 'local';
        if (track.isCatalog || track.source === 'catalog') return 'catalog';
        return 'stream';
    }

    function isUserPlaylist(pl) {
        return pl && !pl.isTemporary && typeof pl.id === 'number';
    }

    function trackExistsInPlaylist(pl, track) {
        const norm = normalizeStreamTrack(track);
        return pl.tracks.some((t) => {
            if (norm.id && t.id && String(t.id) === String(norm.id)) {
                const src = getTrackSource(t);
                const ns = getTrackSource(norm);
                if (src === ns || (src !== 'local' && ns !== 'local')) return true;
            }
            return t.name === norm.name && t.artist === norm.artist;
        });
    }

    async function createUserPlaylist(name, options = {}) {
        const user = getSavedUser();
        const uid = getUserId(user);
        if (!uid) {
            showToast('Log in to create playlists', 'fa-user-lock');
            ppRoutes().go('login');
            return -1;
        }
        const trimmed = (name || '').trim();
        if (!trimmed) return -1;

        const plId = await db.playlists.add({
            name: trimmed,
            userId: uid,
            updatedAt: new Date().toISOString()
        });
        const pl = { id: plId, name: trimmed, tracks: [] };
        playlists.push(pl);
        if (!options.silent) {
            renderSidebar();
            showToast(`Playlist "${trimmed}" created`, 'fa-list');
            window.PalmPlaySync?.pushPlaylist?.(pl).catch((e) => console.warn('Cloud playlist push', e));
        }
        return playlists.length - 1;
    }

    async function addTrackToUserPlaylist(plIndex, rawTrack) {
        const user = getSavedUser();
        const uid = getUserId(user);
        if (!uid) {
            showToast('Log in to save to playlists', 'fa-user-lock');
            ppRoutes().go('login');
            return false;
        }

        const pl = playlists[plIndex];
        if (!isUserPlaylist(pl)) return false;

        const track = normalizeStreamTrack(rawTrack);
        if (!track.url) {
            showToast('This track cannot be saved (no stream URL)', 'fa-exclamation-triangle');
            return false;
        }

        if (trackExistsInPlaylist(pl, track)) {
            showToast(`Already in "${pl.name}"`, 'fa-info-circle');
            return false;
        }

        const source = getTrackSource(track);
        const dbId = await db.tracks.add({
            userId: uid,
            playlistId: pl.id,
            source,
            externalId: track.id ? String(track.id) : null,
            name: track.name,
            artist: track.artist,
            album: track.album,
            duration: track.duration,
            streamUrl: track.url,
            artUrl: track.art,
            dateAdded: new Date().toISOString()
        });

        pl.tracks.push({
            ...track,
            dbId,
            source
        });

        await db.playlists.update(pl.id, { updatedAt: new Date().toISOString() });
        showToast(`Added to "${pl.name}"`, 'fa-plus-circle');
        renderSidebar();
        if (state.currentView === 'home') renderHome();
        window.PalmPlaySync?.pushPlaylist?.(pl).then(() => window.PalmPlaySync?.pushPlaylistTracks?.(pl))
            .catch((e) => console.warn('Cloud track push', e));
        return true;
    }

    async function addTracksToUserPlaylistBatch(plIndex, rawTracks, options = {}) {
        const user = getSavedUser();
        const uid = getUserId(user);
        const pl = playlists[plIndex];
        if (!uid || !isUserPlaylist(pl) || !Array.isArray(rawTracks) || !rawTracks.length) return 0;

        const rows = [];
        const staged = [];
        for (const rawTrack of rawTracks) {
            const track = normalizeStreamTrack(rawTrack);
            if (!track.url || trackExistsInPlaylist(pl, track)) continue;

            const source = getTrackSource(track);
            rows.push({
                userId: uid,
                playlistId: pl.id,
                source,
                externalId: track.id ? String(track.id) : null,
                name: track.name,
                artist: track.artist,
                album: track.album,
                duration: track.duration,
                streamUrl: track.url,
                artUrl: track.art,
                dateAdded: new Date().toISOString()
            });
            staged.push({ ...track, source });
        }

        if (!staged.length) return 0;

        let ids = [];
        try {
            ids = await db.tracks.bulkAdd(rows, { allKeys: true });
        } catch (bulkErr) {
            ids = [];
            for (const row of rows) {
                const id = await db.tracks.add(row);
                ids.push(id);
            }
        }

        staged.forEach((track, i) => {
            pl.tracks.push({
                ...track,
                dbId: ids[i]
            });
        });

        const added = staged.length;
        await db.playlists.update(pl.id, { updatedAt: new Date().toISOString() });
        if (!options.suppressUiRefresh) {
            renderSidebar();
            if (state.currentView === 'home') renderHome();
        }
        if (!options.suppressCloudSync) {
            window.PalmPlaySync?.pushPlaylist?.(pl).then(() => window.PalmPlaySync?.pushPlaylistTracks?.(pl))
                .catch((e) => console.warn('Cloud batch track push', e));
        }
        return added;
    }

    let modalConfirmPrevDisplay = '';

    function closePlaylistPickerModal() {
        const container = document.getElementById('modal-container');
        const confirmBtn = document.getElementById('modal-confirm');
        const messageEl = document.getElementById('modal-message');
        if (confirmBtn) confirmBtn.style.display = modalConfirmPrevDisplay || '';
        if (messageEl) messageEl.innerHTML = '';
        if (container) container.style.display = 'none';
    }

    async function resolveImportedTrack(entry) {
        const rawName = String(entry.name || '').trim();
        const rawArtist = String(entry.artist || '').trim();
        const altName = String(entry.altName || '').trim();
        const altArtist = String(entry.altArtist || '').trim();
        const cleanName = cleanMetadataString(rawName);
        const cleanArtist = cleanMetadataString(rawArtist);
        const cleanAltName = altName ? cleanMetadataString(altName) : '';
        const cleanAltArtist = altArtist ? cleanMetadataString(altArtist) : '';

        // Extract first 4 significant keywords for last-resort fallback
        const keywordOnlyQuery = cleanName
            .split(/[\s\-\(\[&,]+/)
            .map(w => w.replace(/[^a-zA-Z0-9\u0900-\u097F]/g, '').trim())
            .filter(w => w.length > 1)
            .slice(0, 4)
            .join(' ');

        // 7-stage progressive query strategy:
        // 1. cleanTitle + cleanArtist  — most specific
        // 2. cleanTitle only           — handles missing/wrong artist
        // 3. altName + altArtist       — other ordering (catches YouTube Music Artist-first format)
        // 4. altName only              — alt title without artist
        // 5. rawName + rawArtist       — before cleaning (catches over-stripping)
        // 6. rawName only
        // 7. keyword-only              — last-resort for long/complex titles
        const seen = new Set();
        const queries = [
            `${cleanName} ${cleanArtist}`.trim(),
            cleanName,
            cleanAltName && cleanAltArtist ? `${cleanAltName} ${cleanAltArtist}`.trim() : '',
            cleanAltName || '',
            `${rawName} ${rawArtist}`.trim(),
            rawName,
            keywordOnlyQuery
        ].filter(q => {
            q = (q || '').trim();
            if (!q || seen.has(q)) return false;
            seen.add(q);
            return true;
        });

        // The item we score against — prefer the clean version, fall back to alt
        const scoreItem = {
            name: cleanName || cleanAltName || rawName,
            artist: cleanArtist || cleanAltArtist || rawArtist
        };
        // Also try scoring against the alternate interpretation
        const scoreItemAlt = altName ? {
            name: cleanAltName || altName,
            artist: cleanAltArtist || altArtist
        } : null;

        let bestCandidate = null;
        let bestCandidateScore = -1;

        for (const query of queries) {
            let tracks = await fetchCatalogTracks(query, 15);
            if (!tracks.length) continue;

            // Score against primary interpretation
            const picked = pickCuratedMatch(tracks, scoreItem);
            // Score against alternate interpretation (e.g. artist-first format)
            const pickedAlt = scoreItemAlt ? pickCuratedMatch(tracks, scoreItemAlt) : null;

            // Take the better of the two
            const best = (!pickedAlt || (picked?.score ?? 0) >= (pickedAlt?.score ?? 0)) ? picked : pickedAlt;

            if (best?.track) {
                if (best.score >= 0.82) return best.track;
                if (best.score > bestCandidateScore) {
                    bestCandidateScore = best.score;
                    bestCandidate = best.track;
                }
            }
        }

        if (bestCandidate && bestCandidateScore >= 0.35) return bestCandidate;
        return null;
    }

    async function importFromApps(rawText, playlistName) {
        const trimmed = String(rawText || '').trim();

        // Direct JioSaavn Link Import Support
        if (trimmed.startsWith('http') && (trimmed.includes('jiosaavn.com/') || trimmed.includes('saavn.com/'))) {
            let fetchPath = null;
            let isSingleSong = false;

            if (trimmed.includes('/featured/') || trimmed.includes('/playlist/')) {
                fetchPath = `/playlists?link=${encodeURIComponent(trimmed)}`;
            } else if (trimmed.includes('/album/')) {
                fetchPath = `/albums?link=${encodeURIComponent(trimmed)}`;
            } else if (trimmed.includes('/song/')) {
                fetchPath = `/songs?link=${encodeURIComponent(trimmed)}`;
                isSingleSong = true;
            }

            if (fetchPath) {
                showToast('Importing from JioSaavn link...', 'fa-spinner fa-spin');
                try {
                    const res = await fetch(`${MUSIC_CATALOG_API_BASE}${fetchPath}`, { signal: AbortSignal.timeout(10000) });
                    if (!res.ok) throw new Error('API request failed');
                    const body = await res.json();

                    if (body?.success && body?.data) {
                        let rawSongs = [];
                        let defaultName = '';

                        if (isSingleSong) {
                            rawSongs = Array.isArray(body.data) ? body.data : [body.data];
                            defaultName = rawSongs[0]?.name || 'Imported Song';
                        } else {
                            rawSongs = Array.isArray(body.data?.songs) ? body.data.songs : [];
                            defaultName = body.data?.name || 'Imported JioSaavn Playlist';
                        }

                        const resolvedTracks = rawSongs.map(parseCatalogSong).filter(Boolean);
                        if (!resolvedTracks.length) {
                            showToast('No playable tracks found in that link', 'fa-exclamation-triangle');
                            return;
                        }

                        const plName = (playlistName || '').trim() || defaultName;
                        const plIndex = await createUserPlaylist(plName);
                        if (plIndex < 0) return;

                        const added = await addTracksToUserPlaylistBatch(plIndex, resolvedTracks);
                        if (added > 0) {
                            showToast(`Imported ${added} tracks from JioSaavn link!`, 'fa-check-circle');
                            showPlaylist(plIndex);
                        } else {
                            showToast('Failed to add tracks to playlist', 'fa-exclamation-triangle');
                        }
                        return;
                    }
                } catch (err) {
                    console.error('Failed to import from JioSaavn link:', err);
                    showToast('Could not load JioSaavn link', 'fa-exclamation-triangle');
                    return;
                }
            }
        }

        // Fallback: CSV or copy-pasted list text parsing — supports up to 500 songs
        const entries = parseImportedTrackEntries(rawText).slice(0, 500);
        if (!entries.length) {
            showToast('Paste track list text, CSV, or a JioSaavn link first', 'fa-file-import');
            return;
        }

        const plName = (playlistName || '').trim() || `Imported ${new Date().toLocaleDateString()}`;
        const plIndex = await createUserPlaylist(plName);
        if (plIndex < 0) return;

        const containerEl = document.getElementById('import-progress-container');
        const textEl = document.getElementById('import-progress-text');
        const percentEl = document.getElementById('import-progress-percent');
        const barEl = document.getElementById('import-progress-bar');
        
        if (containerEl) {
            containerEl.style.display = 'block';
            if (barEl) barEl.style.width = '0%';
            if (textEl) textEl.textContent = `Matching tracks... 0/${entries.length}`;
            if (percentEl) percentEl.textContent = '0%';
        }
        
        showToast(`Matching ${entries.length} tracks...`, 'fa-spinner fa-spin');

        const concurrencyLimit = 6;
        const resolvedTracks = new Array(entries.length).fill(null);
        const missedEntries = [];
        let cursor = 0;
        let resolved = 0;

        const updateProgress = () => {
            const totalDone = resolved + missedEntries.length;
            const percentage = Math.floor((totalDone / entries.length) * 100);
            
            if (textEl) textEl.textContent = `Matching tracks... ${totalDone}/${entries.length}`;
            if (percentEl) percentEl.textContent = `${percentage}%`;
            if (barEl) barEl.style.width = `${percentage}%`;
            
            if (totalDone % 5 === 0) {
                showToast(`Matching... ${totalDone}/${entries.length}`, 'fa-spinner fa-spin');
            }
        };

        const workers = Array.from({ length: Math.min(concurrencyLimit, entries.length) }, async () => {
            while (cursor < entries.length) {
                const index = cursor++;
                const entry = entries[index];
                try {
                    const match = await resolveImportedTrack(entry);
                    resolvedTracks[index] = match;
                    if (match) {
                        resolved++;
                    } else {
                        missedEntries.push(entry.name || entry.query || '?');
                    }
                    updateProgress();
                } catch (e) {
                    console.warn('Failed to resolve entry:', entry, e);
                    missedEntries.push(entry.name || '?');
                    updateProgress();
                }
            }
        });
        await Promise.all(workers);

        const finalTracks = resolvedTracks.filter(Boolean);
        const missCount = missedEntries.length;

        const added = await addTracksToUserPlaylistBatch(plIndex, finalTracks);
        
        if (textEl) textEl.textContent = 'Import complete!';
        if (barEl) barEl.style.width = '100%';
        if (percentEl) percentEl.textContent = '100%';
        
        if (added > 0) {
            if (missCount === 0) {
                showToast(`✓ All ${added} tracks imported successfully!`, 'fa-check-circle');
            } else {
                showToast(`Imported ${added}/${entries.length} tracks. ${missCount} not found in catalog.`, 'fa-check-circle');
                if (missCount > 0) {
                    console.info('[Import] Songs not found in catalog:', missedEntries);
                }
            }
            showPlaylist(plIndex);
        } else {
            showToast('Could not import tracks from that list', 'fa-exclamation-triangle');
        }
    }

    function showImportFromAppsModal() {
        if (!isUserLoggedIn()) {
            showToast('Log in to import playlists', 'fa-user-lock');
            ppRoutes().go('login');
            return;
        }

        const container = document.getElementById('modal-container');
        const titleEl = document.getElementById('modal-title');
        const messageEl = document.getElementById('modal-message');
        const inputEl = document.getElementById('modal-input');
        const confirmBtn = document.getElementById('modal-confirm');
        const cancelBtn = document.getElementById('modal-cancel');
        if (!container || !titleEl || !messageEl || !inputEl || !confirmBtn || !cancelBtn) return;

        titleEl.textContent = 'Import Playlists & Music';
        messageEl.innerHTML = `
            <div class="import-apps-panel">
                <p>Paste a JioSaavn playlist/album/song URL directly for a 1-click import, or upload/paste a track list text.</p>
                <div class="import-manual-wrap" id="import-manual-wrap">
                    <p class="import-divider"><span>recommended</span></p>
                    <textarea id="import-tracks-text" class="import-tracks-text" placeholder="Paste JioSaavn link (e.g., https://www.jiosaavn.com/featured/...) OR paste exported CSV/text list here."></textarea>
                    
                    <div id="import-progress-container" style="display: none; margin-top: 15px; background: rgba(0,0,0,0.2); padding: 12px; border-radius: 8px;">
                        <div style="display: flex; justify-content: space-between; font-size: 0.85rem; color: var(--text-muted); margin-bottom: 8px;">
                            <span id="import-progress-text">Starting import...</span>
                            <span id="import-progress-percent">0%</span>
                        </div>
                        <div style="width: 100%; height: 6px; background: rgba(255, 255, 255, 0.1); border-radius: 3px; overflow: hidden;">
                            <div id="import-progress-bar" style="width: 0%; height: 100%; background: #ff4d4d; transition: width 0.3s ease;"></div>
                        </div>
                    </div>

                    <button type="button" class="import-tmm-btn" id="open-tmm-btn"><i class="fas fa-external-link-alt"></i> Open TuneMyMusic Fallback</button>
                    <label class="import-file-label">
                        <input type="file" id="import-tracks-file" accept=".txt,.csv,text/plain,text/csv">
                        <i class="fas fa-file-upload"></i> Load TXT/CSV file
                    </label>
                </div>
            </div>
        `;
        inputEl.style.display = 'block';
        inputEl.value = `Imported from Apps ${new Date().toLocaleDateString()}`;
        inputEl.placeholder = 'Playlist name';
        confirmBtn.style.display = 'inline-flex';
        confirmBtn.textContent = 'Import';
        cancelBtn.textContent = 'Cancel';
        container.style.display = 'flex';

        const openTuneMyMusic = () => window.open('https://www.tunemymusic.com/', '_blank', 'noopener,noreferrer');

        const openTmm = document.getElementById('open-tmm-btn');
        openTmm?.addEventListener('click', (e) => {
            e.preventDefault();
            openTuneMyMusic();
        });
        const tracksTextEl = document.getElementById('import-tracks-text');
        const fileEl = document.getElementById('import-tracks-file');
        fileEl?.addEventListener('change', async (e) => {
            const file = e.target?.files?.[0];
            if (!file) return;
            const text = await file.text();
            if (tracksTextEl) tracksTextEl.value = text;
        });

        confirmBtn.onclick = async () => {
            const raw = tracksTextEl?.value || '';
            const plName = inputEl.value || '';
            confirmBtn.disabled = true;
            confirmBtn.textContent = 'Importing...';
            await importFromApps(raw, plName);
            container.style.display = 'none';
            confirmBtn.disabled = false;
            confirmBtn.textContent = 'Confirm';
            inputEl.style.display = 'none';
            messageEl.textContent = '';
        };
        cancelBtn.onclick = () => {
            container.style.display = 'none';
            inputEl.style.display = 'none';
            confirmBtn.textContent = 'Confirm';
            cancelBtn.textContent = 'Cancel';
            messageEl.textContent = '';
        };
    }

    function showAddToPlaylistPicker(rawTrack) {
        const track = normalizeStreamTrack(rawTrack);
        if (!isUserLoggedIn()) {
            showToast('Log in to save playlists', 'fa-user-lock');
            ppRoutes().go('login');
            return;
        }

        const container = document.getElementById('modal-container');
        const titleEl = document.getElementById('modal-title');
        const messageEl = document.getElementById('modal-message');
        const inputEl = document.getElementById('modal-input');
        const confirmBtn = document.getElementById('modal-confirm');
        const cancelBtn = document.getElementById('modal-cancel');

        if (!container || !messageEl) return;

        modalConfirmPrevDisplay = confirmBtn?.style.display || '';
        if (confirmBtn) confirmBtn.style.display = 'none';
        if (inputEl) inputEl.style.display = 'none';

        titleEl.textContent = 'Add to playlist';
        messageEl.innerHTML = '';

        const sub = document.createElement('p');
        sub.className = 'playlist-picker-track';
        sub.textContent = `${track.name} — ${track.artist}`;
        messageEl.appendChild(sub);

        const list = document.createElement('div');
        list.className = 'playlist-picker-list';

        const userPls = playlists.filter(isUserPlaylist);
        if (!userPls.length) {
            const empty = document.createElement('p');
            empty.className = 'playlist-picker-empty';
            empty.textContent = 'No playlists yet. Create one below.';
            messageEl.appendChild(empty);
        }

        userPls.forEach((pl) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'playlist-picker-item';
            btn.innerHTML = `<i class="fas fa-music"></i><span>${escapeHtml(pl.name)}</span><small>${pl.tracks.length} tracks</small>`;
            btn.onclick = async () => {
                const idx = playlists.findIndex(p => p.id === pl.id);
                await addTrackToUserPlaylist(idx, track);
                closePlaylistPickerModal();
            };
            list.appendChild(btn);
        });

        const newBtn = document.createElement('button');
        newBtn.type = 'button';
        newBtn.className = 'playlist-picker-item playlist-picker-new';
        newBtn.innerHTML = '<i class="fas fa-plus"></i><span>New playlist</span>';
        newBtn.onclick = () => {
            closePlaylistPickerModal();
            showModal('New playlist', 'Choose a name:', async (name) => {
                const idx = await createUserPlaylist(name);
                if (idx >= 0) await addTrackToUserPlaylist(idx, track);
            }, true, '');
        };
        list.appendChild(newBtn);
        messageEl.appendChild(list);

        cancelBtn.onclick = () => closePlaylistPickerModal();
        container.style.display = 'flex';
    }

    window.showAddToPlaylistPicker = showAddToPlaylistPicker;

    window.getCurrentPalmPlayTrack = () => {
        if (state.currentPlaylistIndex < 0) return null;
        const track = playlists[state.currentPlaylistIndex]?.tracks?.[state.currentTrackIndex];
        if (!track) return null;
        return {
            track,
            plIndex: state.currentPlaylistIndex,
            tIndex: state.currentTrackIndex,
            isPlaying: state.isPlaying,
            isShuffle: state.isShuffle,
            repeatMode: state.repeatMode,
            currentTime: audio.currentTime,
            duration: audio.duration
        };
    };

    async function fetchTrackLyrics(trackName, artistName, durationSec) {
        const name = (trackName || '').trim();
        const artist = (artistName || '').trim();
        if (!name || !artist) return null;

        try {
            const params = new URLSearchParams({
                track_name: name,
                artist_name: artist
            });
            if (durationSec && isFinite(durationSec)) {
                params.set('duration', String(Math.round(durationSec)));
            }
            const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
                signal: AbortSignal.timeout(7000)
            });
            if (!res.ok) return null;
            const data = await res.json();
            const text = data.syncedLyrics || data.plainLyrics || data.instrumentalLyrics;
            return typeof text === 'string' && text.trim() ? text.trim() : null;
        } catch (e) {
            console.warn('Lyrics fetch failed', e);
            return null;
        }
    }

    window.fetchTrackLyrics = fetchTrackLyrics;

    function attachCardActions(card, track, plIndex, tIdx, options = {}) {
        card.classList.add('card--has-menu');
        const menu = document.createElement('button');
        menu.type = 'button';
        menu.className = 'card-more-btn';
        menu.setAttribute('aria-label', 'Song options');
        menu.innerHTML = '<i class="fas fa-ellipsis-h"></i>';
        menu.onclick = (e) => {
            e.stopPropagation();
            showAddToPlaylistPicker(track);
        };
        card.appendChild(menu);

        if (options.showFeedback) {
            const actions = document.createElement('div');
            actions.className = 'card-feedback-actions';
            actions.innerHTML = `
                <button type="button" class="card-feedback-btn" data-fb="boost" aria-label="Recommend more like this"><i class="fas fa-thumbs-up"></i> More like this</button>
                <button type="button" class="card-feedback-btn" data-fb="hide" aria-label="Not interested"><i class="fas fa-ban"></i> Not interested</button>
            `;
            actions.querySelectorAll('.card-feedback-btn').forEach((btn) => {
                btn.onclick = (e) => {
                    e.stopPropagation();
                    const mode = btn.getAttribute('data-fb');
                    if (mode) applyTrackFeedback(track, mode);
                };
            });
            card.appendChild(actions);
        }
    }

    function createLangTrackCard(track, plIndex, tIdx) {
        const card = document.createElement('div');
        card.className = 'lang-track-card card--has-menu';
        const playsLabel = formatPlays(track.plays);
        card.innerHTML = `
            <div class="lang-track-art" style="background-image: url('${escapeHtml(track.art || DEFAULT_ART_URL)}')">
                <div class="play-btn-overlay"><i class="fas fa-play"></i></div>
                ${playsLabel ? `<span class="plays-badge"><i class="fas fa-headphones" style="margin-right:3px"></i>${playsLabel}</span>` : ''}
            </div>
            <div class="lang-track-name">${escapeHtml(track.name)}</div>
            <div class="lang-track-artist">${escapeHtml(track.artist)}</div>
        `;
        card.onclick = () => playTrack(plIndex, tIdx);
        attachCardActions(card, track, plIndex, tIdx);
        return card;
    }

    function createTrackCard(track, plIndex, tIdx, options = {}) {
        const card = document.createElement('div');
        card.className = 'card catalog-card';
        card.dataset.plIdx = plIndex;
        card.dataset.tIdx = tIdx;
        const art = track.art || DEFAULT_ART_URL;
        card.innerHTML = `
            <div class="card-image">
                <img class="card-img" src="${escapeHtml(art)}" alt="" loading="lazy" decoding="async">
                <div class="play-btn-overlay"><i class="fas fa-play"></i></div>
            </div>
            <div class="card-title">${escapeHtml(track.name)}</div>
            <div class="card-desc">${buildTrackMetaLine(track)}</div>
        `;
        card.onclick = (e) => {
            if (e.target.closest('.meta-link, .card-more-btn, .card-feedback-btn')) return;
            playTrack(plIndex, tIdx);
        };
        attachCardActions(card, track, plIndex, tIdx, options);
        return card;
    }

    // Card artwork uses native <img loading="lazy">: each home page has 60+ cards,
    // and downloading every cover up-front (including far-off rows) competes with
    // the audio stream and the visible cards for bandwidth. The browser itself
    // decides when an image is near the screen — no JS observer to go wrong.

    function appendHomeSection(parent, title, subtitle, variant) {
        const section = document.createElement('section');
        section.className = variant ? `home-section home-section--${variant}` : 'home-section';
        const badge = variant === 'spotlight' ? '<span class="home-section-badge"><i class="fas fa-star"></i> Made for you</span>' : '';
        section.innerHTML = `
            <div class="home-section-head">
                <div>
                    ${badge}
                    <h3 class="home-section-title">${escapeHtml(title)}</h3>
                    ${subtitle ? `<p class="home-section-sub">${escapeHtml(subtitle)}</p>` : ''}
                </div>
            </div>
            <div class="home-section-grid card-grid"></div>
        `;
        parent.appendChild(section);
        return section.querySelector('.home-section-grid');
    }

    function renderTrackRow(parent, title, subtitle, tracks, playlistId, options = {}) {
        if (!tracks?.length) return;
        const organizedTracks = organizeTracksForSelection(tracks, tracks.length);
        const grid = appendHomeSection(parent, title, subtitle, options.variant);
        const plIndex = upsertTempPlaylist(playlistId, title, organizedTracks);
        organizedTracks.forEach((track, tIdx) => grid.appendChild(createTrackCard(track, plIndex, tIdx, options.cardOptions)));
    }

    // Bright, tappable mood tiles surfaced directly on Home (Gaana/Wynk-style
    // 1-tap browsing) — icons/gradients come from the shared PALMPLAY_MOODS
    // taxonomy also used by Explore's language mood pages.
    function renderHomeMoodTiles(parent) {
        const section = document.createElement('section');
        section.className = 'home-section home-mood-section';
        const tilesHtml = HOME_MOOD_PICKS.map((mood) => {
            const m = PALMPLAY_MOODS[mood] || {};
            return `<div class="genre-browse-card home-mood-tile" style="background:${m.grad || 'linear-gradient(135deg,#666,#333)'}" data-mood="${escapeHtml(mood)}">
                <i class="fas ${m.icon || 'fa-music'} genre-card-icon"></i>
                <span class="genre-card-label">${escapeHtml(mood)}</span>
            </div>`;
        }).join('');
        section.innerHTML = `
            <div class="home-section-head">
                <div>
                    <h3 class="home-section-title">Set the mood</h3>
                    <p class="home-section-sub">One tap to a playlist</p>
                </div>
            </div>
            <div class="genre-browse-grid home-mood-grid">${tilesHtml}</div>
            <div class="card-grid home-mood-results" id="home-mood-results" style="display:none;"></div>
        `;
        parent.appendChild(section);

        const resultsGrid = section.querySelector('#home-mood-results');
        const loadMood = async (tile, mood) => {
            section.querySelectorAll('.home-mood-tile').forEach((t) => t.classList.remove('home-mood-tile--active'));
            tile.classList.add('home-mood-tile--active');
            resultsGrid.style.display = 'grid';
            resultsGrid.innerHTML = skeletonCardGrid(6);
            resultsGrid.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            try {
                const tracks = await fetchCatalogTracks(mood, 12);
                if (state.currentView !== 'home') return;
                if (!tracks.length) {
                    resultsGrid.innerHTML = `<p style="grid-column:1/-1; color:var(--text-subdued); padding:20px;">No ${escapeHtml(mood)} tracks found.</p>`;
                    return;
                }
                const plIndex = upsertTempPlaylist(`home_mood_${mood}`, `${mood} Mix`, tracks);
                resultsGrid.innerHTML = '';
                tracks.forEach((track, tIdx) => resultsGrid.appendChild(createTrackCard(track, plIndex, tIdx)));
            } catch (e) {
                showErrorState(resultsGrid, {
                    icon: 'fa-cloud-download-alt',
                    title: 'Could not load tracks',
                    message: navigator.onLine ? 'Try again in a moment.' : 'You appear to be offline.',
                    onRetry: () => loadMood(tile, mood)
                });
            }
        };
        section.querySelectorAll('.home-mood-tile').forEach((tile) => {
            tile.addEventListener('click', () => loadMood(tile, tile.getAttribute('data-mood')));
        });
    }

    function normalizeTitleKey(name) {
        return String(name || '')
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function primaryArtistKey(artist) {
        return String(artist || '')
            .split(',')[0]
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim() || 'unknown';
    }

    function organizeTracksForSelection(tracks, limit = 20) {
        const uniq = [];
        const seen = new Set();
        tracks.forEach((track) => {
            const key = `${normalizeTitleKey(track.name)}::${primaryArtistKey(track.artist)}`;
            if (!seen.has(key)) {
                seen.add(key);
                uniq.push(track);
            }
        });

        const buckets = new Map();
        uniq.forEach((track) => {
            const key = primaryArtistKey(track.artist);
            if (!buckets.has(key)) buckets.set(key, []);
            buckets.get(key).push(track);
        });

        const keys = Array.from(buckets.keys()).sort((a, b) => buckets.get(b).length - buckets.get(a).length);
        const organized = [];
        let guard = 0;
        while (organized.length < uniq.length && guard < 2000) {
            guard += 1;
            let progressed = false;
            for (const key of keys) {
                const bucket = buckets.get(key);
                if (!bucket?.length) continue;
                const next = bucket.shift();
                const last = organized[organized.length - 1];
                if (last && primaryArtistKey(last.artist) === key && bucket.length) {
                    bucket.push(next);
                    continue;
                }
                organized.push(next);
                progressed = true;
                if (organized.length >= uniq.length) break;
            }
            if (!progressed) {
                keys.forEach((k) => {
                    const bucket = buckets.get(k) || [];
                    while (bucket.length) organized.push(bucket.shift());
                });
            }
        }
        return organized.slice(0, limit);
    }

    function renderHomeLoginBanner(parent) {
        const banner = document.createElement('div');
        banner.className = 'home-login-banner';
        banner.innerHTML = `
            <div class="home-login-banner-text">
                <strong>Save playlists & likes</strong>
                <span>Sign in to sync playlists and likes across devices.</span>
            </div>
            <div class="home-login-banner-actions">
                <button type="button" class="upgrade-btn home-login-btn" data-pp-login>Log in</button>
                <button type="button" class="upgrade-btn home-signup-btn" data-pp-signup>Sign up</button>
            </div>
        `;
        banner.querySelector('[data-pp-login]').onclick = () => ppRoutes().go('login');
        banner.querySelector('[data-pp-signup]').onclick = () => ppRoutes().go('signup');
        parent.appendChild(banner);
    }

    function renderHomeQuickActions(parent) {
        const row = document.createElement('div');
        row.className = 'home-quick-actions';
        const actions = [
            { label: 'Explore all music', icon: 'fa-compass', onClick: () => ppRoutes().go('explore') },
            { label: 'Your Library', icon: 'fa-layer-group', onClick: () => window.PalmPlayNav?.go('library') }
        ];
        actions.forEach((a) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'home-quick-chip';
            btn.innerHTML = `<i class="fas ${a.icon}"></i> ${escapeHtml(a.label)}`;
            btn.onclick = a.onClick;
            row.appendChild(btn);
        });
        const wrap = document.createElement('section');
        wrap.className = 'home-section home-section--compact';
        wrap.innerHTML = '<h3 class="home-section-title">Jump in</h3>';
        wrap.appendChild(row);
        parent.appendChild(wrap);
    }

    function renderHomeLibrarySection(parent, savedUser) {
        const userPlaylists = playlists.filter(pl => isUserPlaylist(pl) && pl.tracks?.length);
        if (userPlaylists.length === 0) {
            const empty = document.createElement('section');
            empty.className = 'home-section home-library-hint';
            empty.innerHTML = `
                <h3 class="home-section-title">Your collection</h3>
                <p>Add music from your device with the <strong><i class="fas fa-plus"></i></strong> button in the sidebar, or save tracks from Discover.</p>
            `;
            parent.appendChild(empty);
            return;
        }

        const grid = appendHomeSection(parent, 'Your playlists', `${userPlaylists.length} on this device`);
        grid.style.display = 'grid';
        playlists.forEach((pl, index) => {
            if (!isUserPlaylist(pl) || !pl.tracks?.length) return;
            const card = document.createElement('div');
            card.className = 'card';
            const art = pl.tracks[0]?.art || DEFAULT_ART_URL;
            card.innerHTML = `
                <div class="card-image" style="background-image: url('${escapeHtml(art)}')">
                    <div class="play-btn-overlay"><i class="fas fa-play"></i></div>
                </div>
                <div class="card-title">${escapeHtml(pl.name)}</div>
                <div class="card-desc">${pl.tracks.length} songs</div>
            `;
            card.onclick = () => showPlaylist(index);
            grid.appendChild(card);
        });
    }

    function renderLikedPreview(parent) {
        const preview = likedSongs.slice(0, 8).map(ls => ({
            id: ls.id,
            name: ls.trackName,
            artist: ls.artist,
            album: ls.album,
            duration: ls.duration,
            url: ls.url,
            art: ls.art || DEFAULT_ART_URL
        })).filter(t => t.url);

        if (!preview.length) return;

        const section = document.createElement('section');
        section.className = 'home-section';
        const head = document.createElement('div');
        head.className = 'home-section-head';
        head.innerHTML = `
            <div>
                <h3 class="home-section-title">Liked songs</h3>
                <p class="home-section-sub">Your favorites</p>
            </div>
        `;
        const seeAll = document.createElement('button');
        seeAll.type = 'button';
        seeAll.className = 'home-section-link';
        seeAll.textContent = 'See all';
        seeAll.onclick = () => {
            const item = document.querySelector('.liked-songs-item');
            if (item) item.click();
            else showLikedSongs();
        };
        head.appendChild(seeAll);
        section.appendChild(head);

        const grid = document.createElement('div');
        grid.className = 'home-section-grid card-grid';
        const plIndex = upsertTempPlaylist('home_liked_preview', 'Liked songs', preview);
        preview.forEach((track, tIdx) => grid.appendChild(createTrackCard(track, plIndex, tIdx)));
        section.appendChild(grid);
        parent.appendChild(section);
    }

    function paintHomeFeed(feed, options = {}) {
        const savedUser = getSavedUser();
        const isLoggedIn = isUserLoggedIn();
        const history = getPlayHistory().slice(0, 12);

        cardGrid.innerHTML = '';

        if (!isLoggedIn) renderHomeLoginBanner(cardGrid);

        if (history.length) {
            renderTrackRow(cardGrid, 'Recently played', 'Jump back in', history, 'home_continue', { variant: 'continue' });
        }

        if (options.forYouTracks?.length) {
            renderTrackRow(
                cardGrid,
                'For you',
                'Based on your listens, likes, and feedback',
                options.forYouTracks,
                'home_for_you',
                { variant: 'spotlight', cardOptions: { showFeedback: true } }
            );
        }

        renderHomeMoodTiles(cardGrid);

        if (options.pendingTrending && !feed.trending?.length) {
            appendHomeSection(cardGrid, 'Trending Songs', 'Popular on PalmPlay').innerHTML = skeletonCardGrid(6);
        } else {
            renderTrackRow(cardGrid, 'Trending Songs', 'Popular on PalmPlay', feed.trending, 'home_trending');
        }
        renderTrackRow(cardGrid, 'Top Artists', 'Discover new artists', feed.artists, 'home_artists');
        renderTrackRow(cardGrid, 'Top Albums', 'Binge listen', feed.albums, 'home_albums');
        renderTrackRow(cardGrid, 'All Music', 'More to explore', feed.allMusic, 'home_all');
        renderTrackRow(cardGrid, 'Fresh picks', 'Curated for you — refreshes daily', feed.picks, 'home_picks', { variant: 'spotlight' });

        renderHomeQuickActions(cardGrid);

        if (isLoggedIn) {
            renderLikedPreview(cardGrid);
            renderHomeLibrarySection(cardGrid, savedUser);
        }
    }

    function loadHomeForYouRow(feed) {
        const history = getPlayHistory().slice(0, 12);
        fetchForYouTracks(feed, history)
            .then((forYouTracks) => {
                if (state.currentView !== 'home' || !forYouTracks?.length) return;
                const existing = cardGrid.querySelector('[data-home-section="for-you"]');
                if (existing) return;
                const section = document.createElement('section');
                section.className = 'home-section home-section--spotlight';
                section.setAttribute('data-home-section', 'for-you');
                section.innerHTML = `
                    <div class="home-section-head">
                        <div>
                            <span class="home-section-badge"><i class="fas fa-star"></i> Made for you</span>
                            <h3 class="home-section-title">For you</h3>
                            <p class="home-section-sub">Based on your listens, likes, and feedback</p>
                        </div>
                    </div>
                    <div class="home-section-grid card-grid"></div>
                `;
                const grid = section.querySelector('.home-section-grid');
                const organizedTracks = organizeTracksForSelection(forYouTracks, forYouTracks.length);
                const plIndex = upsertTempPlaylist('home_for_you', 'For you', organizedTracks);
                organizedTracks.forEach((track, tIdx) => {
                    grid.appendChild(createTrackCard(track, plIndex, tIdx, { showFeedback: true }));
                });
                const anchor = cardGrid.querySelector('.home-section--continue') || cardGrid.querySelector('.home-login-banner');
                if (anchor) anchor.insertAdjacentElement('afterend', section);
                else cardGrid.prepend(section);
            })
            .catch((e) => console.warn('For You generation failed', e));
    }

    async function renderHome() {
        document.body.classList.remove('lang-view-active');
        state.currentView = 'home';
        document.body.classList.toggle('view-explore', ppRoutes().isExplorePage());
        setHeaderSearchVisible(false);
        viewHeader.style.display = 'block';
        greetingEl.style.display = 'block';
        if (exploreHero) exploreHero.style.display = 'none';
        if (categoryChips) categoryChips.style.display = 'none';

        const isExplore = ppRoutes().isExplorePage();

        if (isExplore) {
            renderExplore();
            return;
        }

        header.style.backgroundColor = 'transparent';
        const savedUser = getSavedUser();
        const isLoggedIn = isUserLoggedIn();

        greetingEl.className = 'greeting';
        greetingEl.textContent = isLoggedIn
            ? `Good ${getTimeGreeting()}, ${savedUser.name || 'Listener'}`
            : `Good ${getTimeGreeting()}! Welcome to PalmPlay`;
        if (sectionTitleEl) sectionTitleEl.textContent = 'Listen now';

        // Pre-populate hero banner with the last played song — never show empty black
        (function seedHeroBanner() {
            const heroArtEl = document.getElementById('home-hero-art');
            const heroBlurEl = document.getElementById('home-hero-blur');
            const heroSubEl = document.querySelector('.home-hero-sub');
            if (!heroBlurEl) return;

            // First check if a song is actively playing
            const activeArt = document.querySelector('.album-art')?.style.backgroundImage;
            const activeName = document.querySelector('.track-name')?.textContent;
            if (activeArt && activeName && activeName !== 'Select a song') {
                if (heroArtEl) { heroArtEl.style.backgroundImage = activeArt; heroArtEl.style.display = 'block'; }
                heroBlurEl.style.backgroundImage = activeArt;
                heroBlurEl.style.filter = 'blur(40px) saturate(180%)';
                heroBlurEl.style.opacity = '0.7';
                heroBlurEl.style.transform = 'scale(1.15)';
                if (heroSubEl && activeName) heroSubEl.textContent = `Last played: ${activeName}`;
                return;
            }

            // Fallback to last entry in play history
            const history = getPlayHistory();
            const last = history[0];
            if (!last?.art) return;

            const artUrl = `url("${last.art.replace(/"/g, '\\"')}")`;
            if (heroArtEl) { heroArtEl.style.backgroundImage = artUrl; heroArtEl.style.display = 'block'; }
            heroBlurEl.style.backgroundImage = artUrl;
            heroBlurEl.style.filter = 'blur(40px) saturate(180%)';
            heroBlurEl.style.opacity = '0.7';
            heroBlurEl.style.transform = 'scale(1.15)';
            if (heroSubEl) heroSubEl.textContent = `Last played: ${last.name}`;
        })();

        cardGrid.className = 'card-grid home-feed';
        cardGrid.style.display = 'block';

        const cachedFeed = readHomeFeedCache();
        if (cachedFeed) {
            paintHomeFeed(cachedFeed);
            loadHomeForYouRow(cachedFeed);
            if (getHomeFeedCacheAgeMs() > 45000) {
                fetchHomeFeed()
                    .then((fresh) => {
                        if (state.currentView !== 'home' || !fresh) return;
                        paintHomeFeed(fresh);
                        loadHomeForYouRow(fresh);
                    })
                    .catch((e) => console.warn('Home feed refresh failed', e));
            }
            return;
        }

        cardGrid.innerHTML = `<div class="home-loading">${skeletonCardGrid(6)}</div>`;
        const feed = await fetchHomeFeed((partial) => {
            // Quick rows are ready: show them now, with a placeholder where the
            // (slower) Trending row will land so nothing jumps when it arrives.
            if (state.currentView !== 'home') return;
            paintHomeFeed(partial, { pendingTrending: true });
        });
        if (state.currentView !== 'home') return;
        paintHomeFeed(feed);
        loadHomeForYouRow(feed);
    }

    // Unified Explore page: language-first browsing (primary), mood/genre chips
    // (secondary), and a trending row — merges what used to be a separate flat
    // "Explore" genre browser and a "Discover" search hub into one page.
    async function renderExplore() {
        document.body.classList.remove('lang-view-active');
        state.currentView = 'explore';
        document.body.classList.add('view-explore');   // hides the Home hero banner (shared page shell)
        setHeaderSearchVisible(true);
        if (viewHeader) viewHeader.style.display = 'none';
        if (exploreHero) exploreHero.style.display = 'none';
        if (categoryChips) categoryChips.style.display = 'none';
        greetingEl && (greetingEl.style.display = 'none');
        header.style.backgroundColor = 'transparent';
        cardGrid.innerHTML = '';
        cardGrid.className = 'card-grid';
        cardGrid.style.display = 'block';

        // Flatten local tracks for the "Your Library" section shown while searching
        const allTracks = [];
        playlists.forEach((pl, plIdx) => {
            if (!pl.isTemporary) {
                pl.tracks.forEach((t, tIdx) => {
                    allTracks.push({ ...t, plIdx, tIdx });
                });
            }
        });

        const hub = document.createElement('div');
        hub.className = 'search-discovery-hub';

        const quickSearches = ['Lofi Beats', 'Hip Hop', 'Chill Vibes', 'Electronic', 'R&B Soul', 'Indie', 'Jazz', 'Ambient', 'Rock', 'Acoustic'];
        const chipsHtml = quickSearches.map(q =>
            `<button class="quick-chip" onclick="document.querySelector('.premium-search-input').value='${q}'; document.querySelector('.premium-search-input').dispatchEvent(new Event('input'));">
                <i class="fas fa-search" style="margin-right:6px; font-size:10px; opacity:0.6"></i>${q}
            </button>`
        ).join('');

        // Language browse cards — the primary way to explore PalmPlay's catalog
        const languages = [
            { name: 'Hindi',      script: 'हि', grad: 'linear-gradient(135deg, #F97316, #DC2626)',  moods: ['Romantic', 'Party', 'Chill', 'Devotional', 'Workout', 'Sad'] },
            { name: 'Tamil',      script: 'த',  grad: 'linear-gradient(135deg, #8B5CF6, #6366F1)',  moods: ['Romantic', 'Kuthu', 'Melody', 'Devotional', 'Mass', 'Chill'] },
            { name: 'Telugu',     script: 'తె', grad: 'linear-gradient(135deg, #EC4899, #BE185D)',  moods: ['Romantic', 'Party', 'Melody', 'Devotional', 'Mass', 'Chill'] },
            { name: 'Kannada',    script: 'ಕ',  grad: 'linear-gradient(135deg, #10B981, #059669)',  moods: ['Romantic', 'Party', 'Melody', 'Devotional', 'Chill', 'Folk'] },
            { name: 'Malayalam',  script: 'മ',  grad: 'linear-gradient(135deg, #06B6D4, #0284C7)',  moods: ['Romantic', 'Chill', 'Melody', 'Devotional', 'Folk', 'Party'] },
            { name: 'Punjabi',    script: 'ਪੰ', grad: 'linear-gradient(135deg, #EAB308, #CA8A04)',  moods: ['Bhangra', 'Party', 'Romantic', 'Chill', 'Workout', 'Sad'] },
            { name: 'English',    script: 'En', grad: 'linear-gradient(135deg, #3B82F6, #1D4ED8)',  moods: ['Pop', 'Hip-Hop', 'Rock', 'Chill', 'R&B', 'EDM'] },
            { name: 'Korean',     script: '한', grad: 'linear-gradient(135deg, #E879F9, #A855F7)',  moods: ['K-Pop', 'Ballad', 'Hip-Hop', 'R&B', 'Chill', 'Dance'] },
            { name: 'Spanish',    script: 'Es', grad: 'linear-gradient(135deg, #EF4444, #B91C1C)',  moods: ['Reggaeton', 'Latin Pop', 'Bachata', 'Chill', 'Party', 'Romantic'] },
            { name: 'Arabic',     script: 'عر', grad: 'linear-gradient(135deg, #D97706, #92400E)',  moods: ['Pop', 'Classic', 'Chill', 'Romantic', 'Party', 'Folk'] },
        ];
        window._palmplayLanguages = languages; // expose for renderLanguagePage

        const langCards = languages.map((l, idx) =>
            `<div class="genre-browse-card" style="background: ${l.grad}" onclick="window._openLanguagePage(${idx})">
                <span class="lang-script-char">${l.script}</span>
                <span class="genre-card-label">${l.name}</span>
            </div>`
        ).join('');

        // Secondary mood/genre filter — one chip row, results load into their own grid.
        // Deliberately curated + popularity-ordered rather than every PALMPLAY_MOODS
        // key alphabetically: 24 chips (Bachata/Ballad/Bhangra/Classic... before Pop
        // or Party) buries what people actually tap. Language-specific moods are
        // already reachable one level down via the language tiles above.
        const exploreCategories = ['Trending', 'Pop', 'Hip-Hop', 'Chill', 'Romantic', 'Workout', 'Party', 'Devotional'];
        const categoryChipsHtml = exploreCategories.map((c, i) =>
            `<button type="button" class="chip explore-chip${i === 0 ? ' active' : ''}" data-genre="${escapeHtml(c)}">${escapeHtml(c)}</button>`
        ).join('');

        hub.innerHTML = `
            <div class="search-hero-section">
                <div class="search-hero-visual">
                    <canvas id="search-visualizer" width="600" height="200"></canvas>
                </div>
                <div class="search-hero-text">
                    <h2>Explore Something New</h2>
                    <p>Search across millions of songs — browse by language, mood, and genre</p>
                </div>
            </div>

            <div class="quick-chips-row">
                <span style="color:var(--text-subdued); font-size:13px; margin-right:8px; white-space:nowrap;">Try:</span>
                ${chipsHtml}
            </div>

            ${renderRecentSearchesHtml()}

            <h3 class="browse-section-title"><i class="fas fa-globe" style="color:var(--primary); margin-right:8px;"></i>Browse by Language</h3>
            <div class="genre-browse-grid">
                ${langCards}
            </div>

            <h3 class="browse-section-title" style="margin-top:24px;"><i class="fas fa-music" style="color:var(--primary); margin-right:8px;"></i>Browse by Mood &amp; Genre</h3>
            <div class="category-chips explore-category-chips">
                ${categoryChipsHtml}
            </div>
            <div class="card-grid explore-genre-grid" id="explore-genre-grid" style="display:grid;">
                ${skeletonCardGrid(8)}
            </div>

            <h3 class="browse-section-title" style="margin-top:32px;">
                <i class="fas fa-fire" style="color:var(--primary); margin-right:8px;"></i>Trending Right Now
            </h3>
            <div class="card-grid trending-grid" id="search-trending-grid" style="display:grid;">
                ${skeletonCardGrid(6)}
            </div>
        `;
        cardGrid.appendChild(hub);
        bindRecentSearchChips(hub);

        // ─── Mood/Genre chip browsing (secondary filter) ───────────────────────
        const loadExploreCategory = async (genre) => {
            const grid = document.getElementById('explore-genre-grid');
            if (!grid) return;
            grid.innerHTML = skeletonCardGrid(8);
            try {
                const query = genre === 'Trending' ? 'latest hits' : genre;
                const tracks = await fetchCatalogTracks(query, 20);
                if (state.currentView !== 'explore') return;
                if (tracks.length === 0) {
                    grid.innerHTML = '<p style="grid-column:1/-1; color:var(--text-subdued); padding:20px;">No tracks found for this category.</p>';
                    return;
                }
                let plIndex = playlists.findIndex(pl => pl.id === 'catalog_explore');
                if (plIndex === -1) {
                    plIndex = playlists.length;
                    playlists.push({ id: 'catalog_explore', name: 'Explore Mix', tracks: [], isTemporary: true });
                }
                playlists[plIndex].tracks = tracks;
                grid.innerHTML = '';
                tracks.forEach((track, tIdx) => grid.appendChild(createTrackCard(track, plIndex, tIdx)));
            } catch (err) {
                console.error('Explore API Error:', err);
                showErrorState(grid, {
                    icon: 'fa-cloud-download-alt',
                    title: 'Could not load tracks',
                    message: navigator.onLine ? 'The service may be busy. Try again or pick another category.' : 'You appear to be offline.',
                    onRetry: () => loadExploreCategory(genre)
                });
            }
        };
        hub.querySelectorAll('.explore-chip').forEach((chip) => {
            chip.addEventListener('click', () => {
                hub.querySelectorAll('.explore-chip').forEach((c) => c.classList.remove('active'));
                chip.classList.add('active');
                loadExploreCategory(chip.getAttribute('data-genre') || 'Trending');
            });
        });
        loadExploreCategory('Trending');

        // Local tracks below (hidden by default, shown while searching)
        const localSection = document.createElement('div');
        localSection.id = 'local-search-results';
        localSection.style.display = 'none';
        localSection.innerHTML = '<h3 class="browse-section-title">Your Library</h3>';
        const localGrid = document.createElement('div');
        localGrid.className = 'card-grid';
        localGrid.style.display = 'grid';
        allTracks.forEach(track => {
            const card = document.createElement('div');
            card.className = 'card local-card';
            card.innerHTML = `
                <div class="card-image" style="background-image: url(${track.art})">
                    <div class="play-btn-overlay"><i class="fas fa-play"></i></div>
                </div>
                <div class="card-title">${escapeHtml(track.name)}</div>
                <div class="card-desc">${escapeHtml(track.artist)}</div>
            `;
            card.onclick = () => playTrack(track.plIdx, track.tIdx);
            attachCardActions(card, track, track.plIdx, track.tIdx);
            localGrid.appendChild(card);
        });
        localSection.appendChild(localGrid);
        cardGrid.appendChild(localSection);

        // Add container for catalog search results
        const catalogContainer = document.createElement('div');
        catalogContainer.id = 'catalog-results';
        catalogContainer.style.marginTop = '20px';
        catalogContainer.innerHTML = '<h3 class="browse-section-title" style="color:var(--primary);">Search Results</h3><div class="card-grid" id="catalog-card-grid" style="display:grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 24px;"></div>';
        catalogContainer.style.display = 'none';
        cardGrid.appendChild(catalogContainer);

        // ─── Interactive Visualizer Canvas ──────────────────────────────────────
        const canvas = document.getElementById('search-visualizer');
        if (canvas) {
            const ctx = canvas.getContext('2d');
            const particles = [];
            // Lower than the original 60: the connecting-line pass below is O(n^2),
            // so this cuts per-frame work roughly 4-5x for a mostly-decorative effect.
            const PARTICLE_COUNT = 28;

            for (let i = 0; i < PARTICLE_COUNT; i++) {
                particles.push({
                    x: Math.random() * canvas.width,
                    y: Math.random() * canvas.height,
                    radius: Math.random() * 3 + 1,
                    speedX: (Math.random() - 0.5) * 0.8,
                    speedY: (Math.random() - 0.5) * 0.8,
                    opacity: Math.random() * 0.5 + 0.2,
                    hue: Math.random() * 40 - 10 // red-ish range
                });
            }

            let animFrame;
            // The hero (and this canvas) is often scrolled out of view while
            // browsing language/mood tiles further down the page — skip the
            // draw entirely while that's true instead of paying for it off-screen.
            let isVisible = true;
            function drawVisualizer() {
                if (!isVisible) {
                    animFrame = requestAnimationFrame(drawVisualizer);
                    return;
                }
                ctx.clearRect(0, 0, canvas.width, canvas.height);

                // Draw connecting lines between nearby particles
                for (let i = 0; i < particles.length; i++) {
                    for (let j = i + 1; j < particles.length; j++) {
                        const dx = particles[i].x - particles[j].x;
                        const dy = particles[i].y - particles[j].y;
                        const dist = Math.sqrt(dx * dx + dy * dy);
                        if (dist < 100) {
                            ctx.beginPath();
                            ctx.strokeStyle = `rgba(255, 60, 60, ${0.15 * (1 - dist / 100)})`;
                            ctx.lineWidth = 0.5;
                            ctx.moveTo(particles[i].x, particles[i].y);
                            ctx.lineTo(particles[j].x, particles[j].y);
                            ctx.stroke();
                        }
                    }
                }

                // Draw and move particles
                particles.forEach(p => {
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
                    ctx.fillStyle = `hsla(${p.hue}, 80%, 60%, ${p.opacity})`;
                    ctx.fill();

                    p.x += p.speedX;
                    p.y += p.speedY;

                    // Bounce off edges
                    if (p.x < 0 || p.x > canvas.width) p.speedX *= -1;
                    if (p.y < 0 || p.y > canvas.height) p.speedY *= -1;
                });

                animFrame = requestAnimationFrame(drawVisualizer);
            }
            drawVisualizer();

            const intersectionObserver = new IntersectionObserver((entries) => {
                isVisible = entries[0]?.isIntersecting ?? true;
            }, { threshold: 0 });
            intersectionObserver.observe(canvas);

            // Clean up when leaving Explore (or when this hub gets re-rendered)
            const observer = new MutationObserver(() => {
                if (!document.getElementById('search-visualizer')) {
                    cancelAnimationFrame(animFrame);
                    intersectionObserver.disconnect();
                    observer.disconnect();
                }
            });
            observer.observe(cardGrid, { childList: true });
        }

        // ─── Auto-load Trending Tracks ──────────────────────────────────────────
        const loadTrending = async () => {
            const trendGrid = document.getElementById('search-trending-grid');
            if (!trendGrid) return;
            try {
                const tracks = await fetchCatalogTracks("Latest Hits", 12);

                if (tracks.length === 0) {
                    showErrorState(trendGrid, {
                        icon: 'fa-fire',
                        title: 'Could not load trending',
                        message: 'Try again in a moment.',
                        onRetry: loadTrending
                    });
                    return;
                }

                let trendPlIndex = playlists.findIndex(pl => pl.id === 'catalog_trending_search');
                if (trendPlIndex === -1) {
                    trendPlIndex = playlists.length;
                    playlists.push({ id: 'catalog_trending_search', name: 'Trending', tracks: [], isTemporary: true });
                }

                playlists[trendPlIndex].tracks = tracks;

                trendGrid.innerHTML = '';
                tracks.forEach((track, tIdx) => {
                    trendGrid.appendChild(createTrackCard(track, trendPlIndex, tIdx));
                });
            } catch (e) {
                showErrorState(trendGrid, {
                    icon: 'fa-fire',
                    title: 'Could not load trending',
                    message: navigator.onLine ? 'Try again in a moment.' : 'You appear to be offline.',
                    onRetry: loadTrending
                });
            }
        };
        loadTrending();
        // ────────────────────────────────────────────────────────────────────────
    }

    function showPlaylist(plIndex) {
        document.body.classList.remove('lang-view-active');
        state.currentView = 'playlist';
        const pl = playlists[plIndex];

        viewHeader.style.display = 'none';
        greetingEl.style.display = 'none';
        if (exploreHero) exploreHero.style.display = 'none';
        if (categoryChips) categoryChips.style.display = 'none';
        header.style.backgroundColor = 'transparent'; // Let the gradient show

        // Calculate total duration from real track durations
        let totalSeconds = pl.tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
        const hrs = Math.floor(totalSeconds / 3600);
        const mins = Math.floor((totalSeconds % 3600) / 60);
        let durationText = `${pl.tracks.length} songs`;
        if (hrs > 0) durationText += `, ${hrs} hr ${mins} min`;
        else if (mins > 0) durationText += `, ${mins} min`;

        cardGrid.innerHTML = `
            <div class="playlist-header-container">
                <div class="playlist-art-large" style="background-image: url(${pl.tracks[0]?.art})"></div>
                <div class="playlist-info-header">
                    <span class="pl-type">Private Playlist</span>
                    <h1 class="pl-title-large">${escapeHtml(pl.name)}</h1>
                    <div class="pl-meta">
                        <img src="https://ui-avatars.com/api/?name=User&background=FF0000&color=fff" style="width:24px; border-radius:50%">
                        <strong>User</strong> <span>• ${durationText}</span>
                    </div>
                </div>
            </div>
            
            <div class="pl-controls-bar">
                <button class="play-circle-btn" id="pl-main-play"><i class="fas fa-play"></i></button>
                <i class="fas fa-random pl-icon-btn" id="pl-shuffle" title="Shuffle" style="${state.isShuffle ? 'color:var(--primary)' : ''}"></i>
                <i class="fas fa-arrow-circle-down pl-icon-btn" id="pl-download-all" title="Download All"></i>
                <i class="fas fa-user-plus pl-icon-btn" title="Collaborate"></i>
                
                <div class="pl-options-container">
                    <i class="fas fa-ellipsis-h pl-icon-btn" id="pl-more-options" title="More Options"></i>
                    <div class="pl-options-dropdown" id="pl-options-menu">
                        <button class="dropdown-item" onclick="renamePlaylist(${plIndex})">
                            <i class="fas fa-edit"></i> Rename Folder
                        </button>
                        <button class="dropdown-item delete" onclick="deletePlaylist(${plIndex})">
                            <i class="fas fa-trash-alt"></i> Delete Folder
                        </button>
                    </div>
                </div>
            </div>

            <table class="track-table">
                <thead>
                    <tr>
                        <th class="track-index-cell">#</th>
                        <th>Title</th>
                        <th>Album</th>
                        <th>Date Added</th>
                        <th style="text-align:right"><i class="far fa-clock"></i></th>
                    </tr>
                </thead>
                <tbody id="track-list-body"></tbody>
            </table>
        `;

        cardGrid.style.display = 'block';

        // Playlist interaction listeners
        document.getElementById('pl-main-play').onclick = () => {
            if (state.currentPlaylistIndex === plIndex && state.isPlaying) {
                // Already playing this playlist, toggle pause
                togglePlay();
            } else if (state.currentPlaylistIndex === plIndex && !state.isPlaying && audio.src) {
                // Same playlist but paused, resume
                togglePlay();
            } else {
                // Start playing from track 0
                if (pl.tracks.length > 0) playTrack(plIndex, 0);
            }
        };

        document.getElementById('pl-shuffle').onclick = toggleShuffle;

        document.getElementById('pl-download-all').onclick = () => {
            alert('Downloading all tracks in this collection...');
            pl.tracks.forEach(track => downloadTrack(track));
        };

        const moreBtn = document.getElementById('pl-more-options');
        const optionsMenu = document.getElementById('pl-options-menu');
        if (moreBtn && optionsMenu) {
            moreBtn.onclick = (e) => {
                e.stopPropagation();
                optionsMenu.classList.toggle('active');
            };
            // Close when clicking elsewhere
            window.addEventListener('click', () => optionsMenu.classList.remove('active'), { once: true });
        }

        const tbody = document.getElementById('track-list-body');
        pl.tracks.forEach((track, tIndex) => {
            const tr = document.createElement('tr');
            tr.className = `track-row ${state.currentPlaylistIndex === plIndex && state.currentTrackIndex === tIndex ? 'active' : ''}`;
            const albumName = track.album || pl.name;
            const dateAdded = track.dateAdded ? formatDateAdded(track.dateAdded) : 'Unknown';
            const duration = track.duration ? formatDuration(track.duration) : '--:--';
            tr.innerHTML = `
                <td class="track-index-cell">${(tIndex + 1).toString().padStart(2, '0')}</td>
                <td style="display:flex; align-items:center;">
                    <img src="${track.art}" class="row-art" loading="lazy">
                    <div>
                        <div class="track-name-bold">${escapeHtml(track.name)}</div>
                        <div class="track-artist-small">${escapeHtml(track.artist)}</div>
                    </div>
                </td>
                <td style="color:var(--text-subdued); font-size:14px;">${albumName}</td>
                <td style="color:var(--text-subdued); font-size:14px;">${dateAdded}</td>
                <td style="text-align:right; color:var(--text-subdued); font-size:14px;">${duration}</td>
            `;
            tr.onclick = () => playTrack(plIndex, tIndex);
            tbody.appendChild(tr);
        });

        mainView.scrollTop = 0;
    }

    async function playTrack(plIndex, tIndex, opts = {}) {
        const autoNext = !!opts.autoNext;
        const fromQueue = !!opts.fromQueue;
        const token = playbackRequestGate.next();
        playRequestToken = token;
        activePlayAutoNext = autoNext;
        activePlaybackLoaded = false;
        const isStale = () => !playbackRequestGate.isCurrent(token);
        stopPlaybackWatchdog();
        stallRecoveryInFlight = false;
        window.PalmPlayEvents?.beforeSwitch?.(audio.currentTime);

        state.currentPlaylistIndex = plIndex;
        state.currentTrackIndex = tIndex;
        
        // Stop current audio immediately so old track doesn't play while new one resolves
        audio.pause();
        audio.removeAttribute('src');
        audio.load();

        // Synchronously unlock audio context and audio element on user gesture for iOS/Safari
        if (audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }

        ensureQueueForCurrentTrack(plIndex, tIndex, {
            forceReset: !autoNext && !fromQueue,
            keepExisting: autoNext || fromQueue
        });
        try {
            let track = playlists[plIndex]?.tracks?.[tIndex];
            if (!track) {
                state.isBuffering = false;
                state.isPlaying = false;
                updatePlayerUI();
                return;
            }

            let url = track.url || prefetchStreamCache.get(track.id);
            const needsResolve = !url || track._unplayable;
            state.isBuffering = needsResolve;
            state.isPlaying = false;
            updatePlayerUI();

            if (needsResolve) {
                url = await resolveTrackStreamSafe(track, true, autoNext ? 5000 : 7000);
            }
            if (isStale()) return;
            if (!url) {
                audio.pause();
                audio.removeAttribute('src');
                audio.load();
                onPlaybackFailed(track, plIndex, tIndex, autoNext, token);
                return;
            }

            playlists[plIndex].tracks[tIndex].url = url;
            track = playlists[plIndex].tracks[tIndex];
            delete track._unplayable;
            state.recentPlayback.push({
                plIndex,
                tIndex,
                artistKey: primaryArtistKey(track.artist)
            });
            if (state.recentPlayback.length > 12) {
                state.recentPlayback = state.recentPlayback.slice(-12);
            }

            beginPlaybackAttempt();

            audio.pause();
            audio.removeAttribute('src');
            audio.load();
            audio.currentTime = 0;
            audio.src = url;
            audio.load();
            audio.preload = 'auto';
            audio.playbackRate = state.playbackSpeed;
            audio.muted = state.isMuted;
            setMasterVolume(state.isMuted ? 0 : state.volume);
            if (currentSource.gain) {
                currentSource.gain.gain.setValueAtTime(state.isMuted ? 0 : state.volume, audioCtx.currentTime);
            }

            let playStarted = false;
            try {
                playStarted = await playWithTimeout(audio, 4000);
            } catch (e) {
                console.warn('Play blocked:', e);
            }
            if (isStale()) return;

            // Never leave UI stuck on spinner — unlock immediately after play() attempt.
            state.isBuffering = false;
            state.isPlaying = playStarted && !audio.paused;
            updatePlayerUI();
            if (playStarted) {
                window.PalmPlayEvents?.trackStarted?.(track, {
                    playlist: String(playlists[plIndex]?.id ?? '').slice(0, 48),
                    auto_next: autoNext
                });
            }

            let ok = isAudioReadyToPlay();
            if (!ok) {
                ok = await waitForPlaybackReady(4000);
            }
            if (isStale()) return;

            if (!ok && audio.error) {
                const retryUrl = await resolveTrackStreamSafe(track, true);
                if (isStale()) return;
                if (retryUrl && retryUrl !== url) {
                    playlists[plIndex].tracks[tIndex].url = retryUrl;
                    audio.pause();
                    audio.removeAttribute('src');
                    audio.load();
                    audio.currentTime = 0;
                    audio.src = retryUrl;
                    audio.load();
                    state.isBuffering = true;
                    updatePlayerUI();
                    try {
                        playStarted = await playWithTimeout(audio, 4000);
                    } catch (e2) {
                        console.warn('Retry play failed:', e2);
                    }
                    if (isStale()) return;
                    state.isBuffering = false;
                    state.isPlaying = playStarted && !audio.paused;
                    updatePlayerUI();
                    ok = isAudioReadyToPlay();
                }
            }

            if (isStale()) return;
            if (!ok) {
                state.isBuffering = false;
                state.isPlaying = false;
                updatePlayerUI();
                if (autoNext) {
                    onPlaybackFailed(track, plIndex, tIndex, autoNext, token);
                } else {
                    showToast('Tap play to start this track', 'fa-play');
                }
                return;
            }

            autoSkipAttempts = 0;
            state.isBuffering = false;
            state.isPlaying = !audio.paused && audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
            updatePlayerUI();
            if (!state.isPlaying) {
                showToast('Tap play to start this track', 'fa-play');
                return;
            }
            startPlaybackWatchdog();
            updateMediaSession(track);
            document.body.classList.add('player-expanded');
            window.dispatchEvent(new CustomEvent('palmplay:trackchange', { detail: { plIndex, tIndex } }));
            recordPlayHistory(track);
            applyDynamicTheme(track.art);
            prefetchUpcomingTrack(plIndex, tIndex);

            if (state.currentView === 'playlist') {
                const plMainPlayIcon = document.querySelector('#pl-main-play i');
                if (plMainPlayIcon) plMainPlayIcon.className = 'fas fa-pause';
                document.querySelectorAll('.track-row').forEach((row, idx) => {
                    row.classList.toggle('active', idx === tIndex);
                });
            }
        } catch (err) {
            console.error('playTrack failed', err);
            if (err?.name === 'AbortError') {
                if (!isStale()) {
                    state.isBuffering = false;
                    state.isPlaying = !audio.paused;
                    updatePlayerUI();
                }
                return;
            }
            if (!isStale()) {
                state.isBuffering = false;
                state.isPlaying = false;
                updatePlayerUI();
                const failedTrack = playlists[plIndex]?.tracks?.[tIndex];
                if (failedTrack) onPlaybackFailed(failedTrack, plIndex, tIndex, autoNext, token);
            }
        }
    }

    async function togglePlay() {
        if (!audio.src) return;
        if (state.isBuffering && !state.isPlaying) return;
        
        // Ensure AudioContext is resumed on user gesture
        if (audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }
        
        if (state.isPlaying) {
            audio.pause();
            state.isPlaying = false;
        } else {
            // Check if audio error is already set
            if (audio.error && state.currentPlaylistIndex >= 0) {
                const track = playlists[state.currentPlaylistIndex]?.tracks?.[state.currentTrackIndex];
                if (track) {
                    showToast('Refreshing audio stream...', 'fa-sync fa-spin');
                    track._unplayable = true;
                    playTrack(state.currentPlaylistIndex, state.currentTrackIndex);
                    return;
                }
            }
            
            try {
                const started = await playWithTimeout(audio, 4000);
                state.isPlaying = started || !audio.paused;
                if (!state.isPlaying) {
                    audio.pause();
                    showToast('Playback is still loading. Tap play to try again.', 'fa-play');
                }
            } catch (e) {
                console.warn('Resume play failed:', e);
                
                // If it's a NotSupportedError, the stream is dead. Refresh it!
                if (e.name === 'NotSupportedError' && state.currentPlaylistIndex >= 0) {
                    const track = playlists[state.currentPlaylistIndex]?.tracks?.[state.currentTrackIndex];
                    if (track) {
                        showToast('Refreshing audio stream...', 'fa-sync fa-spin');
                        track._unplayable = true;
                        playTrack(state.currentPlaylistIndex, state.currentTrackIndex);
                        return;
                    }
                }
                
                showToast('Playback blocked. Tap play again.', 'fa-play');
                state.isPlaying = false;
            }
        }
        updatePlayerUI();
        if (state.currentPlaylistIndex >= 0) {
            const t = playlists[state.currentPlaylistIndex]?.tracks?.[state.currentTrackIndex];
            if (t) updateMediaSession(t);
        }

        // Update playlist view UI if active
        if (state.currentView === 'playlist') {
            const plMainPlayIcon = document.querySelector('#pl-main-play i');
            if (plMainPlayIcon) plMainPlayIcon.className = state.isPlaying ? 'fas fa-pause' : 'fas fa-play';
        }

        // Update liked songs view UI if active
        if (state.currentView === 'likedSongs') {
            const likedPlayIcon = document.querySelector('#liked-main-play i');
            if (likedPlayIcon) likedPlayIcon.className = state.isPlaying ? 'fas fa-pause' : 'fas fa-play';
        }
    }

    function playNext(allowWrap = true) {
        if (state.currentPlaylistIndex === -1) return;
        const pl = playlists[state.currentPlaylistIndex];
        if (!pl?.tracks?.length) return;
        ensureQueueForCurrentTrack(state.currentPlaylistIndex, state.currentTrackIndex, { keepExisting: true });

        const queuePos = state.queueIndices.indexOf(state.currentTrackIndex);
        if (queuePos >= 0 && queuePos < state.queueIndices.length - 1) {
            if (state.queueExplicit || !state.isShuffle) {
                const nextIndex = state.queueIndices[queuePos + 1];
                playTrack(state.currentPlaylistIndex, nextIndex, { autoNext: true, fromQueue: true });
                return;
            }
        } else if (queuePos === -1 && state.queueExplicit && state.queueIndices.length > 0) {
            // Current track was removed from the queue, so play the first item remaining in the custom queue
            const nextIndex = state.queueIndices[0];
            playTrack(state.currentPlaylistIndex, nextIndex, { autoNext: true, fromQueue: true });
            return;
        }

        if (state.queueExplicit) {
            state.isPlaying = false;
            updatePlayerUI();
            return;
        }

        if (state.isShuffle) {
            const currentArtist = primaryArtistKey(pl.tracks[state.currentTrackIndex]?.artist);
            const recent = state.recentPlayback
                .filter((r) => r.plIndex === state.currentPlaylistIndex)
                .slice(-4)
                .map((r) => r.tIndex);
            let candidates = pl.tracks
                .map((t, idx) => ({ idx, artist: primaryArtistKey(t.artist) }))
                .filter((x) => x.idx !== state.currentTrackIndex)
                .filter((x) => !recent.includes(x.idx))
                .filter((x) => x.artist !== currentArtist);

            if (!candidates.length) {
                candidates = pl.tracks
                    .map((t, idx) => ({ idx, artist: primaryArtistKey(t.artist) }))
                    .filter((x) => x.idx !== state.currentTrackIndex);
            }
            const pick = candidates[Math.floor(Math.random() * candidates.length)];
            if (pick) state.currentTrackIndex = pick.idx;
        } else {
            if (state.currentTrackIndex >= pl.tracks.length - 1) {
                if (!allowWrap && !state.isShuffle) {
                    state.isPlaying = false;
                    updatePlayerUI();
                    return;
                }
                state.currentTrackIndex = 0;
            } else {
                state.currentTrackIndex += 1;
            }
        }

        playTrack(state.currentPlaylistIndex, state.currentTrackIndex, { autoNext: true });
    }

    function playPrev() {
        if (state.currentPlaylistIndex === -1) return;
        const pl = playlists[state.currentPlaylistIndex];
        if (!pl?.tracks?.length) return;

        if (audio.currentTime > 3) {
            audio.currentTime = 0;
            return;
        }

        ensureQueueForCurrentTrack(state.currentPlaylistIndex, state.currentTrackIndex, { keepExisting: true });
        const queuePos = state.queueIndices.indexOf(state.currentTrackIndex);
        if (queuePos > 0) {
            if (state.queueExplicit || !state.isShuffle) {
                const prevIndex = state.queueIndices[queuePos - 1];
                playTrack(state.currentPlaylistIndex, prevIndex);
                return;
            }
        }

        const prevIndex = (state.currentTrackIndex - 1 + pl.tracks.length) % pl.tracks.length;
        playTrack(state.currentPlaylistIndex, prevIndex);
    }

    function seek(e) {
        if (!audio.src || !audio.duration) return;
        const rect = progressBar.getBoundingClientRect();
        const pos = (e.clientX - rect.left) / rect.width;
        audio.currentTime = pos * audio.duration;
    }

    function toggleShuffle() {
        state.isShuffle = !state.isShuffle;
        const shuffleBtn = document.querySelector('#pl-shuffle');
        if (shuffleBtn) {
            shuffleBtn.style.color = state.isShuffle ? 'var(--primary)' : 'var(--text-subdued)';
        }
        // Also update player bar shuffle if it exists
        const playerShuffle = document.querySelector('.player-bar .fa-random');
        if (playerShuffle) {
            playerShuffle.style.color = state.isShuffle ? 'var(--primary)' : 'var(--text-subdued)';
        }
    }

    function downloadTrack(track) {
        const link = document.createElement('a');
        link.href = track.url;
        link.download = `${track.artist} - ${track.name}.mp3`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }

    function setVolume(e) {
        const rect = volumeBar.getBoundingClientRect();
        const pos = (e.clientX - rect.left) / rect.width;
        state.volume = Math.max(0, Math.min(1, pos));
        audio.volume = state.volume;
        setMasterVolume(state.isMuted ? 0 : state.volume);
        if (currentSource.gain) {
            currentSource.gain.gain.setValueAtTime(state.isMuted ? 0 : state.volume, audioCtx.currentTime);
        }
        volumeFill.style.width = `${state.volume * 100}%`;
    }

    function updatePlayerUI() {
        // Update user profile from registration
        const savedUser = getSavedUser();
        const profileBtn = document.querySelector('.profile-btn');

        if (isUserLoggedIn()) {
            if (profileBtn) {
                // Ensure the button is wrapped in the relative container if not already
                if (!profileBtn.parentElement.classList.contains('profile-dropdown-container')) {
                    const wrapper = document.createElement('div');
                    wrapper.className = 'profile-dropdown-container';
                    profileBtn.parentNode.insertBefore(wrapper, profileBtn);
                    wrapper.appendChild(profileBtn);

                    // Create Dropdown
                    const dropdown = document.createElement('div');
                    dropdown.className = 'profile-dropdown';
                    dropdown.id = 'profile-dropdown';
                    dropdown.innerHTML = `
                        <button class="dropdown-item" onclick="handleProfileAction('profile')">
                            <i class="fas fa-user-circle"></i> Profile
                        </button>
                        <button class="dropdown-item" onclick="handleProfileAction('switch')">
                            <i class="fas fa-random"></i> Switch User
                        </button>
                        <button class="dropdown-item" onclick="handleProfileAction('support')">
                            <i class="fas fa-headset"></i> Support
                        </button>
                        <button class="dropdown-item" onclick="handleProfileAction('tour')">
                            <i class="fas fa-magic"></i> Quick Tour
                        </button>
                        <button class="dropdown-item logout" onclick="handleProfileAction('logout')">
                            <i class="fas fa-sign-out-alt"></i> Log Out
                        </button>
                    `;
                    wrapper.appendChild(dropdown);
                }

                profileBtn.innerHTML = `<img src="https://ui-avatars.com/api/?name=${savedUser.name}&background=FF0000&color=fff" style="width:28px; border-radius:50%; margin-right:4px;"> ${savedUser.name}`;
                profileBtn.onclick = (e) => {
                    e.stopPropagation();
                    const dropdown = document.getElementById('profile-dropdown');
                    dropdown.classList.toggle('active');
                };
            }
        } else {
            if (profileBtn) {
                profileBtn.innerHTML = '<i class="fas fa-user-circle" style="font-size:24px;"></i> Sign In';
                profileBtn.onclick = () => ppRoutes().go('login');

                // Cleanup dropdown if it exists while logged out
                const wrapper = profileBtn.parentElement;
                if (wrapper && wrapper.classList.contains('profile-dropdown-container')) {
                    const dropdown = wrapper.querySelector('.profile-dropdown');
                    if (dropdown) dropdown.remove();
                }
            }
        }

        if (state.currentPlaylistIndex === -1) {
            document.body.classList.add('player-bar-hidden');
            trackNameEl.textContent = "Select a song";
            artistNameEl.textContent = "Discover music below";
            document.body.classList.remove('player-expanded');
            updateMediaSession(null);
            return;
        }

        document.body.classList.remove('player-bar-hidden');
        const track = playlists[state.currentPlaylistIndex].tracks[state.currentTrackIndex];
        if (!trackNameEl.getAttribute('aria-live')) {
            trackNameEl.setAttribute('aria-live', 'polite');
            trackNameEl.setAttribute('aria-atomic', 'true');
        }
        trackNameEl.textContent = track.name;
        artistNameEl.textContent = track.artist;
        albumArtEl.style.backgroundImage = `url(${track.art})`;

        // Sync heart icon with liked state
        const heartBtn = document.querySelector('.player-like-btn') || document.querySelector('.track-info .control-btn');
        if (heartBtn) {
            const liked = isTrackLiked(track);
            state.isLiked = liked;
            const icon = heartBtn.querySelector('i');
            icon.className = liked ? 'fas fa-heart' : 'far fa-heart';
            icon.style.color = liked ? 'var(--primary)' : '';
        }

        if (state.isBuffering) {
            playIcon.className = 'fas fa-spinner fa-spin';
        } else {
            playIcon.className = state.isPlaying ? 'fas fa-pause' : 'fas fa-play';
        }

        if (audio.duration && isFinite(audio.duration)) {
            timeTotal.textContent = formatTime(audio.duration);
        } else if (track.duration) {
            timeTotal.textContent = formatTime(track.duration);
        } else {
            timeTotal.textContent = '0:00';
        }

        updateMediaSession(track);
    }

    function decodeHtmlEntities(str) {
        if (typeof str !== 'string' || !str) return str;
        const txt = document.createElement('textarea');
        txt.innerHTML = str;
        return txt.value;
    }

    function pickMediaUrl(arr) {
        if (!Array.isArray(arr) || arr.length === 0) return '';
        for (let i = arr.length - 1; i >= 0; i--) {
            const item = arr[i];
            if (!item) continue;
            const u = item.url || item.link;
            if (u) return u;
        }
        return '';
    }

    async function fetchCatalogTracks(query, limit = 30) {
        const q = String(query || '').trim();
        if (!q) return [];

        const cacheKey = `v2::${q.toLowerCase()}::${limit}`;   // v2: results now carry real play counts

        if (catalogRequestInflight.has(cacheKey)) {
            return catalogRequestInflight.get(cacheKey);
        }

        const request = (async () => {
            try {
                if (db && db.searchCache) {
                    const cached = await db.searchCache.get(cacheKey);
                    if (cached && Date.now() - cached.timestamp < 24 * 60 * 60 * 1000) {
                        return cached.results;
                    }
                }
            } catch (e) {
                console.warn('Failed to read searchCache from DB:', e);
            }

            const results = await fetchCatalogTracksInternal(q, limit);

            if (results && results.length > 0) {
                try {
                    if (db && db.searchCache) {
                        await db.searchCache.put({
                            query: cacheKey,
                            results: results,
                            timestamp: Date.now()
                        });
                    }
                } catch (e) {
                    console.warn('Failed to write to searchCache in DB:', e);
                }
            }
            return results;
        })();

        catalogRequestInflight.set(cacheKey, request);
        try {
            return await request;
        } finally {
            catalogRequestInflight.delete(cacheKey);
        }
    }

    async function fetchCatalogTracksInternal(query, limit = 30) {
        if (!MUSIC_CATALOG_API_BASE) {
            return [];
        }

        const fetchRaw = async (q) => {
            // Two retries with short backoff (was 3 retries, up to ~3 s of waiting):
            // a flaky request now fails over quickly instead of stalling the UI.
            let retries = 2;
            let delay = 350;
            while (retries >= 0) {
                try {
                    const url = `${MUSIC_CATALOG_API_BASE}/search/songs?query=${encodeURIComponent(q)}&limit=${limit}`;
                    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
                    if (res.status === 429 || res.status >= 500) {
                        throw new Error(`HTTP error ${res.status}`);
                    }
                    if (!res.ok) return [];
                    const data = await res.json();
                    return Array.isArray(data?.data?.results) ? data.data.results : [];
                } catch (e) {
                    if (retries > 0) {
                        console.warn(`Fetch failed for "${q}". Retrying in ${delay}ms... Error: ${e.message}`);
                        await new Promise(r => setTimeout(r, delay));
                        retries--;
                        delay *= 1.8;
                        continue;
                    }
                    console.error('Raw catalog search failed after retries for:', q, e);
                    return [];
                }
            }
        };

        try {
            // Attempt 1: Raw user search string
            let results = await fetchRaw(query);

            // Attempt 2: Cleaned search string (removes parentheticals, feat, etc.)
            let cleanedQuery = cleanMetadataString(query);
            if (results.length === 0 && cleanedQuery && cleanedQuery !== query) {
                results = await fetchRaw(cleanedQuery);
            }

            // Attempt 3: Simplified search query using the first 3 longest keywords
            if (results.length === 0) {
                const words = query
                    .split(/[\-\s\(\[\,\&]/)
                    .map(w => w.trim().replace(/[^a-zA-Z0-9]/g, ''))
                    .filter(w => w.length > 2);
                if (words.length > 2) {
                    const simplified = words.slice(0, 3).join(' ');
                    results = await fetchRaw(simplified);
                }
            }

            if (results.length === 0) {
                return [];
            }

            const mapped = results.map(t => {
                const parsed = parseCatalogSong(t);
                if (!parsed) return null;
                return {
                    ...parsed,
                    language: t.language || '',
                    // Real play count from the catalog (it used to be a random 10K–60K number,
                    // which both showed fake stats and made the result order change on every search).
                    plays: parsed.plays || 0
                };
            }).filter(Boolean);

            // Score matches using the cleaned version of the query for higher accuracy
            const scoreQuery = cleanedQuery || query;
            const q = normalizeSearchText(scoreQuery);
            const tokens = new Set(q.split(' ').filter(Boolean));

            const score = (track) => {
                const tn = normalizeSearchText(track.name);
                const ta = normalizeSearchText(track.artist);
                let s = 0;
                if (tn === q) s += 120;
                else if (tn.startsWith(q)) s += 90;
                else if (tn.includes(q)) s += 70;
                if (q.includes(ta) || ta.includes(q)) s += 25;
                tokens.forEach((tk) => {
                    if (tn.includes(tk)) s += 7;
                    if (ta.includes(tk)) s += 4;
                });
                // Log scale: real counts range from hundreds to hundreds of millions.
                s += Math.min(30, Math.log10((track.plays || 0) + 10) * 4.5);
                return s;
            };

            mapped.sort((a, b) => score(b) - score(a));
            return mapped;
        } catch (e) {
            console.error('Catalog fetch failed:', e);
            return [];
        }
    }

    let catalogSearchTimeout = null;
    let catalogSearchSeq = 0; // bumps on every keystroke; stale responses are dropped
    const SEARCH_DEBOUNCE_MS = 250; // was 800 ms of dead time after the last keystroke

    // ─── Language Landing Page ─────────────────────────────────────────────────
    window._openLanguagePage = function(langIdx) {
        const lang = window._palmplayLanguages[langIdx];
        if (lang) renderLanguagePage(lang);
    };

    async function renderLanguagePage(lang) {
        state.currentView = 'language';
        document.body.classList.add('lang-view-active');
        setHeaderSearchVisible(false);
        viewHeader.style.display = 'none';
        if (exploreHero) exploreHero.style.display = 'none';
        if (categoryChips) categoryChips.style.display = 'none';
        cardGrid.style.display = 'block';
        cardGrid.innerHTML = '';

        // Build mood chips (icons come from the shared PALMPLAY_MOODS taxonomy —
        // also used by the Home mood-tiles row — so both surfaces stay in sync)
        const moodChips = lang.moods.map((mood, i) =>
            `<button class="lang-mood-chip ${i === 0 ? 'active' : ''}" data-mood="${mood}" data-lang="${lang.name}">
                <i class="fas ${PALMPLAY_MOODS[mood]?.icon || 'fa-music'}"></i> ${mood}
            </button>`
        ).join('');

        // Build mood rows (each will load independently)
        const moodRows = lang.moods.map(mood =>
            `<div class="lang-mood-section" id="mood-${mood.replace(/[^a-zA-Z]/g, '')}">
                <h3 class="browse-section-title">
                    <i class="fas ${PALMPLAY_MOODS[mood]?.icon || 'fa-music'}" style="color:var(--primary); margin-right:8px;"></i>${lang.name} ${mood}
                </h3>
                <div class="lang-mood-scroll" id="mood-grid-${mood.replace(/[^a-zA-Z]/g, '')}">
                    ${skeletonCardGrid(4)}
                </div>
            </div>`
        ).join('');

        cardGrid.innerHTML = `
            <div class="lang-page" style="animation: hubFadeIn 0.4s ease;">
                <div class="lang-hero" style="background: ${lang.grad}">
                    <button class="lang-back-btn" type="button">
                        <i class="fas fa-arrow-left"></i> Back
                    </button>
                    <div class="lang-hero-script">${lang.script}</div>
                    <div class="lang-hero-info">
                        <h1 class="lang-hero-title">${lang.name}</h1>
                        <p class="lang-hero-subtitle">Explore ${lang.moods.length} moods · PalmPlay</p>
                    </div>
                    <button class="lang-play-all-btn" id="lang-play-all">
                        <i class="fas fa-play"></i> Play All
                    </button>
                </div>

                <!-- Language Specific Contextual Search Bar -->
                <div class="lang-search-box-container">
                    <div class="lang-search-wrapper">
                        <i class="fas fa-search lang-search-icon"></i>
                        <input type="text" class="lang-search-input-field" placeholder="Search within ${lang.name} music...">
                    </div>
                </div>

                <!-- Contextual Search Results Section -->
                <div class="lang-search-results-section" style="display: none; margin-bottom: 28px;">
                    <h3 class="browse-section-title">
                        <i class="fas fa-search" style="color:var(--primary); margin-right:8px;"></i>Search Results in ${lang.name}
                    </h3>
                    <div class="card-grid lang-search-results-grid"></div>
                </div>

                <div class="lang-mood-chips-row">
                    ${moodChips}
                </div>

                <div class="lang-mood-rows">
                    ${moodRows}
                </div>
            </div>
        `;

        // Back button via Search nav link
        const backBtn = cardGrid.querySelector('.lang-back-btn');
        if (backBtn) {
            backBtn.onclick = (e) => {
                e.preventDefault();
                window.PalmPlayNav.back();
            };
        }

        const setActiveLangMood = (moodName) => {
            const safeId = 'mood-' + moodName.replace(/[^a-zA-Z]/g, '');
            cardGrid.querySelectorAll('.lang-mood-section').forEach((sec) => {
                sec.classList.toggle('mood-section-visible', sec.id === safeId);
            });
            if (window.matchMedia('(max-width: 1024px)').matches) {
                const target = document.getElementById(safeId);
                if (target) target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        };

        if (lang.moods.length > 0) {
            setActiveLangMood(lang.moods[0]);
        }

        cardGrid.querySelectorAll('.lang-mood-chip').forEach(chip => {
            chip.addEventListener('click', () => {
                cardGrid.querySelectorAll('.lang-mood-chip').forEach(c => c.classList.remove('active'));
                chip.classList.add('active');
                setActiveLangMood(chip.dataset.mood);
            });
        });

        // Initialize language contextual search functionality
        let langSearchTimeout = null;
        const searchInput = cardGrid.querySelector('.lang-search-input-field');
        const resultsSection = cardGrid.querySelector('.lang-search-results-section');
        const resultsGrid = cardGrid.querySelector('.lang-search-results-grid');
        const moodChipsRow = cardGrid.querySelector('.lang-mood-chips-row');
        const moodRowsContainer = cardGrid.querySelector('.lang-mood-rows');

        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                const query = e.target.value.trim();
                clearTimeout(langSearchTimeout);

                if (query.length === 0) {
                    // Show standard sections
                    resultsSection.style.display = 'none';
                    moodChipsRow.style.display = 'flex';
                    moodRowsContainer.style.display = 'block';
                    return;
                }

                // Hide standard sections, show search results
                resultsSection.style.display = 'block';
                moodChipsRow.style.display = 'none';
                moodRowsContainer.style.display = 'none';

                resultsGrid.innerHTML = '<div style="padding:20px; color:var(--text-subdued);"><i class="fas fa-spinner fa-spin"></i> Searching inside ' + lang.name + '...</div>';

                langSearchTimeout = setTimeout(async () => {
                    if (state.currentView !== 'language') return;
                    try {
                        const tracks = await fetchCatalogTracks(`${lang.name} ${query}`, 20);

                        if (tracks.length === 0) {
                            resultsGrid.innerHTML = '<p style="color:var(--text-subdued); padding:20px;">No matching ' + lang.name + ' tracks found.</p>';
                            return;
                        }

                        const plId = `lang_search_${lang.name}`;
                        let plIdx = playlists.findIndex(p => p.id === plId);
                        if (plIdx === -1) {
                            plIdx = playlists.length;
                            playlists.push({ id: plId, name: `${lang.name} Search Results`, tracks: [], isTemporary: true });
                        }

                        playlists[plIdx].tracks = tracks;

                        resultsGrid.innerHTML = '';
                        tracks.forEach((track, tIdx) => {
                            resultsGrid.appendChild(createLangTrackCard(track, plIdx, tIdx));
                        });
                    } catch (err) {
                        resultsGrid.innerHTML = '<p style="color:var(--text-subdued); padding:20px;">Error loading tracks.</p>';
                    }
                }, 350);
            });
        }

        const renderLanguageMoodsFromPool = (pool) => {
            if (state.currentView !== 'language') return;
            let allMoodTracks = [];
            const poolSize = pool.length;
            for (const mood of lang.moods) {
                const safeId = mood.replace(/[^a-zA-Z]/g, '');
                const grid = document.getElementById(`mood-grid-${safeId}`);
                if (!grid) continue;

                try {
                    if (!poolSize) {
                        grid.innerHTML = '<p class="mood-empty">No tracks found for this mood.</p>';
                        continue;
                    }
                    const moodIdx = lang.moods.indexOf(mood);
                    const tracksPerMood = Math.min(10, poolSize);
                    const tracks = [];
                    for (let i = 0; i < tracksPerMood; i++) {
                        const idx = (moodIdx * 3 + i) % poolSize;
                        const t = pool[idx];
                        if (t) tracks.push(t);
                    }

                    if (tracks.length === 0) {
                        grid.innerHTML = '<p class="mood-empty">No tracks found for this mood.</p>';
                        continue;
                    }

                    const plId = `lang_${lang.name}_${safeId}`;
                    let plIdx = playlists.findIndex(p => p.id === plId);
                    if (plIdx === -1) {
                        plIdx = playlists.length;
                        playlists.push({ id: plId, name: `${lang.name} ${mood}`, tracks: [], isTemporary: true });
                    }

                    playlists[plIdx].tracks = tracks;
                    allMoodTracks = allMoodTracks.concat(tracks.map((_, i) => ({ plIdx, tIdx: i })));

                    grid.innerHTML = '';
                    tracks.forEach((track, tIdx) => {
                        grid.appendChild(createLangTrackCard(track, plIdx, tIdx));
                    });
                } catch (e) {
                    grid.innerHTML = '<p class="mood-empty">Failed to load.</p>';
                }
            }

            const playAllBtn = document.getElementById('lang-play-all');
            if (playAllBtn && allMoodTracks.length > 0) {
                playAllBtn.onclick = () => {
                    const first = allMoodTracks[0];
                    playTrack(first.plIdx, first.tIdx);
                    showToast(`Playing ${lang.name} Collection`, 'fa-play');
                };
            }
        };

        fetchCatalogTracks(`${lang.name} Hits`, 40)
            .then(renderLanguageMoodsFromPool)
            .catch((e) => {
                console.warn('Language mood pool failed', e);
                lang.moods.forEach((mood) => {
                    const safeId = mood.replace(/[^a-zA-Z]/g, '');
                    const grid = document.getElementById(`mood-grid-${safeId}`);
                    if (!grid) return;
                    showErrorState(grid, {
                        icon: 'fa-cloud-download-alt',
                        title: 'Could not load tracks',
                        message: navigator.onLine ? 'The service may be busy. Try again.' : 'You appear to be offline.',
                        onRetry: () => renderLanguagePage(lang)
                    });
                });
            });
    }
    // ─────────────────────────────────────────────────────────────────────────────

    async function filterCards(query) {
        const lowQuery = query.toLowerCase();

        if (state.currentView === 'explore') {
            catalogSearchSeq++; // invalidate any request still in flight for an older query
            const hub = cardGrid.querySelector('.search-discovery-hub');
            const localSection = document.getElementById('local-search-results');

            if (localSection) localSection.style.display = 'none';

            if (query.trim().length === 0) {
                if (hub) hub.style.display = 'block';
                const catalogContainer = document.getElementById('catalog-results');
                if (catalogContainer) catalogContainer.style.display = 'none';
                return;
            }

            if (hub) hub.style.display = 'none';

            clearTimeout(catalogSearchTimeout);
            const catalogContainer = document.getElementById('catalog-results');
            const catalogGrid = document.getElementById('catalog-card-grid');

            if (query.trim().length < 2) {
                catalogContainer.style.display = 'none';
                return;
            }

            catalogContainer.style.display = 'block';
            catalogGrid.setAttribute('aria-busy', 'true');
            catalogGrid.innerHTML = skeletonCardGrid(8);
            const searchSeq = catalogSearchSeq;

            catalogSearchTimeout = setTimeout(async () => {
                try {
                    const matchedLocal = [];
                    playlists.forEach((pl, plIdx) => {
                        if (!pl.isTemporary) {
                            pl.tracks.forEach((track, tIdx) => {
                                if (track.name.toLowerCase().includes(lowQuery) || track.artist.toLowerCase().includes(lowQuery)) {
                                    matchedLocal.push({
                                        ...track,
                                        plIdx,
                                        tIdx,
                                        isLocal: true
                                    });
                                }
                            });
                        }
                    });

                    // 20 results (not 30): ~100 KB instead of ~150 KB per search, same latency.
                    const catalogTracks = await fetchCatalogTracks(query, 20);

                    // The user kept typing (or left Explore) while this was loading — a newer
                    // search owns the grid now, so don't overwrite it with stale results.
                    if (searchSeq !== catalogSearchSeq || state.currentView !== 'explore') return;
                    catalogGrid.removeAttribute('aria-busy');

                    if (matchedLocal.length === 0 && catalogTracks.length === 0) {
                        catalogGrid.innerHTML = '<p style="color:var(--text-subdued); padding:20px;">No tracks found for "' + escapeHtml(query) + '". Try different keywords.</p>';
                        return;
                    }

                    addRecentSearch(query);

                    let catalogPlIndex = playlists.findIndex(pl => pl.id === 'catalog_search');
                    if (catalogPlIndex === -1) {
                        catalogPlIndex = playlists.length;
                        playlists.push({
                            id: 'catalog_search',
                            name: 'Search Results',
                            tracks: [],
                            isTemporary: true
                        });
                    }

                    const combined = [...matchedLocal, ...catalogTracks];
                    playlists[catalogPlIndex].tracks = combined;

                    catalogGrid.innerHTML = '';
                    combined.forEach((track, idx) => {
                        let card;
                        if (track.isLocal) {
                            card = document.createElement('div');
                            card.className = 'card catalog-card local-match-card';
                            const art = track.art || DEFAULT_ART_URL;
                            card.innerHTML = `
                                <div class="card-image" style="background-image: url('${escapeHtml(art)}')">
                                    <div class="play-btn-overlay"><i class="fas fa-play"></i></div>
                                </div>
                                <div class="card-title">${escapeHtml(track.name)}</div>
                                <div class="card-desc">
                                    <span class="meta-link meta-link--name">${escapeHtml(track.artist)}</span>
                                    <span class="meta-sep"> · </span>
                                    <span class="local-badge" style="background: rgba(34, 197, 94, 0.15); color: #22c55e; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;">Local</span>
                                </div>
                            `;
                            card.onclick = (e) => {
                                if (e.target.closest('.meta-link, .card-more-btn, .card-feedback-btn')) return;
                                playTrack(catalogPlIndex, idx);
                            };
                            attachCardActions(card, track, catalogPlIndex, idx);
                        } else {
                            card = createTrackCard(track, catalogPlIndex, idx);
                            const desc = card.querySelector('.card-desc');
                            if (desc) {
                                const playsLabel = track.plays > 0
                                    ? `${formatPlays(track.plays)} plays`
                                    : track.album;
                                desc.innerHTML = `${buildTrackMetaLine(track)}<div class="meta-line meta-plays">${escapeHtml(playsLabel)}</div>`;
                            }
                        }
                        catalogGrid.appendChild(card);
                    });

                } catch (e) {
                    console.error('Catalog search failed:', e);
                    if (searchSeq !== catalogSearchSeq) return;
                    catalogGrid.removeAttribute('aria-busy');
                    catalogGrid.innerHTML = '<p style="color:#ff4444; padding:20px;"><i class="fas fa-exclamation-triangle"></i> Could not load results. Check your connection.</p>';
                }
            }, SEARCH_DEBOUNCE_MS);
        }
    }

    // --- Formatting Helpers ---

    function formatDuration(seconds) {
        if (!seconds || !isFinite(seconds)) return '--:--';
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    }

    function formatDateAdded(isoString) {
        if (!isoString) return '-';
        const date = new Date(isoString);
        const now = new Date();
        const diffMs = now - date;
        const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

        if (diffDays === 0) return 'Today';
        if (diffDays === 1) return 'Yesterday';
        if (diffDays < 7) return `${diffDays} days ago`;
        if (diffDays < 30) return `${Math.floor(diffDays / 7)} weeks ago`;

        return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    }

    // --- Liked Songs Helpers ---

    const LIKED_PLAYLIST_ID = 'liked_songs_playback';

    function likedEntryToTrack(ls) {
        return {
            id: ls.externalId || ls.id || null,
            name: ls.trackName || ls.name || 'Unknown',
            artist: ls.artist || 'Unknown',
            album: ls.album || 'Liked Songs',
            duration: ls.duration || 0,
            url: ls.url || ls.streamUrl || null,
            art: ls.art || ls.artUrl || DEFAULT_ART_URL,
            isCatalog: !!ls.isCatalog,
            dateAdded: ls.dateAdded || null
        };
    }

    function ensureLikedSongsPlaylist() {
        let plIdx = playlists.findIndex((p) => p.id === LIKED_PLAYLIST_ID);
        if (plIdx === -1) {
            playlists.push({
                id: LIKED_PLAYLIST_ID,
                name: 'Liked Songs',
                tracks: [],
                isTemporary: true
            });
            plIdx = playlists.length - 1;
        }
        playlists[plIdx].tracks = likedSongs.map(likedEntryToTrack);
        return plIdx;
    }

    function isTrackLiked(track) {
        return likedSongs.some(ls => ls.trackName === track.name && ls.artist === track.artist);
    }

    async function toggleLike(track, plIndex, tIndex) {
        const savedUser = getSavedUser();
        const uid = getUserId(savedUser);
        if (!uid) {
            showToast('Please log in to like songs!', 'fa-user-lock');
            return;
        }

        const existingIndex = likedSongs.findIndex(ls => ls.trackName === track.name && ls.artist === track.artist);

        if (existingIndex !== -1) {
            // Unlike
            const likedEntry = likedSongs[existingIndex];
            try {
                await db.likedSongs.delete(likedEntry.id);
            } catch (e) {
                console.error('Failed to delete liked song from DB:', e);
            }
            likedSongs.splice(existingIndex, 1);
            window.PalmPlayEvents?.unliked?.(track);
            
            const likedPlIdx = playlists.findIndex(p => p.id === 'liked_songs_playback');
            if (likedPlIdx !== -1 && state.currentPlaylistIndex === likedPlIdx) {
                if (existingIndex < state.currentTrackIndex) {
                    state.currentTrackIndex--;
                } else if (existingIndex === state.currentTrackIndex) {
                    state.currentTrackIndex = -1;
                    audio.pause();
                    state.isPlaying = false;
                }
            }
            
            state.isLiked = false;
            showToast('Removed from Liked Songs', 'fa-heart-broken');
            window.PalmPlaySync?.removeLike?.(track.name, track.artist).catch((e) => console.warn('Cloud unlike', e));
        } else {
            // Like — store the actual blob data for persistence
            const likedData = {
                userId: uid,
                trackName: track.name,
                artist: track.artist,
                album: track.album || null,
                duration: track.duration || 0,
                dateAdded: new Date().toISOString(),
                artBlob: track.artBlob || null,
                playlistId: playlists[plIndex]?.id || null,
                trackIndex: tIndex,
                externalId: track.id || null,
                isCatalog: track.isCatalog || false,
                url: track.url || null,
                artUrl: track.art || null
            };
            try {
                const newId = await db.likedSongs.add(likedData);
                // In memory, keep a runtime art URL
                likedSongs.push({
                    ...likedData,
                    id: newId,
                    art: track.art || DEFAULT_ART_URL
                });
            } catch (e) {
                console.error('Failed to save liked song to DB:', e);
                // Still add to memory even if DB fails
                likedSongs.push({
                    ...likedData,
                    id: Date.now(),
                    art: track.art || DEFAULT_ART_URL
                });
            }
            state.isLiked = true;
            window.PalmPlayEvents?.liked?.(track);
            showToast('Added to Liked Songs', 'fa-heart');
            const last = likedSongs[likedSongs.length - 1];
            if (last) window.PalmPlaySync?.pushLike?.(last).catch((e) => console.warn('Cloud like', e));
        }

        ensureLikedSongsPlaylist();
        renderSidebar();

        // Refresh liked songs view if currently showing
        if (state.currentView === 'likedSongs') {
            showLikedSongs();
        }
    }

    function showLikedSongs() {
        document.body.classList.remove('lang-view-active');
        state.currentView = 'likedSongs';

        viewHeader.style.display = 'none';
        greetingEl.style.display = 'none';
        if (exploreHero) exploreHero.style.display = 'none';
        if (categoryChips) categoryChips.style.display = 'none';
        header.style.backgroundColor = 'transparent';

        const savedUser = getSavedUser();
        const userName = savedUser.name || 'User';
        const totalSeconds = likedSongs.reduce((sum, ls) => sum + (ls.duration || 0), 0);
        const hrs = Math.floor(totalSeconds / 3600);
        const mins = Math.floor((totalSeconds % 3600) / 60);
        let durationText = `${likedSongs.length} songs`;
        if (hrs > 0) durationText += `, ${hrs} hr ${mins} min`;
        else if (mins > 0) durationText += `, ${mins} min`;

        cardGrid.innerHTML = `
            <div class="playlist-header-container liked-songs-header">
                <div class="playlist-art-large liked-art">
                    <i class="fas fa-heart" style="font-size:64px; color:white;"></i>
                </div>
                <div class="playlist-info-header">
                    <span class="pl-type">Playlist</span>
                    <h1 class="pl-title-large">Liked Songs</h1>
                    <div class="pl-meta">
                        <img src="https://ui-avatars.com/api/?name=${userName}&background=FF0000&color=fff" style="width:24px; border-radius:50%">
                        <strong>${userName}</strong> <span>• ${durationText}</span>
                    </div>
                </div>
            </div>
            
            <div class="pl-controls-bar">
                <button class="play-circle-btn" id="liked-main-play"><i class="fas ${state.isPlaying ? 'fa-pause' : 'fa-play'}"></i></button>
                <i class="fas fa-random pl-icon-btn" id="liked-shuffle" title="Shuffle" style="${state.isShuffle ? 'color:var(--primary)' : ''}"></i>
            </div>

            <table class="track-table">
                <thead>
                    <tr>
                        <th class="track-index-cell">#</th>
                        <th>Title</th>
                        <th>Album</th>
                        <th>Date Added</th>
                        <th style="text-align:right"><i class="far fa-clock"></i></th>
                    </tr>
                </thead>
                <tbody id="liked-track-list-body"></tbody>
            </table>
        `;

        cardGrid.style.display = 'block';

        // Play button — toggle play/pause
        const likedPlayBtn = document.getElementById('liked-main-play');
        if (likedPlayBtn) {
            likedPlayBtn.onclick = () => {
                if (state.isPlaying && audio.src) {
                    // Currently playing, toggle pause
                    togglePlay();
                } else if (!state.isPlaying && audio.src) {
                    // Paused, resume
                    togglePlay();
                } else {
                    // Nothing playing, start from first liked track
                    if (likedSongs.length > 0) {
                        playLikedTrack(0);
                    }
                }
            };
        }

        // Shuffle button
        const shuffleBtn = document.getElementById('liked-shuffle');
        if (shuffleBtn) shuffleBtn.onclick = toggleShuffle;

        // Render tracks
        const tbody = document.getElementById('liked-track-list-body');
        if (likedSongs.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="5" style="text-align:center; padding:40px; color:var(--text-subdued);">
                        <i class="far fa-heart" style="font-size:48px; display:block; margin-bottom:16px; opacity:0.3;"></i>
                        Songs you like will appear here.<br>Click the <i class="far fa-heart"></i> on the player bar to start adding!
                    </td>
                </tr>
            `;
            return;
        }

        likedSongs.forEach((liked, tIndex) => {
            const tr = document.createElement('tr');
            tr.className = 'track-row';
            const artSrc = liked.art || DEFAULT_ART_URL;
            const albumName = liked.album || 'Liked Songs';
            const dateAdded = liked.dateAdded ? formatDateAdded(liked.dateAdded) : '-';
            const duration = liked.duration ? formatDuration(liked.duration) : '--:--';
            tr.innerHTML = `
                <td class="track-index-cell">${(tIndex + 1).toString().padStart(2, '0')}</td>
                <td style="display:flex; align-items:center;">
                    <img src="${artSrc}" class="row-art" loading="lazy">
                    <div>
                        <div class="track-name-bold">${escapeHtml(liked.trackName)}</div>
                        <div class="track-artist-small">${escapeHtml(liked.artist)}</div>
                    </div>
                </td>
                <td style="color:var(--text-subdued); font-size:14px;">${albumName}</td>
                <td style="color:var(--text-subdued); font-size:14px;">${dateAdded}</td>
                <td style="text-align:right; color:var(--text-subdued); font-size:14px;">${duration}</td>
            `;
            tr.onclick = () => playLikedTrack(tIndex);
            tbody.appendChild(tr);
        });

        mainView.scrollTop = 0;
    }

    function playLikedTrack(likedIndex) {
        if (likedIndex < 0 || likedIndex >= likedSongs.length) return;
        const plIdx = ensureLikedSongsPlaylist();
        if (!playlists[plIdx]?.tracks?.length) {
            showToast('No liked songs to play', 'fa-heart');
            return;
        }
        const safeIndex = Math.min(likedIndex, playlists[plIdx].tracks.length - 1);
        playTrack(plIdx, safeIndex);
    }

    init();
    initAtmosphere();

    // ─── Seamless Cross-Page Playback Resume ───────────────────────────────────
    // If the user navigated from another page (home ↔ explore), restore the
    // audio stream and player UI so music never stops between pages.
    (function restorePlaybackAfterNav() {
        // Tab-scoped on purpose (matches lib/routes.js's savePlaybackState, which
        // writes here): sessionStorage so two tabs of the same origin can't race
        // each other's "just navigated" flag the way a shared localStorage key would.
        const PLAYBACK_KEY = 'pp_playback_state';
        let saved;
        try {
            const raw = sessionStorage.getItem(PLAYBACK_KEY);
            saved = raw ? JSON.parse(raw) : null;
        } catch (e) { saved = null; }

        if (!saved || !saved.src || !saved.trackName) return;

        // Only restore if saved within the last 30 seconds (i.e. just navigated)
        if (Date.now() - saved.savedAt > 30000) {
            sessionStorage.removeItem(PLAYBACK_KEY);
            return;
        }

        // Clear so it doesn't restore again on next load
        sessionStorage.removeItem(PLAYBACK_KEY);

        // Restore player bar UI immediately (no async needed)
        if (trackNameEl) trackNameEl.textContent = saved.trackName;
        if (artistNameEl) artistNameEl.textContent = saved.artistName;
        if (albumArtEl && saved.albumArtBg) albumArtEl.style.backgroundImage = saved.albumArtBg;
        document.body.classList.remove('player-bar-hidden');

        // Restore audio and resume playing
        const wasPlaying = !saved.paused;
        audio.src = saved.src;
        audio.currentTime = saved.currentTime || 0;
        audio.volume = saved.volume ?? 0.7;
        setMasterVolume(audio.volume);
        audio.playbackRate = state.playbackSpeed;

        audio.load();

        if (wasPlaying) {
            // Autoplay requires a gesture — attempt silently; if blocked, show play button
            const resumeAttempt = audio.play();
            if (resumeAttempt !== undefined) {
                resumeAttempt.then(() => {
                    state.isPlaying = true;
                    state.isBuffering = false;
                    updatePlayerUI();
                    showToast('▶ Resumed — ' + saved.trackName, 'fa-music');
                }).catch(() => {
                    // Browser blocked autoplay — keep paused, show play button
                    state.isPlaying = false;
                    state.isBuffering = false;
                    updatePlayerUI();
                });
            }
        } else {
            state.isPlaying = false;
            state.isBuffering = false;
            updatePlayerUI();
        }

        // Also seed the hero banner with this restored art
        const heroBlurEl = document.getElementById('home-hero-blur');
        const heroArtEl = document.getElementById('home-hero-art');
        if (heroBlurEl && saved.albumArtBg) {
            heroBlurEl.style.backgroundImage = saved.albumArtBg;
            heroBlurEl.style.filter = 'blur(40px) saturate(180%)';
            heroBlurEl.style.opacity = '0.7';
            heroBlurEl.style.transform = 'scale(1.15)';
        }
        if (heroArtEl && saved.albumArtBg) {
            heroArtEl.style.backgroundImage = saved.albumArtBg;
            heroArtEl.style.display = 'block';
        }
    })();
    // ──────────────────────────────────────────────────────────────────────────

    function startInteractiveTour() {
        return; // Disabled per user request

        document.getElementById('tour-bubble')?.remove();

        const steps = [
            {
                title: "Welcome to PalmPlay! 🎵",
                description: "Let's take a quick 30-second interactive tour to explore your new premium features.",
                element: null
            },
            {
                title: "Transfer & Import Music 📂",
                description: "Click the <b>'+' (Add)</b> button here to import files, folders, or entire playlists! Paste copy-pasted track names, CSVs, or JioSaavn links to sync them in parallel.",
                element: document.querySelector('#add-music-btn')
            },
            {
                title: "Premium Search 🔍",
                description: "Search across millions of songs. Our optimized engine automatically filters parenthetical metadata and fixes spacing/spelling mismatches on the fly.",
                element: document.querySelector('.premium-search-input')
            },
            {
                title: "Your Music Library 🎧",
                description: "Your local files, imported playlists, and liked tracks are structured here. Play, organize, and listen offline anytime.",
                element: document.querySelector('#local-tracks-list') || document.querySelector('.playlist-section')
            }
        ];

        let currentStep = 0;

        const overlay = document.createElement('div');
        overlay.id = 'tour-overlay';
        
        const spotlight = document.createElement('div');
        spotlight.id = 'tour-spotlight';

        const bubble = document.createElement('div');
        bubble.id = 'tour-bubble';

        document.body.appendChild(overlay);
        document.body.appendChild(spotlight);
        document.body.appendChild(bubble);

        void overlay.offsetWidth;
        overlay.classList.add('visible');

        function updateTourStep() {
            const step = steps[currentStep];
            if (!step) {
                endTour();
                return;
            }

            bubble.innerHTML = `
                <div class="tour-bubble-header">
                    <span class="tour-bubble-title"><i class="fas fa-magic"></i> ${step.title}</span>
                    <button class="tour-bubble-close" aria-label="Close tour">&times;</button>
                </div>
                <div class="tour-bubble-body">
                    ${step.description}
                </div>
                <div class="tour-bubble-footer">
                    <div class="tour-dots">
                        ${steps.map((_, i) => `<span class="tour-dot ${i === currentStep ? 'active' : ''}"></span>`).join('')}
                    </div>
                    <div class="tour-buttons">
                        <button class="tour-btn skip">Skip</button>
                        ${currentStep > 0 ? '<button class="tour-btn back">Back</button>' : ''}
                        <button class="tour-btn next">${currentStep === steps.length - 1 ? 'Finish' : 'Next'}</button>
                    </div>
                </div>
            `;

            bubble.querySelector('.tour-bubble-close').onclick = endTour;
            bubble.querySelector('.tour-btn.skip').onclick = endTour;
            if (currentStep > 0) {
                bubble.querySelector('.tour-btn.back').onclick = () => {
                    currentStep--;
                    updateTourStep();
                };
            }
            bubble.querySelector('.tour-btn.next').onclick = () => {
                currentStep++;
                updateTourStep();
            };

            if (step.element) {
                const targetEl = step.element;
                const rect = targetEl.getBoundingClientRect();
                
                spotlight.style.display = 'block';
                spotlight.style.top = `${rect.top - 6}px`;
                spotlight.style.left = `${rect.left - 6}px`;
                spotlight.style.width = `${rect.width + 12}px`;
                spotlight.style.height = `${rect.height + 12}px`;

                bubble.style.top = 'auto';
                bubble.style.bottom = 'auto';
                bubble.style.left = 'auto';
                bubble.style.right = 'auto';
                bubble.style.transform = 'none';

                const bubbleHeight = 160;
                const bubbleWidth = 320;

                if (rect.top > bubbleHeight + 40) {
                    bubble.style.top = `${rect.top - bubbleHeight - 15}px`;
                    bubble.style.left = `${Math.max(16, rect.left + rect.width/2 - bubbleWidth/2)}px`;
                } else {
                    bubble.style.top = `${rect.bottom + 15}px`;
                    bubble.style.left = `${Math.max(16, rect.left + rect.width/2 - bubbleWidth/2)}px`;
                }

                const leftVal = parseFloat(bubble.style.left);
                if (leftVal + bubbleWidth > window.innerWidth) {
                    bubble.style.left = `${window.innerWidth - bubbleWidth - 16}px`;
                }
            } else {
                spotlight.style.display = 'none';
                bubble.style.top = '50%';
                bubble.style.left = '50%';
                bubble.style.transform = 'translate(-50%, -50%)';
            }

            bubble.classList.add('visible');
        }

        function endTour() {
            overlay.classList.remove('visible');
            bubble.classList.remove('visible');
            setTimeout(() => {
                overlay.remove();
                spotlight.remove();
                bubble.remove();
                localStorage.setItem('palmplay_tour_completed', 'true');
            }, 400);
        }

        updateTourStep();
    }
    window.startInteractiveTour = startInteractiveTour;

    // Trigger tour automatically for new users after a small delay
    if (localStorage.getItem('palmplay_tour_completed') !== 'true') {
        setTimeout(() => {
            if (state.currentView === 'home') {
                startInteractiveTour();
            }
        }, 2000);
    }

    // Delegated mouseover prefetch listener for smart media buffering
    document.addEventListener('mouseover', async (e) => {
        const card = e.target.closest('.card.catalog-card');
        if (!card || card.dataset.prefetched === 'true') return;
        card.dataset.prefetched = 'true';

        const plIdx = parseInt(card.dataset.plIdx);
        const tIdx = parseInt(card.dataset.tIdx);
        if (isNaN(plIdx) || isNaN(tIdx)) return;

        const playlist = playlists[plIdx];
        const track = playlist?.tracks?.[tIdx];
        if (!track || !track.isCatalog || track.url) return;

        try {
            const url = await resolveTrackStream(track);
            if (url) {
                prefetchStreamCache.set(track.id, url);
            }
        } catch (err) {
            console.warn('[Smart Hover] Pre-resolve failed for track:', track.name, err);
        }
    });
});
