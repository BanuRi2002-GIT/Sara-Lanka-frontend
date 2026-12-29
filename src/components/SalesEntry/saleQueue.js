// Local save queue for new bill lines.
//
// A line entered on the billing screen is shown at once and put in this queue. The queue sends
// many lines in one request (1 s after the last line, as soon as 10 are waiting, or when a
// screen needs them saved) instead of one request per line.
//
// Every waiting line is also kept in localStorage, under its own key, so a reload or a crash
// never loses it. Each line has a client_key the server remembers, so sending a line again
// (lost answer, page closed while sending) never saves it twice.
//
// The queue belongs to the logged-in user and lives outside React: it keeps sending when the
// cashier moves to another page of the app.
import api from '../../api';
import { API_BASE_URL } from '../../config/paths';

const SEND_DELAY_MS = 1000;      // after the last line entered
const SEND_AT_LINES = 10;        // don't wait any longer with this many lines
const MAX_LINES_PER_REQUEST = 50;
const RETRY_DELAY_MS = 4000;
const REQUEST_TIMEOUT_MS = 20000;
const STORAGE_PREFIX = 'saleLine:';

let keyCounter = 0;
/** Unique per line; sorts in the order the lines were entered. */
export const newClientKey = () => {
    keyCounter += 1;
    const random = Math.random().toString(36).slice(2, 10);
    return `${Date.now()}-${String(keyCounter).padStart(6, '0')}-${random}`;
};

const toRequestLine = (line) => ({ ...line.payload, client_key: line.client_key });

const sendWithApi = async (lines) => {
    const response = await api.post('/sales/bulk-store', { lines }, { timeout: REQUEST_TIMEOUT_MS });
    if (!Array.isArray(response.data?.results)) throw new Error('Unexpected answer from the server');
    return response.data.results;
};

/** Send while the page is closing: the browser finishes this request after the page is gone. */
const sendKeepalive = (lines) => {
    const token = localStorage.getItem('token');
    if (!token) return;
    fetch(`${API_BASE_URL}/sales/bulk-store`, {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ lines }),
    }).catch(() => { /* the lines are still in localStorage and are sent on the next load */ });
};

export class SaleQueue {
    constructor(userId, { storage = localStorage, send = sendWithApi } = {}) {
        this.prefix = `${STORAGE_PREFIX}${userId}:`;
        this.storage = storage;
        this.send = send;
        this.timer = null;
        this.sending = null;   // promise of the batch on its way; only one at a time
        this.delayed = false;  // the last attempt failed and is being retried
        this.listener = null;
        this.lines = this.readStored();
    }

    /** {onResults({saved, rejected}), onDelayed(bool)} of the screen that is open. */
    setListener(listener) { this.listener = listener; }

    get size() { return this.lines.length; }
    get isBusy() { return this.lines.length > 0 || this.sending !== null; }

    /** line = {client_key, tempId, payload, row} */
    add(line) {
        this.lines.push(line);
        try {
            this.storage.setItem(this.prefix + line.client_key, JSON.stringify(line));
        } catch (e) {
            console.warn('Could not keep the bill line in localStorage:', e);
        }
        // While the server is not answering, the retry timer decides when to try again
        if (!this.delayed) this.schedule(this.lines.length >= SEND_AT_LINES ? 0 : SEND_DELAY_MS);
    }

