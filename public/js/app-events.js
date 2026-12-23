import { t } from './i18n.js';
import { saveLocalPrefs, state, scannerState, themeMediaQuery, isAttachmentCategory, normalizePreferences, isLayoutAvailable, getAvailableLayouts } from './state.js';
import { getPendingCount } from './offline-queue.js';
import {
    appEl,
    cameraBtn,
    cameraInput,
    clearDoneBtn,
    dropZoneEl,
    fileInput,
    itemForm,
    itemInput,
    journalBtn,
    linkDescriptionInput,
    noteEditorBack,
    noteTitleInput,
    noteToolbar,
    itemEditorBack,
    quantityInput,
    scanAddBtn,
    scanShoppingBtn,
    scannerCloseBtn,
    scannerManualForm,
    scannerManualInput,
    scannerOverlay,
    searchBtn,
    searchClose,
    searchInput,
    magicBtns,
    magicBar,
    magicInput,
    magicSubmit,
    magicVoiceBtn,
    magicClose,
    manualAddBtn,
    sectionTabsEl,
    settingsBtns,
    tabsToggleBtns,
    updateViewportHeight,
    uploadModeFileBtn,
    uploadModeUrlBtn,
    urlImportInput,
} from './ui.js';
import { applyThemePreferences } from './theme.js';
import { normalizeBarcodeValue, syncAutoHeight } from './utils.js';

