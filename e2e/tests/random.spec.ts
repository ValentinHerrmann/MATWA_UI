import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Browser } from '@playwright/test';

const CREATION_KEY = process.env.E2E_CREATION_KEY ?? 'e2e-creation-key-123';
const SHOTS = resolve(import.meta.dirname, '../screenshots');
mkdirSync(SHOTS, { recursive: true });

test('random option: chosen by a student, added for missing students, drawn after the allocation', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // Its own address for the limit of new surveys per hour, and no MATWA: the browser calculates.
  await page.route('**/api/surveys', (route) => route.continue({ headers: { ...route.request().headers(), 'x-client-ip': randomUUID() } }));
  await page.route('https://matws.optimalmatching.com/**', (route) => route.abort());

  await page.goto('/new');
  await page.getByLabel('Title', { exact: true }).fill('Class 9b');
  for (const [i, [name, places]] of [['Robotics', 1], ['Compilers', 2], ['Databases', 2]].entries()) {
    await page.getByRole('textbox', { name: 'Option title' }).nth(i).fill(String(name));
    await page.getByRole('spinbutton').nth(i).fill(String(places));
  }
  await page.getByLabel('Minimum number of choices').fill('1');
  await page.getByLabel('Maximum number of choices').fill('2');
  const allowRandom = page.getByLabel('Students may choose a random option instead of ranking');
  await expect(allowRandom).not.toBeChecked();
  await allowRandom.check();
  const accessCode = await page.getByLabel('Access code', { exact: true }).inputValue();
  await page.getByLabel('Creation key').fill(CREATION_KEY);
  await page.getByRole('button', { name: 'Create survey' }).click();
  const link = new URL(await page.getByRole('textbox', { name: 'Survey link' }).inputValue());
  await page.getByLabel('I have saved my access details.').check();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  await page.getByRole('button', { name: 'Start survey' }).click();
  await expect(page.getByRole('button', { name: 'Close survey' })).toBeVisible();

  const submit = async (b: Browser, name: string, pick: string | null) => {
    const ctx = await b.newContext({ locale: 'en-US' });
    const student = await ctx.newPage();
    student.on('pageerror', (e) => errors.push(String(e)));
    await student.goto(link.pathname + link.hash);
    await student.getByLabel('Access code').fill(accessCode);
    await student.getByRole('button', { name: 'Continue' }).click();
    await student.getByLabel('Name', { exact: true }).fill(name);
    if (pick) await student.getByRole('button', { name: `Add “${pick}”` }).click();
    else {
      await student.getByRole('radio', { name: /I want a random option/ }).check();
      await expect(student.getByRole('button', { name: /^Add “/ })).toHaveCount(0);
      await student.setViewportSize({ width: 390, height: 844 });
      await student.screenshot({ path: `${SHOTS}/student-random.png`, fullPage: true });
    }
    await student.getByRole('button', { name: 'Review & submit' }).click();
    await student.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(student.getByText(`Thank you, ${name}!`)).toBeVisible();
    if (!pick) await expect(student.getByText(/^Random option: you will get one of the places/)).toBeVisible();
    await ctx.close();
  };
  // Two want the only place in Robotics, so one of them is left over; "Grase" is a typing mistake.
  await submit(browser, 'Ada Lovelace', 'Robotics');
  await submit(browser, 'Grase Hopper', 'Robotics');
  await submit(browser, 'Alan Turing', null);

  // The class list knows five people: two answered under their own name, one with a typing mistake, two not at all.
  const nav = page.getByRole('navigation', { name: 'Sections' });
  await nav.getByRole('link', { name: /Collect answers/ }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Alan Turing' })).toContainText('Random option');
  await page.getByRole('button', { name: 'Add missing students' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Compare with full list' }).click();
  await dialog
    .getByLabel('Full list of all students')
    .fill('Last name;First name\nLovelace;Ada\nHopper;Grace\nTuring;Alan\nNoether;Emmy\nKnuth;Donald');
  await expect(dialog.getByText('5 on the list · 2 have answered · 3 missing')).toBeVisible();
  await dialog.getByRole('button', { name: 'Suggestion: Grace Hopper' }).click();
  await expect(dialog.getByLabel('Match “Grase Hopper”')).toHaveValue('Grace Hopper');
  await expect(dialog.getByText('5 on the list · 3 have answered · 2 missing')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/admin-missing-students.png` });
  await dialog.getByRole('button', { name: 'Match 1, add 2' }).click();
  await expect(dialog.getByText('Done: 2 added, 1 matched.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await expect(page.getByText('5 answers').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Grace Hopper' })).toBeVisible();
  await expect(page.getByText('Grase Hopper')).toHaveCount(0);
  // Added entries stay unlocked, so the student can still answer.
  await expect(page.getByRole('row').filter({ hasText: 'Emmy Noether' })).toContainText('Unlocked');

  // Five people, five places: everyone gets one, and the lists say who was drawn.
  await nav.getByRole('link', { name: /Allocate/ }).click();
  await page.getByRole('button', { name: 'Calculate allocation' }).click();
  await expect(page.getByText('Recommended', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/without a place/)).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'Choice 1: 1, Random option: 3, Not chosen: 1' }).first()).toBeVisible();
  // The progress panel counts them the same way.
  const panel = page.getByTestId('calc-progress');
  await panel.getByRole('button', { name: 'Show steps' }).click();
  await expect(panel).toContainText('5 people');
  await expect(panel.getByRole('img', { name: 'Choice 1: 1, Random option: 3, Not chosen: 1' }).first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/admin-allocate-random.png`, fullPage: true });
  await page.getByRole('button', { name: 'View list' }).first().click();
  await dialog.getByRole('button', { name: 'By person' }).click();
  const cells = await dialog.getByRole('row').evaluateAll((rows) => rows.map((r) => Array.from(r.querySelectorAll('td')).map((c) => c.textContent!.trim())).filter((c) => c.length === 3));
  expect(cells.map((c) => c[0]).sort()).toEqual(['Ada Lovelace', 'Alan Turing', 'Donald Knuth', 'Emmy Noether', 'Grace Hopper']);
  expect(cells.map((c) => c[1]).sort()).toEqual(['Compilers', 'Compilers', 'Databases', 'Databases', 'Robotics']);
  expect(['Ada Lovelace', 'Grace Hopper']).toContain(cells.find((c) => c[1] === 'Robotics')![0]);
  for (const name of ['Alan Turing', 'Donald Knuth', 'Emmy Noether']) expect(cells.find((c) => c[0] === name)![2]).toMatch(/random/i);
  await dialog.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Close survey and publish' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close survey and publish' }).click();
  await expect(page.getByRole('heading', { name: 'Published allocation' })).toBeVisible();
  expect(errors).toEqual([]);
});
