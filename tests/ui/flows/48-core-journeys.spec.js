const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const {
  login, snap, touchTargetsBelowMin, interactionBlockers, attachClsListener, readCls, markCls, resetCls,
} = require('../helpers/ux');

const tapOrClick = (locator, { project }) => project.use.hasTouch ? locator.tap() : locator.click();
const tab = (page, name) => page.locator('#sectionTabs').getByRole('button', { name, exact: true });
const listCard = (page, title) => page.locator('#list .item-card').filter({ hasText: title });

async function feedback(page, text) {
  const message = page.locator('#message');
  await expect(message).toBeVisible();
  await expect(message.getByText(text, { exact: true })).toBeVisible();
}

async function reloadWithStableCapture(page, visibleControl, ready) {
  let releaseCategories;
  const categoriesReady = new Promise(resolve => { releaseCategories = resolve; });
  await page.route('**/api.php?action=categories_list', async route => {
    await categoriesReady;
    await route.continue();
  }, { times: 1 });

  let initialTop;
  const listArea = page.locator('main.list-area');
  try {
    await page.reload();
    await expect.soft(visibleControl, 'Das passende Formular ist beim ersten Paint sichtbar').toBeVisible({ timeout: 800 });
    initialTop = (await listArea.boundingBox()).y;
  } finally {
    releaseCategories();
  }
  await expect(ready).toBeVisible();
  const readyTop = (await listArea.boundingBox()).y;
  expect.soft(Math.abs(initialTop - readyTop), 'Listenbeginn vor und nach dem Laden der Kategorie').toBeLessThanOrEqual(1);
}

