const { test, expect } = require('@playwright/test');

const USER_ID = 'palmplay-e2e-user';
const APP_PATH = '/pamplay-frontend/home.html';

function makeWav(seconds = 35, sampleRate = 8000) {
    const samples = seconds * sampleRate;
    const dataBytes = samples * 2;
    const wav = Buffer.alloc(44 + dataBytes);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + dataBytes, 4);
    wav.write('WAVE', 8);
    wav.write('fmt ', 12);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(sampleRate, 24);
    wav.writeUInt32LE(sampleRate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(dataBytes, 40);
    for (let i = 0; i < samples; i += 1) {
        const value = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 5000);
        wav.writeInt16LE(value, 44 + i * 2);
    }
    return wav;
}

async function addTestPlaylist(page, wavBytes, count = 3) {
    await page.evaluate(async ({ base64, userId, count }) => {
        const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
        const audioBlob = new Blob([bytes], { type: 'audio/wav' });
        const playlistId = await window.PalmPlayDB.playlists.add({ name: 'E2E Test Playlist', userId });
        for (let index = 0; index < count; index += 1) {
            await window.PalmPlayDB.tracks.add({
                userId,
                playlistId,
                source: 'catalog',
                externalId: `e2e-track-${index}`,
                name: `E2E Tone ${index + 1}`,
                artist: 'PalmPlay Test',
                album: 'Regression Fixture',
                duration: 35,
                url: 'https://invalid.example/expired-stream.wav',
                art: '',
                audioBlob: null
            });
        }
    }, { base64: wavBytes.toString('base64'), userId: USER_ID, count });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.PalmPlayDB && window.PalmPlaySPA && window.PalmPlayer);
    await expect(page.locator('#local-tracks-list .playlist-item').filter({ hasText: 'E2E Test Playlist' })).toBeVisible();
    await page.locator('#local-tracks-list .playlist-item').filter({ hasText: 'E2E Test Playlist' }).click();
    await expect(page.locator('.track-row')).toHaveCount(count);
}

async function mockCatalogAndAudio(page, wavBytes) {
    let firstTrackLookups = 0;
    const audioUrl = 'http://127.0.0.1:4178/recovery.wav';

    await page.route('**/catalog-config.js', (route) => route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: "window.PALMPLAY_CATALOG = { apiBase: 'http://127.0.0.1:4178/mock-api' };"
    }));
    await page.route('http://127.0.0.1:4178/mock-api/search/songs*', (route) => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] })
    }));
    await page.route('http://127.0.0.1:4178/mock-api/songs/*', async (route) => {
        const id = new URL(route.request().url()).pathname.split('/').pop();
        if (id === 'e2e-track-0') {
            firstTrackLookups += 1;
            if (firstTrackLookups === 1) {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({ data: {
                        id,
                        name: 'E2E Tone 1',
                        duration: '35',
                        artists: { primary: [{ id: 'e2e-artist', name: 'PalmPlay Test' }] },
                        downloadUrl: [{ quality: '160kbps', url: 'http://127.0.0.1:4178/drop.wav' }]
                    } })
                });
                return;
            }
        }
        const index = Number(id.replace('e2e-track-', '')) || 0;
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: {
                id,
                name: `E2E Tone ${index + 1}`,
                duration: '35',
                artists: { primary: [{ id: 'e2e-artist', name: 'PalmPlay Test' }] },
                downloadUrl: [{ quality: '160kbps', url: audioUrl }]
            } })
        });
    });
    await page.route('http://127.0.0.1:4178/drop.wav', (route) => route.abort('failed'));
    await page.route('http://127.0.0.1:4178/recovery.wav', (route) => route.fulfill({
        status: 200,
        contentType: 'audio/wav',
        headers: { 'accept-ranges': 'bytes', 'cache-control': 'no-store' },
        body: wavBytes
    }));
    return () => firstTrackLookups;
}

async function openApp(page) {
    await page.addInitScript(({ userId }) => {
        localStorage.setItem('palmplay_user', JSON.stringify({
            id: userId,
            email: 'e2e@example.test',
            name: 'E2E User',
            isLoggedIn: true
        }));
    }, { userId: USER_ID });
    await page.goto(APP_PATH, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.PalmPlayDB && window.PalmPlaySPA && window.PalmPlayer);
}

