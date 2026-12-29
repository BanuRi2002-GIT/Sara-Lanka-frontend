const sameRecord = (mine, server) => Object.keys(server).every(key => (
    mine[key] === server[key] || JSON.stringify(mine[key]) === JSON.stringify(server[key])
));

/**
 * Applies an answer of GET /sales/changes ({ ids, changed }) to the list on the screen.
 * Rows still being saved (_pending) stay as they are. Order: saved records by id (as the server lists
 * them), then the new pending rows.
 *
 * Returns the same array when nothing changed (so the screen is not redrawn), or null when the server
 * has a record that is neither on the screen nor in `changed` (then the complete list must be read).
 */
export const mergeSalesChanges = (current, { ids, changed }) => {
    if (!Array.isArray(ids) || !Array.isArray(changed)) return null;

    const changedById = new Map(changed.map(s => [s.id, s]));
    const mine = new Map(current.filter(s => !(s._pending && s.id < 0)).map(s => [s.id, s]));
    const open = new Set([...ids, ...changedById.keys()]);
    for (const id of open) {
        if (!mine.has(id) && !changedById.has(id)) return null;
    }

    const saved = [...open].sort((a, b) => a - b).map(id => {
        const row = mine.get(id);
        const server = changedById.get(id);
        if (!server || row?._pending) return row;
        return row && sameRecord(row, server) ? row : server;
    });
    // An edit still on its way to the server stays on screen even if the record is not listed any more
    const lostEdits = current.filter(s => s._pending && s.id > 0 && !open.has(s.id));
    const next = [...saved, ...lostEdits, ...current.filter(s => s._pending && s.id < 0)];

    return next.length === current.length && next.every((s, i) => s === current[i]) ? current : next;
};
