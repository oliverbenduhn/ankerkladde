import { userId } from './state.js';
import { createTextDraftStore } from './text-drafts.js';

export const {
    load: loadNoteDraft,
    save: saveNoteDraft,
    clear: clearNoteDraft,
} = createTextDraftStore(`ankerkladde-note-draft:${userId}`, 'itemId');
