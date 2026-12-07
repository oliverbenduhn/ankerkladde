import { t } from './i18n.js';
import { getAvailableLayouts, getCurrentCategory, getTypeConfig, isAttachmentCategory, state } from './state.js';
import {
    cameraBtn,
    categoryTitleEl,
    diskFreeEl,
    dropZoneEl,
    fileInput,
    fileInputGroup,
    filePickerArea,
    filePickerButton,
    filePickerName,
    inputHintEl,
    itemForm,
    itemInput,
    itemSubmitBtn,
    layoutToggleBtn,
    LAYOUT_ICONS,
    linkDescriptionInput,
    manualAddBtn,
    messageEl,
    modeChip,
    modeChipLabel,
    networkStatusEl,
    quantityInput,
    scanAddBtn,
    scanShoppingBtn,
    scannerStatus,
    searchInput,
    productScannerLinks,
    sectionTabsEl,
    tabsToggleBtns,
    uploadProgressBarEl,
    uploadProgressEl,
    uploadModeFileBtn,
    uploadModeToggle,
    uploadModeUrlBtn,
    urlImportArea,
    urlImportInput,
    magicBar,
    magicBtns,
    quickAddFeedback,
} from './ui.js';
import { syncAutoHeight } from './utils.js';

export function createAppUiController(deps = {}) {
    const {
        getUserPreferences = () => ({}),
        getConflictCount = () => 0,
        getPendingCount = () => 0,
        onSyncClick = () => {},
    } = deps;
    let messageTimer = null;
    let pendingUndo = null;
    let uploadMode = 'file';
    let lastUploadCategoryId = null;
    let remoteImportLoading = false;

    function settleUndo(undone) {
        if (!pendingUndo) return;
        const current = pendingUndo;
        pendingUndo = null;
        window.clearTimeout(current.timer);
        if (document.activeElement === current.button) current.button.blur();
        messageEl.classList.remove('has-action');
        current.resolve(Boolean(undone));
    }

    function setMessage(text, isError = false) {
        // Eine neue Statusmeldung beendet das vorherige Undo-Fenster. Die
        // zugehörige Mutation darf dann committen, statt unsichtbar hängen zu
        // bleiben.
        settleUndo(false);
        clearTimeout(messageTimer);
        messageEl.textContent = text;
        messageEl.classList.toggle('is-error', isError);
        messageEl.classList.add('is-visible');
        messageTimer = setTimeout(() => messageEl.classList.remove('is-visible'), 2500);
    }

    function offerUndo(text, { duration = 6000 } = {}) {
        settleUndo(false);
        clearTimeout(messageTimer);

        const label = document.createElement('span');
        label.className = 'message-content';
        label.textContent = text;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'message-action';
        button.textContent = t('ui.undo');

        messageEl.replaceChildren(label, button);
        messageEl.classList.remove('is-error');
        messageEl.classList.add('is-visible', 'has-action');

        const decision = new Promise(resolve => {
            const timer = window.setTimeout(() => {
                if (pendingUndo?.timer === timer) {
                    settleUndo(false);
                    messageEl.classList.remove('is-visible');
                }
            }, duration);
            pendingUndo = { button, resolve, timer };
        });

        button.addEventListener('click', () => {
            settleUndo(true);
            messageEl.classList.remove('is-visible');
        }, { once: true });
        button.focus({ preventScroll: true });
        return decision;
    }

    function setUploadProgress(fraction) {
        if (!uploadProgressEl || !uploadProgressBarEl) return;
        uploadProgressEl.classList.remove('is-indeterminate');

        if (fraction <= 0) {
            uploadProgressEl.hidden = true;
            uploadProgressBarEl.style.width = '0%';
            return;
        }

        uploadProgressEl.hidden = false;
        uploadProgressBarEl.style.width = `${Math.round(fraction * 100)}%`;

        if (fraction >= 1) {
            window.setTimeout(() => {
                uploadProgressEl.hidden = true;
                uploadProgressBarEl.style.width = '0%';
            }, 600);
        }
    }

    function makeUploadProgressCallback() {
        return fraction => {
            settleUndo(false);
            setUploadProgress(fraction);
            messageEl.classList.remove('is-error');
            messageEl.classList.add('is-visible');
            messageEl.textContent = fraction < 1 ? `Hochladen ${Math.round(fraction * 100)} %` : 'Wird gespeichert...';
        };
    }

    function setRemoteImportLoading(active, text = 'Datei wird von URL geladen...') {
        remoteImportLoading = Boolean(active);
        if (uploadProgressEl && uploadProgressBarEl) {
            uploadProgressEl.hidden = !remoteImportLoading;
            uploadProgressEl.classList.toggle('is-indeterminate', remoteImportLoading);
            uploadProgressBarEl.style.width = remoteImportLoading ? '35%' : '0%';
        }

        const submitBtn = itemForm?.querySelector('[type="submit"]');
        if (submitBtn) submitBtn.disabled = remoteImportLoading;
        if (urlImportInput) urlImportInput.disabled = remoteImportLoading;
        if (uploadModeFileBtn) uploadModeFileBtn.disabled = remoteImportLoading;
        if (uploadModeUrlBtn) uploadModeUrlBtn.disabled = remoteImportLoading;

        if (remoteImportLoading) {
            settleUndo(false);
            clearTimeout(messageTimer);
            messageEl.textContent = text;
            messageEl.classList.remove('is-error');
            messageEl.classList.add('is-visible');
        }
    }

    function updateFilePickerLabel() {
        if (!filePickerName) return;
        const attachment = fileInput?.files?.[0] || null;
        filePickerName.textContent = attachment ? attachment.name : t('item.no_file_selected');
    }

    function setUploadMode(mode) {
        uploadMode = mode === 'url' ? 'url' : 'file';
        const isUrlMode = uploadMode === 'url';

        uploadModeFileBtn?.classList.toggle('is-active', !isUrlMode);
        uploadModeUrlBtn?.classList.toggle('is-active', isUrlMode);
        uploadModeFileBtn?.setAttribute('aria-pressed', String(!isUrlMode));
        uploadModeUrlBtn?.setAttribute('aria-pressed', String(isUrlMode));

        if (filePickerArea) filePickerArea.hidden = isUrlMode;
        if (urlImportArea) urlImportArea.hidden = !isUrlMode;
    }

    function getUploadMode() {
        return uploadMode;
    }

    function formatBytes(sizeBytes) {
        const size = Number(sizeBytes);
        if (!Number.isFinite(size) || size < 0) return 'Unbekannt';
        if (size < 1024) return `${size} B`;
        const units = ['KB', 'MB', 'GB', 'TB'];
        let value = size / 1024;
        let unitIndex = 0;

        while (value >= 1024 && unitIndex < units.length - 1) {
            value /= 1024;
            unitIndex += 1;
        }

        return `${value.toLocaleString('de-DE', {
            minimumFractionDigits: value < 10 ? 1 : 0,
            maximumFractionDigits: 1,
        })} ${units[unitIndex]}`;
    }

    function updateUploadUi() {
        const category = getCurrentCategory();
        // The first-paint form already reflects the saved category during boot.
        if (!category) return;
        const { type } = category;
        const uploadCategory = isAttachmentCategory(type);
        const imageCategory = type === 'images';
        const barcodeCategory = type === 'list_quantity';
        const linkCategory = type === 'links';
        const userPreferences = getUserPreferences();
        const shoppingListScannerEnabled = userPreferences.shopping_list_scanner_enabled !== false;

        if (category?.id !== lastUploadCategoryId) {
            lastUploadCategoryId = category?.id ?? null;
            setUploadMode('file');
        }

        if (type !== 'files' && uploadMode !== 'file') {
            setUploadMode('file');
        } else {
            setUploadMode(uploadMode);
        }

        if (fileInputGroup) fileInputGroup.hidden = !uploadCategory;
        if (uploadModeToggle) uploadModeToggle.hidden = type !== 'files';
        if (linkDescriptionInput) {
            linkDescriptionInput.hidden = !linkCategory;
            if (!linkCategory && linkDescriptionInput.value !== '') {
                linkDescriptionInput.value = '';
            }
            syncAutoHeight(linkDescriptionInput);
        }
        if (inputHintEl) {
            inputHintEl.hidden = true;
            inputHintEl.textContent = '';
        }

        const submitBtn = itemForm?.querySelector('[type="submit"]');
        const quickAddCategory = category?.type === 'list_quantity' || category?.type === 'list_due_date';
        if (submitBtn) submitBtn.hidden = quickAddCategory || (uploadCategory && uploadMode === 'file');
        if (manualAddBtn) manualAddBtn.hidden = !quickAddCategory;
        if (scanAddBtn) scanAddBtn.hidden = !shoppingListScannerEnabled || !barcodeCategory || uploadCategory;
        if (scanShoppingBtn) scanShoppingBtn.hidden = !shoppingListScannerEnabled || !barcodeCategory;

        if (filePickerButton) filePickerButton.textContent = imageCategory ? t('item.choose_image') : t('item.choose_file');
        if (remoteImportLoading) {
            setRemoteImportLoading(true);
        }
        if (fileInput) {
            fileInput.accept = imageCategory ? 'image/*' : '';
        }
        if (cameraBtn) cameraBtn.hidden = !imageCategory;
        if (dropZoneEl) {
            dropZoneEl.hidden = !uploadCategory;
            const label = dropZoneEl.querySelector('.drop-zone-label');
            if (label) {
                label.textContent = imageCategory
                    ? t('item.drop_image')
                    : t('item.drop_file');
            }
        }
        if (diskFreeEl) {
            diskFreeEl.textContent = uploadCategory && state.diskFreeBytes !== null
                ? formatBytes(state.diskFreeBytes) + ' frei'
                : '';
        }

        updateFilePickerLabel();
    }

    function updateFeatureVisibility(preferences = getUserPreferences(), actions = {}) {
        const productScannerEnabled = preferences.product_scanner_enabled !== false;
        const shoppingListScannerEnabled = preferences.shopping_list_scanner_enabled !== false;
        const magicButtonEnabled = preferences.magic_button_enabled !== false;

        productScannerLinks.forEach(link => {
            link.hidden = !productScannerEnabled;
        });

        magicBtns.forEach(button => {
            button.hidden = !magicButtonEnabled;
        });

        if (magicBar) {
            magicBar.hidden = !magicButtonEnabled || magicBar.hidden;
        }

        if (!magicButtonEnabled && typeof actions.closeMagic === 'function') {
            actions.closeMagic();
        }

        if (!shoppingListScannerEnabled && typeof actions.closeScanner === 'function') {
            actions.closeScanner();
        }

        updateUploadUi();
    }

    function updateModeChip() {
        if (!modeChip || !modeChipLabel) return;
        const isEdit = state.mode === 'edit';
        modeChipLabel.textContent = isEdit ? t('ui.mode_edit') : t('ui.mode_view');
        modeChip.classList.toggle('mode-chip--view', !isEdit);
    }

    function updateLayoutSwitcher() {
        if (!layoutToggleBtn) return;
        const available = getAvailableLayouts();
        const singleLayout = available.length <= 1;
        layoutToggleBtn.hidden = singleLayout;

        const iconName = LAYOUT_ICONS[state.layout] || 'menu';
        const useEl = layoutToggleBtn.querySelector('use');
        if (useEl) {
            const currentHref = useEl.getAttribute('href') || '';
            const base = currentHref.split('#')[0];
            useEl.setAttribute('href', base + '#icon-' + iconName);
            useEl.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', base + '#icon-' + iconName);
        }

        const currentIndex = available.indexOf(state.layout);
        const nextIndex = (currentIndex + 1) % available.length;
        const nextLayout = available[nextIndex];
        layoutToggleBtn.setAttribute('aria-label', t('ui.view_' + nextLayout));
    }

    function updateHeaders() {
        if (state.screen === 'settings') {
            const titleListe = document.getElementById('titleListe');
            const titleShopping = document.getElementById('titleShopping');
            if (titleListe) titleListe.textContent = 'Einstellungen';
            if (titleShopping) titleShopping.textContent = 'Einstellungen';
            if (categoryTitleEl) categoryTitleEl.textContent = 'Einstellungen';
            document.title = 'Ankerkladde - Einstellungen';
            return;
        }
        if (state.screen === 'journal') {
            if (categoryTitleEl) categoryTitleEl.textContent = t('journal.title');
            document.title = t('app.title', { section: t('journal.title') });
            if (itemInput) {
                itemInput.placeholder = t('quick_add.placeholder');
                itemInput.setAttribute('aria-label', t('quick_add.aria_label'));
            }
            updateModeChip();
            updateLayoutSwitcher();
            return;
        }

        const category = getCurrentCategory();
        if (!category) return;

        const config = getTypeConfig(category.type);
        const isQuickAddCategory = category.type === 'list_quantity' || category.type === 'list_due_date';
        const titleListe = document.getElementById('titleListe');
        const titleShopping = document.getElementById('titleShopping');
        if (titleListe) titleListe.textContent = config.title(category.name);
        if (titleShopping) titleShopping.textContent = config.shoppingTitle(category.name);
        if (categoryTitleEl) categoryTitleEl.textContent = category.name;
        document.title = `Ankerkladde - ${category.name}`;

        if (itemInput) {
            const placeholder = category.type === 'list_quantity'
                ? t('quick_add.shopping_placeholder')
                : (category.type === 'list_due_date' ? t('quick_add.placeholder') : config.placeholder);
            itemInput.placeholder = placeholder;
            itemInput.setAttribute('aria-label', isQuickAddCategory
                ? t('quick_add.aria_label')
                : placeholder.replace(/\.{3}$/, ''));
            itemInput.required = !isAttachmentCategory(category.type);
        }

        itemForm?.classList.toggle('is-quick-add', isQuickAddCategory);
        if (itemSubmitBtn) itemSubmitBtn.hidden = isQuickAddCategory;
        if (manualAddBtn) manualAddBtn.hidden = !isQuickAddCategory;
        if (quickAddFeedback) quickAddFeedback.hidden = true;

        if (quantityInput) {
            if (isQuickAddCategory) {
                quantityInput.style.display = 'none';
                quantityInput.value = '';
            } else if (config.quantityMode === 'text') {
                quantityInput.type = 'text';
                quantityInput.placeholder = 'Menge';
                quantityInput.style.display = '';
                if (quantityInput.value && /^\d{4}-\d{2}-\d{2}$/.test(quantityInput.value)) {
                    quantityInput.value = '';
                }
            } else if (config.quantityMode === 'date') {
                quantityInput.type = 'date';
                quantityInput.placeholder = '';
                quantityInput.style.display = '';
                if (!quantityInput.value) {
                    quantityInput.value = new Date().toISOString().slice(0, 10);
                }
            } else {
                quantityInput.style.display = 'none';
                quantityInput.value = '';
            }
        }

        if (searchInput) {
            searchInput.placeholder = 'In allen Kategorien suchen...';
        }

        updateModeChip();
        updateLayoutSwitcher();
        updateUploadUi();
    }

    function setScannerStatus(text, isError = false) {
        if (!scannerStatus) return;
        scannerStatus.textContent = text;
        scannerStatus.classList.toggle('is-error', Boolean(isError));
    }

    function setNetworkStatus() {
        if (!networkStatusEl) return;
        const count = getPendingCount();
        const conflictCount = getConflictCount();
        if (navigator.onLine && count === 0 && conflictCount === 0) {
            networkStatusEl.hidden = true;
            networkStatusEl.textContent = '';
            networkStatusEl.innerHTML = '';
        } else {
            networkStatusEl.hidden = false;
            if (count > 0) {
                const prefix = navigator.onLine ? 'Synchronisierung' : 'Offline';
                const msg = `${prefix} — ${count} Änderung${count === 1 ? '' : 'en'} ausstehend.`;
                networkStatusEl.innerHTML = `<span>${msg}</span> <button type="button" class="btn-network-sync" aria-label="Jetzt synchronisieren">Sync</button>`;
                const syncBtn = networkStatusEl.querySelector('.btn-network-sync');
                if (syncBtn) {
                    syncBtn.addEventListener('click', e => {
                        e.preventDefault();
                        onSyncClick();
                    });
                }
            } else if (conflictCount > 0) {
                networkStatusEl.textContent = `${conflictCount} Offline-Änderung${conflictCount === 1 ? '' : 'en'} konnte${conflictCount === 1 ? '' : 'n'} nicht automatisch synchronisiert werden und wurde${conflictCount === 1 ? '' : 'n'} lokal gesichert.`;
            } else {
                networkStatusEl.textContent = 'Offline: Die zuletzt geladene Liste bleibt sichtbar.';
            }
        }
    }

    function applyTabsVisibility(hidden) {
        if (!sectionTabsEl) return;
        sectionTabsEl.classList.toggle('tabs-hidden', Boolean(hidden));
        tabsToggleBtns.forEach(btn => btn.classList.toggle('is-active', !hidden));
    }

    return {
        applyTabsVisibility,
        formatBytes,
        makeUploadProgressCallback,
        offerUndo,
        setMessage,
        setNetworkStatus,
        setRemoteImportLoading,
        setScannerStatus,
        setUploadProgress,
        updateFeatureVisibility,
        updateFilePickerLabel,
        updateHeaders,
        updateLayoutSwitcher,
        updateModeChip,
        updateUploadUi,
        getUploadMode,
        setUploadMode,
    };
}
