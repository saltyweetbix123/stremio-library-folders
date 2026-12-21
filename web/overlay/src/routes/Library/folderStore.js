// Local organization only: never dispatches changes to the Stremio library.
const empty = () => ({ version: 1, folders: [] });
const itemKey = (item) => JSON.stringify([item.type, item._id]);
const storageKey = (account, profile) => 'library-folders:v1:' + JSON.stringify([account, profile || 'default']);
const validString = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;

function validate(data) {
    if (!data || data.version !== 1 || !Array.isArray(data.folders) || data.folders.length > 500) throw new Error('Invalid folder backup.');
    const ids = new Set();
    const folders = data.folders.map((folder) => {
        if (!folder || !validString(folder.id, 100) || ids.has(folder.id) || !validString(folder.name?.trim(), 80) || !Array.isArray(folder.items) || folder.items.length > 50000) throw new Error('Invalid folder.');
        ids.add(folder.id);
        // A title can sit in several folders and always stays in the main Library too.
        const members = new Set();
        const items = folder.items.map((key) => {
            if (!validString(key, 1000) || members.has(key)) throw new Error('Invalid or duplicate folder member.');
            let pair;
            try { pair = JSON.parse(key); } catch (_) { throw new Error('Invalid title identifier.'); }
            if (!Array.isArray(pair) || pair.length !== 2 || !pair.every((s) => validString(s, 450)) || JSON.stringify(pair) !== key) throw new Error('Invalid title identifier.');
            members.add(key);
            return key;
        });
        const parent = folder.parent ?? null;
        if (parent !== null && !validString(parent, 100)) throw new Error('Invalid parent folder.');
        return { id: folder.id, name: folder.name.trim(), items, ...(parent ? { parent } : {}) };
    });
    // Folders can sit inside folders; every parent must exist and there must be no loops.
    const parents = new Map(folders.map((folder) => [folder.id, folder.parent || null]));
    for (const folder of folders) {
        const seen = new Set([folder.id]);
        for (let at = parents.get(folder.id); at !== null; at = parents.get(at)) {
            if (!parents.has(at) || seen.has(at)) throw new Error('Invalid folder nesting.');
            seen.add(at);
        }
    }
    return { version: 1, folders };
}

function findFolder(data, id) {
    if (!data.folders.some((folder) => folder.id === id)) throw new Error('Folder no longer exists.');
}

const parentOf = (data, id) => data.folders.find((folder) => folder.id === id)?.parent || null;

// The folder itself and every folder above it, nearest first.
function ancestry(data, id) {
    const chain = [];
    for (let at = id; at !== null; at = parentOf(data, at)) chain.push(at);
    return chain;
}

// The folder itself and every folder inside it, at any depth.
function descendants(data, id) {
    const found = new Set([id]);
    let grew = true;
    while (grew) {
        grew = false;
        for (const folder of data.folders) {
            if (folder.parent && found.has(folder.parent) && !found.has(folder.id)) { found.add(folder.id); grew = true; }
        }
    }
    return found;
}

// Adds titles to a folder and to every folder above it, so a parent always holds what its subfolders hold.
// The titles stay in the main Library and in any other folders.
function addItems(data, keys, folderId) {
    findFolder(data, folderId);
    const targets = new Set(ancestry(data, folderId));
    return validate({ version: 1, folders: data.folders.map((folder) => !targets.has(folder.id) ? folder : {
        ...folder,
        items: [...folder.items, ...new Set(keys.filter((key) => !folder.items.includes(key)))]
    }) });
}

// Takes titles out of a folder and its subfolders. With upTo, also out of the folders above it,
// stopping below upTo (null means all the way to the main Library). Nothing leaves the Stremio library.
function removeItems(data, keys, folderId, upTo) {
    findFolder(data, folderId);
    const removing = new Set(keys);
    const targets = descendants(data, folderId);
    if (upTo !== undefined) {
        for (const id of ancestry(data, folderId)) { if (id === upTo) break; targets.add(id); }
    }
    return validate({ version: 1, folders: data.folders.map((folder) => !targets.has(folder.id) ? folder : {
        ...folder,
        items: folder.items.filter((key) => !removing.has(key))
    }) });
}

// Moves a title to just before or after another title in a folder's own order.
function reorderItem(data, folderId, key, targetKey, place) {
    findFolder(data, folderId);
    return validate({ version: 1, folders: data.folders.map((folder) => {
        if (folder.id !== folderId || !folder.items.includes(key) || !folder.items.includes(targetKey) || key === targetKey) return folder;
        const items = folder.items.filter((entry) => entry !== key);
        const at = items.indexOf(targetKey) + (place === 'after' ? 1 : 0);
        items.splice(at, 0, key);
        return { ...folder, items };
    }) });
}

// Moves a folder to just before or after another folder; folders show in this order.
function reorderFolder(data, id, targetId, place) {
    findFolder(data, id);
    findFolder(data, targetId);
    if (id === targetId) return data;
    const moving = data.folders.find((folder) => folder.id === id);
    const target = data.folders.find((folder) => folder.id === targetId);
    const folders = data.folders.filter((folder) => folder.id !== id);
    const at = folders.indexOf(target) + (place === 'after' ? 1 : 0);
    // A folder dropped beside one in another level joins that level.
    folders.splice(at, 0, { ...moving, parent: target.parent || null });
    const next = validate({ version: 1, folders });
    return (target.parent || null) === (moving.parent || null) || !target.parent ? next : addItems(next, moving.items, target.parent);
}

function createFolder(data, id, name, keys = [], parent = null) {
    if (parent !== null) findFolder(data, parent);
    return addItems(validate({ version: 1, folders: [...data.folders, { id, name, items: [], parent }] }), keys, id);
}

// Moves a folder inside another folder (or to the top level with null). Its titles join the new parents.
function moveFolder(data, id, parent) {
    findFolder(data, id);
    if (parent !== null) {
        findFolder(data, parent);
        if (descendants(data, id).has(parent)) throw new Error('A folder cannot go inside itself.');
    }
    const moved = validate({ version: 1, folders: data.folders.map((folder) => folder.id === id ? { ...folder, parent } : folder) });
    const items = moved.folders.find((folder) => folder.id === id).items;
    return parent === null || !items.length ? moved : addItems(moved, items, parent);
}

// Removes only the folder. Its subfolders move up one level and every title stays where it was.
function removeFolder(data, id) {
    findFolder(data, id);
    const parent = parentOf(data, id);
    return validate({ version: 1, folders: data.folders.filter((folder) => folder.id !== id)
        .map((folder) => folder.parent === id ? { ...folder, parent } : folder) });
}

function read(storage, key) {
    try {
        const raw = storage.getItem(key);
        return { data: raw === null ? empty() : validate(JSON.parse(raw)), error: null };
    } catch (_) {
        return { data: empty(), error: 'Folder storage could not be read. Existing data is preserved. Import a backup to recover.' };
    }
}

function persist(storage, key, data) {
    const next = validate(data);
    storage.setItem(key, JSON.stringify(next));
    return next;
}

module.exports = { empty, itemKey, storageKey, validate, ancestry, descendants, addItems, removeItems, reorderItem, reorderFolder, createFolder, moveFolder, removeFolder, read, persist };
