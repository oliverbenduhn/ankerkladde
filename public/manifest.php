<?php
declare(strict_types=1);

require dirname(__DIR__) . '/security.php';
require __DIR__ . '/theme-definitions.php';

enforceCanonicalRequest();

$scriptName = $_SERVER['SCRIPT_NAME'] ?? '/manifest.php';
if (!is_string($scriptName) || $scriptName === '') {
    $scriptName = '/manifest.php';
}

$appBasePath = dirname(str_replace('\\', '/', $scriptName));
if ($appBasePath === '' || $appBasePath === '.') {
    $appBasePath = '/';
} else {
    $appBasePath = rtrim($appBasePath, '/') . '/';
}

$requestHost = getRequestHost();
$manifestBase = isCanonicalProductionHost($requestHost)
    ? rtrim(getCanonicalAppOrigin(), '/') . $appBasePath
    : $appBasePath;

$themes = getAvailableThemes();
$themeKey = $_COOKIE['ankerkladde_manifest_theme'] ?? '';
$theme = is_string($themeKey) ? ($themes['light'][$themeKey] ?? $themes['dark'][$themeKey] ?? []) : [];
$themeTokens = $theme['tokens'] ?? [];

$manifest = [
    'id' => $manifestBase,
    'name' => t('app.name'),
    'short_name' => t('app.short_name'),
    'description' => t('app.description'),
    'lang' => getCurrentLanguage(),
    'start_url' => $manifestBase,
    'scope' => $manifestBase,
    'display' => 'standalone',
    'background_color' => $themeTokens['--bg'] ?? '#242424',
    'theme_color' => $themeTokens['--surface'] ?? '#242424',
    'shortcuts' => [
        [
            'name' => t('manifest.today'),
            'short_name' => t('manifest.today'),
            'url' => $manifestBase . '?screen=today',
        ],
        [
            'name' => t('manifest.new_note'),
            'short_name' => t('manifest.new_note'),
            'url' => $manifestBase . '?screen=journal&date=today&focus=editor',
        ],
        [
            'name' => t('ui.scan_barcode'),
            'short_name' => 'Scanner',
            'url' => $manifestBase . '?screen=scanner&scanner_action=add',
        ],
        [
            'name' => t('ui.settings'),
            'short_name' => t('ui.settings'),
            'url' => $manifestBase . '?screen=settings&tab=app',
        ],
        [
            'name' => t('ui.search'),
            'short_name' => t('ui.search'),
            'url' => $manifestBase . '?screen=search',
        ],
    ],
    'share_target' => [
        'action'  => $manifestBase,
        'method'  => 'POST',
        'enctype' => 'multipart/form-data',
        'params'  => [
            'title' => 'title',
            'text'  => 'text',
            'url'   => 'url',
            'files' => [
                [
                    'name'   => 'file',
                    'accept' => ['image/*', 'video/*', 'audio/*', 'application/pdf'],
                ],
            ],
        ],
    ],
    "screenshots" => [
        [
            "src"         => $manifestBase . "screenshot.php?name=mobile-02-einkauf",
            "sizes"       => "720x1560",
            "type"        => "image/png",
            "form_factor" => "narrow",
            "label"       => t("app.name"),
        ],
        [
            "src"         => $manifestBase . "screenshot.php?name=mobile-04-privat-todos",
            "sizes"       => "720x1560",
            "type"        => "image/png",
            "form_factor" => "narrow",
            "label"       => t("app.name"),
        ],
        [
            "src"         => $manifestBase . "screenshot.php?name=mobile-06-notizen",
            "sizes"       => "720x1560",
            "type"        => "image/png",
            "form_factor" => "narrow",
            "label"       => t("app.name"),
        ],
    ],
    'icons' => [
        ['src' => $manifestBase . 'icon.php?size=72',  'sizes' => '72x72',    'type' => 'image/png'],
        ['src' => $manifestBase . 'icon.php?size=96',  'sizes' => '96x96',    'type' => 'image/png'],
        ['src' => $manifestBase . 'icon.php?size=128', 'sizes' => '128x128',  'type' => 'image/png'],
        ['src' => $manifestBase . 'icon.php?size=144', 'sizes' => '144x144',  'type' => 'image/png'],
        ['src' => $manifestBase . 'icon.php?size=152', 'sizes' => '152x152',  'type' => 'image/png'],
        ['src' => $manifestBase . 'icon.php?size=180', 'sizes' => '180x180',  'type' => 'image/png'],
        ['src' => $manifestBase . 'icon.php?size=192', 'sizes' => '192x192',  'type' => 'image/png', 'purpose' => 'any'],
        ['src' => $manifestBase . 'icon.php?size=192', 'sizes' => '192x192',  'type' => 'image/png', 'purpose' => 'maskable'],
        ['src' => $manifestBase . 'icon.php?size=384', 'sizes' => '384x384',  'type' => 'image/png'],
        ['src' => $manifestBase . 'icon.php?size=512', 'sizes' => '512x512',  'type' => 'image/png', 'purpose' => 'any'],
        ['src' => $manifestBase . 'icon.php?size=512', 'sizes' => '512x512',  'type' => 'image/png', 'purpose' => 'maskable'],
    ],
];

header('Content-Type: application/manifest+json; charset=utf-8');
header('Cache-Control: private, no-store');
header('X-Content-Type-Options: nosniff');

echo json_encode($manifest, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
