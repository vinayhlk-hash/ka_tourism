const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const fs = require('node:fs');
const path = require('node:path');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function inspectImageUrlsSequentially(request, urls) {
  const unique = [...new Set(urls.filter(Boolean))];
  const broken = [];
  const rateLimited = [];
  let nextIndex = 0;
  // Check every distinct URL with a bounded pool; HEAD avoids downloading image bodies.
  // A GET fallback handles servers that do not implement HEAD.
  async function checkUrl(url) {
    let lastStatus = null;
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        let response = await request.head(url, { timeout: 10000, maxRedirects: 8 });
        if (response.status() === 405 || response.status() === 501) {
          response = await request.get(url, { timeout: 10000, maxRedirects: 8 });
        }
        lastStatus = response.status();
        if (lastStatus === 429) {
          if (attempt < 2) {
            await delay([250, 500][attempt]);
            continue;
          }
          rateLimited.push({ url, status: lastStatus, attempts: 3 });
          return;
        }
        if (lastStatus >= 500) {
          if (attempt < 2) {
            await delay([250, 500][attempt]);
            continue;
          }
          broken.push({ url, status: lastStatus, attempts: 3 });
          return;
        }
        if (!response.ok()) broken.push({ url, status: lastStatus });
        return;
      } catch (error) {
        lastError = error.message;
        if (attempt < 2) await delay([250, 500][attempt]);
      }
    }
    if (lastError) broken.push({ url, error: lastError, attempts: 3 });
  }
  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= unique.length) return;
      await checkUrl(unique[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(12, unique.length) }, () => worker()));
  return { checked: unique.length, broken, rateLimited };
}

async function plannerOverlapReport(page) {
  return page.evaluate(() => {
    const rect = el => { const r=el.getBoundingClientRect(); return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}; };
    const visible = el => {
      if (!el || el.hidden) return false;
      const s=getComputedStyle(el),r=el.getBoundingClientRect();
      return s.display!=='none' && s.visibility!=='hidden' && Number(s.opacity)>0 && r.width>0 && r.height>0;
    };
    const overlaps = (a,b) => Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1;
    const issues=[];
    const steps=['#wizardStep1','#wizardStep2','#wizardStep3','#wizardStep4'].map(s=>document.querySelector(s)).filter(visible);
    for(let i=0;i<steps.length;i++) for(let j=i+1;j<steps.length;j++) {
      const a=rect(steps[i]),b=rect(steps[j]);
      if(overlaps(a,b)) issues.push({kind:'step-step',a:steps[i].id,b:steps[j].id,aRect:a,bRect:b});
    }
    const controls=steps.flatMap(step=>[...step.querySelectorAll('input,select,textarea,button')].filter(visible));
    for(let i=0;i<controls.length;i++) for(let j=i+1;j<controls.length;j++) {
      const aEl=controls[i],bEl=controls[j];
      if(aEl.contains(bEl)||bEl.contains(aEl)) continue;
      const a=rect(aEl),b=rect(bEl);
      if(overlaps(a,b)) issues.push({kind:'control-control-overlap',a:aEl.outerHTML.slice(0,180),b:bEl.outerHTML.slice(0,180),aRect:a,bRect:b});
    }
    const scroll=document.querySelector('#plannerScroll'),foot=document.querySelector('#plannerFoot');
    if(visible(scroll)&&visible(foot)){const a=rect(scroll),b=rect(foot);if(overlaps(a,b))issues.push({kind:'footer-over-scroll-content',aRect:a,bRect:b});}
    const cards=[...document.querySelectorAll('#tripPlanOutput .trip-day,#tripPlanOutput .stay-card,#tripPlanOutput .stay-tier')].filter(visible);
    // Footer controls are checked against the scroll viewport above; only
    // the in-flow budget bar is compared directly with plan cards here.
    const bars=['#wizardBudgetBar'].map(s=>document.querySelector(s)).filter(visible);
    for(const bar of bars) for(const card of cards) {
      if(bar===card||bar.contains(card)||card.contains(bar)) continue;
      const br=rect(bar),cr=rect(card);
      if(overlaps(br,cr)) issues.push({kind:'bar-covering-plan-content',bar:'#'+bar.id,content:card.className||card.id,barRect:br,contentRect:cr});
    }
    return issues;
  });
}

test('homepage loads and has no uncaught page errors', async ({ page }) => {
  const pageErrors=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  const response=await page.goto('./',{waitUntil:'domcontentloaded'});
  expect(response,'homepage should return a response').not.toBeNull();
  expect(response.status(),'homepage should return a successful HTTP status').toBeLessThan(400);
  await expect(page.locator('body')).toBeVisible();
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  expect(pageErrors,'uncaught browser errors').toEqual([]);
});

