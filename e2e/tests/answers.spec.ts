import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const CREATION_KEY = process.env.E2E_CREATION_KEY ?? 'e2e-creation-key-123';
const PROJECTS = ['Robotics', 'Compilers', 'Databases', 'Networks', 'Graphics', 'Security'];

test('imports 120 submissions, handles problems, bulk actions and exports', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/new');
  await page.getByLabel('Title', { exact: true }).fill('Large course');
  for (let i = 0; i < PROJECTS.length; i++) {
    if (i >= 3) await page.getByRole('button', { name: '+ Add option' }).click();
    await page.getByRole('textbox', { name: 'Option title' }).nth(i).fill(PROJECTS[i]!);
    await page.getByRole('spinbutton').nth(i).fill('25');
  }
  await page.getByLabel('Creation key').fill(CREATION_KEY);
  await page.getByRole('button', { name: 'Create survey' }).click();
  await page.getByLabel('I have saved my access details.').check();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Large course' })).toBeVisible();

  // 120 valid rows (one with a project number, one with an unknown title) plus a duplicate name.
  const rows = ['Name;Comment;Choice 1;Choice 2;Choice 3'];
  for (let i = 1; i <= 120; i++) {
    const p = (k: number) => PROJECTS[(i + k) % PROJECTS.length]!;
    rows.push(`Student ${String(i).padStart(3, '0')};${i % 10 === 0 ? 'note' : ''};${p(0)};${p(1)};${i === 7 ? 'Physics' : i === 8 ? '1' : p(2)}`);
  }
  rows.push('student 001;;Robotics;;');
  const nav = page.getByRole('navigation', { name: 'Sections' });
  await nav.getByRole('link', { name: /Collect answers/ }).click();
  await page.getByRole('button', { name: 'Import answers' }).click();
  await page.getByLabel('… or paste rows here').fill(rows.join('\n'));
  await expect(page.getByText('119 will be imported · 0 skipped · 2 with errors')).toBeVisible();
  await page.getByLabel('Physics').selectOption({ label: 'Security' });
  await expect(page.getByText('120 will be imported · 0 skipped · 1 with errors')).toBeVisible();
  await page.getByRole('button', { name: 'Import 120' }).click();
  await expect(page.getByText('Import finished: 120 new, 0 updated, 0 skipped.')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();

  await expect(page.getByText('120 answers').first()).toBeVisible();

  // Filter, select and unlock in bulk.
  await page.getByLabel('Search …').fill('Student 01');
  await expect(page.getByText('10 of 120')).toBeVisible();
  await page.getByLabel('Select all shown').check();
  await expect(page.getByText('10 selected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page.locator('td .badge', { hasText: 'Unlocked' })).toHaveCount(10);

  // Export round trip: the CSV export contains every person and re-reads without errors.
  await page.getByLabel('Search …').fill('');
  await page.locator('summary', { hasText: 'Export' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Answers as CSV (Excel)' }).click()]);
  const csv = readFileSync((await download.path())!, 'utf8');
  expect(csv.trim().split(/\r\n/)).toHaveLength(121);
  expect(csv).toContain('Student 007;;Compilers;Databases;Security');
  expect(csv).toContain('Student 008;;Databases;Networks;Robotics');
  await page.getByRole('button', { name: 'Import answers' }).click();
  await page.getByLabel('… or paste rows here').fill(csv);
  await expect(page.getByText('0 will be imported · 120 skipped · 0 with errors')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();

  // Removing the first choice keeps the others at their rank, until the gap is closed.
  await page.getByLabel('Search …').fill('Student 001');
  const row = page.getByRole('row').filter({ hasText: 'Student 001' });
  const dialog = page.getByRole('dialog');
  const ranked = dialog.getByRole('list', { name: 'Your ranking' }).getByRole('listitem');
  const openRow = () => page.getByRole('button', { name: 'Student 001' }).click();
  await expect(row.getByRole('cell').nth(2)).toHaveText('Compilers');
  await openRow();
  await dialog.getByRole('button', { name: 'Remove “Compilers”' }).click();
  await expect(ranked).toContainText(['Empty', 'Databases', 'Networks']);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // It is kept out of the random draw as well, also after saving.
  await expect(dialog.getByRole('checkbox', { name: 'Compilers' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(row.getByRole('cell').nth(2)).toHaveText('');
  await expect(row.getByRole('cell').nth(3)).toHaveText('Databases');
  await expect(row.getByRole('cell').nth(5)).toHaveText('2');
  // Dragging a choice out leaves a gap as well; one at the end disappears.
  await openRow();
  await expect(dialog.getByRole('checkbox', { name: 'Compilers' })).toBeChecked();
  const drag = async (text: string) => {
    const from = (await ranked.filter({ hasText: text }).getByText(text).boundingBox())!;
    const to = (await dialog.getByRole('list', { name: 'Available options' }).getByRole('listitem').first().boundingBox())!;
    await page.mouse.move(from.x + 10, from.y + 8);
    await page.mouse.down();
    await page.mouse.move(from.x - 60, from.y + 8, { steps: 5 });
    await page.mouse.move(to.x + 60, to.y + 20, { steps: 15 });
    await page.waitForTimeout(400);
    await page.mouse.up();
    await page.waitForTimeout(500); // the list settles after the drop
  };
  await drag('Databases');
  await expect(ranked).toHaveCount(3);
  await expect(ranked).toContainText(['Empty', 'Empty', 'Networks']);
  await expect(dialog.getByText('1 chosen')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close the gap at rank 1' }).click();
  await dialog.getByRole('button', { name: 'Close the gap at rank 1' }).click();
  await expect(ranked).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(row.getByRole('cell').nth(2)).toHaveText('Networks');

  // A choice removed after a keyboard drag stays removed when another one is dragged out.
  await expect(dialog).toBeHidden();
  await page.getByLabel('Search …').fill('Student 002');
  await page.getByRole('button', { name: 'Student 002' }).click();
  await expect(ranked).toContainText(['Databases', 'Networks', 'Graphics']);
  await ranked.nth(0).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(ranked).toContainText(['Networks', 'Databases', 'Graphics']);
  await page.waitForTimeout(300); // list animation
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Remove “Graphics”' }).click();
  await expect(ranked).toHaveCount(2);
  await page.waitForTimeout(300); // list animation
  await drag('Databases');
  await expect(ranked).toHaveCount(1);
  await expect(ranked).toContainText(['Networks']);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByLabel('Search …').fill('');

  // The demand table is one click away below the answers.
  await page.getByText('How popular is each option?').click();
  await expect(page.getByRole('button', { name: 'Chosen at all' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('imprint and privacy pages', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.getByRole('link', { name: 'Imprint' }).click();
  await expect(page.getByRole('heading', { name: 'Imprint' })).toBeVisible();
  await expect(page.getByText('Arcisstraße 21')).toBeVisible();
  await page.getByRole('link', { name: 'Privacy' }).click();
  await expect(page.getByRole('heading', { name: 'Privacy notice' })).toBeVisible();
  await page.getByRole('button', { name: 'DE', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Datenschutzerklärung' })).toBeVisible();
});
