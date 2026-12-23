<?php
declare(strict_types=1);

ini_set('default_charset', 'UTF-8');

require dirname(__DIR__) . '/db.php';
require dirname(__DIR__) . '/security.php';
require __DIR__ . '/theme.php';

enforceCanonicalRequest();
sendHtmlPageSecurityHeaders(allowEsmSh: true); // TipTap is loaded from esm.sh
$userId = requireAuth();

$db = getDatabase();
$csrfToken = getCsrfToken();
$userPreferences = getExtendedUserPreferences($db, $userId);
$passwordChangeRequired = isPasswordChangeRequired();
$scriptName = $_SERVER['SCRIPT_NAME'] ?? '/index.php';
if (!is_string($scriptName) || $scriptName === '') {
    $scriptName = '/index.php';
}

$appBasePath = dirname(str_replace('\\', '/', $scriptName));
if ($appBasePath === '' || $appBasePath === '.') {
    $appBasePath = '/';
} else {
    $appBasePath = rtrim($appBasePath, '/') . '/';
}
$assetVersion = require __DIR__ . '/version.php';

function icon(string $name): string {
    if (!preg_match('/^[a-z0-9-]+$/', $name)) {
        return '';
    }

    global $assetVersion;
    $href = appPath('ui-sprite.php?v=' . rawurlencode((string) $assetVersion)) . '#icon-' . $name;

    $safeHref = htmlspecialchars($href, ENT_QUOTES, 'UTF-8');

    return '<svg class="icon icon-filled" viewBox="0 0 24 24" aria-hidden="true" xmlns:xlink="http://www.w3.org/1999/xlink"><use href="' . $safeHref . '" xlink:href="' . $safeHref . '"></use></svg>';
}
?>
<?php
$effectiveTheme = resolveEffectiveTheme($userPreferences);
$themeColor = getThemeColor($effectiveTheme);
$brandMarkSrc = 'icon.php?size=96&theme=' . rawurlencode($effectiveTheme) . '&v=' . rawurlencode($assetVersion);
$productScannerEnabled = !array_key_exists('product_scanner_enabled', $userPreferences) || !empty($userPreferences['product_scanner_enabled']);
$shoppingListScannerEnabled = !array_key_exists('shopping_list_scanner_enabled', $userPreferences) || !empty($userPreferences['shopping_list_scanner_enabled']);
$magicButtonEnabled = !array_key_exists('magic_button_enabled', $userPreferences) || !empty($userPreferences['magic_button_enabled']);
$initialMode = ($userPreferences['mode'] ?? 'edit') === 'view' ? 'view' : 'edit';
// Migration: handle old mode values
if (($userPreferences['mode'] ?? '') === 'einkaufen') $initialMode = 'view';
if (($userPreferences['mode'] ?? '') === 'liste') $initialMode = 'edit';
$validLayouts = ['list', 'grid', 'kanban'];
$rawLayout = $userPreferences['layout'] ?? $userPreferences['desktop_layout'] ?? 'list';
if ($rawLayout === 'liste') $rawLayout = 'list';
$initialLayout = in_array($rawLayout, $validLayouts, true) ? $rawLayout : 'list';
// Die Tagesansicht schon im Server-HTML aufsetzen. Sonst rendert der erste Paint
// die Listen-Ansicht (Eingabezeile + Tabs), und der Boot schiebt die Liste erst
// Hunderte Millisekunden spaeter weg — sichtbarer Sprung und CLS ueber 0,1.
// 'today' ist der Legacy-Alias, den readInitialRouteFromUrl() ebenfalls kennt.
$requestedScreen = $_GET['screen'] ?? $_GET['view'] ?? '';
$startsInJournal = is_string($requestedScreen) && ($requestedScreen === 'journal' || $requestedScreen === 'today');
$captureCategories = $startsInJournal ? [] : array_map(
    static fn (array $category): array => array_intersect_key($category, array_flip(['id', 'name', 'type', 'is_hidden'])),
    loadUserCategories($db, $userId)
);

// Agenda-Items schon serverseitig rendern. Kaemen sie erst per fetch nach, waechst
// die Agenda-Card beim Befuellen und schiebt die Notiz-Card darunter nach unten.
$agendaToday = (new DateTimeImmutable('now', new DateTimeZone('Europe/Berlin')))->format('Y-m-d');
$requestedDate = $_GET['date'] ?? '';
$agendaDate = is_string($requestedDate) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $requestedDate) === 1
    ? $requestedDate
    : $agendaToday;
$agendaRows = $startsInJournal ? fetchAgendaRows($db, $userId, $agendaDate, $agendaToday) : [];