async function waitForPlayingAudio(page) {
    await page.waitForFunction(() => {
        const audio = document.getElementById('palmplay-audio');
        return audio && !audio.paused && audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && audio.currentTime > 0;
    }, null, { timeout: 20000 });
}

test('playback keeps advancing through Home, Explore, login, signup, premium, and browser history', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const wav = makeWav();
    const firstLookupCount = await mockCatalogAndAudio(page, wav);
    await openApp(page);
    await addTestPlaylist(page, wav, 3);

    await page.locator('.track-row').first().click();
    await waitForPlayingAudio(page);
    expect(firstLookupCount()).toBeGreaterThanOrEqual(2); // first URL failed; the refreshed URL recovered.
    const switchStartedAt = await page.evaluate(() => performance.now());
    await page.evaluate(() => window.PalmPlayer.next());
    await expect(page.locator('.track-name')).toHaveText('E2E Tone 2');
    await waitForPlayingAudio(page);
    const trackSwitchLatencyMs = await page.evaluate((startedAt) => performance.now() - startedAt, switchStartedAt);
    console.log(`Mocked next-track ready latency: ${trackSwitchLatencyMs.toFixed(1)} ms`);

    const timeBeforeRoutes = await page.locator('#palmplay-audio').evaluate((audio) => audio.currentTime);
    const documentStartedAt = await page.evaluate(() => performance.timeOrigin);

    await page.locator('[data-pp-route="explore"]').click();
    await expect(page.locator('body')).toHaveClass(/view-explore/);
    await page.waitForTimeout(700);

    await page.evaluate(() => window.PalmPlayRoutes.go('login'));
    await expect(page.locator('.pp-route-frame-shell')).not.toHaveAttribute('hidden', '');
    let frame = page.frameLocator('.pp-route-frame');
    await expect(frame.locator('.login-title')).toContainText('Log in');

    await frame.locator('[data-pp-route="signup"]').click();
    await expect(page).toHaveURL(/signup\.html$/);
    frame = page.frameLocator('.pp-route-frame');
    await expect(frame.locator('.login-title')).toContainText('Sign up');

    await page.goBack();
    await expect(page).toHaveURL(/login\.html$/);
    frame = page.frameLocator('.pp-route-frame');
    await expect(frame.locator('.login-title')).toContainText('Log in');
    await page.goForward();
    await expect(page).toHaveURL(/signup\.html$/);

    await page.evaluate(() => window.PalmPlayRoutes.go('premium'));
    await expect(page).toHaveURL(/premium\.html$/);
    frame = page.frameLocator('.pp-route-frame');
    await expect(frame.locator('.hero-title')).toContainText('Experience Sound');
    await page.waitForTimeout(1000);

    const timeAfterRoutes = await page.locator('#palmplay-audio').evaluate((audio) => audio.currentTime);
    expect(timeAfterRoutes).toBeGreaterThan(timeBeforeRoutes + 1);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStartedAt);

    await page.evaluate(() => window.PalmPlayRoutes.go('home'));
    await expect(page.locator('.pp-route-frame-shell')).toHaveAttribute('hidden', '');
    await expect(page).toHaveURL(/home\.html$/);
    await waitForPlayingAudio(page);
    expect(pageErrors).toEqual([]);
});

test('rapid next/previous requests settle on a live track without freezing playback', async ({ page }) => {
    const wav = makeWav();
    await mockCatalogAndAudio(page, wav);
    await openApp(page);
    await addTestPlaylist(page, wav, 3);
    await page.locator('.track-row').first().click();
    await waitForPlayingAudio(page);

    await page.evaluate(() => {
        for (let i = 0; i < 4; i += 1) {
            window.PalmPlayer.next();
            window.PalmPlayer.prev();
        }
    });
    await page.waitForTimeout(1500);
    await waitForPlayingAudio(page);
    const state = await page.locator('#palmplay-audio').evaluate((audio) => ({
        currentTime: audio.currentTime,
        paused: audio.paused,
        error: audio.error?.code || null
    }));
    expect(state.paused).toBe(false);
    expect(state.error).toBeNull();
    expect(state.currentTime).toBeGreaterThan(0);
});