test('layout does not overflow horizontally', async ({ page }) => {
  await page.goto('./',{waitUntil:'domcontentloaded'});
  await page.evaluate(()=>document.fonts.ready);
  const dimensions=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,document:document.documentElement.scrollWidth,body:document.body.scrollWidth}));
  expect(dimensions.document,`horizontal overflow: viewport=${dimensions.viewport}px, document=${dimensions.document}px, body=${dimensions.body}px`).toBeLessThanOrEqual(dimensions.viewport+1);
});

test.describe('image URL audits', () => {
  test.describe.configure({ retries: 0 });

  test('homepage images load with bounded concurrency and useful alternative text', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    test.skip(testInfo.project.name !== 'desktop-1280', 'external image requests are checked once to avoid duplicate Wikimedia traffic');
    await page.route('**/*', route => route.request().resourceType() === 'image' ? route.abort() : route.continue());
    await page.goto('./',{waitUntil:'domcontentloaded'});
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    const images=await page.locator('img').evaluateAll(nodes=>nodes.map(img=>({
      source:(img.getAttribute('src')||img.getAttribute('data-src')||'').trim(),
      missingAlt:!img.hasAttribute('alt')||!img.getAttribute('alt').trim()
    })).filter(img=>img.source));
    const missingAlt=images.filter(img=>img.missingAlt);
    const urls=images.map(img=>new URL(img.source,page.url()).href).filter(url=>!url.startsWith('data:'));
    const report=await inspectImageUrlsSequentially(page.request,urls);
    const issues={missingAlt,broken:report.broken,rateLimitedDeferred:report.rateLimited,checked:report.checked};
    expect({missingAlt,broken:report.broken},JSON.stringify(issues,null,2)).toEqual({missingAlt:[],broken:[]});
    if(report.rateLimited.length) console.warn('Wikimedia rate-limited after sequential retries; deferred rather than reported as broken:',report.rateLimited);
  });

  test('district hero and gallery images in data.js resolve with bounded retry/backoff', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    test.skip(testInfo.project.name !== 'desktop-1280', 'district image URLs are checked once to avoid duplicate Wikimedia traffic');
    const raw=fs.readFileSync(path.resolve(__dirname,'../../data.js'),'utf8');
    const json=raw.replace(/^\s*const\s+districts\s*=\s*/,'').replace(/;\s*$/,'');
    const districts=JSON.parse(json);
    const urls=districts.flatMap(d=>[d.image,...(Array.isArray(d.gallery)?d.gallery.map(item=>item.url):[])]);
    const report=await inspectImageUrlsSequentially(page.request,urls);
    expect(report.broken,JSON.stringify(report,null,2)).toEqual([]);
    if(report.rateLimited.length) console.warn('Wikimedia rate-limited after sequential retries; deferred rather than reported as broken:',report.rateLimited);
  });

});
test('internal links across the site resolve in the checked-out tree', async ({ page }) => {
  const routes = [
    './', './planner.html', './trips.html', './privacy.html', './contact.html', './credits.html',
    './trip-mysuru-coorg.html', './trip-hampi-badami-pattadakal.html',
    './trip-coastal-karnataka.html', './trip-malnad-chikkamagaluru-jog.html',
    './trip-bengaluru-nandi-lepakshi.html', './trip-mysuru-bandipur.html',
    './trip-hassan-heritage.html', './trip-bidar-kalaburagi.html'
  ];
  const checked = new Map(), failures = [], placeholders = [];
  for (const route of routes) {
    await page.goto(route, { waitUntil: 'domcontentloaded' });
    const pageUrl = page.url();
    const links = await page.locator('a[href]').evaluateAll(anchors => anchors.map(a => ({
      href: a.getAttribute('href'),
      label: (a.innerText || a.getAttribute('aria-label') || '').trim()
    })));
    for (const link of links) {
      const href = (link.href || '').trim();
      if (!href || href === '#') { placeholders.push({ route, label: link.label, href }); continue; }
      if (/^(mailto:|tel:|javascript:|data:)/i.test(href)) continue;
      const url = new URL(href, pageUrl);
      if (url.origin !== new URL(pageUrl).origin) continue;
      url.hash = '';
      if (!checked.has(url.toString())) checked.set(url.toString(), { route, href });
    }
  }
  // Inspect dynamically populated district-modal links as well as static page anchors.
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  const modalLinks = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('#districtGrid .district-photo-card')].map(card => card.id.replace(/^district-/, ''));
    const found = [];
    for (const id of ids) {
      try { openModal(id); } catch (error) { found.push({ route: 'district:' + id, href: '', label: 'openModal error: ' + error.message }); continue; }
      for (const a of document.querySelectorAll('#detailsModal a[href]')) {
        found.push({ route: 'district:' + id, href: a.getAttribute('href'), label: (a.innerText || a.getAttribute('aria-label') || '').trim(), role: a.getAttribute('role'), className: String(a.className || '') });
      }
    }
    return found;
  });
  for (const link of modalLinks) {
    if (link.role === 'button' || /leaflet-control-zoom/.test(link.className || '')) continue;
    const href = (link.href || '').trim();
    if (!href || href === '#') { placeholders.push(link); continue; }
    if (/^(mailto:|tel:|javascript:|data:)/i.test(href)) continue;
    const url = new URL(href, page.url());
    if (url.origin !== new URL(page.url()).origin) continue;
    url.hash = '';
    if (!checked.has(url.toString())) checked.set(url.toString(), link);
  }
  await Promise.all([...checked.entries()].map(async ([target, source]) => {
    const response = await page.request.get(target);
    if (!response.ok()) failures.push({ ...source, status: response.status() });
  }));
  const linkReport = { placeholders, internal404s: failures };
  expect(linkReport, JSON.stringify(linkReport, null, 2)).toEqual({ placeholders: [], internal404s: [] });
});

