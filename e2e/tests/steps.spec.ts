import { expect, test } from '@playwright/test';
import { fillOptions, next } from './helpers';

test('new survey: steps can be left and changed without losing anything', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const question = (name: string) => page.getByRole('heading', { level: 1, name });
  await page.goto('/new');

  // A step has to be right before going on; the field gets the focus.
  await next(page);
  await expect(page.getByRole('alert')).toHaveText('Give your survey a name.');
  const title = page.getByLabel('Title', { exact: true });
  await expect(title).toBeFocused();
  await title.fill('Steps');
  await page.keyboard.press('Enter');

  // The new question gets the focus, so keyboard and screen reader continue there.
  await expect(question('What can people choose from?')).toBeFocused();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await fillOptions(page, [['Robotics', 4]]);
  await next(page);
  await page.getByLabel('Minimum number of choices').fill('5');
  await next(page);
  await expect(page.getByRole('alert')).toContainText('The minimum must be');
  // Back, in the page or in the browser, keeps what was entered, even if it is not right yet.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Option title' }).first()).toHaveValue('Robotics');
  await page.goBack();
  await expect(page.getByLabel('Minimum number of choices')).toHaveValue('5');
  await page.getByLabel('Minimum number of choices').fill('2');
  // A mistake in the folded settings opens them.
  await page.getByText('More settings').click();
  await page.getByLabel('Access code', { exact: true }).fill('abc');
  await page.getByText('More settings').click();
  await next(page);
  await expect(page.getByLabel('Access code', { exact: true })).toBeFocused();
  await page.getByLabel('Access code', { exact: true }).fill('abcdef');
  await next(page);

  // "Change" on the last page leads back there right away.
  await expect(question('Is everything right?')).toBeVisible();
  await expect(page.getByText('1 option, 4 places')).toBeVisible();
  await expect(page.getByText('2 to 3')).toBeVisible();
  await page.getByRole('button', { name: 'Change: Title' }).click();
  await title.fill('Changed');
  await next(page);
  await expect(question('Is everything right?')).toBeVisible();
  await expect(page.getByText('Changed', { exact: true })).toBeVisible();

  // What the server refuses can be corrected from here.
  await page.route('**/api/surveys', (route) =>
    route.fulfill({ status: 400, json: { error: { code: 'VALIDATION', message: 'x', details: [{ path: ['expiresAt'], message: 'x' }] } } }),
  );
  await page.getByRole('button', { name: 'Create survey' }).click();
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(page.getByLabel('Delete on')).toBeFocused();
  expect(errors).toEqual([]);
});

test('student: a draft survives reloading, and the summary leads back to each step', async ({ page }) => {
  await expect(async () => {
    await page.goto('/demo?view=student');
    await expect(page).toHaveURL(/\/s\//, { timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  const code = page.getByLabel('Access code');
  const name = page.getByLabel('Name', { exact: true });
  await expect(code.or(name)).toBeVisible();
  if (await code.isVisible()) await next(page);
  await next(page);
  await expect(page.getByText('Enter your name.')).toBeVisible();
  await name.fill('Ada Lovelace');
  await next(page);
  await page.getByRole('button', { name: /^Add/ }).first().click();
  await next(page);
  await expect(page.getByText('Choose a few more (1 of at least 2).')).toBeVisible();
  await page.getByRole('button', { name: /^Add/ }).first().click();

  await page.waitForTimeout(500); // the draft is saved shortly after the last change
  await page.reload();
  await expect(code.or(name)).toBeVisible();
  if (await code.isVisible()) await next(page);
  await expect(name).toHaveValue('Ada Lovelace');
  await next(page);
  await expect(page.getByRole('list', { name: 'Your ranking' }).getByRole('listitem')).toHaveCount(2);
  await next(page);
  // A double click on "Continue" must not submit as well.
  await page.getByRole('button', { name: 'Change: Your choices' }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).dblclick();
  await expect(page.getByRole('heading', { name: 'Is everything right?' })).toBeVisible();
  await expect(page.getByTestId('demo-not-saved')).toHaveCount(0);
  await page.getByRole('button', { name: 'Change: Name' }).click();
  await name.fill('Grace Hopper');
  await next(page);
  await expect(page.getByText('Grace Hopper', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit', exact: true })).toBeVisible();
});
