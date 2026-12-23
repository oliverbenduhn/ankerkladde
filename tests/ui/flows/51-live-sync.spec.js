const { test, expect } = require('@playwright/test');
const { login } = require('../helpers/ux');

test('Nach einem Ticketfehler verbindet sich die App erneut und aktualisiert die Liste', async ({ page }, testInfo) => {
    let attempts = 0;
    let connections = 0;
    await page.route('**/ws-ticket.php', route => {
        attempts++;
        if (attempts === 1) return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
        return route.fulfill({ json: { ticket: 'recovered' } });
    });
    await page.routeWebSocket(/ticket=recovered/, () => { connections++; });
    const refreshed = page.waitForResponse(response =>
        connections === 1 && response.ok() && response.url().includes('action=list&category_id='),
        { timeout: 15000 });
    await login(page, { testInfo });
    await refreshed;
    expect(attempts).toBe(2);
    expect(connections).toBe(1);
});