// Muss buildAgendaItem() in public/js/today-view.js exakt entsprechen: renderAgenda()
// ersetzt diese Knoten spaeter, und jede Abweichung waere genau der Sprung, den das
// Server-Rendering verhindern soll.
$renderAgendaItem = static function (array $row): string {
    $group = (string) $row['agenda_group'];
    $overdue = $group === AGENDA_GROUP_OVERDUE;
    $name = (string) $row['name'];
    $categoryName = (string) $row['category_name'];
    $esc = static fn (string $value): string => htmlspecialchars($value, ENT_QUOTES, 'UTF-8');

    $meta = '<span class="agenda-category-label">' . $esc($categoryName) . '</span>';
    if ($group === AGENDA_GROUP_SCHEDULED) {
        $meta .= '<span class="agenda-time-label">'
            . $esc(t('today.at_time', ['time' => (string) $row['due_time']])) . '</span>';
    } elseif ($overdue) {
        $parts = explode('-', (string) $row['due_date']);
        $day = count($parts) === 3 ? $parts[2] . '.' . $parts[1] . '.' : (string) $row['due_date'];
        $meta .= '<span class="agenda-overdue-label">'
            . $esc(t('today.since', ['date' => $day])) . '</span>';
    }

    return '<li class="agenda-item' . ($overdue ? ' is-overdue' : '') . '"'
        . ' data-item-id="' . $esc((string) $row['id']) . '"'
        . ' data-agenda-group="' . $esc($group) . '">'
        . '<button type="button" class="agenda-item-checkbox" aria-label="'
        . $esc(t('agenda.toggle', ['name' => $name])) . '">'
        . icon('check')
        . '</button>'
        . '<button type="button" class="agenda-item-body" aria-label="'
        . $esc($name . ' in ' . $categoryName . ' öffnen') . '">'
        . '<span class="agenda-item-name">' . $esc($name) . '</span>'
        . '<span class="agenda-item-meta">' . $meta . '</span>'
        . '</button></li>';
};

$clientWebSocketUrl = getenv('ANKERKLADDE_WS_CLIENT_URL');
$clientWebSocketUrl = is_string($clientWebSocketUrl) ? trim($clientWebSocketUrl) : '';
?>
<!DOCTYPE html>
<html lang="<?= htmlspecialchars(getCurrentLanguage(), ENT_QUOTES, 'UTF-8') ?>">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="theme-color" content="<?= htmlspecialchars($themeColor, ENT_QUOTES, 'UTF-8') ?>">
    <?= renderThemeBootScript($userPreferences, syncManifestTheme: true) ?>
    <meta name="mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-status-bar-style" content="default">
    <meta name="apple-mobile-web-app-title" content="Ankerkladde">
    <meta name="app-base-path" content="<?= htmlspecialchars($appBasePath, ENT_QUOTES, 'UTF-8') ?>">
    <meta name="csrf-token" content="<?= htmlspecialchars($csrfToken, ENT_QUOTES, 'UTF-8') ?>">
    <meta name="app-language" content="<?= htmlspecialchars(getCurrentLanguage(), ENT_QUOTES, 'UTF-8') ?>">
    <script>window.__i18n = <?= json_encode(getAllStrings(), JSON_UNESCAPED_UNICODE | JSON_HEX_TAG) ?>;window.__lang = <?= json_encode(getCurrentLanguage()) ?>;</script>
    <meta name="user-id" content="<?= htmlspecialchars((string)$userId, ENT_QUOTES, 'UTF-8') ?>">
    <?php if ($clientWebSocketUrl !== ''): ?>
    <meta name="websocket-url" content="<?= htmlspecialchars($clientWebSocketUrl, ENT_QUOTES, 'UTF-8') ?>">
    <?php endif; ?>
    <link rel="manifest" href="manifest.php?v=<?= urlencode($assetVersion) ?>" crossorigin="use-credentials">
    <link rel="icon" type="image/png" href="icon.php?size=96&v=<?= urlencode($assetVersion) ?>">
    <link rel="apple-touch-icon" href="icon.php?size=180&v=<?= urlencode($assetVersion) ?>">
    <link rel="stylesheet" href="theme-css.php">
    <link rel="stylesheet" href="style.css?v=<?= urlencode($assetVersion) ?>">
    <title>Ankerkladde</title>
