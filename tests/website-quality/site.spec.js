const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

test('homepage loads and has no uncaught page errors', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  const response = await page.goto('./', { waitUntil: 'domcontentloaded' });
  expect(response, 'homepage should return a response').not.toBeNull();
  expect(response.status(), 'homepage should return a successful HTTP status').toBeLessThan(400);
  await expect(page.locator('body')).toBeVisible();
  await page.waitForLoadState('networkidle').catch(() => {});
  expect(pageErrors, 'uncaught browser errors').toEqual([]);
});

test('layout does not overflow horizontally', async ({ page }) => {
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.fonts.ready);
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth
  }));
  expect(
    dimensions.document,
    `horizontal overflow: viewport=${dimensions.viewport}px, document=${dimensions.document}px, body=${dimensions.body}px`
  ).toBeLessThanOrEqual(dimensions.viewport + 1);
});

test('images have loaded or expose useful alternative text', async ({ page }) => {
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  const imageIssues = await page.locator('img').evaluateAll(images => images
    .filter(img => !img.complete || img.naturalWidth === 0 || !img.hasAttribute('alt'))
    .map(img => ({ src: img.currentSrc || img.src, missingAlt: !img.hasAttribute('alt'), failed: img.complete && img.naturalWidth === 0 })));
  expect(imageIssues, JSON.stringify(imageIssues, null, 2)).toEqual([]);
});

test('internal links do not point to empty destinations', async ({ page }) => {
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  const emptyLinks = await page.locator('a').evaluateAll(links => links
    .filter(a => !a.getAttribute('href') || !a.getAttribute('href').trim() || a.getAttribute('href') === '#')
    .map(a => (a.innerText || a.getAttribute('aria-label') || 'unnamed link').trim()));
  expect(emptyLinks, 'links with empty or placeholder href').toEqual([]);
});

test('homepage meets automated accessibility checks', async ({ page }) => {
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const violations = results.violations.map(v => ({
    id: v.id, impact: v.impact, description: v.description,
    nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary }))
  }));
  expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
});

test('interactive controls are not clipped at the tested viewport', async ({ page }) => {
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  const clipped = await page.locator('button, a, input, select, textarea, [role="button"]').evaluateAll(nodes => nodes
    .filter(el => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && (r.left < -1 || r.right > innerWidth + 1 || s.visibility === 'hidden');
    })
    .map(el => ({ tag: el.tagName, text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 80) })));
  expect(clipped, JSON.stringify(clipped, null, 2)).toEqual([]);
});