    schedule(delay) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.sendBatch(), delay);
    }

    /** Send every waiting line now. True when all are saved, false when the server didn't take them. */
    async flush() {
        while (this.isBusy) {
            if (!(await this.sendBatch())) return false;
        }
        return true;
    }

    /** Change lines that are still waiting, e.g. {bill_printed: 'N'} when their bill is put on hold. */
    patchWaiting(tempIds, patch) {
        this.lines = this.lines.map(line => {
            if (!tempIds.has(line.tempId)) return line;
            const patched = { ...line, payload: { ...line.payload, ...patch }, row: { ...line.row, ...patch } };
            try {
                this.storage.setItem(this.prefix + line.client_key, JSON.stringify(patched));
            } catch (e) {
                console.warn('Could not keep the bill line in localStorage:', e);
            }
            return patched;
        });
    }

    /**
     * Send the waiting lines now. Printing passes its own `send` (the lines go along with the print
     * request) and `only`, the temporary ids of the bill's lines.
     */
    sendBatch({ send = this.send, only = null } = {}) {
        if (this.sending) return this.sending;
        clearTimeout(this.timer);
        if (this.lines.length === 0) return Promise.resolve(true);
        this.sending = this.runBatch(send, only).finally(() => {
            this.sending = null;
            if (this.lines.length === 0) return;
            if (this.delayed) this.schedule(RETRY_DELAY_MS);
            else this.schedule(this.lines.length >= SEND_AT_LINES ? 0 : SEND_DELAY_MS);
        });
        return this.sending;
    }

    async runBatch(send, only) {
        const batch = this.lines.filter(line => !only || only.has(line.tempId)).slice(0, only ? undefined : MAX_LINES_PER_REQUEST);
        let results;
        try {
            results = await send(batch.map(toRequestLine));
        } catch (error) {
            console.warn('Bill lines not saved yet, will retry:', error);
            this.setDelayed(true);
            return false;
        }

        const byKey = new Map(results.map(r => [r.client_key, r]));
        const answered = batch.filter(line => byKey.has(line.client_key));
        const saved = [];
        const rejected = [];
        answered.forEach(line => {
            const result = byKey.get(line.client_key);
            if (result.ok) saved.push({ line, sale: result.sale });
            else rejected.push({ line, error: result.error });
        });

        const done = new Set(answered.map(line => line.client_key));
        this.lines = this.lines.filter(line => !done.has(line.client_key));
        done.forEach(key => this.storage.removeItem(this.prefix + key));

        // An answer that leaves lines out counts as a failure, so they are retried
        const complete = answered.length === batch.length;
        this.setDelayed(!complete);
        if (answered.length > 0) this.listener?.onResults?.({ saved, rejected });
        return complete;
    }

    setDelayed(delayed) {
        if (this.delayed === delayed) return;
        this.delayed = delayed;
        this.listener?.onDelayed?.(delayed);
    }

    sendOnPageClose() {
        if (this.lines.length > 0) sendKeepalive(this.lines.map(toRequestLine));
    }

    readStored() {
        const lines = [];
        for (let i = 0; i < this.storage.length; i++) {
            const key = this.storage.key(i);
            if (!key?.startsWith(this.prefix)) continue;
            try {
                const line = JSON.parse(this.storage.getItem(key));
                if (line?.client_key && line.payload && line.row) lines.push(line);
            } catch {
                console.warn('Ignored an unreadable saved bill line:', key);
            }
        }
        return lines.sort((a, b) => (a.client_key < b.client_key ? -1 : 1));
    }
}

let current = null;
let currentUserId = null;

const readUserId = () => {
    try {
        const user = JSON.parse(localStorage.getItem('user'));
        return user?.id ?? user?.user_id ?? null;
    } catch {
        return null;
    }
};

/** The queue of the logged-in user. */
export const getSaleQueue = () => {
    const userId = readUserId();
    if (!current || currentUserId !== userId) {
        current = new SaleQueue(userId ?? 'unknown');
        currentUserId = userId;
    }
    return current;
};

/**
 * Save waiting lines before something that needs them outside the billing screen (day process,
 * logout). Resolves to false when they could not be saved within `maxWaitMs`.
 */
export const flushSaleQueue = (maxWaitMs = REQUEST_TIMEOUT_MS) => {
    if (!current || !current.isBusy) return Promise.resolve(true);
    return Promise.race([
        current.flush(),
        new Promise(resolve => setTimeout(() => resolve(false), maxWaitMs)),
    ]);
};

if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => current?.sendOnPageClose());
}
