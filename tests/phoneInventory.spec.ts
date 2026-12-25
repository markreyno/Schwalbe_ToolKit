import { expect, test } from '@playwright/test';
import path from 'node:path';

if (process.env.TOOLKIT_TEST_EDGE) test.use({ channel: 'msedge' });

test('phone counts switch bays, retry scans, edit packages and lock matching parts', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const id = 'b70a5204-38d2-4222-b4c3-7f4c91be96da';
  const submissions: any[] = [];
  let signedIn = false;
  const scans: any[] = [];
  let locked = false;
  const total = () => scans.reduce((sum, scan) => sum + scan.packages * scan.pieces, 0);
  await page.route('https://hub.test/**', async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    const files: Record<string, string> = { '/inventory': 'inventory.html', '/inventory.js': 'inventory.js', '/inventory.confirm.js': 'inventory.confirm.js', '/inventory.queue.js': 'inventory.queue.js', '/hub.css': 'hub.css' };
    if (files[pathname]) return route.fulfill({ path: path.resolve('electron/connectPwa', files[pathname]) });
    if (!pathname.startsWith('/api/phone-inventory/')) return route.abort();
    if (pathname.endsWith('/login')) {
      signedIn = true;
      return route.fulfill({ json: {} });
    }
    if (!signedIn) return route.fulfill({ status: 401, json: { error: 'Sign in' } });
    if (pathname.endsWith('/count-lists')) return route.fulfill({ json: [{ id, name: 'Weekly', counted_count: 0, part_count: 2 }] });
    if (pathname.endsWith(id)) return route.fulfill({ json: { counter_id: 'employee-id', show_expected: true, items: [
      { part_number: '11159055.01', product_name: 'Marathon E-Plus', description: 'HS498', barcodes: [{ barcode: 'BOX', pieces: 10 }], scans,
        actual_qty: total(), expected_qty: 201, can_lock: total() === 201, locked, can_unlock: locked },
      { part_number: '0002', description: 'Other counter', locked: true, can_unlock: false, expected_qty: 4, actual_qty: 4 }
    ] } });
    if (pathname.endsWith('/scan')) {
      const body = request.postDataJSON();
      submissions.push(body);
      if (submissions.length === 1) return route.abort();
      if (['1', '2'].includes(body.code)) {
        await new Promise(resolve => setTimeout(resolve, 180));
        return route.fulfill({ json: { switched: true, bay: body.code } });
      }
      const pieces = body.code === 'BOX' ? 10 : 1;
      scans.push({ id: 'test-' + scans.length, bay: body.bay, code: body.code, area: 'WH1 BS', packages: 1,
        version: 1, pieces, editable: true, scanned_at: new Date().toISOString() });
      return route.fulfill({ json: { part_number: '11159055.01', bay: body.bay, quantity: pieces, pieces } });
    }
    if (pathname.endsWith('/scans/test-1')) {
      expect(request.method()).toBe('PATCH');
      expect(request.postDataJSON()).toEqual({ action: 'remove', version: 1 });
      scans.pop();
    } else if (pathname.endsWith('/scans/test-0')) {
      expect(request.method()).toBe('PATCH');
      expect(request.postDataJSON()).toEqual({ packages: 20, version: 1 });
      scans[0].packages = 20;
    } else if (pathname.endsWith('/lock') || pathname.endsWith('/unlock')) {
      expect(request.postDataJSON()).toEqual({ part_number: '11159055.01' });
      locked = pathname.endsWith('/lock');
    } else return route.abort();
    return route.fulfill({ json: {} });
  });
  await page.goto('https://hub.test/inventory');
  await page.getByLabel('Email').fill('test@example.org');
  await page.getByLabel('Password').fill('test only');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText(/Weekly/).click();
  await expect(page.locator('#code')).toBeHidden();
  await page.getByRole('button', { name: /WH1 BS/ }).click();
  await page.keyboard.type('1');
  await expect(page.locator('#pending')).toContainText('Retrying automatically');
  await expect(page.locator('#activeBay')).toContainText('Bay 1');

  await page.getByText('Reference photo', { exact: true }).click();
  await page.locator('#photo').setInputFiles('electron/connectPwa/icon-192.png');
  await expect(page.locator('#preview')).toBeVisible();
  await page.keyboard.type('BOX');
  await page.keyboard.press('Enter');
  await page.keyboard.type('2');
  await page.keyboard.press('Tab');
  const field = page.locator('#code');
  await field.click();
  await field.fill('11159055.01');
  await field.press('Enter');
  await expect(page.locator('#pending')).toContainText('4 pending');
  await expect(page.locator('#preview')).toBeHidden();
  await page.reload();
  await page.getByText(/Weekly/).click();
  await expect(page.getByText('11/201')).toBeVisible();
  expect(submissions[1]).toEqual(submissions[0]);
  expect(scans.map(scan => scan.bay)).toEqual(['1', '2']);
  expect(submissions[2]).toEqual({ counter_id: 'employee-id', part_number: '11159055.01', pieces: 10, mode: 'product', area: 'WH1_BS', code: 'BOX', bay: '1', idempotency_key: expect.any(String) });
  await expect(page.getByRole('button', { name: 'Lock SKU', exact: true })).toHaveCount(0);
  await page.getByText('2 scans · History').click();
  await page.getByRole('button', { name: 'Edit scan' }).last().click();
  await page.getByLabel('Boxes').fill('20');
  await expect(page.locator('#math')).toHaveText('20 × 10 = 200 pcs');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('201/201')).toBeVisible();
  await page.getByRole('button', { name: 'Lock SKU', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unlock SKU' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Edit scan' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Unlock SKU' }).click();
  await expect(page.getByRole('button', { name: 'Edit scan' })).toHaveCount(2);
  const minus = page.getByRole('button', { name: /Remove scan of/ }).first();
  await minus.click();
  const removal = page.getByRole('dialog', { name: 'Remove scan?' });
  await expect(removal).toContainText('Bay 2');
  await expect(removal.getByText('Cancel')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(removal).toBeHidden();
  await expect(page.getByText('201/201')).toBeVisible();
  await minus.click();
  await removal.getByText('Remove scan', { exact: true }).click();
  await expect(page.getByText('200/201')).toBeVisible();
  await expect(page.getByRole('button', { name: /Remove scan/ })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
