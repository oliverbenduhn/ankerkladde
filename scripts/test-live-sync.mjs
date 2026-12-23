import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

globalThis.window = Object.assign(new EventTarget(), { location: { protocol: 'https:', host: 'example.test' } });
globalThis.document = {
    querySelector: selector => selector.includes('csrf-token') ? { content: 'test' } : null,
    querySelectorAll: () => [], getElementById: () => null, addEventListener() {},
};
const { initWebSocketServer } = await import('../public/js/app-init.js');

function setup(t, statuses) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const sockets = [];
    const updates = [];
    let attempts = 0;
    globalThis.window = Object.assign(new EventTarget(), { location: { ...window.location, reload: () => updates.push('reload') } });
    Object.defineProperty(navigator, 'onLine', { value: true, writable: true, configurable: true });
    globalThis.WebSocket = class {
        constructor(url) { this.url = url; sockets.push(this); }
        close() { this.onclose({ code: 1006 }); }
    };
    globalThis.fetch = async () => {
        const status = statuses[attempts++] ?? 200;
        if (!status) throw new TypeError('Network unavailable');
        return { status, ok: status === 200, json: async () => ({ ticket: 'ticket-' + attempts }) };
    };
    initWebSocketServer(action => updates.push(action));
    return { sockets, updates, attempts: () => attempts };
}

test('online resumes once, stale sockets cannot reconnect or deliver messages', async t => {
    const live = setup(t, [0]);
    await setImmediate();
    navigator.onLine = false;
    window.dispatchEvent(new Event('offline'));
    t.mock.timers.tick(60000);
    await setImmediate();
    assert.equal(live.attempts(), 1);
    navigator.onLine = true;
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('online'));
    await setImmediate();
    assert.equal(live.sockets.length, 1);
    const socket = live.sockets[0];
    socket.onopen();
    socket.close();
    socket.onmessage({ data: '{"action":"version_update"}' });
    socket.close();
    t.mock.timers.tick(5000);
    await setImmediate();
    assert.equal(live.sockets.length, 2);
    assert.ok(live.sockets[1].url.endsWith('ticket-3'));
    live.sockets[1].onopen();
    assert.deepEqual(live.updates, ['reconnected', 'reconnected']);
});

for (const status of [401, 403, 200]) {
    test(`authorization failure ${status === 200 ? 'WS 1008' : status} stays blocked across online events`, async t => {
        const live = setup(t, [status]);
        await setImmediate();
        if (status === 200) live.sockets[0].onclose({ code: 1008 });
        window.dispatchEvent(new Event('offline'));
        window.dispatchEvent(new Event('online'));
        t.mock.timers.tick(120000);
        await setImmediate();
        assert.equal(live.attempts(), 1);
    });
}

test('retry delays grow to one minute, then reset on a successful connection', async t => {
    const live = setup(t, [503, 503, 503, 503, 503, 503]);
    await setImmediate();
    for (const delay of [5, 10, 20, 40, 60, 60]) {
        const before = live.attempts();
        t.mock.timers.tick(delay * 1000 - 1);
        assert.equal(live.attempts(), before);
        t.mock.timers.tick(1);
        await setImmediate();
        assert.equal(live.attempts(), before + 1);
    }
    live.sockets[0].onopen();
    live.sockets[0].close();
    t.mock.timers.tick(5000);
    await setImmediate();
    assert.equal(live.sockets.length, 2);
});

test('an expired handshake cannot take over a newer connection', async t => {
    const live = setup(t, []);
    await setImmediate();
    t.mock.timers.tick(15000);
    t.mock.timers.tick(5000);
    await setImmediate();
    const [old, current] = live.sockets;
    current.onopen();
    old.onopen();
    current.onmessage({ data: '{"action":"update"}' });
    current.onmessage({ data: '{"action":"settings_update"}' });
    t.mock.timers.tick(600);
    current.onmessage({ data: '{"action":"version_update"}' });
    assert.deepEqual(live.updates, ['reconnected', 'settings_update', 'reload']);
});

test('a transient ticket failure retries with a fresh ticket', async t => {
    const live = setup(t, [503, 200]);
    await setImmediate();
    t.mock.timers.tick(5000);
    await setImmediate();
    assert.equal(live.attempts(), 2);
    assert.equal(live.sockets[0].url, 'wss://example.test/ws/?ticket=ticket-2');
});
