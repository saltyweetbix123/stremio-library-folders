const React = require('react');
const { createPortal } = require('react-dom');
const PropTypes = require('prop-types');
const { LibItem } = require('stremio/components');
const { default: Icon } = require('@stremio/stremio-icons/react');
const store = require('./folderStore');
const history = require('./watchHistory');
const WatchStats = require('./WatchStats');
const { runtimeOf, hoursMinutes } = require('./runtime');
const styles = require('./folders.less');
const libraryStyles = require('./styles.less');
const metaStyles = require('stremio/components/MetaItem/styles.less');

const FolderDialog = ({ action, onSave, onClose }) => {
    const ref = React.useRef(null);
    const [name, setName] = React.useState(action.name || '');
    React.useEffect(() => { ref.current.showModal(); }, []);
    return <dialog ref={ref} className={styles.dialog} onCancel={onClose} aria-labelledby="folder-dialog-title">
        <form onSubmit={(event) => { event.preventDefault(); onSave(name.trim()); }}>
            <h2 id="folder-dialog-title">{action.mode === 'add' ? 'Add to folder' : action.mode === 'delete' ? 'Remove folder?' : action.mode === 'import' ? 'Restore folder backup?' : action.mode === 'rename' ? 'Rename folder' : 'Name your folder'}</h2>
            {action.mode === 'delete' ? <p>Only the folder is removed. Its titles stay in your Library and any folders inside it move up one level.</p> : action.mode === 'import' ? <p>This replaces the local folder layout for this account and profile. Your Stremio library stays intact.</p> : action.mode === 'add' ? null : <label><span className={styles.fieldLabel}>Folder name</span><input autoFocus required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></label>}
            {action.mode === 'add' && <label><span className={styles.fieldLabel}>Folder</span><select autoFocus value={name} onChange={(event) => setName(event.target.value)}><option value="">Choose a folder…</option>{action.folders.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>}
            <div className={styles.actions}><button type="button" className={styles.secondary} onClick={onClose}>Cancel</button><button className={styles.primary} type="submit" disabled={!['delete', 'import'].includes(action.mode) && !name.trim()}>{{ delete: 'Remove', import: 'Restore', add: 'Add', create: 'Create' }[action.mode] || 'Save'}</button></div>
        </form>
    </dialog>;
};
FolderDialog.propTypes = { action: PropTypes.object.isRequired, onSave: PropTypes.func.isRequired, onClose: PropTypes.func.isRequired };

const cellsFor = (count) => count <= 1 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : 4;

// A folder drawn like a title card: a collage of up to 12 of its titles, with its name underneath.
const FolderCard = ({ folder, posters, fresh, over, place, smart, onOpen, targetProps, dragProps }) => (
    <div {...targetProps} {...dragProps} className={[metaStyles['meta-item-container'], metaStyles['poster-shape-poster'], styles.folderCard, over ? styles.over : '', place ? styles[place + 'Folder'] : ''].join(' ')}>
        <button type="button" className={[metaStyles['meta-item-link'], styles.folderButton].join(' ')} onClick={onOpen} aria-label={'Open folder ' + folder.name}>
            <div className={[metaStyles['poster-container'], styles.collage].join(' ')}>
                {posters.length > 0 ?
                    <div className={styles.collageGrid} style={{ '--cells': cellsFor(posters.length) }}>
                        {posters.concat(Array(cellsFor(posters.length) ** 2 - posters.length).fill(null)).map((poster, index) => poster ?
                            <img key={index} src={poster} alt="" loading="lazy" draggable={false} />
                            :
                            <span key={index} className={styles.collageBlank} />)}
                    </div>
                    :
                    <svg className={styles.emptyIcon} viewBox="0 0 100 78" aria-hidden="true"><path d="M5 16 Q5 9 12 9 H40 L50 20 H88 Q95 20 95 27 V66 Q95 73 88 73 H12 Q5 73 5 66 Z" fill="currentColor" /></svg>}
                {smart && <span className={styles.smartMark} title="Fills itself from what you've watched"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2.2a7.8 7.8 0 1 1 0 15.6 7.8 7.8 0 0 1 0-15.6zM11 7v5.6l4.3 2.6 1-1.7-3.1-1.9V7z" fill="currentColor" /></svg></span>}
                {fresh > 0 &&
                    // Same badge Stremio shows on a title with new episodes, counting titles in this folder that have them.
                    <div className={[metaStyles['new-videos'], styles.folderNew].join(' ')} title={fresh + (fresh === 1 ? ' show has' : ' shows have') + ' new episodes'}>
                        <div className={metaStyles['layer']} />
                        <div className={metaStyles['layer']} />
                        <div className={metaStyles['layer']}>
                            <Icon className={metaStyles['icon']} name={'add'} />
                            <div className={metaStyles['label']}>{Math.min(fresh, 99)}</div>
                        </div>
                    </div>}
            </div>
            <div className={metaStyles['title-bar-container']}>
                <div className={metaStyles['title-label']}>{folder.name}</div>
            </div>
        </button>
    </div>
);
FolderCard.propTypes = { folder: PropTypes.object.isRequired, posters: PropTypes.array.isRequired, fresh: PropTypes.number, over: PropTypes.bool, place: PropTypes.string, smart: PropTypes.bool, onOpen: PropTypes.func.isRequired, targetProps: PropTypes.object.isRequired, dragProps: PropTypes.object.isRequired };

const FolderLibrary = ({ scope, items, typeFilter, notifications, hasNextPage, loadNextPage }) => {
    const [initial] = React.useState(() => store.read(localStorage, scope));
    const [data, setData] = React.useState(initial.data);
    const [storageError, setStorageError] = React.useState(initial.error);
    const [message, setMessage] = React.useState(initial.error || null);
    const [badgeMenu, setBadgeMenu] = React.useState(null);
    const showAllKey = scope + ':show-all';
    const [showAll, setShowAll] = React.useState(() => { try { return localStorage.getItem(showAllKey) === '1'; } catch (_) { return false; } });
    const toggleShowAll = () => {
        const next = !showAll;
        setShowAll(next);
        try { localStorage.setItem(showAllKey, next ? '1' : '0'); } catch (_) { /* the choice just won't be remembered */ }
    };
    // Past week / month / year work like Stremio's sort buttons: pick one and the Library shows only what you
    // watched in that time, most recent first, without folders. Pick it again to go back.
    // Hovering a title shows how long it takes to watch: the whole show, or the movie.
    const [hoverKey, setHoverKey] = React.useState(null);
    const [runtimes, setRuntimes] = React.useState({});
    const hoverTitle = (item, key) => {
        setHoverKey(key);
        if (key in runtimes) return;
        runtimeOf(item.type, item._id).then((value) => setRuntimes((before) => ({ ...before, [key]: value })));
    };
    const periodKey = scope + ':period-view';
    const [periodView, setPeriodView] = React.useState(() => { try { const saved = localStorage.getItem(periodKey); return history.PERIODS.some((entry) => entry.id === saved) ? saved : null; } catch (_) { return null; } });
    const clearPeriod = () => { setPeriodView(null); try { localStorage.removeItem(periodKey); } catch (_) { /* nothing to forget */ } };
    const togglePeriod = (id) => {
        const next = periodView === id ? null : id;
        setPeriodView(next);
        try { if (next) localStorage.setItem(periodKey, next); else localStorage.removeItem(periodKey); } catch (_) { /* the choice just won't be remembered */ }
    };
    // Short-lived notices only: nothing permanent sits above the Library.
    React.useEffect(() => {
        if (!message || message === storageError) return undefined;
        const timer = setTimeout(() => setMessage(null), 3500);
        return () => clearTimeout(timer);
    }, [message, storageError]);
    React.useEffect(() => {
        if (!badgeMenu) return undefined;
        const close = (event) => { if (!event.target.closest || !event.target.closest('[data-badge-menu]')) setBadgeMenu(null); };
        window.addEventListener('pointerdown', close);
        return () => window.removeEventListener('pointerdown', close);
    }, [badgeMenu]);
    const [current, setCurrent] = React.useState(null);
    // Clicking Library in Stremio's side menu always goes back out of folders to the Library page.
    React.useEffect(() => {
        const onClick = (event) => {
            const link = event.target.closest && event.target.closest('a[href]');
            if (link && /^#\/library\/?$/.test(link.getAttribute('href'))) { setCurrent(null); setBadgeMenu(null); clearPeriod(); }
        };
        document.addEventListener('click', onClick, true);
        return () => document.removeEventListener('click', onClick, true);
    }, []);
    const [action, setAction] = React.useState(null);
    const [over, setOver] = React.useState(null);
    const dragging = React.useRef(null);
    const suppressClickUntil = React.useRef(0);
    const importInput = React.useRef(null);
    // Folder filtering must include later library pages, not just the first screen.
    // Stremio hands the library over a page at a time and restarts from page one when the page is reopened.
    // Keep asking for the next page after every update (and retry shortly in case a request was dropped)
    // until every title is loaded, so folders never look like they're missing titles.
    React.useEffect(() => {
        if (!hasNextPage) return undefined;
        for (let i = 0; i < 10; i++) loadNextPage();
        const retry = setInterval(loadNextPage, 400);
        return () => clearInterval(retry);
    }, [items, hasNextPage, loadNextPage]);
    // A saved copy of the whole library, so folders show every title instantly while Stremio is still
    // handing over the rest of the pages. Live data always replaces the saved copy as it arrives.
    const cacheKey = scope + ':titles';
    const [cached, setCached] = React.useState(() => { try { return JSON.parse(localStorage.getItem(cacheKey)) || {}; } catch (_) { return {}; } });
    React.useEffect(() => {
        if (hasNextPage || !items.length) return;
        const fresh = Object.fromEntries(items.map((item) => [store.itemKey(item), item]));
        // With the type filter on "All" the loaded list is the whole library, so it replaces the copy.
        const next = typeFilter ? { ...cached, ...fresh } : fresh;
        setCached(next);
        try { localStorage.setItem(cacheKey, JSON.stringify(next)); } catch (_) { /* the copy is only a speed-up */ }
    }, [items, hasNextPage, typeFilter]);
    const folder = data.folders.find((entry) => entry.id === current);
    // Period folders and Stats are views of their own, not stored folders.
    const period = current === null && periodView ? history.PERIODS.find((entry) => entry.id === periodView) : null;
    const statsView = current === 'stats';
    const atRoot = !folder && !statsView;
    // When each title was last watched comes from Stremio's own saved library; re-read whenever the Library updates.
    const watchEntries = React.useMemo(() => history.readLibrary(localStorage), [items, hasNextPage, current]);
    const logKey = scope + ':watch-log';
    const [watchLog, setWatchLog] = React.useState(() => history.readLog(localStorage, logKey));
    React.useEffect(() => { if (watchEntries.length) setWatchLog(history.recordLog(localStorage, logKey, watchEntries, Date.now())); }, [watchEntries]);
    const periodKeys = (entry) => history.recentKeys(watchEntries, entry.days, Date.now(), store.itemKey).filter((key) => byKey.has(key));
    const byKey = new Map([
        ...(hasNextPage ? Object.entries(cached).filter(([, item]) => !typeFilter || item.type === typeFilter) : []),
        ...items.map((item) => [store.itemKey(item), item])
    ]);
    const loadedKeys = new Set(byKey.keys());
    // Each view (the Library or a folder) shows its own subfolders, then its titles. Titles that sit in one of
    // those subfolders are only hidden from this view (Show all brings them back); they stay in the Stremio library.
    const children = period || statsView ? [] : data.folders.filter((entry) => (entry.parent || null) === current);
    const inChildren = new Set(children.flatMap((entry) => entry.items));
    const here = period ? periodKeys(period).map((key) => byKey.get(key)) : statsView ? [] : folder ? folder.items.map((key) => byKey.get(key)).filter(Boolean) : items;
    // Show all only applies to the main Library; inside a folder, titles that live in a subfolder stay in that subfolder.
    const visible = period || (showAll && atRoot) ? here : here.filter((item) => !inChildren.has(store.itemKey(item)));
    const path = folder ? store.ancestry(data, folder.id).reverse().map((id) => data.folders.find((entry) => entry.id === id)) : [];
    const pathName = (entry) => store.ancestry(data, entry.id).reverse().map((id) => data.folders.find((f) => f.id === id).name).join(' › ');
    const within = folder ? store.descendants(data, folder.id) : null;
    const freshIn = (entry) => (entry.keys || entry.items).filter((key) => { const item = byKey.get(key); return item && (notifications.items?.[item._id]?.length ?? 0) > 0; }).length;
    const postersFor = (entry) => (entry.keys || entry.items).map((key) => byKey.get(key)).filter(Boolean).slice(0, 16)
        .map((item) => (item.poster && typeof item.poster === 'object' ? item.poster.src : item.poster) || null);

    function commit(next, notice, recovery = false) {
        if (storageError && !recovery) { setMessage(storageError); return false; }
        try {
            setData(store.persist(localStorage, scope, next));
            setStorageError(null);
            setMessage(notice || null);
            return true;
        } catch (_) { setMessage('Could not save folders. No changes were applied. Check available storage.'); return false; }
    }
    function addTo(key, folderId) {
        const target = data.folders.find((entry) => entry.id === folderId);
        if (!target) return;
        if (target.items.includes(key)) { setMessage('That title is already in ' + target.name + '.'); return; }
        commit(store.addItems(data, [key], folderId), 'Added to ' + target.name);
    }
    function removeFromCurrent(key, upTo) {
        if (!folder) return;
        commit(store.removeItems(data, [key], folder.id, upTo), 'Removed from ' + folder.name);
    }
    function moveFolderTo(id, parent) {
        const moving = data.folders.find((entry) => entry.id === id);
        if (!moving || (moving.parent || null) === parent || id === parent) return;
        try { commit(store.moveFolder(data, id, parent), 'Moved ' + moving.name); }
        catch (_) { setMessage('A folder cannot go inside itself.'); }
    }
    // Pointer-based dragging: works the same with a mouse, touch or pen, and does not
    // depend on the desktop shell's native drag-and-drop support.
    function dropOn(source, target) {
        if (!source || !target) return;
        if (source.kind === 'folder') {
            if (target.kind === 'folder' && target.id !== source.id && target.place) commit(store.reorderFolder(data, source.id, target.id, target.place), null);
            else if (target.kind === 'folder' && target.id !== source.id) moveFolderTo(source.id, target.id);
            else if (target.kind === 'crumb') moveFolderTo(source.id, target.id);
            return;
        }
        const key = source.id;
        if (!loadedKeys.has(key)) return;
        if (target.kind === 'folder') addTo(key, target.id);
        else if (target.kind === 'crumb') { if (target.id !== current) removeFromCurrent(key, target.id); }
        else if (target.kind === 'title' && target.id !== key && target.place && folder) commit(store.reorderItem(data, folder.id, key, target.id, target.place), null);
        else if (target.kind === 'title' && target.id !== key) setAction({ mode: 'create', keys: [key, target.id] });
    }
    const overId = (target) => target ? target.kind + ':' + target.id + (target.place ? ':' + target.place : '') : null;
    // Inside a folder, dropping near the left or right edge of a title places it before or after that title;
    // dropping on the middle still makes a subfolder.
    function targetAt(x, y, source) {
        const element = document.elementFromPoint(x, y);
        const node = element && element.closest('[data-folder-target]');
        if (!node) return null;
        const [kind, id] = JSON.parse(node.getAttribute('data-folder-target'));
        // Folders reorder the same way when a folder is dragged to the edge of another folder (middle = put inside).
        if ((kind === 'title' && folder && source.kind === 'title') || (kind === 'folder' && source.kind === 'folder')) {
            const box = (node.firstElementChild || node).getBoundingClientRect();
            const share = (x - box.left) / box.width;
            if (share < 0.3) return { kind, id, place: 'before' };
            if (share > 0.7) return { kind, id, place: 'after' };
        }
        return { kind, id };
    }
    function beginDrag(event, source) {
        if (event.button !== 0 || !event.isPrimary) return;
        const startX = event.clientX, startY = event.clientY;
        const node = event.currentTarget;
        let ghost = null, target = null;
        const onMove = (moveEvent) => {
            if (!ghost) {
                if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 8) return;
                const visual = node.querySelector('.' + styles.collage) || node.querySelector('img') || node;
                const rect = visual.getBoundingClientRect();
                ghost = visual.cloneNode(true);
                const width = Math.min(rect.width, 140);
                ghost.className = (visual === node ? '' : visual.className + ' ') + styles.ghost;
                ghost.style.width = width + 'px';
                ghost.style.height = (rect.height * width / rect.width) + 'px';
                ghost.style.paddingTop = '0';
                document.body.appendChild(ghost);
                dragging.current = source;
            }
            moveEvent.preventDefault();
            ghost.style.transform = `translate(${moveEvent.clientX + 12}px, ${moveEvent.clientY + 12}px)`;
            target = targetAt(moveEvent.clientX, moveEvent.clientY, source);
            if (target && ((target.kind === source.kind && target.id === source.id) || (source.kind === 'folder' && target.kind === 'title'))) target = null;
            setOver(overId(target));
        };
        const finish = (endEvent) => {
            window.removeEventListener('pointermove', onMove, true);
            window.removeEventListener('pointerup', finish, true);
            window.removeEventListener('pointercancel', finish, true);
            if (!ghost) return;
            ghost.remove();
            dragging.current = null;
            setOver(null);
            suppressClickUntil.current = Date.now() + 400;
            if (endEvent.type === 'pointerup') dropOn(source, target);
        };
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', finish, true);
        window.addEventListener('pointercancel', finish, true);
    }
    function targetProps(kind, id) {
        return { 'data-folder-target': JSON.stringify([kind, id]) };
    }
    function dragProps(kind, id) {
        return {
            onPointerDown: (event) => beginDrag(event, { kind, id }),
            onDragStartCapture: (event) => event.preventDefault(),
            onClickCapture: (event) => { if (Date.now() < suppressClickUntil.current) { event.preventDefault(); event.stopPropagation(); } }
        };
    }
    // Titles already in a folder get a small folder badge; clicking it opens that folder.
    function posterWithBadge(item, key) {
        const src = item.poster && typeof item.poster === 'object' ? item.poster.src : item.poster;
        // The deepest folders below this view that hold the title.
        const holders = data.folders.filter((entry) => entry.id !== current && (!within || within.has(entry.id)) && entry.items.includes(key));
        const homes = holders.filter((entry) => !holders.some((other) => other.parent === entry.id));
        const time = hoverKey === key && !dragging.current ? runtimes[key] : undefined;
        const pill = time ? <div className={styles.runtimePill} title={time.episodes ? time.episodes + ' episodes × ' + time.perEpisode + ' min' : 'Running time'}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2.2a7.8 7.8 0 1 1 0 15.6 7.8 7.8 0 0 1 0-15.6zM11 7v5.6l4.3 2.6 1-1.7-3.1-1.9V7z" fill="currentColor" /></svg>
            <span>{time.estimate ? '≈ ' : ''}{hoursMinutes(time.minutes)}</span>{time.episodes ? <em>{time.episodes} episodes × {time.perEpisode}m</em> : null}
        </div> : null;
        if (!homes.length) return { src, shape: item.posterShape, overlay: pill };
        const lowered = (notifications.items?.[item._id]?.length ?? 0) > 0;
        const stop = (event) => { event.preventDefault(); event.stopPropagation(); };
        return { src, shape: item.posterShape, overlay: <><div className={[styles.badgeLayer, lowered ? styles.badgeLowered : ''].join(' ')} onPointerDown={(event) => event.stopPropagation()}>
            <span role="button" tabIndex={0} className={styles.badge} title={homes.length === 1 ? 'Open folder ' + pathName(homes[0]) : 'In ' + homes.length + ' folders'}
                onClick={(event) => { stop(event); openBadge(event, key, homes); }}
                onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { stop(event); openBadge(event, key, homes); } }}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l1.8 2h8.6A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" fill="currentColor" /></svg>
                {homes.length > 1 && <span className={styles.badgeCount}>{homes.length}</span>}
            </span>
        </div>{pill}</> };
    }
    function openBadge(event, key, homes) {
        if (homes.length === 1) { setCurrent(homes[0].id); return; }
        const rect = event.currentTarget.getBoundingClientRect();
        setBadgeMenu(badgeMenu && badgeMenu.key === key ? null : { key, right: window.innerWidth - rect.right, top: rect.bottom + 6, folders: homes.map((entry) => ({ id: entry.id, name: pathName(entry) })) });
    }
    function saveDialog(name) {
        let next;
        if (action.mode === 'create') next = store.createFolder(data, crypto.randomUUID(), name, action.keys || [], current);
        if (action.mode === 'rename') next = { ...data, folders: data.folders.map((entry) => entry.id === action.id ? { ...entry, name } : entry) };
        if (action.mode === 'delete') next = store.removeFolder(data, action.id);
        if (action.mode === 'import') next = action.data;
        if (action.mode === 'add') next = store.addItems(data, action.keys, name);
        if (commit(next, null, action.mode === 'import')) {
            if (action.mode === 'delete') setCurrent(data.folders.find((entry) => entry.id === action.id)?.parent || null);
            if (action.mode === 'import') setCurrent(null);
            setAction(null);
        }
    }
    function exportBackup() {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url; link.download = 'stremio-library-folders.json'; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setMessage('Folders exported');
    }
    async function importBackup(event) {
        try {
            const file = event.target.files[0];
            if (!file) return;
            if (file.size > 5000000) throw new Error('Backup is too large.');
            setAction({ mode: 'import', data: store.validate(JSON.parse(await file.text())) });
        } catch (_) { setMessage('Invalid backup. Nothing was changed.'); }
        finally { event.target.value = ''; }
    }

    return <div className={styles.browser}>
        <div className={styles.toolbar}>
            <button {...targetProps('crumb', null)} className={[styles.chip, folder || statsView || periodView ? '' : styles.active, over === 'crumb:null' ? styles.over : ''].join(' ')} onClick={() => { setCurrent(null); clearPeriod(); }}>Library</button>
            {path.map((entry) => <React.Fragment key={entry.id}>
                <span className={styles.separator} aria-hidden="true">›</span>
                <button {...targetProps('crumb', entry.id)} className={[styles.chip, styles.crumb, entry.id === current ? styles.active : '', over === 'crumb:' + entry.id ? styles.over : ''].join(' ')} onClick={() => setCurrent(entry.id)}>{entry.name}</button>
            </React.Fragment>)}
            {statsView && <>
                <span className={styles.separator} aria-hidden="true">›</span>
                <span className={[styles.chip, styles.crumb, styles.active, styles.static].join(' ')}>Stats</span>
            </>}
            {atRoot && !period && <button className={[styles.chip, showAll ? styles.active : ''].join(' ')} aria-pressed={showAll} onClick={toggleShowAll} title="Also show titles that are inside folders">Show all</button>}
            {atRoot && history.PERIODS.map((entry) => <button key={entry.id} className={[styles.chip, periodView === entry.id ? styles.active : ''].join(' ')} aria-pressed={periodView === entry.id} onClick={() => togglePeriod(entry.id)} title={'Only what you watched in the ' + entry.label.toLowerCase() + ', newest first'}>{entry.label}</button>)}
            {atRoot && <button className={styles.chip} onClick={() => setCurrent('stats')} title="Your watch time">Stats</button>}
            {folder && <><button className={styles.chip} onClick={() => setAction({ mode: 'rename', id: folder.id, name: folder.name })}>Rename</button><button className={styles.chip} onClick={() => setAction({ mode: 'delete', id: folder.id })}>Remove folder</button></>}
            <span className={styles.spacer} />
            <button className={styles.chip} onClick={() => setAction({ mode: 'create', keys: [] })}>New folder</button>
            <button className={styles.chip} onClick={exportBackup} disabled={Boolean(storageError)}>Export</button>
            <button className={styles.chip} onClick={() => importInput.current.click()}>Import</button>
            <input ref={importInput} type="file" accept=".json,application/json" hidden onChange={importBackup} aria-label="Import folder backup" />
        </div>
        {message && <div className={styles.toast} role="status">{message}</div>}
        {statsView ? <WatchStats stats={history.computeStats(watchEntries, watchLog, Date.now(), history.readAccount(localStorage))} /> : <div className={libraryStyles['meta-items-container']}>
            {children.map((entry) => <FolderCard key={entry.id} folder={entry} posters={postersFor(entry)} fresh={freshIn(entry)} over={over === 'folder:' + entry.id} place={over === 'folder:' + entry.id + ':before' ? 'before' : over === 'folder:' + entry.id + ':after' ? 'after' : null} onOpen={() => setCurrent(entry.id)} targetProps={targetProps('folder', entry.id)} dragProps={dragProps('folder', entry.id)} />)}
            {visible.map((item) => {
                const key = store.itemKey(item);
                return <div key={key} className={[styles.title, over === 'title:' + key ? styles.over : '', over === 'title:' + key + ':before' ? styles.before : '', over === 'title:' + key + ':after' ? styles.after : ''].join(' ')} {...(period ? {} : targetProps('title', key))} {...(period ? {} : dragProps('title', key))} onMouseEnter={() => hoverTitle(item, key)} onMouseLeave={() => setHoverKey((now) => now === key ? null : now)}>
                    <LibItem {...item} poster={posterWithBadge(item, key)} notifications={notifications} removable detailsVideosFirst
                        extraOptions={folder ? [{ label: 'Add to folder', value: 'local-folder-add' }, { label: 'Remove from folder', value: 'local-folder-remove' }] : [{ label: 'Add to folder', value: 'local-folder-add' }]}
                        optionOnSelect={(event) => {
                            if (event.value === 'local-folder-add') {
                                event.nativeEvent.optionSelectPrevented = true;
                                const choices = data.folders.filter((entry) => !entry.items.includes(key)).map((entry) => ({ id: entry.id, name: pathName(entry) })).sort((a, b) => a.name.localeCompare(b.name));
                                if (choices.length) setAction({ mode: 'add', keys: [key], name: '', folders: choices });
                                else setMessage(data.folders.length ? 'That title is already in every folder.' : 'Make a folder first: drag a title onto another title, or use New folder.');
                            } else if (event.value === 'local-folder-remove') {
                                event.nativeEvent.optionSelectPrevented = true;
                                removeFromCurrent(key);
                            }
                        }} />
                </div>;
            })}
            {!statsView && !visible.length && !children.length && <p className={styles.empty}>{hasNextPage ? 'Loading titles…' : period ? 'Nothing watched in the ' + period.label.toLowerCase() + (typeFilter ? ' for this library filter.' : '.') : current ? 'No titles in this folder for the selected library filter. Drag titles onto the folder from Library.' : 'No titles for this library filter.'}</p>}
        </div>}
        {badgeMenu && createPortal(<div data-badge-menu className={styles.badgeMenu} role="menu" style={{ top: badgeMenu.top, right: badgeMenu.right }}>
            {badgeMenu.folders.map((entry) => <button type="button" key={entry.id} role="menuitem" onClick={() => { setBadgeMenu(null); setCurrent(entry.id); }}>{entry.name}</button>)}
        </div>, document.body)}
        {action && <FolderDialog action={action} onSave={saveDialog} onClose={() => setAction(null)} />}
    </div>;
};

FolderLibrary.propTypes = { scope: PropTypes.string.isRequired, items: PropTypes.array.isRequired, typeFilter: PropTypes.string, notifications: PropTypes.object.isRequired, hasNextPage: PropTypes.any, loadNextPage: PropTypes.func.isRequired };
module.exports = FolderLibrary;