async function attachRecentInputShifts(page) {
  await page.addInitScript(() => {
    window.__journeyInputShifts = [];
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (entry.hadRecentInput) {
          window.__journeyInputShifts.push({
            value: entry.value,
            time: Math.round(entry.startTime),
            sources: entry.sources.map(({ node }) => node?.id || node?.className || node?.nodeName),
          });
        }
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
}

async function auditCls(page, testInfo, step) {
  const cls = await readCls(page);
  const recentInputShifts = await page.evaluate(() => window.__journeyInputShifts.splice(0));
  await testInfo.attach(`${step}-cls`, {
    body: JSON.stringify({ ...cls, recentInputShifts }, null, 2),
    contentType: 'application/json',
  });
  if (cls.value >= 0.1) await snap(page, testInfo, `${step}-layoutsprung`);
  expect.soft(cls.value, `${step}: Layoutverschiebung im aktuellen Dokument (CLS)`).toBeLessThan(0.1);
}

async function checkpoint(page, testInfo, step, controls = []) {
  await snap(page, testInfo, step);
  const results = { blockers: [], small: [], tight: [] };
  for (const [locator, label] of controls) {
    await expect(locator, label).toBeVisible();
    // Reveal controls in intentionally scrollable lists or toolbars first.
    await locator.scrollIntoViewIfNeeded();
    const auditAttribute = 'data-qa-journey-control';
    const selector = `[${auditAttribute}]`;
    await locator.evaluate((element, attribute) => element.setAttribute(attribute, ''), auditAttribute);
    try {
      results.blockers.push(...(await interactionBlockers(page, { selectors: [selector] })).map(issue => ({ label, ...issue })));
      if (testInfo.project.use.hasTouch) {
        results.small.push(...(await touchTargetsBelowMin(page, { selectors: selector })).map(issue => ({ label, ...issue })));
        const tight = await locator.evaluate(element => {
          const box = element.getBoundingClientRect();
          if (box.width >= 44 && box.height >= 44) return [];
          const nearby = [];
          for (const other of document.querySelectorAll('button, a[href], input, textarea, select, summary, label[for], [role="button"]')) {
            if (other.contains(element) || element.contains(other) || other.disabled || other.closest('[inert]')) continue;
            if ('control' in other && other.control === element) continue;
            const style = getComputedStyle(other);
            const rect = other.getBoundingClientRect();
            if (!rect.width || !rect.height || style.visibility !== 'visible' || Number(style.opacity) === 0) continue;
            const gap = Math.hypot(
              Math.max(rect.left - box.right, box.left - rect.right, 0),
              Math.max(rect.top - box.bottom, box.top - rect.bottom, 0),
            );
            if (gap < 4) nearby.push({ target: other.id || other.getAttribute('aria-label') || other.className, gap });
          }
          return nearby;
        });
        results.tight.push(...tight.map(issue => ({ label, ...issue })));
      }
    } finally {
      await locator.evaluate((element, attribute) => element.removeAttribute(attribute), auditAttribute);
    }
  }
  await testInfo.attach(`${step}-ergonomie`, { body: JSON.stringify(results, null, 2), contentType: 'application/json' });
  if (Object.values(results).some(issues => issues.length)) await snap(page, testInfo, `${step}-auffaellig`);
  expect.soft(results.blockers, `${step}: verdeckte oder abgeschnittene Bedienelemente`).toEqual([]);
  expect.soft(results.small, `${step}: mobile Touch-Flächen unter 44 × 44 CSS-Pixeln`).toEqual([]);
  expect.soft(results.tight, `${step}: weniger als 4 CSS-Pixel Abstand bei kleinen Touch-Flächen`).toEqual([]);
}

test.beforeEach(async ({ page }, testInfo) => {
  await attachClsListener(page);
  await attachRecentInputShifts(page);
  await login(page);
  await auditCls(page, testInfo, 'app-start');
});

test('Mengenliste: erfassen, abhaken und aufräumen', async ({ page }, testInfo) => {
  const title = `QA Brot ${Date.now()}`;
  await tapOrClick(tab(page, 'Einkauf'), testInfo);
  const input = page.locator('#itemInput');
  await expect(input).toBeVisible();
  await input.fill(title);
  await input.press('Enter');
  await feedback(page, 'Artikel hinzugefügt.');

  const card = listCard(page, title);
  const toggle = card.getByRole('checkbox');
  await checkpoint(page, testInfo, 'artikel-angelegt', [[toggle, 'Artikel abhaken']]);
  await tapOrClick(toggle, testInfo);
  await expect(toggle).toBeChecked();
  await expect(card).toHaveClass(/\bdone\b/);
  const clear = page.locator('#clearDoneBtn');
  await checkpoint(page, testInfo, 'artikel-erledigt', [[clear, 'Erledigte Artikel entfernen']]);
  await tapOrClick(clear, testInfo);
  await feedback(page, 'Erledigte Artikel entfernt.');
  await expect(page.locator('#message').getByRole('button', { name: 'Rückgängig' })).toBeVisible();
  await expect(card).toBeHidden();
  await snap(page, testInfo, 'erledigte-entfernt');
  await auditCls(page, testInfo, 'mengenliste');
  await page.reload();
  await expect(input).toBeVisible();
  await expect(card).toBeHidden();
  await auditCls(page, testInfo, 'mengenliste-reload');
});

test('Tagesansicht: Termin mit Uhrzeit planen und erledigen', async ({ page }, testInfo) => {
  const title = `QA Termin ${Date.now()}`;
  await tapOrClick(tab(page, 'Privat'), testInfo);
  await expect(page.locator('#manualAddBtn')).toBeVisible();
  await tapOrClick(page.locator('#journalBtn'), testInfo);
  const agendaAdd = page.locator('#agendaAddBtn');
  await checkpoint(page, testInfo, 'tagesansicht', [[agendaAdd, 'Artikel hinzufügen']]);
  await markCls(page, 'vor Quick-Add öffnen');
  await tapOrClick(agendaAdd, testInfo);
  await expect(page.locator('#itemInput')).toBeFocused();
  await markCls(page, 'vor Termin-Editor öffnen');
  await tapOrClick(page.locator('#manualAddBtn'), testInfo);
  const editor = page.locator('#itemEditor');
  await expect(editor).toBeVisible();
  await page.locator('#itemTitleInput').fill(title);
  await expect(page.locator('#itemDateInput')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await page.locator('#itemTimeInput').fill('23:30');
  const create = page.locator('#itemCreateBtn');
  await checkpoint(page, testInfo, 'termin-editor', [[create, 'Termin anlegen']]);
  await markCls(page, 'vor Termin anlegen');
  let releaseAgenda;
  const agendaReady = new Promise(resolve => { releaseAgenda = resolve; });
  await page.route('**/api.php?action=today&date=*', async route => {
    await agendaReady;
    await route.continue();
  }, { times: 1 });
  try {
    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).searchParams.get('action') === 'today'),
      tapOrClick(create, testInfo),
    ]);
    expect.soft(await editor.isVisible(), 'Der Editor bleibt offen, bis die neue Agenda bereit ist').toBe(true);
  } finally {
    releaseAgenda();
  }
  await expect(editor).toBeHidden();

  const expand = page.locator('#journalAgendaCollapseBtn');
  if (await expand.getAttribute('aria-expanded') === 'false') {
    await markCls(page, 'vor Agenda aufklappen');
    await tapOrClick(expand, testInfo);
  }
  const row = page.locator('#journalScheduledList .agenda-item').filter({ hasText: title });
  await expect(row).toBeVisible();
  await expect(row.getByText('23:30 Uhr', { exact: true })).toBeVisible();
  const markDone = row.locator('.agenda-item-checkbox');
  await checkpoint(page, testInfo, 'termin-sichtbar', [[markDone, 'Termin abhaken']]);
  await markCls(page, 'vor Termin abhaken');
  await tapOrClick(markDone, testInfo);
  await expect(row).toBeHidden();
  await auditCls(page, testInfo, 'tagesansicht');
  await page.reload();
  await expect(agendaAdd).toBeVisible();
  if (await expand.getAttribute('aria-expanded') === 'false') await tapOrClick(expand, testInfo);
  await expect(row).toBeHidden();
  await auditCls(page, testInfo, 'tagesansicht-reload');
});