test('modal share links, district card and modal chrome work', async ({ page }, testInfo) => {
  await page.goto('./',{waitUntil:'domcontentloaded'});
  const card=page.locator('#district-bagalkote');
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.locator('#detailsModal')).toBeVisible();
  await expect(page.locator('#modalShareWa')).toHaveAttribute('href',/^https:\/\/wa\.me\//);
  await expect(page.locator('#modalShareFb')).toHaveAttribute('href',/^https:\/\/www\.facebook\.com\/sharer\//);
  if (testInfo.project.name === 'mobile-390') {
    const bottomHit = await page.evaluate(() => {
      const modal = document.getElementById('detailsModal');
      const nav = document.getElementById('bottomNav');
      const hit = document.elementFromPoint(Math.floor(innerWidth / 2), innerHeight - 14);
      return {
        insideModal: !!modal && (modal === hit || modal.contains(hit)),
        insideBottomNav: !!nav && (nav === hit || nav.contains(hit)),
        hit: hit ? hit.tagName + (hit.id ? '#' + hit.id : '') : null
      };
    });
    expect(bottomHit.insideModal, JSON.stringify(bottomHit)).toBe(true);
    expect(bottomHit.insideBottomNav, JSON.stringify(bottomHit)).toBe(false);
    const modalContent = page.locator('#detailsModal .modal-content');
    await modalContent.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(page.locator('#detailsModal #modalTitle')).toBeVisible();
    await expect(page.locator('#detailsModal .destination-tab-nav')).toBeVisible();
  }
});

test('desktop Build your own trip CTA opens the planner', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1280', 'desktop hero CTA check');
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  const link = page.locator('.trip-path-build');
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/planner\.html$/);
  await expect(page.locator('#tripPlannerTitle')).toBeVisible();
});

test('bottom navigation Plan Trip opens the planner on mobile', async ({ page },testInfo) => {
  test.skip(testInfo.project.name!=='mobile-390','bottom navigation is a mobile control');
  await page.goto('./',{waitUntil:'domcontentloaded'});
  const link=page.locator('#bottomNav a[href="planner.html"]');
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/planner\.html$/);
  await expect(page.locator('#tripPlannerTitle')).toBeVisible();
});

test('ready-made trip handoff notice is contextual and dismissible', async ({ page }) => {
  await page.goto('./planner.html?circuit=mysuru-coorg', { waitUntil: 'domcontentloaded' });
  const banner = page.locator('#wizardHandoffBanner');
  await expect(banner).toBeVisible();
  await expect(page.locator('#wizardHandoffMessage')).toContainText('Mysuru–Coorg');
  await banner.locator('.wizard-handoff-dismiss').click();
  await expect(banner).toBeHidden();
});

