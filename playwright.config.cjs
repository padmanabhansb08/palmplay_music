const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
    testDir: './tests/e2e',
    testMatch: '**/*.spec.cjs',
    timeout: 90000,
    expect: { timeout: 15000 },
    fullyParallel: false,
    reporter: 'list',
    use: {
        baseURL: 'http://127.0.0.1:4178',
        browserName: 'chromium',
        headless: true,
        serviceWorkers: 'block',
        launchOptions: {
            executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '/usr/bin/chromium',
            args: ['--no-sandbox', '--disable-dev-shm-usage']
        }
    },
    webServer: {
        command: 'python3 -m http.server 4178 --bind 127.0.0.1',
        url: 'http://127.0.0.1:4178/pamplay-frontend/home.html',
        reuseExistingServer: !process.env.CI,
        timeout: 30000
    }
});
