import { basePath, createSearchState, state } from './state.js';
import { applyViewState } from './router.js';
import { appEl, updateBannerEl, updateViewportHeight } from './ui.js';
import { loadAgenda, updateAppBadge } from './today-view.js';

export async function initApp(deps) {
    const {
        applyThemePreferences,
        getUserPreferences,
        handleIncomingShare,
        loadCategories,
        loadItems,
        navigation,
        prefetchAdjacentCategories,
        renderInitialError,
        renderItems,
        reorderController,
        restorePersistedDraft,
        router,
        setNetworkStatus,
        swipeController,
    } = deps;

    try {
        const userPreferences = getUserPreferences();
        applyThemePreferences(userPreferences);
        updateViewportHeight();
        setNetworkStatus();
        state.mode = userPreferences.mode;
        state.layout = userPreferences.layout;
        if (appEl) {
            appEl.dataset.mode = state.mode;
            appEl.dataset.layout = state.layout;
        }
        deps.applyTabsVisibility(userPreferences.tabs_hidden);
        // ponytail: state.screen VOR dem ersten applyViewState setzen, sonst
        // flackert kurz die Default-Liste bevor JS den Tagesansicht-State zieht.
        const initialRoute = navigation.readInitialRouteFromUrl();
        if (initialRoute.screen === 'journal') {
            state.screen = 'journal';
            state.journalDate = initialRoute.date || state.serverToday;
        } else if (initialRoute.screen === 'settings') {
            state.screen = 'settings';
            state.settingsTab = initialRoute.tab || 'app';
        } else if (initialRoute.screen === 'search') {
            state.search = createSearchState('idle', initialRoute.query || '');
        } else if (initialRoute.screen === 'note' || initialRoute.screen === 'scanner') {
            // bleiben bis zum vollständigen applyRouteState unsichtbar
        }
        applyViewState();
        reorderController.initItemDragReorder();
        swipeController.initCategorySwipe();
        await loadCategories();
        deps.updateHeaders();
        await loadItems();
        // AC #63: einen ueber Reload/Navigation hinweg persistierten,
        // unbestaetigten Entwurf desselben Tabs wieder aufnehmen.
        if (restorePersistedDraft()) {
            renderItems();
        }
        // Pre-load today agenda so the app-badge stays current and the
        // journal view never blocks on its first request after navigation.
        try {
            const agenda = await loadAgenda();
            await updateAppBadge(agenda.items.length);
        } catch {
            // Badging is optional; failing silently here matches the journal
            // agenda fetch behaviour (which also swallows network errors).
        }
        const initialRouteForRouting = navigation.readInitialRouteFromUrl();
        if (initialRouteForRouting.screen !== 'list') {
            await router.applyRouteState(initialRouteForRouting, route => route);
        }
        navigation.replaceCurrentHistoryState();
        prefetchAdjacentCategories();
        await handleIncomingShare();
        navigation.replaceCurrentHistoryState();
    } catch (error) {
        renderInitialError(error);
    }
}

export async function registerServiceWorker(version) {
    if (!('serviceWorker' in navigator)) {
        return;
    }

    try {
        await navigator.serviceWorker.register(`${basePath}sw.js?v=${encodeURIComponent(version)}`);

        // Wenn ein neuer SW die Kontrolle übernimmt (skipWaiting läuft automatisch
        // beim Install), die Seite sofort neu laden — kein manueller Banner nötig.
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            window.location.reload();
        });
    } catch {
        // SW registration failure is non-fatal
    }
}

export function initWebSocketServer(onUpdate) {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const configuredWsUrl = document.querySelector('meta[name="websocket-url"]')?.content?.replace(/\/+$/, '');
    const wsBaseUrl = configuredWsUrl || `${protocol}//${window.location.host}/ws`;
    let connection = { phase: 'idle' };
    let retryDelay = 5000;
    let debounceTimer;
    let needsRefresh = false;

    // Change ownership before aborting: even a synchronous close belongs to
    // the old attempt and must not schedule another retry.
    function transition(next) {
        const previous = connection;
        connection = next;
        clearTimeout(previous.timer);
        if (previous.phase === 'ticket') previous.controller.abort();
        if (previous.socket && previous.socket !== next.socket) previous.socket.close();
    }

    function retry() {
        needsRefresh = true;
        if (!navigator.onLine) {
            transition({ phase: 'offline' });
            return;
        }
        transition({ phase: 'waiting', timer: setTimeout(connect, retryDelay) });
        retryDelay = Math.min(60000, retryDelay * 2);
    }

    async function connect() {
        if (!['idle', 'offline', 'waiting'].includes(connection.phase)) return;
        if (!navigator.onLine) return retry();

        const attempt = { phase: 'ticket', controller: new AbortController() };
        transition(attempt);
        attempt.timer = setTimeout(retry, 15000);
        let socket;
        try {
            const response = await fetch(`${basePath}ws-ticket.php`, {
                credentials: 'same-origin',
                headers: { Accept: 'application/json' },
                signal: attempt.controller.signal,
            });
            if (connection !== attempt) return;
            if (response.status === 401 || response.status === 403) {
                transition({ phase: 'blocked' });
                return;
            }
            if (!response.ok) return retry();
            const payload = await response.json();
            if (connection !== attempt) return;
            if (!payload?.ticket) return retry();
            socket = new WebSocket(`${wsBaseUrl}/?ticket=${encodeURIComponent(payload.ticket)}`);
        } catch {
            if (connection === attempt) retry();
            return;
        }

        transition({ phase: 'connecting', socket, timer: setTimeout(retry, 15000) });
        socket.onopen = () => {
            if (connection.socket !== socket) return;
            transition({ phase: 'connected', socket });
            retryDelay = 5000;
            if (needsRefresh) {
                needsRefresh = false;
                onUpdate('reconnected');
            }
        };
        socket.onmessage = event => {
            if (connection.socket !== socket || connection.phase !== 'connected') return;
            let data;
            try {
                data = JSON.parse(event.data);
            } catch {
                return;
            }
            if (data?.action === 'version_update') {
                window.location.reload();
            } else if (data?.action === 'update' || data?.action === 'settings_update') {
                clearTimeout(debounceTimer);
                debounceTimer = setTimeout(() => onUpdate(data.action), 600);
            }
        };
        socket.onerror = () => {
            if (connection.socket === socket) socket.close();
        };
        socket.onclose = event => {
            if (connection.socket !== socket) return;
            if (event.code === 1008) transition({ phase: 'blocked' });
            else retry();
        };
    }

    window.addEventListener('offline', () => {
        if (connection.phase === 'blocked') return;
        clearTimeout(debounceTimer);
        needsRefresh = true;
        transition({ phase: 'offline' });
    });
    window.addEventListener('online', connect);
    void connect();
}
