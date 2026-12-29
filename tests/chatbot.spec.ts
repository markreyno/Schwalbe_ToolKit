import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

test('chat box stays on every page and cycles through playful follow-ups', async () => {
  const testProfile = path.resolve('.cache/electron-test', randomUUID());
  const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), TOOLKIT_TEST_DATA: testProfile };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ ...(process.env.TOOLKIT_EXECUTABLE ? { executablePath: process.env.TOOLKIT_EXECUTABLE } : { args: ['.'] }), env });
  const page = await app.firstWindow();
  await expect(page.getByRole('heading', { name: 'Quick access' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Database activity' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Request a tool' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Chatbot', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open chat' })).toBeVisible();
  await page.getByRole('button', { name: 'Open chat' }).click();
  await expect(page.getByRole('heading', { name: 'Start a conversation' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
  const message = page.getByRole('textbox', { name: 'Message' });
  await message.fill('   ');
  await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
  await message.fill('Hello there');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Hello there', { exact: true })).toBeVisible();
  await expect(page.getByText('I am not a feature right now, please check back', { exact: true })).toBeVisible();
  await page.locator('.app-sidebar').getByRole('link', { name: 'Counter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Counter', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByText('Hello there', { exact: true })).toBeVisible();
  await message.fill('Are you ready yet?');
  await message.press('Enter');
  await expect(page.getByText('Are you ready yet?', { exact: true })).toBeVisible();
  await expect(page.getByText('Can you read?', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/chatbot.png' });
  await page.getByRole('link', { name: 'Remote access' }).click();
  await expect(page.getByRole('button', { name: 'Close chat' })).toBeVisible();
  await expect(page.getByText('Are you ready yet?', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close chat' }).click();
  await expect(page.getByRole('heading', { name: 'Start a conversation' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open chat' }).click();
  await expect(page.getByText('Hello there', { exact: true })).toBeVisible();
  for (const reply of ['Why are you still talking?', 'I will peck you.']) {
    await message.fill('Still here!');
    await message.press('Enter');
    await expect(page.getByText(reply, { exact: true })).toBeVisible();
  }
  await app.close();
});
