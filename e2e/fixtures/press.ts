import { expect, type Locator } from '@playwright/test';

// The server's page is visible before React has taken it over, and some buttons open a moment later.
// A key pressed in between is lost, so every press waits for a control that answers.
export const press = async (control: Locator, key = 'Enter') => {
  await expect(control).toBeEnabled();
  await expect.poll(() => control.evaluate(node => Object.keys(node).some(name => name.startsWith('__reactProps$')))).toBe(true);
  await control.press(key);
};
