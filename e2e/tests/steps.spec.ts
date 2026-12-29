import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { create, fillOptions, next, toDashboard } from './helpers';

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
  await fillOptions(page, [['Robotics', 0]]);
  await next(page);
  await expect(page.getByRole('alert')).toContainText('whole number from 1 to 1000');
  await expect(page.getByRole('spinbutton').first()).toBeFocused();
  await page.getByRole('spinbutton').first().fill('4');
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

  // The browser's Back and Forward do not check a step, so creating does: it leads to the mistake and back.
  await page.getByRole('button', { name: 'Change: Deadline' }).click();
  await page.getByLabel('Delete on').fill('');
  await page.getByText('More settings').click();
  await page.goBack();
  await expect(question('Is everything right?')).toBeVisible();
  await page.getByRole('button', { name: 'Create survey' }).click();
  await expect(page.getByRole('alert')).toContainText('check the deadline and deletion date');
  await expect(page.getByLabel('Delete on')).toBeVisible();
  await page.getByLabel('Delete on').fill(new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
  await next(page);
  await expect(question('Is everything right?')).toBeVisible();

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
  if (await code.isVisible()) await page.getByRole('button', { name: 'Open survey' }).click();
  // Looking at a file does not go on to the next step.
  await page.getByRole('button', { name: 'View', exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Hide', exact: true })).toBeVisible();
  await expect(page.getByText('Enter your name.')).toHaveCount(0);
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
  if (await code.isVisible()) await page.getByRole('button', { name: 'Open survey' }).click();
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
  await expect(page.getByRole('button', { name: 'Send my choices' })).toBeVisible();

  // Going round the check with the browser's Back and Forward does not send an incomplete answer.
  await page.getByRole('button', { name: 'Change: Name' }).click();
  await name.fill('');
  await page.goBack();
  await page.getByRole('button', { name: 'Send my choices' }).click();
  await expect(page.getByText('Enter your name.')).toBeVisible();
  await expect(name).toBeFocused();
  await expect(page.getByTestId('demo-not-saved')).toHaveCount(0);

  // A draft with more choices than allowed by now says what to do.
  await name.fill('Ada Lovelace');
  await page.waitForTimeout(300);
  const key = `draft:${new URL(page.url()).pathname.split('/')[2]}`;
  const { projects } = (await (await page.request.get(`/api/s/${key.slice(6)}/survey`)).json()) as { projects: { id: number }[] };
  await page.addInitScript(
    ([k, ranking]) => localStorage.setItem(k as string, JSON.stringify({ name: 'Ada', ranking, comment: '' })),
    [key, projects.slice(0, 5).map((p) => p.id)] as const,
  );
  await page.reload();
  await expect(code.or(name)).toBeVisible();
  if (await code.isVisible()) await page.getByRole('button', { name: 'Open survey' }).click();
  await next(page);
  await next(page);
  await expect(page.getByText('Remove a few (5 of at most 4).')).toBeVisible();
});

test('an imported description can be cleared, and private results are not offered to the class', async ({ page }) => {
  await page.route('**/api/surveys', (route) => route.continue({ headers: { ...route.request().headers(), 'x-client-ip': randomUUID() } }));
  await page.goto('/new');
  await page.getByLabel('Title', { exact: true }).fill('Private');
  await next(page);
  await page.getByRole('button', { name: 'Import from file' }).click();
  const survey = { version: 1, survey: { title: 'Private', descriptionMd: 'Old text', resultsMode: 'private' }, options: [{ title: 'Robotics', capacity: 3 }] };
  await page.getByLabel('Choose file').setInputFiles({ name: 'survey.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(survey)) });
  await page.getByRole('button', { name: 'Apply 1 options' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  const description = page.getByLabel('Description', { exact: true });
  await expect(description).toHaveValue('Old text');
  await description.fill('');
  await expect(description).toBeVisible();
  await expect(description).toBeFocused();
  await next(page);
  await next(page);
  await next(page);
  await expect(page.getByText('Private', { exact: true })).toHaveCount(2); // title and visibility
  await create(page);
  await toDashboard(page);
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: /Publish/ }).click();
  await page.getByText('Results link for your class').click();
  await expect(page.getByText(/^The results are set to “Private”/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy message with link' })).toHaveCount(0);
});

test('new survey: two tabs keep separate drafts, and rejected fields always say why', async ({ page }) => {
  const other = await page.context().newPage();
  await page.goto('/new');
  await page.getByLabel('Title', { exact: true }).fill('First survey');
  await other.goto('/new');
  await expect(other.getByLabel('Title', { exact: true })).toHaveValue('');
  await other.getByLabel('Title', { exact: true }).fill('Second survey');
  await page.reload();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('First survey');
  // A closed tab leaves its draft to the next one.
  await other.close();
  const third = await page.context().newPage();
  await third.goto('/new');
  await expect(third.getByLabel('Title', { exact: true })).toHaveValue('Second survey');
  await third.close();

  await next(page);
  await next(page);
  await page.getByLabel('Maximum number of choices').fill('500');
  await next(page);
  await expect(page.getByText('The maximum can be at most 200.')).toBeVisible();
  await expect(page.getByLabel('Maximum number of choices')).toBeFocused();
  await page.getByLabel('Maximum number of choices').fill('3');
  await next(page);

  // The server rejects a field that has no place for a message of its own.
  await page.route('**/api/surveys', (r) => r.fulfill({ status: 400, json: { error: { code: 'VALIDATION', message: 'x', details: [{ path: ['descriptionMd'] }] } } }));
  await page.getByRole('button', { name: 'Create survey' }).click();
  const alert = page.getByRole('alert');
  const text = (await alert.innerText()).replace(/\s*Change$/, '');
  await alert.getByRole('button', { name: 'Change' }).click();
  await expect(page.getByLabel('Title', { exact: true })).toBeVisible();
  await expect(alert).toHaveText(text);
});

test('new survey: a draft survives reloading without the codes, and can be discarded', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const title = page.getByLabel('Title', { exact: true });
  const draft = page.getByTestId('draft');
  const stored = () => page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('draft-new-survey:'))?.[1] ?? null);
  await page.goto('/new');
  await expect(title).toBeVisible();
  await expect(draft).toHaveCount(0);
  expect(await stored()).toBeNull();
  await title.fill('Project week');
  await next(page);
  await fillOptions(page, [['Robotics', 4]]);
  await next(page);
  await page.getByText('More settings').click();
  const code = await page.getByLabel('Access code', { exact: true }).inputValue();
  expect(await stored()).toContain('Robotics');
  expect(await stored()).not.toContain(code);

  await page.reload();
  await expect(draft).toContainText('Your draft is back');
  await expect(title).toHaveValue('Project week');
  await next(page);
  await expect(page.getByRole('textbox', { name: 'Option title' }).first()).toHaveValue('Robotics');
  await expect(page.getByRole('spinbutton').first()).toHaveValue('4');

  // Discarding asks first, then starts over.
  await page.getByRole('button', { name: 'Discard draft' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Discard the draft “Project week”?');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(draft).toBeVisible();
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await dialog.getByRole('button', { name: 'Discard draft' }).click();
  await expect(title).toHaveValue('');
  await expect(title).toBeFocused();
  await expect(draft).toHaveCount(0);
  await page.reload();
  await expect(title).toHaveValue('');
  await expect(draft).toHaveCount(0);

  // Creating the survey removes the draft.
  await title.fill('Project week');
  await next(page);
  await next(page);
  await next(page);
  await create(page);
  expect(await stored()).toBeNull();
  await page.goto('/new');
  await expect(title).toHaveValue('');
  expect(errors).toEqual([]);
});
