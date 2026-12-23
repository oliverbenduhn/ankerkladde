import { userId } from './state.js';
import { createTextDraftStore } from './text-drafts.js';

export const {
    load: loadJournalDraft,
    save: saveJournalDraft,
    clear: clearJournalDraft,
} = createTextDraftStore(`ankerkladde-journal-text-draft:${userId}`, 'date');
