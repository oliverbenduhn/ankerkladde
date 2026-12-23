const { test, expect } = require('@playwright/test');
const { login } = require('../helpers/ux');

test('Produktscanner hält Vorschau, Status und Eingabe in der Karte', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'mobile') {
    await page.setViewportSize({ width: 320, height: 720 });
  }
  await login(page, { testInfo });
  await page.goto('/barcode.php');
  await page.locator('#barcodePageVideo').evaluate(video => {
    video.width = 640;
    video.height = 480;
  });

  const scanner = page.locator('.barcode-inline-scanner');
  const card = await scanner.boundingBox();
  const result = await page.locator('#barcodeResult').boundingBox();
  expect(card.width).toBeCloseTo(result.width, 0);
  for (const selector of ['.scanner-viewport', '.scanner-status', '.scanner-manual-form']) {
    const element = await scanner.locator(selector).boundingBox();
    expect(element.x).toBeGreaterThan(card.x);
    expect(element.x + element.width).toBeLessThan(card.x + card.width);
    expect(element.y + element.height).toBeLessThan(card.y + card.height);
  }

  const back = await page.locator('.barcode-page-header > a').boundingBox();
  const title = await page.locator('.barcode-page-header .app-title-group').boundingBox();
  expect(back.x + back.width).toBeLessThan(title.x);
  expect(back.y).toBeLessThan(title.y + title.height);
  expect(back.y + back.height).toBeGreaterThan(title.y);
});
