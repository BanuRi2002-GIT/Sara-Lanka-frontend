// This computer's copy of the customer, item and supplier lists, so the billing screen has them at
// once after a reload. They are refreshed from the server every time the screen opens.
const key = (name) => `masterList:${name}`;

export const readMasterList = (name) => {
    try {
        const list = JSON.parse(localStorage.getItem(key(name)) || '[]');
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
};

export const saveMasterList = (name, list) => {
    try {
        localStorage.setItem(key(name), JSON.stringify(list));
    } catch { /* storage full: the list is just loaded again next time */ }
};

/** On logout */
export const clearMasterLists = () => ['customers', 'items', 'suppliers'].forEach(name => localStorage.removeItem(key(name)));