</head>
<body data-theme="<?= htmlspecialchars($effectiveTheme, ENT_QUOTES, 'UTF-8') ?>">
<div class="app<?= $startsInJournal ? ' journal-view' : '' ?>" id="app" data-mode="<?= htmlspecialchars($initialMode, ENT_QUOTES, 'UTF-8') ?>" data-layout="<?= htmlspecialchars($initialLayout, ENT_QUOTES, 'UTF-8') ?>">

    <div class="install-banner" id="installBanner" hidden>
        <span class="install-text"><?= t('ui.install_prompt') ?></span>
        <button type="button" id="installBtn" class="btn-install"><?= t('ui.install') ?></button>
        <button type="button" id="installDismiss" class="btn-install-dismiss" aria-label="<?= t('ui.close') ?>">✕</button>
    </div>

    <div class="status-banner" id="networkStatus" hidden aria-live="polite"></div>

    <div class="update-banner" id="updateBanner" hidden>
        <span class="update-text"><?= t('ui.update_available') ?></span>
        <button type="button" id="updateReloadBtn" class="btn-update-reload"><?= t('ui.reload') ?></button>
    </div>

    <header class="app-header" id="appHeader">
        <div class="app-title-group clickable-brand">
            <img src="<?= htmlspecialchars($brandMarkSrc, ENT_QUOTES, 'UTF-8') ?>" alt="" class="brand-mark brand-mark-app" aria-hidden="true">
            <div class="app-title-stack">
                <h1 class="app-title">Ankerkladde <span class="app-version-badge"><?= htmlspecialchars(require __DIR__ . '/version.php', ENT_QUOTES, 'UTF-8') ?></span></h1>
                <div class="app-subtitle" id="categoryTitle"></div>
            </div>
            <button type="button" id="modeChip" class="mode-chip" aria-label="<?= t('ui.toggle_mode') ?>">
                <span class="mode-chip-label" id="modeChipLabel"></span>
            </button>
        </div>
        <div class="header-actions">
            <button type="button" id="conflictAlertBtn" class="header-icon-btn btn-conflict-alert" aria-label="<?= t('ui.show_conflicts') ?>" hidden><?= icon('alert-triangle') ?></button>
            <span class="progress view-only" id="progress" aria-live="polite">0 / 0</span>
            <details class="header-more">
                <summary class="header-icon-btn" aria-label="<?= t('ui.more_actions') ?>"><?= icon('more-horizontal') ?><span class="header-action-text"><?= t('ui.more') ?></span></summary>
                <div class="header-more-panel">
                    <button type="button" id="layoutToggleBtn" class="header-icon-btn btn-layout-toggle" aria-label="<?= t('ui.toggle_layout') ?>"><?= icon('menu') ?><span class="header-action-text"><?= t('ui.layout') ?></span></button>
                    <button type="button" id="tabsToggleBtn" class="header-icon-btn btn-tabs-toggle" aria-label="<?= t('ui.toggle_tabs') ?>"><?= icon('panel-bottom') ?><span class="header-action-text"><?= t('ui.categories') ?></span></button>
                    <a href="<?= htmlspecialchars(appPath('barcode.php'), ENT_QUOTES, 'UTF-8') ?>" class="header-icon-btn btn-product-scanner" aria-label="<?= t('ui.scan_product') ?>"<?= !$productScannerEnabled ? ' hidden' : '' ?>><?= icon('scan-info') ?><span class="header-action-text"><?= t('ui.products') ?></span></a>
                    <button type="button" id="scanShoppingBtn" class="header-icon-btn btn-scan" aria-label="<?= t('ui.scan_barcode') ?>"<?= !$shoppingListScannerEnabled ? ' hidden' : '' ?>><?= icon('scan') ?><span class="header-action-text"><?= t('ui.scan') ?></span></button>
                    <button type="button" id="magicBtn" class="header-icon-btn btn-magic" aria-label="<?= t('ui.ai_assistant') ?>"<?= !$magicButtonEnabled ? ' hidden' : '' ?>><?= icon('sparkles') ?><span class="header-action-text"><?= t('ui.ai_short') ?></span></button>
                </div>
            </details>
            <button type="button" id="searchBtn" class="header-icon-btn btn-search" aria-label="<?= t('ui.search') ?>"><?= icon('search') ?></button>
            <button type="button" id="journalBtn" class="header-icon-btn btn-journal" aria-label="<?= t('ui.open_journal') ?>"><?= icon('calendar') ?></button>
            <a href="<?= htmlspecialchars(appPath('index.php?screen=settings'), ENT_QUOTES, 'UTF-8') ?>" class="header-icon-btn btn-settings" data-settings-tab="app" aria-label="<?= t('ui.settings') ?>"><?= icon('settings') ?></a>
        </div>
    </header>

    <div class="search-bar" id="searchBar" hidden>
        <input type="search" id="searchInput" class="search-input"
               placeholder="<?= t('ui.search_all') ?>" aria-label="<?= t('ui.search_all') ?>"
               autocomplete="off" enterkeyhint="search" maxlength="120">
        <button type="button" id="searchClose" class="btn-search-close" aria-label="<?= t('ui.close') ?>"><?= icon('x') ?></button>
    </div>

    <div class="magic-bar" id="magicBar" hidden>
        <div class="magic-bar-inner">
            <button type="button" id="magicVoiceBtn" class="btn-magic-voice" aria-label="<?= t('ui.voice_input') ?>"><?= icon('mic') ?></button>
            <input type="text" id="magicInput" class="magic-input"
                   placeholder="<?= t('ui.magic_placeholder') ?>" aria-label="<?= t('ui.magic_placeholder') ?>"
                   autocomplete="off" enterkeyhint="go">
            <button type="button" id="magicSubmit" class="btn-magic-submit" aria-label="<?= t('ui.magic_submit') ?>"><?= icon('sparkles') ?></button>
        </div>
        <button type="button" id="magicClose" class="btn-search-close" aria-label="<?= t('ui.close') ?>"><?= icon('x') ?></button>
    </div>

    <section class="input-area edit-only" id="inputArea">
        <form id="itemForm" novalidate>
            <textarea id="itemInput" name="name"
                      placeholder="<?= t('item.input_placeholder') ?>" aria-label="<?= t('item.input_placeholder') ?>" maxlength="120"
                      autocomplete="off" enterkeyhint="done" rows="1" required></textarea>
            <textarea id="linkDescriptionInput" name="content"
                      class="link-description-input" placeholder="<?= t('item.link_description') ?>" aria-label="<?= t('item.link_description') ?>"
                      autocomplete="off" enterkeyhint="done" rows="2" hidden></textarea>
            <div class="file-input-group" id="fileInputGroup" hidden>
                <div class="upload-mode-toggle" id="uploadModeToggle" hidden>
                    <button type="button" class="upload-mode-btn is-active" id="uploadModeFile" aria-pressed="true"><?= t('item.upload_file') ?></button>
                    <button type="button" class="upload-mode-btn" id="uploadModeUrl" aria-pressed="false"><?= t('item.upload_url') ?></button>
                </div>
                <div class="file-picker-area" id="filePickerArea">
                    <label for="fileInput" class="file-picker-button" id="filePickerButton"><?= t('item.choose_file') ?></label>
                    <input type="file" id="fileInput" name="attachment" hidden>
                    <button type="button" id="cameraBtn" class="file-picker-button btn-camera" hidden aria-label="<?= t('item.take_photo') ?>"><?= icon('camera') ?></button>
                    <input type="file" id="cameraInput" accept="image/*" capture="environment" hidden>
                    <span class="file-picker-name" id="filePickerName"><?= t('item.no_file_selected') ?></span>
                </div>
                <div class="url-import-area" id="urlImportArea" hidden>
                    <input type="url" id="urlImportInput" placeholder="<?= t('item.url_placeholder') ?>"
                           inputmode="url" autocomplete="off" autocorrect="off"
                           class="url-import-input" aria-label="<?= t('item.url_label') ?>">
                </div>
                <span class="disk-free-display" id="diskFreeDisplay"></span>
            </div>
            <input type="text" id="quantityInput" name="quantity"
                   placeholder="<?= t('item.quantity') ?>" aria-label="<?= t('item.quantity') ?>" maxlength="40" autocomplete="off" enterkeyhint="done">
            <button type="button" class="btn-add btn-scan-input" id="scanAddBtn" aria-label="<?= t('ui.scan_barcode') ?>"<?= !$shoppingListScannerEnabled ? ' hidden' : '' ?>><?= icon('scan') ?></button>
            <button type="submit" class="btn-add" id="itemSubmitBtn" aria-label="<?= t('item.add') ?>"><?= icon('plus') ?></button>
            <button type="button" class="btn-add btn-manual-add" id="manualAddBtn"
                    aria-label="<?= t('item.add_details') ?>" hidden><?= icon('calendar') ?><span><?= t('item.details') ?></span></button>
        </form>
        <div class="quick-add-feedback" id="quickAddFeedback" role="alert" hidden>
            <span id="quickAddFeedbackText"></span>
            <button type="button" id="quickAddAiBtn" hidden><?= t('ui.clarify_with_ai') ?></button>
        </div>
        <p class="input-hint" id="inputHint" hidden></p>
        <div class="drop-zone" id="dropZone" hidden aria-hidden="true">
            <span class="drop-zone-label"><?= t('item.drop_image') ?></span>
        </div>
    </section>
    <?php if ($captureCategories !== []): ?>
    <script>
        // Match the device's last category before the async app boot lays out the form.
        (() => {
            const categories = <?= json_encode($captureCategories, JSON_HEX_TAG | JSON_INVALID_UTF8_SUBSTITUTE) ?>;
            const visible = categories.filter(category => category.is_hidden === 0);
            let preferredId = <?= json_encode($userPreferences['last_category_id']) ?>;
            try {
                const preferences = JSON.parse(localStorage.getItem('ankerkladde_local_prefs'));
                if (preferences && Object.hasOwn(preferences, 'last_category_id')) preferredId = preferences.last_category_id;
            } catch { /* use the server preference */ }

            const category = visible.find(entry => entry.id === Number(preferredId)) ?? visible[0] ?? categories[0];
            const type = category.type;
            const shopping = type === 'list_quantity';
            const quickAdd = shopping || type === 'list_due_date';
            const image = type === 'images';
            const upload = image || type === 'files';
            const byId = id => document.getElementById(id);
            const strings = window.__i18n;
            const input = byId('itemInput');

            byId('categoryTitle').textContent = category.name;
            byId('itemForm').classList.toggle('is-quick-add', quickAdd);
            byId('quantityInput').style.display = 'none';
            byId('linkDescriptionInput').hidden = type !== 'links';
            byId('itemSubmitBtn').hidden = quickAdd || upload;
            byId('manualAddBtn').hidden = !quickAdd;
            byId('scanAddBtn').hidden = byId('scanAddBtn').hidden || !shopping;
            byId('scanShoppingBtn').hidden = byId('scanShoppingBtn').hidden || !shopping;
            byId('fileInputGroup').hidden = !upload;
            byId('uploadModeToggle').hidden = type !== 'files';
            byId('cameraBtn').hidden = !image;
            byId('dropZone').hidden = !upload;
            input.required = !upload;
            if (quickAdd) {
                input.placeholder = strings[shopping ? 'quick_add.shopping_placeholder' : 'quick_add.placeholder'];
                input.setAttribute('aria-label', strings['quick_add.aria_label']);
            } else if (upload) {
                input.placeholder = 'Titel optional...';
                input.setAttribute('aria-label', 'Titel optional');
                byId('filePickerButton').textContent = strings[image ? 'item.choose_image' : 'item.choose_file'];
                if (image) byId('fileInput').accept = 'image/*';
                byId('dropZone').firstElementChild.textContent = strings[image ? 'item.drop_image' : 'item.drop_file'];
            } else if (type === 'notes') {
                input.placeholder = strings['editor.title_placeholder'];
                input.setAttribute('aria-label', input.placeholder.replace(/\.{3}$/, ''));
            }
        })();
    </script>
    <?php endif; ?>

    <main class="list-area">
        <div class="list-swipe-stage" id="listSwipeStage"<?= $startsInJournal ? ' hidden' : '' ?>>
            <ul id="list" aria-label="<?= t('item.list_label') ?>"></ul>
            <button type="button" class="btn-clear edit-only"
                    id="clearDoneBtn" disabled><?= t('item.clear_done') ?></button>
        </div>
        <div class="list-swipe-preview" id="listSwipePreview" aria-hidden="true" hidden>
            <div class="list-swipe-preview-header" id="listSwipePreviewHeader"></div>
            <ul class="list-swipe-preview-list" id="listSwipePreviewList"></ul>
        </div>
        <section class="journal-view parchment-view" id="journalView" aria-labelledby="journalDateHeading"<?= $startsInJournal ? '' : ' hidden' ?>>
            <div class="journal-navigation">
                <button type="button" id="journalBackBtn" class="journal-nav-icon-btn" aria-label="<?= t('journal.back') ?>"><?= icon('arrow-left') ?></button>
                <button type="button" id="journalDatePickerBtn" class="journal-nav-icon-btn" aria-label="<?= t('journal.choose_date') ?>"><?= icon('calendar') ?></button>
                <div class="journal-segments" role="group" aria-label="<?= t('journal.navigation') ?>">
                    <button type="button" id="journalPreviousBtn" class="journal-nav-btn" aria-pressed="false"><?= t('journal.previous') ?></button>
                    <button type="button" id="journalTodayBtn" class="journal-nav-btn" aria-pressed="false"><?= t('journal.today') ?></button>
                    <button type="button" id="journalNextBtn" class="journal-nav-btn" aria-pressed="false"><?= t('journal.next') ?></button>
                </div>
                <a href="<?= htmlspecialchars(appPath('index.php?screen=settings'), ENT_QUOTES, 'UTF-8') ?>" class="journal-nav-icon-btn btn-settings" data-settings-tab="app" aria-label="<?= t('ui.settings') ?>"><?= icon('settings') ?></a>
                <label class="journal-date-picker-label" for="journalDatePicker"><?= t('journal.choose_date') ?></label>
                <input type="date" id="journalDatePicker" class="journal-date-picker" aria-label="<?= t('journal.choose_date') ?>">
            </div>
            <h2 id="journalDateHeading" class="journal-date-heading"></h2>
            <section class="parchment-card journal-agenda-card" aria-labelledby="journalAgendaTitle">
                <header class="journal-card-header">
                    <h3 id="journalAgendaTitle" class="journal-card-title"><?= t('journal.agenda') ?></h3>
                    <div class="journal-card-actions">
                        <button type="button" id="journalAgendaCollapseBtn" class="journal-format-btn" aria-expanded="false" aria-controls="journalAgendaBody"><?= t('agenda.expand') ?></button>
                        <button type="button" id="agendaAddBtn" class="journal-card-icon-btn"
                                aria-label="<?= t('item.add') ?>" aria-expanded="false" aria-controls="inputArea">
                            <span class="agenda-add-icon"><?= icon('plus') ?></span>
                            <span class="agenda-cancel-icon" hidden><?= icon('x') ?></span>
                        </button>
                    </div>
                </header>
                <div id="journalAgendaBody" class="journal-agenda-columns">
                    <section class="journal-agenda-column" aria-labelledby="journalAnytimeTitle">
                        <h4 id="journalAnytimeTitle"><?= t('journal.without_time') ?></h4>
                        <ul id="journalAnytimeList"><?php foreach ($agendaRows as $row) {
                            if ($row['agenda_group'] !== AGENDA_GROUP_SCHEDULED) echo $renderAgendaItem($row);
                        } ?></ul>
                    </section>
                    <section class="journal-agenda-column" aria-labelledby="journalScheduledTitle">
                        <h4 id="journalScheduledTitle"><?= t('today.section.scheduled') ?></h4>
                        <ul id="journalScheduledList"><?php foreach ($agendaRows as $row) {
                            if ($row['agenda_group'] === AGENDA_GROUP_SCHEDULED) echo $renderAgendaItem($row);
                        } ?></ul>
                    </section>
                </div>
                <?php // Der Collapse-Zustand liegt nur in localStorage, der Server kennt ihn
                      // nicht. Ohne diesen Inline-Schritt malt der Browser erst das
                      // Zwei-Spalten-Raster und journal.js klappt es Hunderte Millisekunden
                      // spaeter auf eine Spalte um — sichtbarer Sprung. Gleiches Muster wie
                      // renderThemeBootScript(): Preference vor dem ersten Paint anwenden. ?>
                <?php // Der eingeklappte Zustand begrenzt zusaetzlich auf COLLAPSED_SCHEDULED_LIMIT
                      // Items je Spalte (journal.js). Ohne diese Begrenzung wuerde renderAgenda()
                      // die ueberzaehligen serverseitig gerenderten Items spaeter entfernen — und
                      // genau dabei springt das Layout. ?>
                <script>(function(){try{var raw=localStorage.getItem("ankerkladde_local_prefs");var p=raw?JSON.parse(raw):{};var collapsed=!!p.agenda_collapsed;var body=document.getElementById("journalAgendaBody");if(body)body.dataset.collapsed=collapsed?"true":"false";var btn=document.getElementById("journalAgendaCollapseBtn");var sched=document.getElementById("journalScheduledList");var any=document.getElementById("journalAnytimeList");var total=(sched?sched.children.length:0)+(any?any.children.length:0);if(btn){btn.setAttribute("aria-expanded",collapsed?"false":"true");btn.hidden=total===0;}if(collapsed){var LIMIT=2;var trim=function(list){if(!list)return 0;while(list.children.length>LIMIT)list.removeChild(list.lastElementChild);return list.children.length;};var visibleScheduled=trim(sched);var anyCount=any?any.children.length:0;trim(any);var col=any&&any.closest(".journal-agenda-column");if(col)col.dataset.suppressed=(visibleScheduled>0&&anyCount>0)?"true":"false";}}catch(e){console.warn("Browser preference bootstrap failed:",e.name);if(e instanceof SyntaxError){try{localStorage.removeItem("ankerkladde_local_prefs");}catch(storageError){console.warn("Preference recovery unavailable:",storageError.name);}}}})();</script>
            </section>
            <section class="parchment-card journal-note-card" aria-labelledby="journalNoteTitle">
                <header class="journal-card-header">
                    <h3 id="journalNoteTitle" class="journal-card-title"><?= t('journal.note_title') ?></h3>
                    <div class="journal-card-actions">
                        <span class="note-save-status journal-save-status" id="journalSaveStatus" aria-live="polite"></span>
                        <button type="button" id="journalSketchOpenBtn" class="journal-card-icon-btn" aria-label="<?= t('journal.sketch.add') ?>"><?= icon('pencil') ?></button>
                        <button type="button" id="journalFormatBtn" class="journal-format-btn" aria-controls="journalToolbar" aria-expanded="false"><?= t('journal.format') ?></button>
                    </div>
                </header>
                <div class="note-toolbar journal-toolbar" id="journalToolbar" role="toolbar" aria-label="<?= t('editor.formatting') ?>" hidden>
                    <button type="button" data-cmd="heading" data-level="1" title="<?= t('editor.toolbar.h1') ?>" aria-label="<?= t('editor.toolbar.h1') ?>">H1</button>
                    <button type="button" data-cmd="heading" data-level="2" title="<?= t('editor.toolbar.h2') ?>" aria-label="<?= t('editor.toolbar.h2') ?>">H2</button>
                    <button type="button" data-cmd="bold" title="<?= t('editor.toolbar.bold') ?>" aria-label="<?= t('editor.toolbar.bold') ?>"><b aria-hidden="true">B</b></button>
                    <button type="button" data-cmd="italic" title="<?= t('editor.toolbar.italic') ?>" aria-label="<?= t('editor.toolbar.italic') ?>"><i aria-hidden="true">I</i></button>
                    <button type="button" data-cmd="strike" title="<?= t('editor.toolbar.strike') ?>" aria-label="<?= t('editor.toolbar.strike') ?>"><s aria-hidden="true">S</s></button>
                    <button type="button" data-cmd="underline" title="<?= t('editor.toolbar.underline') ?>" aria-label="<?= t('editor.toolbar.underline') ?>"><u aria-hidden="true">U</u></button>
                    <button type="button" data-cmd="highlight" title="<?= t('editor.toolbar.highlight') ?>" aria-label="<?= t('editor.toolbar.highlight') ?>"><mark aria-hidden="true">A</mark></button>
                    <button type="button" data-cmd="bulletList" title="<?= t('editor.toolbar.bullet_list') ?>" aria-label="<?= t('editor.toolbar.bullet_list') ?>">≡</button>
                    <button type="button" data-cmd="orderedList" title="<?= t('editor.toolbar.ordered_list') ?>" aria-label="<?= t('editor.toolbar.ordered_list') ?>">1.</button>
                    <button type="button" data-cmd="blockquote" title="<?= t('editor.toolbar.blockquote') ?>" aria-label="<?= t('editor.toolbar.blockquote') ?>">❝</button>
                    <button type="button" data-cmd="codeBlock" title="<?= t('editor.toolbar.code') ?>" aria-label="<?= t('editor.toolbar.code') ?>">&lt;/&gt;</button>
                    <button type="button" data-cmd="link" title="<?= t('editor.toolbar.link') ?>" aria-label="<?= t('editor.toolbar.link') ?>"><?= icon('link') ?></button>
                    <button type="button" data-cmd="undo" title="<?= t('editor.toolbar.undo') ?>" aria-label="<?= t('editor.toolbar.undo') ?>">↩</button>
                    <button type="button" data-cmd="redo" title="<?= t('editor.toolbar.redo') ?>" aria-label="<?= t('editor.toolbar.redo') ?>">↪</button>
                </div>
                <div class="journal-editor-body note-editor-body" id="journalEditorBody"></div>
            </section>
            <section class="parchment-card journal-sketch-card" id="journalSketchCard" aria-labelledby="journalSketchTitle" hidden>
                <header class="journal-card-header journal-sketch-summary">
                    <h3 id="journalSketchTitle" class="journal-card-title"><?= t('journal.sketch.title') ?></h3>
                    <span class="journal-sketch-status" id="journalSketchStatus" aria-live="polite"></span>
                </header>
                <div class="journal-sketch-body">
                    <button type="button" id="journalSketchPreviewBtn" class="journal-sketch-open-btn"><?= t('journal.sketch.open') ?></button>
                </div>
            </section>
        </section>

    </main>

    <nav class="section-tabs is-scrollable" id="sectionTabs" aria-label="<?= t('ui.select_category') ?>"></nav>

    <div class="message" id="message" role="status" aria-live="polite"></div>

    <div class="upload-progress" id="uploadProgress" hidden>
        <div class="upload-progress-bar" id="uploadProgressBar"></div>
    </div>

    <div class="conflict-overlay" id="conflictOverlay" role="dialog" aria-modal="true" aria-labelledby="conflictTitle" hidden>
        <div class="conflict-sheet">
            <div class="conflict-header">
                <div>
                    <h2 class="conflict-title" id="conflictTitle"><?= t('conflict.title') ?></h2>
                    <p class="conflict-subtitle"><?= t('conflict.subtitle') ?></p>
                </div>
                <button type="button" id="conflictCloseBtn" class="header-icon-btn" aria-label="<?= t('ui.close') ?>"><?= icon('x') ?></button>
            </div>
            <div class="conflict-list-container" id="conflictListContainer"></div>
            <div class="conflict-actions" id="conflictGlobalActions" hidden>
                <button type="button" id="conflictClearAllBtn" class="btn-clear" style="width:100%; border-radius: var(--radius);"><?= t('conflict.discard_all') ?></button>
            </div>
        </div>
    </div>

    <?php if ($shoppingListScannerEnabled): ?>
    <div class="scanner-overlay" id="scannerOverlay" role="dialog" aria-modal="true" aria-labelledby="scannerTitle" hidden>
        <div class="scanner-sheet">
            <div class="scanner-header">
                <div>
                    <h2 class="scanner-title" id="scannerTitle"><?= t('scanner.title') ?></h2>
                    <p class="scanner-subtitle" id="scannerSubtitle"><?= t('scanner.preparing') ?></p>
                </div>
                <button type="button" id="scannerCloseBtn" class="header-icon-btn" aria-label="<?= t('scanner.close') ?>"><?= icon('x') ?></button>
            </div>
            <div class="scanner-viewport">
                <video id="scannerVideo" class="scanner-video" autoplay playsinline muted></video>
                <div class="scanner-frame" aria-hidden="true"></div>
            </div>
            <div class="scanner-status" id="scannerStatus" aria-live="polite"></div>
            <form class="scanner-manual-form" id="scannerManualForm" novalidate>
                <input type="text" id="scannerManualInput" inputmode="numeric" autocomplete="off" placeholder="<?= t('scanner.manual_input') ?>" aria-label="<?= t('scanner.manual_input') ?>" maxlength="64">
                <button type="submit" class="btn-add" aria-label="<?= t('scanner.submit') ?>"><?= icon('check') ?></button>
            </form>
        </div>
    </div>
    <?php endif; ?>

    <div class="note-editor" id="noteEditor" hidden>
        <div class="note-editor-top">
            <button type="button" id="noteEditorBack" class="btn-note-back" aria-label="<?= t('editor.back') ?>"><?= icon('arrow-left') ?></button>
            <input type="text" id="noteTitleInput" class="note-title-input"
                   placeholder="<?= t('editor.title_placeholder') ?>" aria-label="<?= t('editor.title_placeholder') ?>" maxlength="120" autocomplete="off">
            <span class="note-save-status" id="noteSaveStatus" aria-live="polite"></span>
        </div>
        <div class="note-toolbar" id="noteToolbar" role="toolbar" aria-label="<?= t('editor.formatting') ?>">
            <button type="button" data-cmd="heading" data-level="1" title="<?= t('editor.toolbar.h1') ?>" aria-label="<?= t('editor.toolbar.h1') ?>">H1</button>
            <button type="button" data-cmd="heading" data-level="2" title="<?= t('editor.toolbar.h2') ?>" aria-label="<?= t('editor.toolbar.h2') ?>">H2</button>
            <button type="button" data-cmd="heading" data-level="3" title="<?= t('editor.toolbar.h3') ?>" aria-label="<?= t('editor.toolbar.h3') ?>">H3</button>
            <span class="toolbar-sep" aria-hidden="true"></span>
            <button type="button" data-cmd="bold" title="<?= t('editor.toolbar.bold') ?>" aria-label="<?= t('editor.toolbar.bold') ?>"><b aria-hidden="true">B</b></button>
            <button type="button" data-cmd="italic" title="<?= t('editor.toolbar.italic') ?>" aria-label="<?= t('editor.toolbar.italic') ?>"><i aria-hidden="true">I</i></button>
            <button type="button" data-cmd="strike" title="<?= t('editor.toolbar.strike') ?>" aria-label="<?= t('editor.toolbar.strike') ?>"><s aria-hidden="true">S</s></button>
            <button type="button" data-cmd="underline" title="<?= t('editor.toolbar.underline') ?>" aria-label="<?= t('editor.toolbar.underline') ?>"><u aria-hidden="true">U</u></button>
            <button type="button" data-cmd="highlight" title="<?= t('editor.toolbar.highlight') ?>" aria-label="<?= t('editor.toolbar.highlight') ?>"><mark aria-hidden="true">A</mark></button>
            <span class="toolbar-sep" aria-hidden="true"></span>
            <button type="button" data-cmd="bulletList" title="<?= t('editor.toolbar.bullet_list') ?>" aria-label="<?= t('editor.toolbar.bullet_list') ?>">≡</button>
            <button type="button" data-cmd="orderedList" title="<?= t('editor.toolbar.ordered_list') ?>" aria-label="<?= t('editor.toolbar.ordered_list') ?>">1.</button>
            <span class="toolbar-sep" aria-hidden="true"></span>
            <button type="button" data-cmd="blockquote" title="<?= t('editor.toolbar.blockquote') ?>" aria-label="<?= t('editor.toolbar.blockquote') ?>">❝</button>
            <button type="button" data-cmd="codeBlock" title="<?= t('editor.toolbar.code') ?>" aria-label="<?= t('editor.toolbar.code') ?>">&lt;/&gt;</button>
            <span class="toolbar-sep" aria-hidden="true"></span>
            <button type="button" data-cmd="link" title="<?= t('editor.toolbar.link') ?>" aria-label="<?= t('editor.toolbar.link') ?>"><?= icon('link') ?></button>
            <span class="toolbar-sep" aria-hidden="true"></span>
            <button type="button" data-cmd="undo" title="<?= t('editor.toolbar.undo') ?>" aria-label="<?= t('editor.toolbar.undo') ?>">↩</button>
            <button type="button" data-cmd="redo" title="<?= t('editor.toolbar.redo') ?>" aria-label="<?= t('editor.toolbar.redo') ?>">↪</button>
        </div>
        <div class="note-editor-body" id="noteEditorEl"></div>
    </div>

    <div class="item-editor" id="itemEditor" hidden>
        <div class="item-editor-top">
            <button type="button" id="itemEditorBack" class="btn-note-back" aria-label="<?= t('todo.back') ?>"><?= icon('arrow-left') ?></button>
            <input type="text" id="itemTitleInput" class="note-title-input" placeholder="<?= t('todo.title_placeholder') ?>" aria-label="<?= t('todo.title_placeholder') ?>" maxlength="120" autocomplete="off">
            <button type="button" id="itemCreateBtn" class="item-create-btn" hidden><?= t('todo.create') ?></button>
            <button type="button" id="itemSaveBtn" class="item-create-btn" hidden><?= t('todo.save') ?></button>
        </div>
        <div class="item-editor-body" id="itemEditorBody">
            <div class="item-editor-section" id="itemCategorySection" hidden>
                <label class="item-editor-label" for="itemCategoryInput"><?= t('todo.category') ?></label>
                <select id="itemCategoryInput" class="item-editor-date-input"></select>
            </div>
            <div class="item-editor-section" id="itemQuantitySection" hidden>
                <div class="item-due-fields">
                    <label class="item-due-field" for="itemQuantityInput">
                        <span class="item-editor-label"><?= t('todo.quantity') ?></span>
                        <input type="text" id="itemQuantityInput" class="item-editor-date-input" maxlength="40" autocomplete="off">
                    </label>
                    <label class="item-due-field" for="itemBarcodeInput">
                        <span class="item-editor-label"><?= t('todo.barcode') ?></span>
                        <input type="text" id="itemBarcodeInput" class="item-editor-date-input" inputmode="numeric" maxlength="64" autocomplete="off">
                    </label>
                </div>
            </div>
            <div class="item-editor-section" id="itemDueDateSection">
                <div class="item-due-fields">
                    <label class="item-due-field" for="itemDateInput">
                        <span class="item-editor-label"><?= t('todo.due_date') ?></span>
                        <input type="date" id="itemDateInput" class="item-editor-date-input">
                    </label>
                    <label class="item-due-field" for="itemTimeInput">
                        <span class="item-editor-label"><?= t('todo.due_time') ?></span>
                        <input type="time" id="itemTimeInput" class="item-editor-date-input" step="60">
                    </label>
                </div>
            </div>
            <div class="item-editor-section" id="itemStatusSection">
                <span class="item-editor-label"><?= t('todo.status') ?></span>
                <div class="item-status-selector" id="itemStatusSelector" role="group" aria-label="<?= t('todo.status') ?>">
                    <button type="button" class="item-status-btn" data-status=""><?= t('todo.status_open') ?></button>
                    <button type="button" class="item-status-btn" data-status="in_progress"><?= t('todo.status_in_progress') ?></button>
                    <button type="button" class="item-status-btn" data-status="waiting"><?= t('todo.status_waiting') ?></button>
                    <button type="button" class="item-status-btn" id="itemDoneBtn"><?= t('todo.status_done') ?></button>
                </div>
            </div>
            <div class="item-editor-section">
                <label class="item-editor-label" for="itemPriorityInput"><?= t('todo.priority') ?></label>
                <select id="itemPriorityInput" class="item-editor-date-input">
                    <option value=""><?= t('todo.priority_none') ?></option>
                    <option value="1">!1 – <?= t('todo.priority_high') ?></option>
                    <option value="2">!2 – <?= t('todo.priority_medium') ?></option>
                    <option value="3">!3 – <?= t('todo.priority_low') ?></option>
                </select>
            </div>
            <div class="item-editor-section item-editor-section--note" id="itemNoteSection">
                <label class="item-editor-label" for="itemNoteInput"><?= t('todo.notes_placeholder') ?></label>
                <textarea id="itemNoteInput" class="item-note-input" placeholder="<?= t('todo.notes_placeholder') ?>" maxlength="8000"></textarea>
            </div>
        </div>
    </div>

