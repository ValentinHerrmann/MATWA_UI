import { expect, type Page } from '@playwright/test';

export const CREATION_KEY = process.env.E2E_CREATION_KEY ?? 'e2e-creation-key-123';

/** Goes on to the next step of a guided form (new survey, answering). */
export const next = (page: Page) => page.getByRole('button', { name: 'Continue', exact: true }).click();

/** The options step starts with three empty rows; more are added as needed, empty ones are ignored. */
export async function fillOptions(page: Page, options: [string, number][]) {
  await expect(page.getByRole('heading', { name: 'What can people choose from?' })).toBeVisible();
  for (let i = 0; i < options.length; i++) {
    if (i >= 3) await page.getByRole('button', { name: '+ Add option' }).click();
    await page.getByRole('textbox', { name: 'Option title' }).nth(i).fill(options[i]![0]);
    await page.getByRole('spinbutton').nth(i).fill(String(options[i]![1]));
  }
}

/** Last step of a new survey: enter the creation key and create it. */
export async function create(page: Page) {
  await page.getByLabel('Creation key').fill(CREATION_KEY);
  await page.getByRole('button', { name: 'Create survey' }).click();
  await expect(page.getByRole('heading', { name: 'Survey created' })).toBeVisible();
}

export async function toDashboard(page: Page) {
  await page.getByLabel('I have saved my access details.').check();
  await page.getByRole('button', { name: 'Go to dashboard' }).click();
}

/** Step 2 of the dashboard, then the list of all answers. */
export async function openAnswers(page: Page) {
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: /Collect answers/ }).click();
  await page.getByRole('link', { name: /^(View all|Enter) answers/ }).click();
}
