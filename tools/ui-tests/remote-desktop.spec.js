const { test, expect } = require('@playwright/test');

async function setup(page, share = true, control = true, language = 'en') {
  await page.addInitScript(({ share, control, language }) => {
    localStorage.setItem('pb-demo-config', JSON.stringify({ night: { enabled: false }, rules: [],
      display: { idleReturnSec: 0, language }, pages: [{ id: 'remote', title: 'Remote desktop', widgets: [
        { id: 'desktop', type: 'remote-desktop', x: 0, y: 0, w: 12, h: 6, options: { share, control } },
      ] }, { id: 'other', title: 'Other page', widgets: [] }] }));
  }, { share, control, language });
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


async function startCanvas(page) {
  const box = await setup(page);
  await expect(box.locator('.rd-display option')).toHaveCount(1);
  await box.getByRole('button', { name: 'Start desktop view', exact: true }).click();
  await expect.poll(() => box.locator('img').evaluate(image => image.naturalWidth)).toBe(1280);
  return box;
}
const inputs = page => page.evaluate(() => window.desktopRequests.filter(r => r.url.includes('/input')).map(r => JSON.parse(r.init.body)));

test('zoomed and panned clicks still map to the laptop image, not the canvas', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const box = await startCanvas(page);
  await box.getByRole('button', { name: 'View only', exact: true }).click();
  await box.getByRole('slider', { name: 'Canvas zoom' }).fill('200');
  await expect(box.locator('.rd-zoom-label')).toHaveText('200%');
  const stage = await box.locator('.rd-stage').boundingBox();
  const centre = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
  await box.getByRole('button', { name: 'Move view', exact: true }).click();
  await page.mouse.move(centre.x, centre.y); await page.mouse.down();
  await page.mouse.move(centre.x + 45, centre.y + 15); await page.mouse.up();
  expect(await inputs(page)).toHaveLength(0);
  await box.getByRole('button', { name: 'Move view', exact: true }).click();
  const image = await box.locator('img').boundingBox();
  await page.mouse.click(centre.x, centre.y);
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  const [click] = await inputs(page);
  expect(click.action).toBe('click');
  expect(click.x).toBeCloseTo((centre.x - image.x) / image.width, 2);
  expect(click.y).toBeCloseTo((centre.y - image.y) / image.height, 2);
});

test('real two-finger touch pinches and pans without leaking a click or drag', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const box = await startCanvas(page);
  await box.getByRole('button', { name: 'View only', exact: true }).click();
  const client = await context.newCDPSession(page);
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const rect = await box.locator('.rd-stage').boundingBox();
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
  const send = (type, points) => client.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, px, py]) => ({ id, x: px, y: py })) });
  await send('touchStart', [[1, x - 35, y], [2, x + 35, y]]);
  await send('touchMove', [[1, x - 70, y], [2, x + 70, y]]);
  await send('touchEnd', []);
  await expect.poll(() => box.locator('.rd-zoom-label').innerText()).toBe('200%');
  const before = await box.locator('img').boundingBox();
  await send('touchStart', [[1, x - 35, y], [2, x + 35, y]]);
  await send('touchMove', [[1, x + 5, y], [2, x + 75, y]]);
  await send('touchEnd', []);
  const after = await box.locator('img').boundingBox();
  expect(after.x).toBeGreaterThan(before.x + 25);
  expect(await inputs(page)).toHaveLength(0);
  await send('touchStart', [[1, x, y]]); await send('touchEnd', []);
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  expect((await inputs(page))[0].action).toBe('click');
  await send('touchStart', [[1, x - 20, y]]);
  await send('touchMove', [[1, x + 30, y + 20]]); await send('touchEnd', []);
  await expect.poll(async () => (await inputs(page)).length).toBe(2);
  expect((await inputs(page))[1]).toMatchObject({ action: 'drag' });
  expect(await box.evaluate(el => { const r = el.getBoundingClientRect(); return r.x >= 0 && r.x < innerWidth; })).toBe(true);
});

test('expanded view fills the viewport and Escape restores the widget', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const box = await startCanvas(page);
  await box.getByRole('button', { name: 'Expand view', exact: true }).click();
  await expect(box).toHaveClass(/rd-expanded/);
  const rect = await box.boundingBox();
  expect(rect.x).toBe(0); expect(rect.y).toBe(0);
  expect(rect.width).toBe(390); expect(rect.height).toBe(844);
  const initial = await box.locator('.rd-stage').boundingBox();
  await box.getByRole('button', { name: 'Hide controls', exact: true }).click();
  const larger = await box.locator('.rd-stage').boundingBox();
  expect(larger.height).toBeGreaterThan(initial.height);
  await page.keyboard.press('Escape');
  await expect(box).not.toHaveClass(/rd-expanded/);
  await expect(box.getByRole('button', { name: 'Expand view', exact: true })).toBeVisible();
  expect(await box.evaluate(el => el.parentElement === document.body)).toBe(false);
  await expect(box.locator('img')).toHaveAttribute('src', /blob:/);
});

test('canvas controls are translated in the Spanish panel', async ({ page }) => {
  const box = await setup(page, true, true, 'es');
  await expect(box.getByRole('button', { name: 'Ver pantalla', exact: true })).toBeVisible();
  await expect(box.getByRole('button', { name: 'Ampliar vista', exact: true })).toBeVisible();
  await expect(box.getByRole('combobox', { name: 'Escalado del lienzo' })).toBeVisible();
});


test('fit, fill and actual size preserve proportions and reset returns to the whole screen', async ({ page }) => {
  const box = await startCanvas(page);
  const size = () => box.locator('img').boundingBox();
  const fit = await size();
  await box.getByRole('combobox', { name: 'Canvas scaling' }).selectOption('fill');
  const fill = await size();
  expect(fill.width).toBeGreaterThanOrEqual(fit.width);
  expect(fill.width / fill.height).toBeCloseTo(1280 / 720, 2);
  await box.getByRole('combobox', { name: 'Canvas scaling' }).selectOption('native');
  expect((await size()).width).toBeCloseTo(1280, 0);
  await box.getByRole('button', { name: 'Reset view', exact: true }).click();
  await expect(box.locator('.rd-zoom-label')).toHaveText('100%');
  expect((await size()).width).toBeCloseTo(fit.width, 0);
});

test('long press sends a right click and cancelled touches never send input', async ({ page, context }) => {
  const box = await startCanvas(page);
  await box.getByRole('button', { name: 'View only', exact: true }).click();
  const client = await context.newCDPSession(page);
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const rect = await box.locator('.rd-stage').boundingBox();
  const touch = { id: 1, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] });
  await page.waitForTimeout(600);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  expect((await inputs(page))[0].action).toBe('rightclick');
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  expect(await inputs(page)).toHaveLength(1);
});