export function registerAppEventHandlers(deps) {
    const {
        applyTabsVisibility,
        clearDone,
        closeScanner,
        closeSearch,
        doSearch,
        flushOfflineQueue,
        handleScannedBarcode,
        loadCategories,
        loadItems,
        navigation,
        openScanner,
        openSearch,
        openJournalWithNavigation,
        openItemCreate,
        refreshVisibleCategory,
        renderCategoryTabs,
        renderItems,
        router,
        savePreferences,
        scheduleNoteSave,
        setMessage,
        setNetworkStatus,
        setScannerStatus,
        setUploadProgress,
        setUserPreferences,
        setUploadMode,
        tabsViewController,
        triggerUploadSelectedAttachment,
        updateFilePickerLabel,
        updateHeaders,
        updateUploadUi,
        userPreferencesRef,
        editorController,
        closeItemEditor,
        addItem,
        magicController,
    } = deps;

    const headerMore = document.querySelector('.header-more');
    const compactHeader = window.matchMedia('(max-width: 39.99rem)');
    const syncHeaderMore = () => { if (headerMore) headerMore.open = !compactHeader.matches; };
    syncHeaderMore();
    compactHeader.addEventListener('change', syncHeaderMore);
    headerMore?.querySelector('.header-more-panel')?.addEventListener('click', event => {
        if (compactHeader.matches && event.target instanceof Element && event.target.closest('button, a')) {
            headerMore.removeAttribute('open');
        }
    });

    journalBtn?.addEventListener('click', () => {
        if (state.screen === 'journal') return;
        void openJournalWithNavigation('today', 'editor').catch(error => {
            setMessage(error instanceof Error ? error.message : 'Journal konnte nicht geöffnet werden.', true);
        });
    });

    itemForm?.addEventListener('submit', event => {
        void addItem(event).then(maybeShowInstallBanner).catch(error => {
            setUploadProgress(0);
            setMessage(error instanceof Error ? error.message : 'Aktion fehlgeschlagen.', true);
        });
    });

    manualAddBtn?.addEventListener('click', () => {
        openItemCreate();
    });

    fileInput?.addEventListener('change', () => {
        updateFilePickerLabel();

        if (!isAttachmentCategory()) return;
        if (deps.getUploadMode?.() === 'url') return;
        if (!fileInput.files?.[0]) return;

        void triggerUploadSelectedAttachment().then(maybeShowInstallBanner).catch(error => {
            setUploadProgress(0);
            setMessage(error instanceof Error ? error.message : 'Upload fehlgeschlagen.', true);
        });
    });

    uploadModeFileBtn?.addEventListener('click', () => {
        setUploadMode('file');
        updateUploadUi();
    });

    uploadModeUrlBtn?.addEventListener('click', () => {
        setUploadMode('url');
        updateUploadUi();
        urlImportInput?.focus();
    });

    itemInput?.addEventListener('input', () => {
        syncAutoHeight(itemInput);
    });
    syncAutoHeight(itemInput);

    cameraBtn?.addEventListener('click', () => cameraInput?.click());
    cameraInput?.addEventListener('change', () => {
        if (!cameraInput?.files?.[0] || !fileInput) return;
        fileInput.files = cameraInput.files;
        updateFilePickerLabel();

        if (!isAttachmentCategory()) return;

        void triggerUploadSelectedAttachment().then(maybeShowInstallBanner).catch(error => {
            setUploadProgress(0);
            setMessage(error instanceof Error ? error.message : 'Upload fehlgeschlagen.', true);
        });
    });

    clearDoneBtn?.addEventListener('click', () => {
        void clearDone().catch(error => {
            setMessage(error instanceof Error ? error.message : t('msg.delete_failed'), true);
        });
    });

    scanAddBtn?.addEventListener('click', () => {
        void openScanner('add').then(() => {
            if (scannerState.open) {
                navigation.pushHistoryState({ screen: 'scanner', action: scannerState.action, categoryId: state.categoryId });
            }
        }).catch(error => {
            setScannerStatus(error instanceof Error ? error.message : 'Scanner konnte nicht gestartet werden.', true);
        });
    });

    scanShoppingBtn?.addEventListener('click', () => {
        void openScanner('toggle').then(() => {
            if (scannerState.open) {
                navigation.pushHistoryState({ screen: 'scanner', action: scannerState.action, categoryId: state.categoryId });
            }
        }).catch(error => {
            setScannerStatus(error instanceof Error ? error.message : 'Scanner konnte nicht gestartet werden.', true);
        });
    });

    scannerCloseBtn?.addEventListener('click', () => navigation.navigateBackOrReplace({ screen: 'list' }));
    scannerOverlay?.addEventListener('click', event => {
        if (event.target === scannerOverlay) {
            navigation.navigateBackOrReplace({ screen: 'list' });
        }
    });

    scannerManualForm?.addEventListener('submit', event => {
        event.preventDefault();
        const barcode = normalizeBarcodeValue(scannerManualInput?.value || '');
        if (barcode === '') {
            setScannerStatus('Bitte Barcode eingeben.', true);
            return;
        }

        void handleScannedBarcode(barcode);
    });

    deps.modeToggleBtns.forEach(button => {
        button.addEventListener('click', event => {
            event.stopPropagation();
            if (scannerState.open) {
                closeScanner();
            }
            state.mode = state.mode === 'edit' ? 'view' : 'edit';
            appEl.dataset.mode = state.mode;
            void savePreferences({ mode: state.mode });
            deps.updateModeChip();
            updateHeaders();
            renderItems();
        });
    });

    if (deps.modeChip) {
        deps.modeChip.addEventListener('click', event => {
            event.stopPropagation();
            if (scannerState.open) {
                closeScanner();
            }
            state.mode = state.mode === 'edit' ? 'view' : 'edit';
            if (appEl) appEl.dataset.mode = state.mode;
            saveLocalPrefs({ mode: state.mode });
            void savePreferences({ mode: state.mode });
            deps.updateModeChip();
            updateHeaders();
            renderItems();
        });
    }

    if (deps.layoutToggleBtn) {
        deps.layoutToggleBtn.addEventListener('click', () => {
            const available = getAvailableLayouts();
            const currentIndex = available.indexOf(state.layout);
            const nextIndex = (currentIndex + 1) % available.length;
            const nextLayout = available[nextIndex];
            if (nextLayout === state.layout) return;
            state.layout = nextLayout;
            if (appEl) appEl.dataset.layout = nextLayout;
            saveLocalPrefs({ layout: nextLayout });
            deps.updateLayoutSwitcher();
            renderItems();
        });
    }

    settingsBtns.forEach(button => {
        button.addEventListener('click', event => {
            event.preventDefault();
            const targetTab = button.dataset.settingsTab || 'app';
            if (state.screen === 'settings' && state.settingsTab === targetTab) {
                router.closeSettings();
                navigation.navigateBackOrReplace({ screen: 'list' });
                void loadCategories().then(() => loadItems(undefined, { useCache: false })).catch(() => {});
                return;
            }
            const opening = router.openSettings(targetTab);
            navigation.pushHistoryState({ screen: 'settings', tab: targetTab });
            void opening.catch(() => {
                navigation.navigateBackOrReplace({ screen: 'list' });
            });
        });
    });

    window.addEventListener('ankerkladde-settings-preferences-update', event => {
        const patch = event.detail || {};
        saveLocalPrefs(patch);
        const nextPreferences = normalizePreferences({
            ...userPreferencesRef(),
            ...patch,
        });
        setUserPreferences(nextPreferences);
        applyThemePreferences(nextPreferences);
    });

    window.addEventListener('popstate', event => {
        void navigation.handlePopState(event, setMessage);
    });

    tabsToggleBtns.forEach(button => {
        button.addEventListener('click', () => {
            const hidden = !sectionTabsEl.classList.contains('tabs-hidden');
            applyTabsVisibility(hidden);
            void savePreferences({ tabs_hidden: hidden });
        });
    });

    window.addEventListener('resize', () => {
        updateViewportHeight();
        renderCategoryTabs();
    });

    window.addEventListener('orientationchange', () => {
        updateViewportHeight();
        renderCategoryTabs();
    });

    window.addEventListener('pageshow', () => {
        updateViewportHeight();
        renderCategoryTabs();
    });

    window.visualViewport?.addEventListener('resize', () => {
        updateViewportHeight();
        renderCategoryTabs();
    });

    window.visualViewport?.addEventListener('scroll', () => {
        updateViewportHeight();
        renderCategoryTabs();
    });

    linkDescriptionInput?.addEventListener('input', () => {
        syncAutoHeight(linkDescriptionInput);
    });

    [itemInput, quantityInput, linkDescriptionInput].forEach(field => {
        field?.addEventListener('keydown', event => {
            if (event.key !== 'Enter') return;
            if (event.isComposing) return;
            if (field instanceof HTMLTextAreaElement && event.shiftKey) return;
            event.preventDefault();
            itemForm?.requestSubmit();
        });
    });

    searchBtn?.addEventListener('click', () => {
        if (state.screen === 'settings' || state.noteEditorId !== null) return;
        if (compactHeader.matches) headerMore?.removeAttribute('open');
        if (state.search.open) {
            navigation.navigateBackOrReplace({ screen: 'list' });
            return;
        }
        if (scannerState.open) closeScanner();
        if (!magicBar.hidden) magicController.closeMagic();
        openSearch();
        navigation.pushHistoryState({ screen: 'search', query: state.search.query });
    });

    searchClose?.addEventListener('click', () => {
        navigation.navigateBackOrReplace({ screen: 'list' });
    });

    let searchTimeout;
    searchInput?.addEventListener('input', () => {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
            void doSearch(searchInput.value);
        }, 300);
    });

    searchInput?.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            navigation.navigateBackOrReplace({ screen: 'list' });
        }
    });

    magicBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            if (state.screen === 'settings' || state.noteEditorId !== null) return;
            if (!magicBar.hidden) {
                magicController.closeMagic();
                return;
            }
            if (scannerState.open) closeScanner();
            if (state.search.open) closeSearch();
            magicController.openMagic();
        });
    });

    magicVoiceBtn?.addEventListener('click', () => {
        magicController.startVoiceRecognition();
    });

    magicClose?.addEventListener('click', () => {
        magicController.closeMagic();
    });

    magicSubmit?.addEventListener('click', () => {
        void magicController.submitMagic();
    });

    magicInput?.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            void magicController.submitMagic();
        } else if (event.key === 'Escape') {
            magicController.closeMagic();
        }
    });

    document.addEventListener('ankerkladde-close-bars', () => {
        if (!magicBar.hidden) magicController.closeMagic();
        if (state.search.open) closeSearch();
    });

    noteEditorBack?.addEventListener('click', () => {
        navigation.navigateBackOrReplace({ screen: 'list' });
    });

    itemEditorBack?.addEventListener('click', () => {
        void closeItemEditor();
    });

    noteTitleInput?.addEventListener('input', scheduleNoteSave);

    noteToolbar?.addEventListener('click', event => {
        editorController.handleToolbarClick(event);
    });

    dropZoneEl?.addEventListener('dragover', event => {
        if (!isAttachmentCategory()) return;
        event.preventDefault();
        dropZoneEl.classList.add('drop-active');
    });

    dropZoneEl?.addEventListener('dragleave', () => {
        dropZoneEl.classList.remove('drop-active');
    });

    dropZoneEl?.addEventListener('drop', event => {
        if (!isAttachmentCategory()) return;
        event.preventDefault();
        dropZoneEl.classList.remove('drop-active');
        const file = event.dataTransfer?.files?.[0] || null;
        if (!file || !fileInput) return;

        const transfer = new DataTransfer();
        transfer.items.add(file);
        fileInput.files = transfer.files;
        updateFilePickerLabel();

        void triggerUploadSelectedAttachment().then(maybeShowInstallBanner).catch(error => {
            setUploadProgress(0);
            setMessage(error instanceof Error ? error.message : 'Upload fehlgeschlagen.', true);
        });
    });

    document.addEventListener('paste', event => {
        if (!isAttachmentCategory()) return;
        if (state.noteEditorId !== null) return;
        const file = Array.from(event.clipboardData?.items || [])
            .find(item => item.kind === 'file')
            ?.getAsFile() || null;
        if (!file || !fileInput) return;
        event.preventDefault();
        const transfer = new DataTransfer();
        transfer.items.add(file);
        fileInput.files = transfer.files;
        updateFilePickerLabel();
        void triggerUploadSelectedAttachment().then(maybeShowInstallBanner).catch(error => {
            setUploadProgress(0);
            setMessage(error instanceof Error ? error.message : 'Upload fehlgeschlagen.', true);
        });
    });

    let onlineSyncRunning = false;
    const runOnlineSync = async () => {
        if (onlineSyncRunning) return;
        onlineSyncRunning = true;
        try {
            await flushOfflineQueue();
        } catch {
            // Keep queued actions for the next retry.
        } finally {
            setNetworkStatus();
            onlineSyncRunning = false;
        }
    };

    window.addEventListener('online', () => {
        void runOnlineSync();
    });
    if (themeMediaQuery) {
        const onThemeMediaChange = () => {
            if (userPreferencesRef().theme_mode === 'auto') applyThemePreferences(userPreferencesRef());
        };
        if (typeof themeMediaQuery.addEventListener === 'function') {
            themeMediaQuery.addEventListener('change', onThemeMediaChange);
        } else if (typeof themeMediaQuery.addListener === 'function') {
            themeMediaQuery.addListener(onThemeMediaChange);
        }
    }
    window.addEventListener('offline', setNetworkStatus);

    // Polling fallback: mobile browsers do not always fire online/offline reliably.
    // Interval is 30s (instead of 3s) and only runs when there are pending queue items.
    setInterval(() => {
        if (navigator.onLine && getPendingCount() > 0) {
            void runOnlineSync();
        }
    }, 30000);

    // AC #64: sichtbare Kategorie sparsam im Hintergrund aktualisieren.
    // App-Start zaehlt bereits als frischer Ladevorgang (loadItems in
    // app-init.js), daher startet die Drosselung ab jetzt.
    let lastVisibleRefreshAt = Date.now();
    const runVisibleRefresh = () => {
        lastVisibleRefreshAt = Date.now();
        void refreshVisibleCategory();
    };

    window.addEventListener('online', () => {
        runVisibleRefresh();
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) return;
        // Rueckkehr in die App: gedrosselt auf mindestens 10s seit der
        // letzten Pruefung, um unnoetige Requests zu vermeiden.
        if (Date.now() - lastVisibleRefreshAt < 10000) return;
        runVisibleRefresh();
    });

    // Waehrend sichtbarer Nutzung alle 30s pruefen; bei verborgener App
    // laeuft kein periodischer Abruf (Guard in refreshVisibleCategory selbst
    // sowie hier, damit gar kein Request-Versuch stattfindet).
    setInterval(() => {
        if (!document.hidden) runVisibleRefresh();
    }, 30000);

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && scannerState.open) {
            navigation.navigateBackOrReplace({ screen: 'list' });
            return;
        }
        if (event.key === 'Escape' && state.search.open) {
            navigation.navigateBackOrReplace({ screen: 'list' });
            return;
        }
        if (event.key === 'Escape' && state.noteEditorId !== null) {
            navigation.navigateBackOrReplace({ screen: 'list' });
            return;
        }
        if (event.key === 'Escape' && state.screen === 'settings') {
            navigation.navigateBackOrReplace({ screen: 'list' });
        }
        if (event.key === 'Escape' && !magicBar.hidden) {
            magicController.closeMagic();
        }
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden && scannerState.open) {
            navigation.navigateBackOrReplace({ screen: 'list' });
        }
    });

    let deferredInstallPrompt = null;
    const installBannerEl = document.getElementById('installBanner');
    const installBtn = document.getElementById('installBtn');
    const installDismiss = document.getElementById('installDismiss');

    function maybeShowInstallBanner() {
        if (!deferredInstallPrompt || state.items.length === 0 || !installBannerEl || !installBtn) return;
        installBannerEl.hidden = false;
    }

    window.addEventListener('beforeinstallprompt', event => {
        if (userPreferencesRef().install_banner_dismissed || !installBannerEl || !installBtn) return;
        deferredInstallPrompt = event;
        event.preventDefault();
        maybeShowInstallBanner();
    });

    installBtn?.addEventListener('click', async () => {
        if (installBannerEl) installBannerEl.hidden = true;
        await deferredInstallPrompt?.prompt();
        deferredInstallPrompt = null;
    });

    installDismiss?.addEventListener('click', () => {
        if (installBannerEl) installBannerEl.hidden = true;
        deferredInstallPrompt = null;
        void savePreferences({ install_banner_dismissed: true });
    });

    document.querySelectorAll('.clickable-brand').forEach(el => {
        el.addEventListener('click', () => {
            const visibleCategories = state.categories?.filter(c => Number(c.is_hidden) !== 1) || [];
            if (visibleCategories.length > 0) {
                const firstCatId = visibleCategories[0].id;
                if (state.categoryId === String(firstCatId) && state.screen !== 'settings' && !state.search.open && !scannerState.open) return;
                state.categoryId = String(firstCatId);
                state.swipeTransitionActive = true;
                void savePreferences({ last_category_id: firstCatId });
                if (state.search.open) closeSearch();
                if (state.screen === 'settings') router.closeSettings();
                if (scannerState.open) closeScanner();
                navigation.pushHistoryState({ screen: 'list', categoryId: firstCatId });
                renderCategoryTabs();
                renderItems();
                updateHeaders();
                document.querySelectorAll('details').forEach(el => el.removeAttribute('open'));
                setTimeout(() => { state.swipeTransitionActive = false; }, 300);
            }
        });
    });
}