test('Notiz: erstellen, formatieren und per Volltextsuche wiederfinden', async ({ page }, testInfo) => {
  const stamp = Date.now();
  const title = `QA Reise ${stamp}`;
  const content = `Packliste${stamp}`;
  await tapOrClick(tab(page, 'Notizen'), testInfo);
  await expect(page.locator('#itemInput')).toBeVisible();
  await page.locator('#itemInput').fill(title);
  await tapOrClick(page.locator('#itemSubmitBtn'), testInfo);
  const overlay = page.locator('#noteEditor');
  const editor = overlay.locator('.tiptap');
  const bold = overlay.locator('[data-cmd="bold"]');
  const back = page.locator('#noteEditorBack');
  await expect(editor).toBeVisible();
  await checkpoint(page, testInfo, 'notiz-editor', [[bold, 'Fett formatieren'], [back, 'Zurück aus Notiz']]);
  await tapOrClick(editor, testInfo);
  await tapOrClick(bold, testInfo);
  await page.keyboard.type(content);
  await expect(editor.locator('strong')).toHaveText(content);
  const saveStatus = page.locator('#noteSaveStatus');
  await expect(saveStatus).toBeVisible();
  await expect(saveStatus).toHaveText('Gespeichert');
  await snap(page, testInfo, 'notiz-gespeichert');
  await tapOrClick(back, testInfo);
  await expect(overlay).toBeHidden();
  await expect(listCard(page, title)).toBeVisible();
  await auditCls(page, testInfo, 'notiz-erfassen');

  await reloadWithStableCapture(page, page.locator('#itemSubmitBtn'), listCard(page, title));
  await auditCls(page, testInfo, 'notizen-reload');
  await resetCls(page, 'vor Suche öffnen');
  await tapOrClick(page.locator('#searchBtn'), testInfo);
  const search = page.locator('#searchInput');
  await expect(search).toBeFocused();
  await search.fill(content);
  const result = page.locator('.search-result').filter({ hasText: title });
  await expect(result).toBeVisible();
  await markCls(page, 'Suchtreffer sichtbar');
  await checkpoint(page, testInfo, 'notiz-suchergebnis', [[result, 'Notiz aus Suche öffnen']]);
  await markCls(page, 'vor Treffer öffnen');
  await tapOrClick(result, testInfo);
  await expect(editor.locator('strong')).toBeVisible();
  await expect(editor.locator('strong')).toHaveText(content);
  await markCls(page, 'vor Escape');
  await page.keyboard.press('Escape');
  await expect(overlay).toBeHidden();
  await expect(listCard(page, title)).toBeVisible();
  await auditCls(page, testInfo, 'notiz-wiederfinden');
});

test('Bild: Upload per Dateiauswahl, Vorschau und Rückkehr zur Liste', async ({ page }, testInfo) => {
  const title = `QA Bild ${Date.now()}`;
  await tapOrClick(tab(page, 'Bilder'), testInfo);
  const picker = page.locator('#filePickerButton');
  await checkpoint(page, testInfo, 'bild-auswahl', [[picker, 'Bilddatei auswählen']]);
  await page.locator('#itemInput').fill(title);
  const [fileChooser] = await Promise.all([page.waitForEvent('filechooser'), tapOrClick(picker, testInfo)]);
  await fileChooser.setFiles({
    name: 'ankerkladde.png',
    mimeType: 'image/png',
    buffer: await readFile(path.resolve(__dirname, '../../../public/icons/icon-512.png')),
  });
  await feedback(page, 'Bild hochgeladen.');
  const preview = page.getByRole('button', { name: `${title} öffnen`, exact: true });
  await checkpoint(page, testInfo, 'bild-hochgeladen', [[preview, 'Bildvorschau öffnen']]);
  await tapOrClick(preview, testInfo);
  const lightbox = page.getByRole('dialog', { name: title, exact: true });
  const image = lightbox.getByRole('img', { name: title, exact: true });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(element => element.naturalWidth)).toBeGreaterThan(0);
  const close = lightbox.getByRole('button', { name: 'Schließen' });
  await checkpoint(page, testInfo, 'bild-lightbox', [[close, 'Bildvorschau schließen']]);
  await tapOrClick(close, testInfo);
  await expect(lightbox).toBeHidden();
  await expect(preview).toBeFocused();
  await auditCls(page, testInfo, 'bild-upload');

  await reloadWithStableCapture(page, picker, preview);
  await tapOrClick(preview, testInfo);
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(element => element.naturalWidth)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(lightbox).toBeHidden();
  await expect(preview).toBeFocused();
  await auditCls(page, testInfo, 'bild-reload');
});
