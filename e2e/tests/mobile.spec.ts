import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { create, fillOptions, next, openAnswers, toDashboard } from './helpers';


/**
 * Phone layout (runs in the `mobile` project): no element may stick out of the viewport, so nothing needs
 * sideways scrolling and nothing is cut off. Wide tables may scroll inside their own box.
 */
async function overflowing(page: Page): Promise<string[]> {
  await page.waitForTimeout(300);
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const label = (el: Element) => `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 40)}"`;
    // Boxes meant to scroll sideways: the `scroll-x` utility (wide tables), Markdown tables and code blocks.
    const sideScroller = (el: Element) => el.classList.contains('scroll-x') || el.classList.contains('md-table') || el.tagName === 'PRE';
    // Deliberate cut-off: `truncate`, line clamps and sr-only labels.
    const deliberateClip = (el: Element, s: CSSStyleDeclaration) =>
      s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none' || el.clientWidth <= 2;
    const inScroller = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (sideScroller(p) || deliberateClip(p, getComputedStyle(p))) return true;
      }
      return false;
    };
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const s = getComputedStyle(el);
      // Any other box that clips or scrolls (dialog bodies, rounded boxes) must not hide content sideways.
      if (
        s.overflowX !== 'visible' &&
        el.scrollWidth > el.clientWidth + 1 &&
        !sideScroller(el) &&
        !deliberateClip(el, s) &&
        !inScroller(el)
      ) {
        out.push(`${label(el)} clips ${el.scrollWidth} > ${el.clientWidth}`);
      }
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || (r.right <= vw + 1 && r.left >= -1) || inScroller(el)) continue;
      out.push(`${label(el)} ${Math.round(r.left)}..${Math.round(r.right)} / ${vw}`);
    }
    return out;
  });
}

async function openDemo(page: Page) {
  await expect(async () => {
    await page.goto('/');
    await expect(page.getByTestId('home-demo')).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  expect(await overflowing(page)).toEqual([]);
  await page.getByTestId('home-demo').click();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
}

test('@mobile admin and student pages fit a phone screen', async ({ page, context }) => {
  await openDemo(page);
  const admin = page.url().split('?')[0]!;
  for (const tab of ['options', 'collect', 'collect&view=answers', 'allocate', 'publish', 'files', 'settings']) {
    await page.goto(`${admin}?tab=${tab}`);
    await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
    expect(await overflowing(page), tab).toEqual([]);
  }

  // Dialogs: full-screen on phones, with their buttons inside the screen.
  await page.goto(`${admin}?tab=allocate`);
  await page.getByRole('button', { name: 'Adjust' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(await overflowing(page), 'adjust dialog').toEqual([]);
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await cancel.click();

  // Student view: rank a few options; the buttons must stay usable.
  const studentPromise = context.waitForEvent('page');
  await page.getByTestId('demo-banner').getByRole('link', { name: /Try it as a student/ }).click();
  const student = await studentPromise;
  await expect(student.getByLabel('Name', { exact: true })).toBeVisible();
  expect(await overflowing(student), 'student').toEqual([]);
  await student.getByLabel('Name', { exact: true }).fill('Ada Lovelace');
  await next(student);
  for (let i = 0; i < 3; i++) await student.getByRole('button', { name: /^Add “/ }).first().click();
  expect(await overflowing(student), 'student with ranking').toEqual([]);
  await next(student);
  await expect(student.getByRole('button', { name: 'Submit', exact: true })).toBeVisible();
  expect(await overflowing(student), 'student check').toEqual([]);
});

test('@mobile the dialog for missing students fits a phone screen', async ({ page }) => {
  await page.route('**/api/surveys', (route) => route.continue({ headers: { ...route.request().headers(), 'x-client-ip': randomUUID() } }));
  await page.goto('/new');
  await page.getByLabel('Title', { exact: true }).fill('Phone class');
  expect(await overflowing(page), 'new: name').toEqual([]);
  await next(page);
  await fillOptions(page, [['Robotics', 9]]);
  await page.getByRole('button', { name: 'Description and files for option 1' }).click();
  expect(await overflowing(page), 'new: options').toEqual([]);
  await next(page);
  await page.getByText('More settings').click();
  expect(await overflowing(page), 'new: rules').toEqual([]);
  await next(page);
  await expect(page.getByLabel('Creation key')).toBeVisible();
  expect(await overflowing(page), 'new: check').toEqual([]);
  await create(page);
  expect(await overflowing(page), 'created').toEqual([]);
  await toDashboard(page);
  await openAnswers(page);

  await page.getByRole('button', { name: 'Add missing students' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Missing names').fill('Ada Lovelace\nMaximiliane Alexandra von und zu Hohenlohe-Langenburg');
  expect(await overflowing(page), 'names').toEqual([]);
  await dialog.getByRole('button', { name: 'Add 2' }).click();
  await expect(dialog.getByRole('status').first()).toContainText('2');
  await dialog.getByRole('button', { name: 'Compare with full list' }).click();
  await dialog.getByLabel('Full list of all students').fill('Ada Lovelace\nMaximiliane Alexandra Hohenlohe\nGrace Hopper');
  await expect(dialog.getByRole('button', { name: /^Suggestion: / })).toBeVisible();
  expect(await overflowing(page), 'list').toEqual([]);
  await page.screenshot({ path: resolve(import.meta.dirname, '../screenshots/mobile-missing-students.png') });
  await expect(dialog.getByRole('button', { name: /^Add 2/ })).toBeInViewport({ ratio: 1 });

  // A question on top of the edit dialog.
  await dialog.getByRole('button', { name: /^Add 2/ }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();
  await page.getByRole('button', { name: /^Maximiliane/ }).first().click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toHaveCount(2);
  expect(await overflowing(page), 'question').toEqual([]);
  await page.screenshot({ path: resolve(import.meta.dirname, '../screenshots/mobile-confirm.png') });
  await expect(dialog.last().getByRole('button', { name: 'Delete', exact: true })).toBeInViewport({ ratio: 1 });
});
