/**
 * PalmPlay route helper. When the persistent app shell is present, internal
 * destinations are handed to it so the page-scoped audio engine stays mounted.
 * Standalone auth pages retain a normal same-origin navigation fallback.
 */
(function () {
    const PLAYBACK_KEY = 'pp_playback_state';

    function detectBase() {
        const p = window.location.pathname;
        if (p === '/app' || p.startsWith('/app/')) return '/app';
        const idx = p.indexOf('/pamplay-frontend');
        if (idx !== -1) return '/pamplay-frontend';
        return '/pamplay-frontend';
    }

    const base = detectBase();
    const useCleanUrls = base === '/app';
    const pages = {
        home: useCleanUrls ? '/app' : `${base}/home.html`,
        explore: useCleanUrls ? '/app/explore' : `${base}/explore.html`,
        login: useCleanUrls ? '/app/login' : `${base}/login.html`,
        signup: useCleanUrls ? '/app/signup' : `${base}/signup.html`,
        premium: useCleanUrls ? '/app/premium' : `${base}/premium.html`,
    };

    const normalizePath = (path) => (path || '/').replace(/\/+$/, '') || '/';

    function routeKeyForUrl(rawUrl, anchor) {
        const explicit = anchor?.getAttribute('data-pp-route');
        if (explicit && pages[explicit]) return explicit;
        const raw = String(rawUrl || '').trim();
        if (!raw || raw.startsWith('#')) return '';
        let target;
        try {
            target = new URL(raw, window.location.href);
        } catch {
            return '';
        }
        if (target.origin !== window.location.origin) return '';
        const targetPath = normalizePath(target.pathname);
        for (const [key, path] of Object.entries(pages)) {
            if (normalizePath(new URL(path, window.location.origin).pathname) === targetPath) return key;
        }
        if (targetPath === '/' || targetPath === '/index.html') return 'home';
        if (targetPath.endsWith('/home.html')) return 'home';
        if (targetPath.endsWith('/explore.html')) return 'explore';
        if (targetPath.endsWith('/login.html')) return 'login';
        if (targetPath.endsWith('/signup.html')) return 'signup';
        if (targetPath.endsWith('/premium.html')) return 'premium';
        return '';
    }

    function isExplorePage() {
        const p = window.location.pathname;
        return p.includes('/explore') || p.endsWith('explore.html');
    }

    function isHomePage() {
        const p = window.location.pathname;
        return p.endsWith('home.html') || p === '/app' || p === '/app/';
    }

    /** Save state for a true document unload; route changes normally stay in-page. */
    function savePlaybackState() {
        try {
            const audioEl = document.getElementById('palmplay-audio') || document.querySelector('audio');
            const trackName = document.querySelector('.track-name')?.textContent || '';
            const artistName = document.querySelector('.artist-name')?.textContent || '';
            const albumArtBg = document.querySelector('.album-art')?.style.backgroundImage || '';
            if (!audioEl || !audioEl.src || trackName === 'Select a song' || !trackName) return;
            const payload = {
                src: audioEl.src,
                currentTime: Number.isFinite(audioEl.currentTime) ? audioEl.currentTime : 0,
                paused: audioEl.paused,
                volume: audioEl.volume,
                trackName,
                artistName,
                albumArtBg,
                savedAt: Date.now(),
            };
            sessionStorage.setItem(PLAYBACK_KEY, JSON.stringify(payload));
        } catch (e) {
            // Storage can be unavailable in private browsing; navigation still works.
        }
    }

    function goInPlace(pageKey) {
        if (!pages[pageKey]) return false;
        // Embedded auth/premium pages can also hand their navigation back to the
        // parent app shell; same-origin checks are enforced by the browser.
        try {
            if (window.parent !== window && window.parent.PalmPlaySPA?.go) {
                return !!window.parent.PalmPlaySPA.go(pageKey);
            }
        } catch (e) {
            // A cross-origin parent is not a supported app shell.
        }
        return !!(window.PalmPlaySPA && window.PalmPlaySPA.go(pageKey));
    }

    function go(pageKey) {
        const url = pages[pageKey];
        if (!url) return;
        if (goInPlace(pageKey)) return;
        savePlaybackState();
        document.body.classList.add('page-leaving');
        setTimeout(() => {
            window.location.href = url;
        }, 150);
    }

    function applyLinkRoutes() {
        document.querySelectorAll('[data-pp-route]').forEach((el) => {
            const key = el.getAttribute('data-pp-route');
            if (pages[key]) el.setAttribute('href', pages[key]);
        });
    }

    // Intercept any known same-origin app destination, not only Home/Explore.
    document.addEventListener('click', function (e) {
        const anchor = e.target.closest('a[href]');
        if (!anchor || anchor.target || anchor.hasAttribute('download') || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        const key = routeKeyForUrl(anchor.getAttribute('href') || anchor.href, anchor);
        if (!key) return;

        if (goInPlace(key)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        savePlaybackState();
        document.body.classList.add('page-leaving');
        setTimeout(() => {
            window.location.href = pages[key];
        }, 150);
    }, true);

    window.addEventListener('beforeunload', savePlaybackState);

    window.PalmPlayRoutes = {
        base,
        pages,
        page: (key) => pages[key] || pages.home,
        go,
        isExplorePage,
        isHomePage,
        applyLinkRoutes,
        savePlaybackState,
        PLAYBACK_KEY,
        routeKeyForUrl,
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', applyLinkRoutes);
    } else {
        applyLinkRoutes();
    }
})();
