import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.document = { querySelector: () => ({ content: 'test' }), getElementById: () => null };
globalThis.window = {};
const entries = new Map();
Object.defineProperty(globalThis, 'sessionStorage', { value: {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
} });

const notes = await import('../public/js/note-draft-persistence.js');
const journal = await import('../public/js/journal-draft-persistence.js');

test('a legacy draft survives unrelated edits and cannot reappear after saving', () => {
    entries.clear();
    const draft = { itemId: 7, content: 'Vor dem Update', dirty: true };
    entries.set('ankerkladde-note-draft:test', JSON.stringify(draft));
    notes.saveNoteDraft({ itemId: 8, content: 'Andere Notiz', dirty: true });
    assert.deepEqual(notes.loadNoteDraft(7), draft);
    notes.saveNoteDraft({ ...draft, content: 'Danach' });
    assert.equal(notes.loadNoteDraft(7).content, 'Danach');
    notes.clearNoteDraft(7);
    assert.equal(notes.loadNoteDraft(7), null);
    assert.equal(notes.loadNoteDraft(8).content, 'Andere Notiz');
});

test('a clean snapshot from an older tab session cannot mask the server version', () => {
    entries.clear();
    entries.set('ankerkladde-journal-text-draft:test', JSON.stringify({
        date: '2030-01-02', content: 'Veraltet', dirty: false,
    }));
    assert.equal(journal.loadJournalDraft('2030-01-02'), null);
});

for (const [kind, field, first, second, save, load, clear] of [
    ['note', 'itemId', 11, 12, notes.saveNoteDraft, notes.loadNoteDraft, notes.clearNoteDraft],
    ['journal', 'date', '2030-01-01', '2030-01-02', journal.saveJournalDraft, journal.loadJournalDraft, journal.clearJournalDraft],
]) {
    test(kind + ' preserves a conflict when another document is edited and saved', () => {
        entries.clear();
        const draft = { [field]: first, content: 'A', dirty: true, conflict: { local: { content: 'A' } } };
        save(draft);
        save({ [field]: second, content: 'B', dirty: true });
        assert.equal(load(second).content, 'B');
        clear(second);
        assert.equal(load(second), null);
        assert.deepEqual(load(first), draft);
    });
}
