import api from '../api';

/**
 * Helpers that keep the shop's connection free for what the cashier is waiting for.
 *
 * Requests marked `background: true` (bill email, SMS confirmation, spoken total...) are not counted
 * as "being waited for"; runInBackground() holds its jobs back while other requests are running and
 * then sends them one at a time.
 */
export const SAVE_TIMEOUT_MS = 20000;   // saving lines / marking a bill printed
export const REFRESH_TIMEOUT_MS = 15000; // live refresh

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

let waitedFor = 0;
api.interceptors.request.use((config) => {
    if (!config.background) { config.counted = true; waitedFor += 1; }
    return config;
});
const done = (config) => { if (config?.counted) { config.counted = false; waitedFor = Math.max(0, waitedFor - 1); } };
api.interceptors.response.use(
    (response) => { done(response.config); return response; },
    (error) => { done(error.config); return Promise.reject(error); }
);

/** No answer from the server (bad connection, timeout), or the server was too busy */
const isConnectionProblem = (error) => !error.response || [502, 503, 504].includes(error.response.status);

/** Runs `send` again when the connection failed. Only for requests that are safe to send twice. */
export const withRetry = async (send, { tries = 2, delayMs = 500 } = {}) => {
    for (let attempt = 1; ; attempt++) {
        try {
            return await send();
        } catch (error) {
            if (attempt >= tries || !isConnectionProblem(error)) throw error;
            await wait(delayMs * attempt);
        }
    }
};

let chain = Promise.resolve();
/** Sends something nobody waits for: after a short pause, when nothing else is loading, one at a time. */
export const runInBackground = (job, label = 'Background request') => {
    chain = chain.then(async () => {
        await wait(1500);
        for (let i = 0; i < 40 && waitedFor > 0; i++) await wait(250); // at most 10 s
        await job();
    }).catch(err => console.warn(`${label} failed:`, err?.message || err));
    return chain;
};
