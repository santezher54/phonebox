const { test, expect } = require('@playwright/test');

for (const agent of [
  'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 Firefox/130.0',
]) {
  test(`pairing targets only Custom for ${agent.includes('Android') ? 'Android Chrome' : 'other browsers'}`, async ({ browser }) => {
    const context = await browser.newContext({ userAgent: agent });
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
    await expect(page.getByRole('link', { name: 'Download the app' })).toHaveAttribute('href', 'https://github.com/santezher54/phonebox/releases/latest');
    await context.close();
  });
}

test('incomplete pairing links cannot open either app', async ({ page }) => {
  await page.goto('/pair/#v=1&pc=Desk&c=invalid');
  await expect(page.locator('#bad')).toBeVisible();
  await expect(page.locator('#open')).toBeHidden();
});
