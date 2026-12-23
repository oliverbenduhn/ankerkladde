import { api, normalizeItem, persistPreferences } from './api.js';
import { createSearchState, LOCAL_PREF_KEYS, state } from './state.js';
import { appEl, searchBar, searchBtn, searchInput } from './ui.js';
import { markDraftServerDeleted } from './draft-persistence.js';
import { rebaseItemDraft, resolveItemConflict } from './item-content-conflict.js';

export function createItemsController(deps) {
    /**
     * @typedef {Object} ItemsControllerDeps
     * @property {function(boolean): void} applyTabsVisibility
     * @property {function(Object): void} applyThemePreferences
     * @property {function(): Promise<void>} closeNoteEditor
     * @property {function(): void} closeScanner
     * @property {function(): void} closeSettings
     * @property {function(): Object} getUserPreferences
     * @property {Object} navigation
     * @property {function(Object): Object} normalizePreferences
     * @property {function(): void} renderCategoryTabs
     * @property {function(): void} renderItems
     * @property {Object} scannerState
     * @property {function(string, boolean=): void} setMessage
     * @property {function(Object): void} setUserPreferences
     * @property {function(): void} updateHeaders
     * @property {function(number): void} updateUploadUi
     */

    /** @type {ItemsControllerDeps} */
    const {
        applyTabsVisibility,
        applyThemePreferences,
        closeNoteEditor,
        closeJournalScreen,
        closeScanner,
        closeSettings,
        getUserPreferences,
        navigation,
        normalizePreferences,
        renderCategoryTabs,
        renderItems,
        reconcileOpenNoteItem,
        refreshOpenJournal,
        refreshOpenSketch,
        scannerState,
        setMessage,
        setUserPreferences,
        updateHeaders,
        updateUploadUi,
    } = deps;

    function getItemById(id) {
        return state.items.find(item => item.id === Number(id)) || null;
    }

    function getVisibleCategories() {
        return state.categories.filter(category => Number(category.is_hidden) === 0);
    }

    function cloneItems(items) {
        return items.map(item => ({ ...item }));
    }

    function cacheCurrentCategoryItems() {
        if (!Number.isInteger(Number(state.categoryId))) return;
        state.itemsByCategoryId.set(Number(state.categoryId), {
            items: cloneItems(state.items),
            diskFreeBytes: state.diskFreeBytes,
        });
    }

    function invalidateCategoryCache(categoryId) {
        state.itemsByCategoryId.delete(Number(categoryId));
    }

    function cacheCategoryPayload(categoryId, payload) {
        const normalizedItems = Array.isArray(payload.items) ? payload.items.map(normalizeItem) : [];
        const diskFreeBytes = typeof payload.disk_free_bytes === 'number' ? payload.disk_free_bytes : null;
        state.itemsByCategoryId.set(Number(categoryId), {
            items: cloneItems(normalizedItems),
            diskFreeBytes,
        });
        return { items: normalizedItems, diskFreeBytes };
    }

    function applyCategoryPayload(categoryId, payload) {
        const normalized = cacheCategoryPayload(categoryId, payload);
        const protectedId = state.editingId !== null
            ? Number(state.editingId)
            : (state.noteEditorId !== null ? Number(state.noteEditorId) : null);
        if (protectedId !== null && !normalized.items.some(item => Number(item.id) === protectedId)) {
            const localItem = state.items.find(item => Number(item.id) === protectedId && item.server_deleted);
            if (localItem) normalized.items.push(localItem);
        }
        state.items = normalized.items;
        state.diskFreeBytes = normalized.diskFreeBytes;
        cacheCurrentCategoryItems();
    }

    async function loadCategories() {
        const payload = await api('categories_list');
        state.categories = Array.isArray(payload.categories) ? payload.categories.map(category => ({
            ...category,
            id: Number(category.id),
            sort_order: Number(category.sort_order),
            is_hidden: Number(category.is_hidden),
        })) : [];

        if (payload.preferences) {
            // Gerätespezifische Prefs nicht vom Server überschreiben.
            const currentPrefs = getUserPreferences();
            const serverPrefs = { ...payload.preferences };
            for (const key of LOCAL_PREF_KEYS) {
                serverPrefs[key] = currentPrefs[key];
            }
            const nextPreferences = normalizePreferences(serverPrefs);
            setUserPreferences(nextPreferences);
            applyThemePreferences(nextPreferences);
        }

        const userPreferences = getUserPreferences();
        const visibleCategories = getVisibleCategories();
        const preferredCategoryId = Number(userPreferences.last_category_id);
        const preferredVisible = visibleCategories.find(category => category.id === preferredCategoryId);

        state.categoryId = preferredVisible?.id || visibleCategories[0]?.id || state.categories[0]?.id || null;
        renderCategoryTabs();
        applyTabsVisibility(userPreferences.tabs_hidden);
    }

    async function savePreferences(patch) {
        await persistPreferences(patch, setUserPreferences, applyThemePreferences, getUserPreferences);
    }

    async function setCategory(categoryId) {
        if (state.screen === 'journal') {
            await closeJournalScreen();
        }
        if (scannerState.open) {
            closeScanner();
        }
        if (state.noteEditorId !== null) {
            await closeNoteEditor();
        }
        closeSettings();

        state.categoryId = Number(categoryId);
        renderCategoryTabs();
        updateHeaders();
        const loadPromise = loadItems();
        void savePreferences({ last_category_id: state.categoryId }).catch(() => {});
        await loadPromise;
        prefetchAdjacentCategories();
    }

    async function loadItems(categoryId = state.categoryId, options = {}) {
        const resolvedCategoryId = Number(categoryId);
        const useCache = options.useCache !== false;
        const category = state.categories.find(entry => entry.id === resolvedCategoryId) || null;
        if (!category) {
            state.items = [];
            state.diskFreeBytes = null;
            renderItems();
            return;
        }

        if (useCache) {
            const cached = state.itemsByCategoryId.get(resolvedCategoryId);
            if (cached) {
                state.items = cloneItems(cached.items);
                state.diskFreeBytes = cached.diskFreeBytes ?? null;
                renderItems();
                updateUploadUi();
                return;
            }
        }

        const payload = await api(`list&category_id=${encodeURIComponent(category.id)}`);

        if (resolvedCategoryId !== Number(state.categoryId)) {
            cacheCategoryPayload(resolvedCategoryId, payload);
            return;
        }

        applyCategoryPayload(resolvedCategoryId, payload);
        renderItems();
        updateUploadUi();
    }

    let backgroundRefreshInFlight = false;

    // AC #64: sichtbare Kategorie sparsam im Hintergrund aktualisieren.
    // Schuetzt nur das gerade bearbeitete/gespeicherte Item (dessen
    // Konflikteinheit); alle anderen sichtbaren Aenderungen werden
    // uebernommen. Hoechstens ein Refresh gleichzeitig; ein fehlgeschlagener
    // Abruf laesst sichtbaren und lokalen Zustand unveraendert und startet
    // keinen eigenen Retry-Timer.
    async function refreshVisibleCategory() {
        if (document.hidden) return;
        if (backgroundRefreshInFlight) return;
        const categoryId = Number(state.categoryId);
        const category = state.categories.find(entry => entry.id === categoryId) || null;
        if (!category) return;

        backgroundRefreshInFlight = true;
        try {
            const payload = await api(`list&category_id=${encodeURIComponent(categoryId)}`);
            if (categoryId !== Number(state.categoryId)) {
                // Kategorie wurde zwischenzeitlich gewechselt - nur cachen, nicht anzeigen.
                cacheCategoryPayload(categoryId, payload);
                return;
            }

            const freshItems = Array.isArray(payload.items) ? payload.items.map(normalizeItem) : [];
            const editingId = state.editingId !== null ? Number(state.editingId) : null;
            const noteEditorId = state.noteEditorId !== null ? Number(state.noteEditorId) : null;

            freshItems.forEach(freshItem => {
                if (Number(freshItem.id) === editingId && state.editDraft) {
                    const draft = state.editDraft;
                    if (!draft.conflict) {
                        const decision = resolveItemConflict(draft, freshItem);
                        if (decision.type === 'replace') {
                            rebaseItemDraft(draft, freshItem, { replaceLocal: true });
                            draft.requestId = '';
                        } else if (decision.type === 'rebase') {
                            rebaseItemDraft(draft, freshItem);
                            draft.requestId = '';
                        } else if (decision.type === 'rebase-quiet') {
                            // Status, Reihenfolge oder Attachment änderten sich,
                            // der lokal bearbeitete Inhaltsbaustein jedoch nicht.
                            rebaseItemDraft(draft, freshItem);
                        } else {
                            draft.conflict = decision.conflict;
                        }
                    }
                }
                if (Number(freshItem.id) === noteEditorId) {
                    reconcileOpenNoteItem?.(freshItem);
                }
            });

            const protectedIds = [editingId, noteEditorId].filter(id => id !== null);
            const mergedItems = [...freshItems];
            protectedIds.forEach(protectedId => {
                if (freshItems.some(item => Number(item.id) === protectedId)) return;
                const localItem = state.items.find(entry => Number(entry.id) === protectedId);
                if (localItem) {
                    mergedItems.push({ ...localItem, server_deleted: 1 });
                    markDraftServerDeleted();
                }
            });

            state.items = mergedItems;
            state.diskFreeBytes = typeof payload.disk_free_bytes === 'number' ? payload.disk_free_bytes : null;
            cacheCurrentCategoryItems();
            renderItems();
            updateUploadUi();
            await Promise.all([
                refreshOpenJournal?.(),
                refreshOpenSketch?.(),
            ]);
        } catch {
            // Fehlgeschlagener Hintergrund-Refresh darf weder sichtbaren noch
            // lokal geaenderten Zustand veraendern; kein eigener Retry-Timer.
        } finally {
            backgroundRefreshInFlight = false;
        }
    }

    function prefetchAdjacentCategories() {
        const visibleCategories = getVisibleCategories();
        const currentIndex = visibleCategories.findIndex(category => category.id === state.categoryId);
        if (currentIndex === -1) return;

        [currentIndex - 1, currentIndex + 1]
            .map(index => visibleCategories[index]?.id ?? null)
            .filter(categoryId => categoryId !== null && !state.itemsByCategoryId.has(Number(categoryId)))
            .forEach(categoryId => {
                void loadItems(categoryId, { useCache: false }).catch(() => {});
            });
    }

    function getVisibleItems() {
        return [...state.items].sort((a, b) => {
            if (state.mode === 'view') {
                const doneDiff = a.done - b.done;
                if (doneDiff !== 0) return doneDiff;
            }
            if (b.is_pinned !== a.is_pinned) return b.is_pinned - a.is_pinned;
            if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
            return a.id - b.id;
        });
    }

    let searchTimer;

    function openSearch() {
        if (!state.search.open) state.search = createSearchState('idle');
        appEl.classList.add('is-searching');
        searchBar?.removeAttribute('hidden');
        searchBtn?.classList.add('is-active');
        if (searchInput) {
            searchInput.value = state.search.query;
            searchInput.focus();
        }
        renderItems();
    }

    function closeSearch() {
        clearTimeout(searchTimer);
        state.search = createSearchState();
        appEl.classList.remove('is-searching');
        searchBar?.setAttribute('hidden', '');
        searchBtn?.classList.remove('is-active');
        renderItems();
    }

    function doSearch(query, { debounce = false } = {}) {
        if (!state.search.open) return;
        clearTimeout(searchTimer);
        // Each input owns its timer and response, even for repeated identical queries.
        const search = createSearchState(query.trim().length < 2 ? 'idle' : 'waiting', query);
        state.search = search;
        navigation.replaceCurrentHistoryState({ screen: 'search', query });
        renderItems();
        if (search.phase === 'idle') return;
        if (debounce) searchTimer = setTimeout(() => void loadSearchResults(search), 300);
        else void loadSearchResults(search);
    }

    async function loadSearchResults(search) {
        if (state.search !== search) return;
        search.phase = 'loading';
        try {
            const payload = await api(`search&q=${encodeURIComponent(search.query.trim())}`);
            if (state.search !== search) return;
            search.results = Array.isArray(payload.items) ? payload.items.map(normalizeItem) : [];
            search.phase = 'ready';
        } catch (error) {
            if (state.search !== search) return;
            search.phase = 'failed';
            setMessage(error instanceof Error ? error.message : 'Suche fehlgeschlagen.', true);
        }

        renderItems();
    }

    return {
        cacheCurrentCategoryItems,
        doSearch,
        getItemById,
        getVisibleCategories,
        getVisibleItems,
        invalidateCategoryCache,
        loadCategories,
        loadItems,
        openSearch,
        closeSearch,
        prefetchAdjacentCategories,
        refreshVisibleCategory,
        savePreferences,
        setCategory,
    };
}
