const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests/website-quality',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL: process.env.BASE_URL || 'http://127.0.0.1:4173/',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure'
  },
  projects: [
    { name: 'mobile-360', use: { ...devices['iPhone 13'], viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true } },
    { name: 'mobile-390', use: { ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    { name: 'mobile-430', use: { ...devices['iPhone 13'], viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true } },
    { name: 'wide-mobile-540', use: { ...devices['iPhone 13'], viewport: { width: 540, height: 960 }, isMobile: true, hasTouch: true } },
    { name: 'desktop-1280', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } }
  ]
});