test('selected-place tray caps its height and Clear all appears at five places', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile-390', 'selected-place tray sizing is checked at 390px');
  await page.goto('./planner.html', { waitUntil: 'domcontentloaded' });
  await page.locator('#wizardNextBtn').click();
  await expect(page.locator('#wizardStep2')).toBeVisible();
  await page.locator('#wizardNextBtn').click(); // trigger the empty-interest validation hint
  const hint = page.locator('#wizardInterestHint');
  await expect(hint).toContainText('Pick at least one interest');
  const hintOutsideNav = await hint.evaluate(el => !el.closest('.wizard-nav'));
  expect(hintOutsideNav).toBe(true);
  await page.locator('#wizardInterestGrid button').first().click();
  await page.locator('#wizardNextBtn').click();
  await expect(page.locator('#wizardStep3')).toBeVisible();
  const places = page.locator('#wizardPlaceCards button');
  expect(await places.count()).toBeGreaterThanOrEqual(5);
  for (let i = 0; i < 5; i++) await places.nth(i).click();
  const tray = page.locator('#wizardTray');
  await expect(tray).toBeVisible();
  await expect(page.locator('#wizardClearAllBtn')).toBeVisible();
  const trayHeight = await page.locator('#wizardTrayChips').evaluate(el => el.getBoundingClientRect().height);
  expect(trayHeight).toBeLessThanOrEqual(90);
  await page.locator('#wizardClearAllBtn').click();
  await expect(page.locator('#wizardTrayCount')).toContainText('Your places (0)');
  await expect(page.locator('#wizardClearAllBtn')).toBeHidden();
});

test('planner steps and action bars never overlap content at 390px', async ({ page },testInfo) => {
  test.skip(testInfo.project.name!=='mobile-390','measured overlap audit is specifically 390px');
  await page.goto('./planner.html',{waitUntil:'domcontentloaded'});
  await expect(page.locator('#wizardStep1')).toBeVisible();
  const snapshots=[await plannerOverlapReport(page)];
  await page.locator('#wizardNextBtn').click();
  await expect(page.locator('#wizardStep2')).toBeVisible();
  const interest=page.locator('#wizardInterestGrid button').first();
  await expect(interest).toBeVisible();
  await interest.click();
  await page.locator('#wizardNextBtn').click();
  await expect(page.locator('#wizardStep3')).toBeVisible();
  snapshots.push(await plannerOverlapReport(page));
  const place=page.locator('#wizardPlaceCards button').first();
  await expect(place).toBeVisible();
  await place.click();
  await page.locator('#wizardNextBtn').click();
  await expect(page.locator('#wizardStep4')).toBeVisible();
  await expect(page.locator('#tripPlanOutput')).not.toBeEmpty();
  snapshots.push(await plannerOverlapReport(page));
  await page.goto('./trip-mysuru-coorg.html', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.trip-actionbar')).toBeVisible();
  const tripIssues = await page.evaluate(() => {
    const bar = document.querySelector('.trip-actionbar');
    const heading = document.querySelector('.trip-day h2');
    if (!bar || !heading) return [{ kind: 'missing-trip-actionbar-or-day-heading' }];
    const a = bar.getBoundingClientRect(), b = heading.getBoundingClientRect();
    const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    return overlap ? [{ kind: 'trip-actionbar-covering-day-heading', bar: {top:a.top,bottom:a.bottom,left:a.left,right:a.right}, heading: {top:b.top,bottom:b.bottom,left:b.left,right:b.right} }] : [];
  });
  const issues = [...snapshots.flat(), ...tripIssues];
  expect(issues, JSON.stringify(issues, null, 2)).toEqual([]);
});

test('homepage meets automated accessibility checks', async ({ page }) => {
  await page.goto('./',{waitUntil:'domcontentloaded'});
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  const results=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  const violations=results.violations.map(v=>({id:v.id,impact:v.impact,description:v.description,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}));
  expect(violations,JSON.stringify(violations,null,2)).toEqual([]);
});

test('interactive controls are not clipped at the tested viewport', async ({ page }) => {
  await page.goto('./',{waitUntil:'domcontentloaded'});
  const clipped=await page.locator('button,a,input,select,textarea,[role="button"]').evaluateAll(nodes=>nodes.filter(el=>{
    const r=el.getBoundingClientRect(),s=getComputedStyle(el);
    const shown=el.getClientRects().length>0&&s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)>0;
    const carousel=!!el.closest('.featured-track,.swiper-wrapper,.slick-track,[data-carousel-track]');
    return shown&&!carousel&&r.width>0&&r.height>0&&(r.left < -1||r.right>innerWidth+1);
  }).map(el=>({tag:el.tagName,text:(el.innerText||el.getAttribute('aria-label')||'').trim().slice(0,80)})));
  expect(clipped,JSON.stringify(clipped,null,2)).toEqual([]);
});