</div>

<dialog id="settingsDialog" class="settings-dialog" aria-labelledby="settingsDialogTitle"<?= $passwordChangeRequired ? ' data-required="1"' : '' ?>>
    <div class="settings-dialog-shell">
        <header class="settings-dialog-header">
            <h2 id="settingsDialogTitle"><?= t('ui.settings') ?></h2>
            <button type="button" id="settingsDialogClose" class="header-icon-btn" aria-label="<?= t('ui.close') ?>"<?= $passwordChangeRequired ? ' hidden' : '' ?>><?= icon('x') ?></button>
        </header>
        <div id="settingsDialogContent" class="settings-dialog-content" aria-live="polite"></div>
    </div>
</dialog>

<script id="userPreferences" type="application/json"><?= json_encode(redactPreferenceSecrets($userPreferences), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
<script src="<?= htmlspecialchars(appPath('vendor/zxing/browser-0.1.5.js?v=' . $assetVersion), ENT_QUOTES, 'UTF-8') ?>"></script>
<script type="module" src="js/main.js"></script>
<script type="module" src="js/tiptap-init.js"></script>
<nav class="legal-footer" aria-label="Rechtliche Hinweise">
  <a href="<?= htmlspecialchars(appPath('legal/impressum.php'), ENT_QUOTES, 'UTF-8') ?>">Impressum</a>
  <span aria-hidden="true">·</span>
  <a href="<?= htmlspecialchars(appPath('legal/datenschutz.php'), ENT_QUOTES, 'UTF-8') ?>">Datenschutz</a>
</nav>
</body>
</html>
