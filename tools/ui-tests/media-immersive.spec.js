const { test, expect } = require('@playwright/test');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const config = JSON.stringify({
      night: { enabled: false }, rules: [], shortcuts: [],
      pages: [{ id: 'studio', title: 'Listening room', widgets: [
        { id: 'player', type: 'media', x: 0, y: 0, w: 12, h: 6, options: { layout: 'immersive' } },
      ] }],
    });
    localStorage.setItem('pb-demo-config', config);
    localStorage.setItem('cfg', config);
  });
});

for (const viewport of [{ width: 820, height: 360 }, { width: 390, height: 844 }]) {
  test(`cover and controls fit at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/panel/');
    const player = page.locator('.w-media.media-immersive');
    await expect(player.locator('.m-title')).toHaveText('Midnight Circuit');
    const bounds = await player.boundingBox();
    for (const selector of ['.art-wrap', '.m-title', '.m-progress', '.m-controls', '.vol']) {
      const element = player.locator(selector);
      await expect(element).toBeVisible();
      const box = await element.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(bounds.x - 1);
      expect(box.y).toBeGreaterThanOrEqual(bounds.y - 1);
      expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
      expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1);
    }
    const title = await player.locator('.m-title').innerText();
    await player.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(player.locator('.m-title')).not.toHaveText(title);
  });
}
