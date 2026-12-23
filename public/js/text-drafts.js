import { safeJsonParse } from './safe-json.js';

// The request belongs to one editor instance, even when the same document
// is reopened. Only content and conflicts survive a reload, never a JS request.
export function textDraftState(draft, savingDraft = null) {
    if (!draft) return 'closed';
    if (draft.conflict) return 'conflict';
    if (draft === savingDraft) return 'saving';
    return draft.dirty ? 'dirty' : 'clean';
}

export function createTextDraftStore(prefix, field) {
    const key = id => `${prefix}:${id}`;
    const matches = (draft, id) => draft && id != null && String(draft[field]) === String(id);
    const read = name => safeJsonParse(sessionStorage.getItem(name), null);

    function load(id) {
        try {
            const draft = read(key(id)) ?? read(prefix);
            if (!matches(draft, id) || textDraftState(draft) === 'clean') return null;
            return draft;
        } catch {
            return null;
        }
    }

    function clear(id) {
        try {
            if (matches(read(prefix), id)) sessionStorage.removeItem(prefix);
            sessionStorage.removeItem(key(id));
        } catch {
            // Storage may be disabled in this tab.
        }
    }

    function save(draft) {
        const id = draft[field];
        if (textDraftState(draft) === 'clean') return clear(id);
        try {
            sessionStorage.setItem(key(id), JSON.stringify(draft));
            // Retire the pre-5.4.30 single slot only after a successful write.
            if (matches(read(prefix), id)) sessionStorage.removeItem(prefix);
        } catch {
            // The editor retains the current draft in memory.
        }
    }

    return { load, save, clear };
}
