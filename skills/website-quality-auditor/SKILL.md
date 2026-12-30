---
name: website-quality-auditor
description: Audit a web project for responsive UI, browser functionality, accessibility, broken links, images, performance, and SEO. Use for static sites and GitHub-hosted web apps.
---

# Website Quality Auditor

## Mission

Run an evidence-based quality review of a website before and after changes. Prioritise real user journeys, mobile usability, accessibility, and regressions. Never claim a check passed unless its command ran and its output supports that claim.

## Scope

1. Responsive UI at 360px, 390px, 430px, 540px, and 1280px desktop.
2. Navigation, links, forms, buttons, filters, menus, and primary user journeys included in the configured Playwright tests.
3. Uncaught page errors and broken images on the homepage and district gallery images loaded by the configured checks.
4. Accessibility: semantic controls, labels, keyboard access, contrast, and axe-core WCAG checks on the configured homepage audit.
5. Performance, SEO, and best practices using Lighthouse CI against the local checked-out site.
6. Screenshot and trace capture on test failure for diagnosis; no approved visual-regression baseline is currently implemented.
7. Regression protection for existing features and business-critical links covered by explicit tests.

## Tools

- Playwright: browser automation, configured viewport coverage, screenshots, interactions, and link checks.
- axe-core via @axe-core/playwright: automated WCAG findings.
- Lighthouse CI: performance, accessibility, SEO, and best-practice scoring.
- GitHub Actions: repeatable PR and main-branch execution against the exact checked-out tree.

Automated tools cannot judge every visual or usability issue. A human/AI visual review must inspect screenshots and evaluate hierarchy, tap-target comfort, readability, content density, sticky elements, and whether tasks can be completed comfortably on a phone.

## Run in this repository

    npm ci
    npx playwright install --with-deps chromium webkit
    node scripts/serve.js
    npm run test:ui
    npm run audit:lighthouse

The local server listens on http://127.0.0.1:4173/. Set BASE_URL only when intentionally testing another local preview:

    BASE_URL=http://127.0.0.1:4173/ npm run test:ui

The current Playwright suite covers the homepage at 360px, 390px, 430px, 540px, and 1280px; district-card and mobile Plan Trip interactions; internal homepage links; and planner overlap checks at 390px. It is not a comprehensive audit of every district, attraction, trip, and planner route.

## Audit procedure

1. Identify the deployed URL, repository, default branch, build/deploy process, and critical user journeys.
2. Inspect project structure and existing test scripts before adding dependencies or changing configuration.
3. Run baseline tests before editing. Save screenshots and record failing checks.
4. Test configured mobile widths at 360px, 390px, 430px, and 540px. Inspect horizontal overflow, clipped controls, text wrapping, navigation, cards, maps, dialogs, forms, and sticky/fixed elements.
5. Test desktop at 1280px to detect regressions.
6. Exercise the configured user journeys, not just page loading. Use realistic inputs and assert visible outcomes.
7. Run axe-core and Lighthouse. Report violations and scores with the actual run date and URL.
8. Inspect uncaught page errors, broken images, empty or placeholder links, internal-link responses, and the configured district/planner journeys.
9. Classify each finding as Critical, High, Medium, or Low. Include page/route, viewport, reproducible steps, expected result, actual result, evidence, and suggested fix.
10. Re-run the affected checks and the regression suite after any fix.
11. Produce a final report with PASS / FAIL / NOT TESTED for every area. Clearly disclose untested routes and external-service limitations.

## Safety and change controls

- Audit first; do not silently modify application behaviour.
- Implement fixes only when explicitly requested. Use a new branch and pull request; do not push directly to the default branch.
- Never merge a PR without explicit user approval.
- Preserve affiliate links, booking links, analytics, legal notices, and existing business-critical URLs unless the user explicitly authorises a change.
- Do not invent fees, opening hours, availability, ratings, or factual travel information.
- Do not weaken or delete tests merely to obtain a green result. Explain flaky or environment-dependent tests.
- Keep secrets out of logs, screenshots, test fixtures, and reports.
- Do not attribute a third-party resource failure to first-party code without evidence.

## Report template

- Project / tested URL / commit:
- Date and tested browsers:
- Viewports:
- Overall verdict:
- Critical / High / Medium / Low findings:
- Mobile UX:
- Desktop UX:
- Functional journeys:
- Accessibility:
- Performance / SEO:
- Console / network / broken links:
- Regression checks:
- Not tested / limitations:
- Recommended next actions:

Every result must link to test output, screenshot, trace, Lighthouse report, or a clear reproduction.
