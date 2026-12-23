const { test, expect } = require('@playwright/test');
const { login } = require('../helpers/ux');

test('Zurück und Vorwärts erhalten die Eingabe auch vor dem Suchstart', async ({ page }) => {
    await login(page);
    await page.locator('#searchBtn').click();
    const input = page.locator('#searchInput');
    await input.fill('Birne');
    await input.press('Escape');
    await expect(input).toBeHidden();
    await page.goForward();
    await expect(input).toHaveValue('Birne');
    await expect(input).toBeFocused();
    await page.locator('#searchClose').click();
    await expect(input).toBeHidden();
});

test('Vorwärts blockiert die Navigation während einer langsamen Suche nicht', async ({ page }) => {
    await login(page);
    const input = page.locator('#searchInput');
    await page.locator('#searchBtn').click();
    await input.fill('Alt');
    await page.waitForResponse(r => r.url().endsWith('&q=Alt'));
    await page.goBack();
    await expect(input).toBeHidden();
    const release = Promise.withResolvers();
    await page.route('**/api.php?action=search&q=Alt', async route => {
        await release.promise;
        await route.fulfill({ status: 500, json: { error: 'Veralteter Fehler' } });
    });
    await page.goForward();
    await expect(page.getByText('Suche läuft …')).toBeVisible();
    const updated = page.waitForResponse(r => r.url().endsWith('&q=KeinTrefferXYZ123'));
    await input.fill('KeinTrefferXYZ123');
    await expect(page).toHaveURL(/q=KeinTrefferXYZ123/);
    await updated;
    const late = page.waitForResponse(r => r.url().endsWith('&q=Alt'));
    release.resolve();
    await (await late).finished();
    await expect(page.getByText('Keine Ergebnisse gefunden.')).toBeVisible();
    await expect(page.getByText('Veralteter Fehler')).toBeHidden();
});

test('Escape schließt nur die Einstellungen und stellt die Suche wieder her', async ({ page }) => {
    await login(page);
    await page.locator('#searchBtn').click();
    const input = page.locator('#searchInput');
    await input.fill('Apfel');
    await page.locator('.btn-settings:visible').first().click();
    await expect(page.locator('#settingsDialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('Apfel');
    await expect(page).toHaveURL(/q=Apfel/);
});

test('Eine verspätete Antwort ersetzt keine neueren Suchtreffer', async ({ page }) => {
    await login(page);
    const release = Promise.withResolvers();
    const started = Promise.withResolvers();
    await page.route('**/api.php?action=search&*', async route => {
        const old = new URL(route.request().url()).searchParams.get('q') === 'Ap';
        if (old) {
            started.resolve();
            await release.promise;
        }
        await route.fulfill({ json: { items: [{ id: 1, name: old ? 'Aprikose' : 'Apfel' }] } });
    });
    await page.locator('#searchBtn').click();
    const input = page.locator('#searchInput');
    await input.fill('Ap');
    await started.promise;
    await input.fill('Apfel');
    const result = page.locator('.search-result .item-name');
    await expect(result).toHaveText('Apfel');
    const late = page.waitForResponse(r => r.url().endsWith('&q=Ap'));
    release.resolve();
    await (await late).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await result.textContent()).toBe('Apfel');
});
