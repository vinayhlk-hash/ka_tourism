const { test, expect } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

async function settleImages(page) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.locator('img').evaluateAll(async images => {
    images.forEach(img => { img.loading = 'eager'; });
    await Promise.all(images.map(img => new Promise(resolve => {
      if (img.complete) return resolve();
      let done = false;
      const finish = () => { if (done) return; done = true; clearTimeout(timer); resolve(); };
      const timer = setTimeout(finish, 15000);
      img.addEventListener('load', finish, { once: true });
      img.addEventListener('error', finish, { once: true });
    })));
  });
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

test('homepage images load and have useful alternative text', async ({ page }) => {
  await page.goto('./',{waitUntil:'domcontentloaded'});
  await settleImages(page);
  const issues=await page.locator('img').evaluateAll(images=>images.filter(img=>{
    const source=(img.currentSrc||img.getAttribute('src')||'').trim();
    return !!source&&(!img.complete||img.naturalWidth===0||!img.hasAttribute('alt')||!img.getAttribute('alt').trim());
  }).map(img=>({src:img.currentSrc||img.src,missingAlt:!img.hasAttribute('alt')||!img.getAttribute('alt').trim(),failed:img.complete&&img.naturalWidth===0})));
  expect(issues,JSON.stringify(issues,null,2)).toEqual([]);
});

test('all district gallery images resolve from data.js', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1280', 'one complete gallery-image pass per workflow');
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  const urls = await page.evaluate(() => [...new Set(districts.flatMap(d => (d.gallery || []).map(g => g.url)).filter(url => typeof url === 'string' && url.trim()).map(url => url.replace('width=960', 'width=250').replace('/960px-', '/250px-')))]);
  expect(urls.length, 'district gallery URLs should be present in data.js').toBeGreaterThan(0);
  const failures = [];
  for (let i = 0; i < urls.length; i += 8) {
    const results = await Promise.all(urls.slice(i, i + 8).map(async src => {
      try {
        const response = await page.request.get(src, { timeout: 12000 });
        const contentType = response.headers()['content-type'] || '';
        return response.ok() && contentType.toLowerCase().startsWith('image/')
          ? null
          : { src, status: response.status(), contentType };
      } catch (error) {
        return { src, reason: String(error).slice(0, 180) };
      }
    }));
    failures.push(...results.filter(Boolean));
  }
  expect(failures, JSON.stringify(failures, null, 2)).toEqual([]);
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
    await expect(page.locator('#detailsModal .modal-head')).toBeVisible();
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
  const hint = page.locator('#step2NextHint');
  await expect(hint).toContainText('Pick at least one interest');
  const hintOutsideNav = await hint.evaluate(el => !el.closest('.wizard-nav'));
  expect(hintOutsideNav).toBe(true);
  await page.locator('#wizardInterestGrid button').first().click();
  await page.locator('#wizardNextBtn').click();
  await expect(page.locator('#wizardStep3')).toBeVisible();
  const places = page.locator('#wizardPlaceCards button');
  await expect(places).toHaveCount(await places.count());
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
