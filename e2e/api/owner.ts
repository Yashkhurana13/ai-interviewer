import type { Page } from '@playwright/test';
import { ownerEmail, ownerPassword } from '../fixtures/app.mjs';

export async function signInAsOwner(page: Page, email = ownerEmail, password = ownerPassword) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
