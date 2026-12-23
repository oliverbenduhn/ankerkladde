import assert from 'node:assert/strict';
import test from 'node:test';

let data = new Map();
let refuseConflict = false;
globalThis.window = Object.assign(new EventTarget(), { name: '' });
globalThis.document = { querySelector: () => ({ content: 'test', getAttribute: () => 'test' }), getElementById: () => null };
function storage() {
    const entries = new Map();
    return {
        getItem: key => entries.get(key) ?? null,
        setItem: (key, value) => entries.set(key, value),
        removeItem: key => entries.delete(key),
    };
}
Object.defineProperty(globalThis, 'sessionStorage', { value: storage() });
Object.defineProperty(globalThis, 'localStorage', { value: {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => {
        if (refuseConflict && key.includes('offline-conflicts')) throw new DOMException('Full', 'QuotaExceededError');
        data.set(key, value);
    },
    removeItem: key => data.delete(key),
} });

const queue = await import('../public/js/offline-queue.js');

test('a network failure after rebase preserves the new revision and request key across reload', async () => {
    data = new Map();
    queue.enqueueAction('pin', { id: '7', is_pinned: '1', base_is_pinned: '0', expected_revision: '2' });
    const attempts = [];
    const send = async (_, options) => {
        attempts.push([options.body.get('expected_revision'), options.idempotencyKey]);
        if (attempts.length === 1) throw Object.assign(new Error('Revision'), {
            status: 409, idempotencyKey: 'key', payload: { item: { is_pinned: 0, revision: 3 } },
        });
        if (attempts.length === 2) throw Object.assign(new Error('Offline'), { isNetworkError: true });
    };
    assert.equal(await queue.flushQueue(send), false);
    const reloaded = await import('../public/js/offline-queue.js?reload=rebase');
    assert.equal(await reloaded.flushQueue(send), true);
    assert.deepEqual(attempts, [['2', undefined], ['3', 'key'], ['3', 'key']]);
    assert.equal(queue.getPendingCount(), 0);
    assert.deepEqual(queue.getConflicts(), []);
});

test('a replaced write cannot retry or publish a conflict after a late 409', async () => {
    for (const done of ['0', '1']) {
        data = new Map();
        queue.enqueueAction('toggle', { id: '1', done: '1', base_done: '0' }, 'old');
        const response = Promise.withResolvers();
        const sent = [];
        const conflicts = [];
        const flush = queue.flushQueue((_, options) => {
            sent.push(options.idempotencyKey);
            return response.promise;
        }, item => conflicts.push(item));
        queue.enqueueAction('toggle', { id: '1', done: '0' }, 'new');
        response.reject(Object.assign(new Error('Stale'), {
            status: 409, payload: { item: { id: '1', done, revision: 3 } },
        }));
        await flush;
        assert.deepEqual(sent, ['old']);
        assert.deepEqual(conflicts, []);
        assert.deepEqual(queue.getConflicts(), []);
        assert.deepEqual(queue.getQueue().map(entry => entry.requestId), ['new']);
    }
    data = new Map();
});

test('an in-progress request waits with its original key and blocks later writes', async () => {
    data = new Map();
    queue.enqueueAction('add', { name: 'Milch' }, 'first');
    queue.enqueueAction('add', { name: 'Brot' }, 'second');
    const sent = [];
    const flushed = await queue.flushQueue(async (_, options) => {
        sent.push(options.idempotencyKey);
        throw Object.assign(new Error('Busy'), { status: 409, errorKey: 'error.idempotency_in_progress' });
    });
    assert.equal(flushed, false);
    assert.deepEqual(sent, ['first']);
    assert.deepEqual(queue.getConflicts(), []);
    await queue.flushQueue(async (_, options) => sent.push(options.idempotencyKey));
    assert.deepEqual(sent, ['first', 'first', 'second']);
    data = new Map();
});

test('flush preserves new and coalesced entries across reload without sending twice', async () => {
    queue.enqueueAction('toggle', { id: '1', done: '1' }, 'old');
    const response = Promise.withResolvers();
    const first = queue.flushQueue(() => response.promise);
    queue.enqueueAction('toggle', { id: '1', done: '0' }, 'new');
    queue.enqueueAction('add', { name: 'Milch' }, 'add');
    assert.equal(await queue.flushQueue(() => assert.fail('concurrent flush')), false);
    response.resolve();
    await first;
    const reloaded = await import('../public/js/offline-queue.js?reload=1');
    const sent = [];
    await reloaded.flushQueue(async (_, options) => sent.push(options.idempotencyKey));
    assert.deepEqual(sent, ['new', 'add']);
    assert.equal(reloaded.getPendingCount(), 0);
});

test('full store and quota errors retain both existing conflicts and pending actions', async () => {
    data = new Map();
    const error = Object.assign(new Error('Conflict'), { status: 409 });
    const reject = async () => { throw error; };
    queue.enqueueAction('add', { name: 'Milch' }, 'pending');
    for (let id = 0; id < 50; id++) assert.equal(queue.addConflict('toggle', { id }, error), true);
    const saved = queue.getConflicts();
    let warnings = 0;
    const warn = () => warnings++;
    assert.equal(await queue.flushQueue(reject, undefined, warn), false);
    assert.deepEqual(queue.getConflicts(), saved);
    queue.clearConflicts();
    refuseConflict = true;
    try {
        assert.equal(await queue.flushQueue(reject, undefined, warn), false);
    } finally {
        refuseConflict = false;
    }
    const reloaded = await import('../public/js/offline-queue.js?reload=2');
    assert.equal(warnings, 2);
    assert.equal(reloaded.getPendingCount(), 1);
    assert.equal(await reloaded.flushQueue(reject), true);
    assert.equal(reloaded.getPendingCount(), 0);
    assert.equal(reloaded.getConflicts()[0].payload.name, 'Milch');
});
