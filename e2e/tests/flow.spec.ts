import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { create, fillOptions, next, openAnswers, toDashboard } from './helpers';

const SHOTS = resolve(import.meta.dirname, '../screenshots');
mkdirSync(SHOTS, { recursive: true });

/** Fail the test on any console error (CSP violations, Svelte runtime errors, ...). */
function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** Documentation screenshots, not assertions: Chromium in CI occasionally fails to capture one. */
async function shot(page: Page, name: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
      return;
    } catch (e) {
      if (attempt === 2) return console.warn(`screenshot '${name}' skipped: ${String(e)}`);
      await page.waitForTimeout(250);
    }
  }
}

interface Created {
  slug: string;
  adminLink: string;
  adminLinkWithPin: string;
  pin: string;
  accessCode: string;
  resultsCode: string;
  /** Full links including the #k= key; the slug alone no longer unlocks anything. */
  studentPath: string;
  resultsPath: string;
}

async function createSurvey(
  page: Page,
  title: string,
  projects: [string, number][],
  attach?: { option: number; name: string; text: string },
): Promise<Created> {
  // The server allows five new surveys per hour and IP, fewer than a full run creates. Only this request gets its own
  // address.
  await page.route('**/api/surveys', (route) => route.continue({ headers: { ...route.request().headers(), 'x-client-ip': randomUUID() } }));
  await page.goto('/new');
  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByRole('button', { name: '+ Description' }).click();
  await page.getByLabel('Description', { exact: true }).fill('Rank the **projects** you like.\n\n- one\n- two');
  // Details that need explaining are behind an (i): Markdown, for example.
  await page.getByRole('button', { name: 'What is Markdown?' }).first().click();
  await expect(page.getByRole('note')).toContainText('**bold**');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('note')).toHaveCount(0);
  await next(page);
  await expect(page.getByRole('textbox', { name: 'Option title' })).toHaveCount(3);
  await fillOptions(page, projects);
  if (attach) {
    await page.getByRole('button', { name: `Description and files for option ${attach.option + 1}` }).click();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: '+ Attach file' }).click()]);
    await chooser.setFiles({ name: attach.name, mimeType: 'text/markdown', buffer: Buffer.from(attach.text) });
    await expect(page.getByText(attach.name)).toBeVisible();
  }
  await next(page);
  await page.getByLabel('Minimum number of choices').fill('1');
  await page.getByLabel('Maximum number of choices').fill('2');
  await page.getByText('More settings').click();
  const accessCode = await page.getByLabel('Access code', { exact: true }).inputValue();
  const resultsCode = await page.getByLabel('Results code').inputValue();
  await shot(page, 'create-form');
  await next(page);
  await shot(page, 'create-check');
  await create(page);
  if (attach) await expect(page.getByText('All 1 files were uploaded.')).toBeVisible();
  await page.getByText('Show link and PIN separately').click();
  await page.getByRole('button', { name: 'Show' }).first().click();
  await page.getByRole('button', { name: 'Show' }).first().click();
  await page.getByRole('button', { name: 'Show' }).first().click();
  const adminLink = await page.getByRole('textbox', { name: 'Admin link', exact: true }).inputValue();
  const adminLinkWithPin = await page.getByRole('textbox', { name: 'Admin link with PIN' }).inputValue();
  const pin = await page.getByRole('textbox', { name: 'PIN', exact: true }).inputValue();
  const slug = /\/a\/([^#]+)#t=/.exec(adminLink)![1]!;
  expect(adminLinkWithPin).toBe(`${adminLink}&p=${pin}`);
  const toPath = (u: string) => {
    const url = new URL(u);
    return url.pathname + url.hash;
  };
  await page.getByText('Links for your class').click();
  const studentLink = toPath(await page.getByRole('textbox', { name: 'Survey link' }).inputValue());
  const resultsLink = toPath(await page.getByRole('textbox', { name: 'Results link' }).inputValue());
  expect(studentLink).toMatch(/#k=[\w-]{43}$/);
  expect(resultsLink).toMatch(/#k=[\w-]{43}$/);
  return { slug, adminLink, adminLinkWithPin, pin, accessCode, resultsCode, studentPath: studentLink, resultsPath: resultsLink };
}

async function studentSubmit(browser: Browser, c: Created, name: string, picks: string[]) {
  const ctx = await browser.newContext({ locale: 'en-US' });
  const page = await ctx.newPage();
  const errors = watchConsole(page);
  await page.goto(c.studentPath);
  await page.getByLabel('Access code').fill(c.accessCode);
  await page.getByRole('button', { name: 'Open survey' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await next(page);
  for (const p of picks) await page.getByRole('button', { name: `Add “${p}”` }).click();
  await next(page);
  await page.getByRole('button', { name: 'Send my choices' }).click();
  const thanks = page.getByText(`Thank you, ${name.trim()}!`);
  const taken = page.getByText('There is already an answer for this name');
  await expect(thanks.or(taken)).toBeVisible();
  const ok = await thanks.isVisible();
  expect(errors).toEqual([]);
  await ctx.close();
  return ok;
}

/** A valid result in MATWA's format: everyone in turn gets their first free choice, one place each. */
function firstFreeChoice(instanceText: string): string {
  const lines = instanceText.trim().split('\n');
  const n = Number(lines[0]!.split(' ')[0]);
  const used = new Set<number>();
  const out: string[] = [];
  for (let i = 1; i <= n; i++) {
    const prefs = lines[i]!.split(':')[1]!.trim().split(/\s+/).map(Number);
    const p = prefs.find((x) => !used.has(x));
    if (p === undefined) continue;
    used.add(p);
    out.push(`Student ${i} matched with project ${p}, supervised by Lecturer 1`);
  }
  return out.join('\n');
}

/** Builds the MATWA input in the advanced tools and pastes a greedy allocation (first free choice, one place each). */
async function pasteGreedy(admin: Page, name: string, students: number) {
  const advanced = admin.getByText('Advanced: compare with MATWA');
  if (!(await admin.getByRole('button', { name: /Build instance|Rebuild/ }).isVisible())) await advanced.click();
  await admin.getByRole('button', { name: /Build instance|Rebuild/ }).click();
  const show = admin.getByRole('button', { name: 'Show instance' });
  await expect(show.or(admin.getByRole('button', { name: 'Hide', exact: true }))).toBeVisible();
  if (await show.isVisible()) await show.click();
  await expect(admin.locator('pre').first()).toHaveText(new RegExp(`^${students} 3 1\\n`));
  const instanceText = (await admin.locator('pre').first().textContent())!;
  await admin.getByRole('button', { name: 'Paste result manually' }).click();
  await admin.getByLabel('Algorithm').fill(name);
  await admin.getByRole('dialog').getByRole('textbox').last().fill(firstFreeChoice(instanceText));
  await admin.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByRole('dialog')).toBeHidden();
}

test('creator, students, matching (paste fallback), publish and results', async ({ page, browser }) => {
  const errors = watchConsole(page);
  const c = await createSurvey(
    page,
    'Seminar Winter 2026',
    [
      ['Robotics', 1],
      ['Compilers', 1],
      ['Databases', 1],
    ],
    { option: 0, name: 'robotics.md', text: '# Robotics\n\nBuild a robot.' },
  );

  // The fragment token logs us in via the creation cookie already; the dashboard must not keep the token in the URL.
  await toDashboard(page);
  await expect(page.getByRole('heading', { name: 'Seminar Winter 2026' })).toBeVisible();
  await expect(page).not.toHaveURL(/#t=/);

  // A fresh browser must log in with link + PIN.
  const adminCtx = await browser.newContext({ locale: 'en-US' });
  const admin = await adminCtx.newPage();
  const adminErrors = watchConsole(admin);
  await admin.goto(c.adminLink);
  await expect(admin.getByText('Admin link detected')).toBeVisible();
  await expect(admin).not.toHaveURL(/#t=/);
  await admin.getByLabel('PIN').fill('000000');
  await admin.getByRole('button', { name: 'Sign in' }).click();
  await expect(admin.getByText(/Wrong credentials/)).toBeVisible();
  await admin.goto(c.adminLink);
  await admin.getByLabel('PIN').fill(c.pin);
  await admin.getByRole('button', { name: 'Sign in' }).click();
  await expect(admin.getByRole('heading', { name: 'Seminar Winter 2026' })).toBeVisible();

  // The link with the PIN signs in directly and leaves neither secret in the URL.
  const pinCtx = await browser.newContext({ locale: 'en-US' });
  const pinPage = await pinCtx.newPage();
  await pinPage.goto(c.adminLinkWithPin);
  await expect(pinPage.getByRole('heading', { name: 'Seminar Winter 2026' })).toBeVisible();
  await expect(pinPage).not.toHaveURL(/#/);
  await pinCtx.close();

  // Students cannot submit while in draft.
  const draftCtx = await browser.newContext({ locale: 'en-US' });
  const draft = await draftCtx.newPage();
  await draft.goto(c.studentPath);
  await draft.getByLabel('Access code').fill(c.accessCode);
  await draft.getByRole('button', { name: 'Open survey' }).click();
  await expect(draft.getByText('This survey is not open yet.')).toBeVisible();
  await draftCtx.close();

  await admin.getByRole('button', { name: 'Start survey' }).click();
  await expect(admin.getByRole('button', { name: 'Close survey' })).toBeVisible();
  await shot(admin, 'admin-overview');

  // Wrong access code is rejected.
  const badCtx = await browser.newContext({ locale: 'en-US' });
  const bad = await badCtx.newPage();
  await bad.goto(c.studentPath);
  await bad.getByLabel('Access code').fill('WRONGCODE');
  await bad.getByRole('button', { name: 'Open survey' }).click();
  await expect(bad.getByText('Wrong credentials.')).toBeVisible();
  // Without the #k= key the code alone is useless: no code field, just a hint.
  await bad.goto('about:blank');
  await bad.goto(`/s/${c.slug}`);
  await expect(bad.getByText('This link is incomplete')).toBeVisible();
  await expect(bad.getByLabel('Access code')).toHaveCount(0);
  await badCtx.close();

  expect(await studentSubmit(browser, c, 'Ada Lovelace', ['Robotics', 'Compilers'])).toBe(true);
  expect(await studentSubmit(browser, c, 'Alan Turing', ['Robotics', 'Databases'])).toBe(true);
  // Same name modulo case/whitespace is rejected.
  expect(await studentSubmit(browser, c, '  ada   LOVELACE ', ['Databases'])).toBe(false);

  // Step 2 (collect) lists both answers.
  const nav = admin.getByRole('navigation', { name: 'Sections' });
  await openAnswers(admin);
  await expect(admin.getByRole('button', { name: 'Ada Lovelace' })).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Alan Turing' })).toBeVisible();
  await shot(admin, 'admin-collect');

  // The attachment picked on the creation page arrived with its option.
  await nav.getByRole('link', { name: /Options/ }).click();
  await expect(admin.getByRole('row').filter({ hasText: 'Robotics' }).getByRole('button', { name: 'Files: 1' })).toBeVisible();
  await shot(admin, 'admin-options');

  // An interim allocation while the survey is still open (paste fallback: deterministic, no external network).
  await nav.getByRole('link', { name: /Allocate/ }).click();
  await admin.getByRole('button', { name: 'How is it calculated and recommended?' }).click();
  await expect(admin.getByRole('note')).toContainText('The survey is still running');
  await admin.keyboard.press('Escape');
  await pasteGreedy(admin, 'Hand-made', 2);
  // Alternatives are named by what they optimise; the name given when pasting is shown as a detail.
  const results = admin.getByText(/^Pasted result/);
  await expect(admin.getByTestId('alloc-origin')).toContainText('Pasted by hand · Hand-made');
  await expect(results).toHaveCount(1);
  await expect(admin.getByText('Recommended', { exact: true })).toBeVisible();

  // A new answer makes it outdated, but it is kept.
  expect(await studentSubmit(browser, c, 'Grace Hopper', ['Databases'])).toBe(true);
  await nav.getByRole('link', { name: /Allocate/ }).click();
  await expect(admin.getByText(/Outdated: since this calculation, answers have been added or changed \(1\)/)).toBeVisible();
  await expect(results).toHaveCount(1);
  await shot(admin, 'admin-allocate-outdated');

  // Recalculate (again by pasting); the new result is recommended.
  await pasteGreedy(admin, 'Hand-made 2', 3);
  await expect(admin.getByText('Recommended', { exact: true })).toBeVisible();
  await expect(admin.getByText('Other variants (1)')).toBeVisible();
  await shot(admin, 'admin-allocate');

  // Both perspectives on the result.
  await admin.getByRole('button', { name: 'View list' }).first().click();
  const dialog = admin.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'By option' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('heading', { name: 'Robotics' })).toBeVisible();
  await expect(dialog.getByText('Grace Hopper')).toBeVisible();
  await shot(admin, 'admin-allocation-by-option');
  await dialog.getByRole('button', { name: 'By person' }).click();
  // The lottery order decides who goes first, but Ada always gets one of her two choices.
  await expect(dialog.getByRole('row').filter({ hasText: 'Ada Lovelace' }).getByRole('cell').nth(1)).toHaveText(/^(Robotics|Compilers)$/);
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Publishing from an open survey closes it first.
  await admin.getByRole('button', { name: 'Close survey and publish' }).first().click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Close survey and publish' }).click();
  await expect(admin.getByRole('heading', { name: /^Published on / })).toBeVisible();
  await expect(admin.getByRole('heading', { name: 'Published allocation' })).toBeVisible();
  await shot(admin, 'admin-publish');

  // Results page requires the results code.
  const resCtx = await browser.newContext({ locale: 'en-US' });
  const res = await resCtx.newPage();
  const resErrors = watchConsole(res);
  await res.goto(c.resultsPath);
  await res.getByLabel('Results code').fill(c.resultsCode);
  await res.getByRole('button', { name: 'Show results' }).click();
  await expect(res.getByRole('heading', { name: 'Seminar Winter 2026' })).toBeVisible();
  await res.getByLabel('Find yourself').fill('ada');
  await expect(res.getByText(/^Assigned: /)).toBeVisible();
  await shot(res, 'results');
  await resCtx.close();

  expect(errors).toEqual([]);
  expect(adminErrors).toEqual([]);
  expect(resErrors).toEqual([]);
  await adminCtx.close();
});

test('German UI and language switch', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'de-DE' });
  const page = await ctx.newPage();
  const errors = watchConsole(page);
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Neue Umfrage erstellen' })).toBeVisible();
  await shot(page, 'home-de');
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Create a survey' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('link', { name: 'Create a survey' })).toBeVisible();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('mobile ranking with buttons @mobile', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile project only');
  const desk = await browser.newContext({ locale: 'en-US' });
  const creator = await desk.newPage();
  const c = await createSurvey(creator, 'Mobile test', [
    ['Alpha', 2],
    ['Beta', 2],
    ['Gamma', 2],
  ]);
  await toDashboard(creator);
  await creator.getByRole('button', { name: 'Start survey' }).click();
  await expect(creator.getByRole('button', { name: 'Close survey' })).toBeVisible();
  await desk.close();

  const errors = watchConsole(page);
  await page.goto(c.studentPath);
  await page.getByLabel('Access code').fill(c.accessCode);
  await page.getByRole('button', { name: 'Open survey' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Grace Hopper');
  await next(page);
  await page.getByRole('button', { name: 'Add “Alpha”' }).click();
  await page.getByRole('button', { name: 'Add “Gamma”' }).click();
  // Max is 2: the remaining add button is disabled.
  await expect(page.getByRole('button', { name: 'Add “Beta”' })).toBeDisabled();
  await page.getByRole('button', { name: 'Move “Gamma” up' }).click();
  const ranked = page.getByRole('list', { name: 'Your ranking' });
  await expect(ranked.getByRole('listitem').first()).toContainText('Gamma');
  await page.waitForTimeout(400); // let the reorder animation settle for the screenshot
  await shot(page, 'mobile-ranking');
  await next(page);
  await page.getByRole('button', { name: 'Send my choices' }).click();
  await expect(page.getByText('Thank you, Grace Hopper!')).toBeVisible();
  const receipt = page.locator('ol li');
  await expect(receipt.first()).toContainText('Gamma');
  expect(errors).toEqual([]);
});

/** An open survey with three answers; `page` ends up on the Allocate step. */
async function surveyToAllocate(page: Page, browser: Browser, title: string) {
  const c = await createSurvey(page, title, [
    ['P1', 1],
    ['P2', 2],
  ]);
  await toDashboard(page);
  await page.getByRole('button', { name: 'Start survey' }).click();
  await expect(page.getByRole('button', { name: 'Close survey' })).toBeVisible();
  for (const [name, picks] of [
    ['Stud One', ['P1', 'P2']],
    ['Stud Two', ['P1']],
    ['Stud Three', ['P2', 'P1']],
  ] as const) {
    expect(await studentSubmit(browser, c, name, [...picks])).toBe(true);
  }
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: /Allocate/ }).click();
}

/** The steps shown in the (unfolded) progress panel with their status, in order. */
const expectSteps = (page: Page, steps: Record<string, string>) =>
  expect
    .poll(() => page.locator('[data-step]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-step')}: ${e.getAttribute('data-status')}`)))
    .toEqual(Object.entries(steps).map(([id, status]) => `${id}: ${status}`));
const expectVariants = (page: Page, statuses: string[]) =>
  expect.poll(() => page.getByTestId('calc-variant').evaluateAll((els) => els.map((e) => e.getAttribute('data-status')))).toEqual(statuses);

test('shows the progress live while calculating', async ({ page, browser }) => {
  const errors = watchConsole(page);
  // The second result is saved only when the test says so.
  let save = () => {};
  const held = new Promise<void>((resolve) => (save = resolve));
  let results = 0;
  await page.route('**/allocations', async (route) => {
    if (route.request().method() === 'POST' && ++results === 2) await held;
    await route.continue();
  });
  await surveyToAllocate(page, browser, 'Live progress');
  await page.getByRole('button', { name: 'Calculate allocation' }).click();

  // The first result is shown while the next variant is still being calculated.
  const panel = page.getByTestId('calc-progress');
  await expectSteps(page, { prepare: 'done', solver: 'done', browser: 'running' });
  await expectVariants(page, ['done', 'running', 'waiting']);
  await expect(panel.getByRole('img', { name: /Choice 1/ })).toHaveCount(1);
  await expect(panel).toContainText('1 of 3 done');
  await shot(page, 'admin-allocate-progress');
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await shot(page, 'admin-allocate-progress-phone');
  save();
  await expect(panel.getByRole('heading')).toHaveText(/variants calculated: 3$/);
  expect(errors).toEqual([]);
});

test('says so when a variant fails, and counts everybody like the saved result', async ({ page, browser }) => {
  const errors = watchConsole(page);
  await page.route('**/allocations', (route) => {
    const { algorithm = '' } = (route.request().postDataJSON() ?? {}) as { algorithm?: string };
    // As if an answer had arrived meanwhile.
    return /^(Generous|Cost)/.test(algorithm) ? route.fulfill({ status: 409, json: { error: { code: 'STALE_INSTANCE', message: 'stale' } } }) : route.continue();
  });
  await surveyToAllocate(page, browser, 'Partly failed');
  // Stud Two only chose P1: once it is withdrawn, that answer is left out, and three people share two places.
  const sections = page.getByRole('navigation', { name: 'Sections' });
  await sections.getByRole('link', { name: /Options/ }).click();
  await page.getByRole('button', { name: 'P1', exact: true }).click();
  // Withdrawing leaves the dialog and what was typed in it alone.
  const option = page.getByRole('dialog');
  await option.getByLabel('Description (optional, Markdown)').fill('Not saved yet');
  await option.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(option.getByRole('button', { name: 'Restore', exact: true })).toBeVisible();
  await expect(option.getByLabel('Description (optional, Markdown)')).toHaveValue('Not saved yet');
  await option.getByText('Close', { exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('Withdrawn', { exact: true })).toBeVisible();
  await sections.getByRole('link', { name: /Allocate/ }).click();
  await page.getByRole('button', { name: 'Calculate allocation' }).click();

  const panel = page.getByTestId('calc-progress');
  await expect(panel.getByRole('heading')).toHaveText('Not everything could be calculated');
  await expectVariants(page, ['failed', 'failed', 'done']);
  await expect(page.getByRole('alert')).toHaveText('The answers have changed meanwhile. Please recalculate the allocation.');
  await expect(panel).toContainText('3 people, 1 options');
  const live = (await panel.getByRole('img').getAttribute('aria-label'))!;
  expect(live).toContain('Without a place: 1');
  await expect(page.getByRole('img', { name: live, exact: true })).toHaveCount(2); // in the panel and in the results

  // The advanced tools cannot interfere while the next calculation is still collecting answers.
  await page.getByText('Advanced: compare with MATWA').click();
  const rebuild = page.getByRole('button', { name: 'Rebuild' });
  await expect(rebuild).toBeEnabled();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/instance', async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Recalculate' }).first().click();
  await expectSteps(page, { prepare: 'running' });
  await expect(rebuild).toBeDisabled();
  release();
  await expectVariants(page, ['failed', 'failed', 'done']);
  expect(errors).toEqual([]);
});

test('calculates in the browser without any other service', async ({ page, browser, baseURL }) => {
  const errors = watchConsole(page);
  const elsewhere: string[] = [];
  page.on('request', (r) => {
    if (/^(https?|wss?):/.test(r.url()) && new URL(r.url()).origin !== baseURL) elsewhere.push(r.url());
  });
  await surveyToAllocate(page, browser, 'In the browser');

  // The solver's files are gone, as in a tab that is older than the last deployment.
  const solverFiles = '**/localSolver.worker*';
  await page.route(solverFiles, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.getByRole('button', { name: 'Calculate allocation' }).click();
  await expect(page.getByRole('alert')).toContainText('Please reload the page', { timeout: 30_000 });
  // The panel stays open and shows which step failed.
  await expectSteps(page, { prepare: 'done', solver: 'failed' });
  await shot(page, 'admin-allocate-failed');
  await page.unroute(solverFiles);
  errors.length = 0; // the browser reports the wrong file type

  await page.reload();
  await page.getByRole('button', { name: 'Calculate allocation' }).click();
  // Folded after a success; the steps can be looked up.
  const panel = page.getByTestId('calc-progress');
  await expect(panel.getByRole('heading')).toHaveText(/^Finished in (\d+ s|under 1 s) · variants calculated: 3$/, { timeout: 30_000 });
  await expect(panel.getByRole('listitem')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Show steps' }).click();
  await expectSteps(page, { prepare: 'done', solver: 'done', browser: 'done' });
  await expect(panel).toContainText('3 people, 2 options');
  await page.getByText(/^Other variants \(\d+\)$/).click();
  await expect(page.getByTestId('alloc-origin').filter({ hasText: 'Calculated in the browser (HiGHS)' })).toHaveCount(3);
  await expect(page.getByText('New', { exact: true })).toHaveCount(3);
  expect(elsewhere).toEqual([]);
  await expect(page.getByText('Recommended', { exact: true })).toBeVisible();
  await shot(page, 'admin-allocate-browser');
  // Publishing works in a browser that suppresses confirm(), and can be retried when it failed after closing the survey.
  await page.evaluate(() => (window.confirm = () => false));
  await page.route('**/publish', (route) => route.abort(), { times: 1 });
  await page.getByRole('button', { name: 'Close survey and publish' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close survey and publish' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Cannot reach the server');
  errors.length = 0; // the aborted request
  await page.getByRole('dialog').getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Published on / })).toBeVisible();
  await page.getByRole('button', { name: 'Unpublish' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Unpublish' }).click();
  await expect(page.getByRole('heading', { name: 'Not published yet' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('leads with the own adjustment, and with the published result once it is outdated', async ({ page, browser }) => {
  await surveyToAllocate(page, browser, 'Own adjustment');
  await page.getByRole('button', { name: 'Calculate allocation' }).click();
  const headline = page.getByRole('heading', { level: 2 });
  await expect(headline).toHaveText('2 of 3 get their first choice', { timeout: 30_000 });

  // Taking a place away always gives other numbers than the recommended result.
  await page.getByRole('button', { name: 'Adjust' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Stud Three' }).selectOption({ label: 'Without a place' });
  await dialog.getByRole('button', { name: 'Save as new result' }).click();
  await expect(dialog).toBeHidden();
  await expect(headline).toContainText('1 without a place');

  // The main button publishes the adjustment, not the recommended result.
  await page.getByRole('button', { name: 'Close survey and publish' }).first().click();
  await expect(dialog).toContainText('Adjusted by hand');
  await dialog.getByRole('button', { name: 'Close survey and publish' }).click();
  await expect(page.getByRole('heading', { name: /^Published on / })).toBeVisible();

  // Another answer makes everything outdated; the page still shows what the class sees.
  const nav = page.getByRole('navigation', { name: 'Sections' });
  await openAnswers(page);
  await page.getByRole('button', { name: '+ Add answer' }).click();
  await dialog.getByLabel('Name').first().fill('Stud Four');
  await dialog.getByRole('button', { name: 'Add “P2”' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await nav.getByRole('link', { name: /Allocate/ }).click();
  await expect(page.getByText(/^Outdated: since this calculation/).first()).toBeVisible();
  await expect(headline).toContainText('1 without a place');
  await expect(page.getByRole('article')).toContainText('Published');
});

test('asks in the page, not with browser pop-ups, before deleting and renaming', async ({ page, browser }) => {
  const errors = watchConsole(page);
  // A browser that suppresses pop-ups answers "no" to all of them without showing anything.
  await page.addInitScript(() => {
    window.confirm = () => false;
    window.prompt = () => null;
  });
  await surveyToAllocate(page, browser, 'Pop-ups');
  const dialog = page.getByRole('dialog');
  const nav = page.getByRole('navigation', { name: 'Sections' });
  const confirmDelete = () => dialog.last().getByRole('button', { name: 'Delete', exact: true }).click();

  // A result: cancelling keeps it, an error stays in the dialog, and the second try deletes it.
  await page.getByRole('button', { name: 'Calculate allocation' }).click();
  await page.getByText(/^Other variants \(\d+\)$/).click({ timeout: 30_000 });
  const results = page.getByTestId('alloc-origin');
  await expect(results).toHaveCount(3);
  const deleteFirst = () => page.getByRole('button', { name: 'Delete', exact: true }).first().click();
  await deleteFirst();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  // Asking again right after cancelling: the browser reports the first close late, which must not close the new question.
  await deleteFirst();
  await page.evaluate(async () => {
    const button = (label: string, root: ParentNode) => Array.from(root.querySelectorAll('button')).find((b) => b.textContent!.trim() === label)!;
    const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); }; // lets the page update, but no events in
    button('Cancel', document.querySelector('dialog[open]')!).click();
    await settle();
    button('Delete', document.querySelector('main ul')!).click();
    await settle();
  });
  await page.waitForTimeout(200);
  await expect(dialog).toBeVisible();
  await page.route('**/allocations/*', (route) => route.abort(), { times: 1 });
  await confirmDelete();
  await expect(dialog.getByRole('alert')).toContainText('Cannot reach the server');
  await expect(results).toHaveCount(3);
  await confirmDelete();
  await expect(dialog).toBeHidden();
  await expect(results).toHaveCount(2);

  // An answer: the question opens on top of the edit dialog.
  await openAnswers(page);
  await page.getByRole('button', { name: 'Stud Two' }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toHaveCount(2);
  await shot(page, 'admin-confirm');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await confirmDelete();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Stud Two' })).toHaveCount(0);
  // Several answers at once.
  await page.getByLabel('Select all shown').check();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toContainText('Permanently delete 2 answers?');
  await confirmDelete();
  await expect(page.getByRole('button', { name: 'Stud One' })).toHaveCount(0);

  // Files: the upload warning, renaming and deleting.
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: 'Files' }).click();
  const pick = () => page.getByLabel('Upload files').locator('input[type=file]').setInputFiles({ name: 'data.zip', mimeType: 'application/zip', buffer: Buffer.from('x') });
  await pick();
  await expect(dialog).toContainText('data.zip');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('No files yet.')).toBeVisible();
  await pick();
  await dialog.getByRole('button', { name: 'Upload anyway' }).click();
  await expect(page.getByRole('cell', { name: 'data.zip' })).toBeVisible();
  // The name is edited in its row; nothing around it moves.
  const newName = page.getByLabel('New file name');
  const actions = page.getByRole('button', { name: 'Rename' });
  await actions.scrollIntoViewIfNeeded();
  const place = await actions.boundingBox();
  await actions.click();
  await expect(newName).toBeFocused();
  expect(await actions.boundingBox()).toEqual(place);
  await newName.fill('discarded.zip');
  await page.keyboard.press('Escape');
  await expect(newName).toHaveCount(0);
  await expect(actions).toBeFocused();
  await expect(page.getByRole('cell', { name: 'data.zip' })).toBeVisible();
  await actions.click();
  await newName.fill('renamed.zip');
  // Switching windows and confirming a word of an input method do not save yet.
  await newName.evaluate((el) => {
    el.dispatchEvent(new FocusEvent('blur'));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
  });
  await expect(newName).toBeFocused();
  await expect(newName).toBeEditable();
  // A failure keeps the typed name for another try.
  await page.route('**/files/*', (r) => (r.request().method() === 'PATCH' ? r.abort() : r.fallback()));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(newName).toHaveValue('renamed.zip');
  await expect(newName).toBeFocused();
  await page.unroute('**/files/*');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('cell', { name: 'renamed.zip' })).toBeVisible();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await confirmDelete();
  await expect(page.getByText('No files yet.')).toBeVisible();
  // Going back closes a question that belongs to the page left behind.
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: 'Settings' }).click();
  // A deletion date that is too late is refused, not shortened.
  const expiry = page.getByLabel('Delete on');
  const allowed = await expiry.inputValue();
  await expiry.fill(`${new Date().getFullYear() + 3}-01-01`);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('The deletion date can be at most one year ahead.')).toBeVisible();
  await expect(expiry).toBeFocused();
  await expiry.fill(allowed);
  await page.getByText('New admin link, new PIN, new keys').click();
  await page.getByRole('button', { name: 'Re-encrypt with new keys' }).click();
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(dialog).toBeHidden();

  // New credentials.
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: 'Settings' }).click();
  await page.getByText('New admin link, new PIN, new keys').click();
  await page.getByRole('button', { name: 'Generate new credentials' }).click();
  await dialog.getByRole('button', { name: 'Generate new credentials' }).click();
  await expect(page.getByText('PIN', { exact: true }).first()).toBeVisible();
  await expect(dialog).toBeHidden();

  // An option, and the survey link.
  await nav.getByRole('link', { name: /Collect answers/ }).click();
  const link = () => page.getByRole('link', { name: /See the survey as your students do/ }).getAttribute('href');
  const before = await link();
  await page.getByText('Copy link and code separately').click();
  await page.getByRole('button', { name: 'New survey link' }).click();
  await dialog.getByRole('button', { name: 'New survey link' }).click();
  await expect(dialog).toBeHidden();
  expect(await link()).not.toBe(before);
  expect(errors).toEqual([]);
});
