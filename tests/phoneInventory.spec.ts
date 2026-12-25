import { expect, test } from '@playwright/test';
import path from 'node:path';

if (process.env.TOOLKIT_TEST_EDGE) test.use({ channel: 'msedge' });

test('phone counts use an open list and submit reviewed pieces without sending photos', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const id = 'b70a5204-38d2-4222-b4c3-7f4c91be96da';
  const submissions: any[] = [];
  let signedIn = false;
  await page.route('https://hub.test/**', async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    const files: Record<string, string> = { '/inventory': 'inventory.html', '/inventory.js': 'inventory.js', '/hub.css': 'hub.css' };
    if (files[pathname]) return route.fulfill({ path: path.resolve('electron/connectPwa', files[pathname]) });
    if (!pathname.startsWith('/api/phone-inventory/')) return route.abort();
    if (pathname.endsWith('/login')) signedIn = true;
    if (!signedIn) return route.fulfill({ status: 401, json: { error: 'Sign in' } });
    if (pathname.endsWith('/count-lists')) return route.fulfill({ json: [{ id, name: 'Weekly', counted_count: 0, part_count: 2 }] });
    if (pathname.endsWith(id)) return route.fulfill({ json: { items: [
      { part_number: '11159055.01', description: 'Marathon E-Plus' },
      { part_number: '0002', description: 'Locked', locked: true }
    ] } });
    if (pathname.endsWith('/locations/scan')) {
      const { area, barcode } = request.postDataJSON();
      return route.fulfill({ json: { barcode, area, storage: area.endsWith('_BS') ? 'pallet' : 'loose' } });
    }
    if (pathname.endsWith('/entries')) {
      submissions.push(request.postDataJSON());
      if (submissions.length === 1) return route.abort();
    }
    return route.fulfill({ json: {} });
  });
  await page.goto('https://hub.test/inventory');
  await page.getByLabel('Email').fill('test@example.org');
  await page.getByLabel('Password').fill('test only');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText(/Weekly/).click();
  await page.getByLabel('Team name').fill('One');
  await page.getByLabel('First counter').fill('Avery');
  await page.getByLabel('Second counter').fill('Sam');
  await page.getByLabel('Warehouse area').selectOption('WH1_BS');
  await page.getByLabel('Location barcode').fill('A001');
  await page.getByLabel('Pallet ID').fill('P1');
  await page.locator('#photo').setInputFiles('electron/connectPwa/icon-192.png');
  await expect(page.locator('#preview')).toBeVisible();
  await expect(page.locator('#sku')).toHaveValue('11159055.01');
  await page.getByLabel('Quantity in pieces').fill('10');
  const save = page.getByRole('button', { name: 'Save count' });
  await save.click();
  await expect(page.getByRole('status')).toContainText('connection');
  await save.click();
  await expect(page.getByRole('status')).toContainText('Saved 10 pieces');
  expect(submissions[1]).toEqual(submissions[0]);
  expect(submissions[1].lines).toEqual([{ part_number: '11159055.01', quantity: 10, kind: 'pallet', pallet_key: 'P1' }]);
  await expect(page.locator('#preview')).toBeHidden();
  await page.getByLabel('Warehouse area').selectOption('WH1_OS');
  await expect(page.getByLabel('Pallet ID')).toBeHidden();
  await page.getByLabel('Location barcode').fill('B002');
  await page.getByLabel('Quantity in pieces').fill('1');
  await save.click();
  await expect(page.getByRole('status')).toContainText('Saved 1 piece');
  expect(submissions[2].lines[0]).toMatchObject({ kind: 'loose', pallet_key: '' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
