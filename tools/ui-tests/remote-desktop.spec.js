const { test, expect } = require('@playwright/test');

async function setup(page, share = true, control = true) {
  await page.addInitScript(({ share, control }) => {
    localStorage.setItem('pb-demo-config', JSON.stringify({ night: { enabled: false }, rules: [],
      display: { idleReturnSec: 0 }, pages: [{ id: 'remote', title: 'Remote desktop', widgets: [
        { id: 'desktop', type: 'remote-desktop', x: 0, y: 0, w: 12, h: 6, options: { share, control } },
      ] }] }));
  }, { share, control });
  await page.goto('/panel/');
  await page.evaluate(() => {
    window.desktopRequests = [];
    const original = window.fetch;
    window.fetch = (url, init) => {
      if (String(url).includes('/desktop/')) window.desktopRequests.push({ url: String(url), init: { method: init?.method, body: init?.body, headers: init?.headers } });
      return original(url, init);
    };
  });
  return page.locator('.remote-desktop');
}

test('screen capture starts explicitly and stops when the user stops the view', async ({ page }) => {
  const box = await setup(page);
  await expect(box.locator('.rd-display option')).toHaveCount(1);
  expect(await page.evaluate(() => window.desktopRequests.filter(r => r.url.includes('/frame')).length)).toBe(0);
  await box.getByRole('button', { name: 'Start desktop view', exact: true }).click();
  await expect.poll(() => box.locator('img').evaluate(img => img.naturalWidth)).toBe(1280);
  await box.getByRole('button', { name: 'Stop desktop view', exact: true }).click();
  await expect(box.locator('img')).not.toHaveAttribute('src', /blob:/);
  const count = await page.evaluate(() => window.desktopRequests.filter(r => r.url.includes('/frame')).length);
  await page.waitForTimeout(1100);
  expect(await page.evaluate(() => window.desktopRequests.filter(r => r.url.includes('/frame')).length)).toBe(count);
});

test('typing requires the control toggle and keeps Unicode text out of URLs', async ({ page }) => {
  const box = await setup(page);
  await expect(box.locator('.rd-display option')).toHaveCount(1);
  await box.getByRole('button', { name: 'Start desktop view', exact: true }).click();
  await expect(box.getByRole('textbox')).toBeDisabled();
  await box.getByRole('button', { name: 'View only', exact: true }).click();
  await expect(box.getByRole('textbox')).toBeEnabled();
  await box.getByRole('textbox').fill('Español áéíóú');
  await box.getByRole('button', { name: 'Send text', exact: true }).click();
  await expect(box.getByRole('textbox')).toHaveValue('');
  const request = await page.evaluate(() => window.desktopRequests.find(r => r.url.includes('/input')));
  expect(request.init.method).toBe('POST');
  const payload = JSON.parse(request.init.body);
  expect(payload).toMatchObject({ action: 'text', text: 'Español áéíóú', screen: 'Demo display' });
  const encoded = request.init.headers['X-PhoneBox-Desktop-Input'];
  expect(Buffer.from(encoded, 'base64').toString('utf8')).toBe(request.init.body);
  expect(request.url).not.toContain('Espa');
});

test('sharing disabled on the laptop prevents frames and input', async ({ page }) => {
  const box = await setup(page, false, false);
  await expect(box.locator('.rd-note')).toContainText('Enable desktop sharing');
  await box.getByRole('button', { name: 'Start desktop view', exact: true }).click();
  await expect(box.getByRole('button', { name: 'View only', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.desktopRequests.filter(r => /\/(frame|input)/.test(r.url)).length)).toBe(0);
});

test('display-only permission cannot enable keyboard input', async ({ page }) => {
  const box = await setup(page, true, false);
  await expect(box.locator('.rd-display option')).toHaveCount(1);
  await box.getByRole('button', { name: 'Start desktop view', exact: true }).click();
  await expect(box.getByRole('button', { name: 'View only', exact: true })).toBeDisabled();
  await expect(box.getByRole('textbox')).toBeDisabled();
});

for (const viewport of [{ width: 820, height: 360 }, { width: 390, height: 844 }]) {
  test(`desktop view fits ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const box = await setup(page);
    await expect(box.locator('.rd-display option')).toHaveCount(1);
    const bounds = await box.boundingBox();
    const screen = await box.locator('.rd-stage').boundingBox();
    expect(screen.height).toBeGreaterThan(40);
    expect(screen.x).toBeGreaterThanOrEqual(bounds.x);
    expect(screen.y + screen.height).toBeLessThanOrEqual(bounds.y + bounds.height);
  });
}

test('extension chooses the virtual display and returns to view-only after changing outputs', async ({ page }) => {
  const box = await setup(page);
  await expect(box.locator('.rd-display option')).toHaveCount(1);
  await page.evaluate(() => {
    const previous = window.fetch;
    let active = false;
    window.fetch = async (url, init) => {
      if (String(url).includes('/desktop/status')) return new Response(JSON.stringify({ supported: true, canControl: true,
        virtualAvailable: true, virtualActive: active, extensionAvailable: active,
        screens: [{ id: 'Laptop', width: 1920, height: 1080 }, ...(active ? [{ id: 'Virtual-2-1', width: 1280, height: 720 }] : [])] }), { headers: { 'Content-Type': 'application/json' } });
      if (String(url).includes('/desktop/input')) {
        const action = JSON.parse(init.body).action;
        if (action === 'extend') active = true;
        if (action === 'stop-extension') active = false;
        return new Response('{}');
      }
      return previous(url, init);
    };
  });
  await box.getByRole('button', { name: 'Refresh displays', exact: true }).click();
  await expect(box.locator('.rd-display option')).toHaveText(['Laptop · 1920 × 1080']);
  await box.getByRole('button', { name: 'Start desktop view', exact: true }).click();
  await expect(box.getByRole('button', { name: 'Extend desktop', exact: true })).toBeDisabled();
  await box.getByRole('button', { name: 'View only', exact: true }).click();
  await box.getByRole('button', { name: 'Extend desktop', exact: true }).click();
  await expect(box.locator('.rd-display')).toHaveValue('Virtual-2-1');
  await expect(box.getByRole('button', { name: 'View only', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await box.getByRole('button', { name: 'View only', exact: true }).click();
  await box.getByRole('button', { name: 'Stop second screen', exact: true }).click();
  await expect(box.locator('.rd-display')).toHaveValue('Laptop');
  await expect(box.getByRole('button', { name: 'View only', exact: true })).toHaveAttribute('aria-pressed', 'false');
});
