const { test, expect } = require('@playwright/test');

const releaseApi = 'https://api.github.com/repos/santezher54/phonebox/releases/latest';
const apk = 'https://github.com/santezher54/phonebox/releases/download/v0.11.3/PhoneBox-0.11.3.apk';
const latest = { tag_name: 'v0.11.3', draft: false, prerelease: false,
  assets: [{ name: 'PhoneBox-0.11.3.apk', browser_download_url: apk, size: 12345 }] };
test.beforeEach(async ({ context }) => {
  await context.route(releaseApi, route => route.fulfill({ json: latest }));
});

for (const agent of [
  'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 Firefox/130.0',
]) {
  test(`pairing targets only Custom for ${agent.includes('Android') ? 'Android Chrome' : 'other browsers'}`, async ({ browser }) => {
    const context = await browser.newContext({ userAgent: agent });
    await context.route(releaseApi, route => route.fulfill({ json: latest }));
    const page = await context.newPage();
    const params = new URLSearchParams({ v: '1', pc: 'Desk;package=attacker', fp: 'a'.repeat(64), port: '8766', h: '192.168.1.10', c: 'A'.repeat(22), package: 'attacker' });
    await page.goto('/pair/#' + params.toString());
    const button = page.getByRole('link', { name: 'Open in PhoneBox Custom', exact: true });
    await expect(button).toBeVisible();
    const intent = await button.getAttribute('href');
    expect(intent).toContain('#Intent;scheme=phonebox;package=net.oxog.phonebox.deskpanel.custom;');
    expect(intent).not.toContain(';package=net.oxog.phonebox.deskpanel;');
    expect(intent).not.toContain(';package=attacker');
    expect(intent.split(';package=')).toHaveLength(2);
    expect(new URL(page.url()).hash).toBe('');
    expect(new URL(page.url()).search).toBe('');
    await expect(page.locator('#plainWrap')).toBeHidden();
    await expect(page.locator('#download')).toHaveAttribute('href', 'https://github.com/santezher54/phonebox/releases/download/v0.11.3/PhoneBox-0.11.3.apk');
    await context.close();
  });
}

test('incomplete pairing links cannot open either app', async ({ page }) => {
  await page.goto('/pair/#v=1&pc=Desk&c=invalid');
  await expect(page.locator('#bad')).toBeVisible();
  await expect(page.locator('#open')).toBeHidden();
});


test('permanent update QR offers the latest APK without opening an installed app', async ({ page }) => {
  await page.goto('/update/');
  await expect(page.locator('#download')).toHaveText('Descargar APK 0.11.3');
  await expect(page.locator('#download')).toHaveAttribute('href', apk);
  await expect(page.locator('#open')).toBeHidden();
  await expect(page.locator('#bad')).toBeHidden();
  await expect(page.locator('#update')).toContainText('Actualizar');
});

test('unavailable GitHub API keeps a usable manual download fallback', async ({ page }) => {
  await page.route(releaseApi, route => route.fulfill({ status: 429, body: '{}' }));
  await page.goto('/update/');
  await expect(page.locator('#releaseStatus')).toContainText('No se pudo consultar');
  await expect(page.locator('#download')).toHaveAttribute('href', 'https://github.com/santezher54/phonebox/releases/latest');
});

test('release discovery never accepts an APK from a different repository or site', async ({ page }) => {
  await page.route(releaseApi, route => route.fulfill({ json: { ...latest, assets: [
    { name: 'PhoneBox-0.11.3.apk', browser_download_url: 'https://example.com/app.apk', size: 12345 },
  ] } }));
  await page.goto('/update/');
  await expect(page.locator('#releaseStatus')).toContainText('No se pudo consultar');
  await expect(page.locator('#download')).toHaveAttribute('href', 'https://github.com/santezher54/phonebox/releases/latest');
});
