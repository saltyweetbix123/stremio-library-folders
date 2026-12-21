const s = require('../src/routes/Library/folderStore');
const key = (id, type = 'movie') => s.itemKey({ type, _id: id });

test('dropping two titles creates a named folder holding each exactly once', () => {
    const data = s.createFolder(s.empty(), 'a', '  Weekend  ', [key('1'), key('2'), key('1')]);
    expect(data.folders[0]).toEqual({ id: 'a', name: 'Weekend', items: [key('1'), key('2')] });
});
test('titles can be in several folders; removing from one folder leaves the others', () => {
    let data = s.createFolder(s.empty(), 'a', 'First', [key('1'), key('later-page')]);
    data = s.createFolder(data, 'b', 'Second', [key('2')]);
    data = s.addItems(data, [key('1'), key('1')], 'b');
    expect(data.folders[0].items).toEqual([key('1'), key('later-page')]);
    expect(data.folders[1].items).toEqual([key('2'), key('1')]);
    data = s.removeItems(data, [key('1')], 'b');
    expect(data.folders[0].items).toEqual([key('1'), key('later-page')]);
    expect(data.folders[1].items).toEqual([key('2')]);
    expect(() => s.addItems(data, [key('2')], 'missing')).toThrow();
});
test('older backups where each title had one folder still load', () => {
    const old = { version: 1, folders: [{ id: 'a', name: 'A', items: [key('1')] }, { id: 'b', name: 'B', items: [key('2')] }] };
    expect(s.validate(old)).toEqual(old);
});
test('account and profile storage are separate; movie and series IDs do not collide', () => {
    expect(s.storageKey('a', 'one')).not.toBe(s.storageKey('a', 'two'));
    expect(s.storageKey('a', 'one')).not.toBe(s.storageKey('b', 'one'));
    expect(key('1')).not.toBe(key('1', 'series'));
});
test('backup roundtrip preserves rename, folder removal releases memberships', () => {
    const data = s.createFolder(s.empty(), 'a', 'First', [key('1')]);
    data.folders[0].name = 'Renamed';
    expect(s.validate(JSON.parse(JSON.stringify(data)))).toEqual(data);
    expect(s.validate({ ...data, folders: [] })).toEqual(s.empty());
});
test('rejects malformed, duplicate, excessive and empty-name imports without mutating input', () => {
    const data = s.createFolder(s.empty(), 'a', 'First', [key('1')]);
    for (const invalid of [null, { version: 2, folders: [] }, { version: 1, folders: [{ id: 'a', name: ' ', items: [] }] }, { ...data, folders: [...data.folders, ...data.folders] }, { version: 1, folders: [{ id: 'a', name: 'A', items: [key('1'), key('1')] }] }, { version: 1, folders: [{ id: 'a', name: 'A', items: ['javascript:bad'] }] }]) {
        expect(() => s.validate(invalid)).toThrow();
    }
    expect(data.folders[0].items).toEqual([key('1')]);
});
test('corrupt storage is preserved and write failures propagate instead of claiming success', () => {
    let raw = '{broken';
    const storage = { getItem: () => raw, setItem: (_, value) => { raw = value; } };
    expect(s.read(storage, 'k').error).toBeTruthy();
    expect(raw).toBe('{broken');
    const data = s.createFolder(s.empty(), 'a', 'Saved', [key('1')]);
    s.persist(storage, 'k', data);
    expect(s.read(storage, 'k').data).toEqual(data);
    expect(() => s.persist({ setItem: () => { throw Error('quota'); } }, 'k', data)).toThrow('quota');
});

test('folders nest: subfolder titles also count for the parents, removing a folder lifts its children', () => {
    let data = s.createFolder(s.empty(), 'a', 'Shows', [key('1')]);
    data = s.createFolder(data, 'b', 'Crime', [key('2')], 'a');
    data = s.createFolder(data, 'c', 'Tulsa', [key('3')], 'b');
    expect(data.folders.find((f) => f.id === 'a').items).toEqual([key('1'), key('2'), key('3')]);
    expect(s.ancestry(data, 'c')).toEqual(['c', 'b', 'a']);
    expect([...s.descendants(data, 'a')].sort()).toEqual(['a', 'b', 'c']);
    expect(() => s.moveFolder(data, 'a', 'c')).toThrow();
    data = s.removeFolder(data, 'b');
    expect(data.folders.find((f) => f.id === 'c').parent).toBe('a');
    expect(s.validate(JSON.parse(JSON.stringify(data)))).toEqual(data);
});
test('taking a title out of a subfolder up to the Library clears it from every level', () => {
    let data = s.createFolder(s.empty(), 'a', 'A', []);
    data = s.createFolder(data, 'b', 'B', [key('1'), key('2')], 'a');
    const outOfB = s.removeItems(data, [key('1')], 'b');
    expect(outOfB.folders.find((f) => f.id === 'a').items).toEqual([key('1'), key('2')]);
    const outOfAll = s.removeItems(data, [key('1')], 'b', null);
    expect(outOfAll.folders.flatMap((f) => f.items)).toEqual([key('2'), key('2')]);
    const moved = s.moveFolder(s.createFolder(data, 'x', 'X', [key('9')]), 'x', 'b');
    expect(moved.folders.find((f) => f.id === 'a').items).toContain(key('9'));
    expect(() => s.validate({ version: 1, folders: [{ id: 'a', name: 'A', items: [], parent: 'a' }] })).toThrow();
    expect(() => s.validate({ version: 1, folders: [{ id: 'a', name: 'A', items: [], parent: 'missing' }] })).toThrow();
});

test('titles can be reordered inside a folder', () => {
    const data = s.createFolder(s.empty(), 'a', 'A', [key('1'), key('2'), key('3')]);
    expect(s.reorderItem(data, 'a', key('3'), key('1'), 'before').folders[0].items).toEqual([key('3'), key('1'), key('2')]);
    expect(s.reorderItem(data, 'a', key('1'), key('3'), 'after').folders[0].items).toEqual([key('2'), key('3'), key('1')]);
    expect(s.reorderItem(data, 'a', key('1'), key('1'), 'after').folders[0].items).toEqual([key('1'), key('2'), key('3')]);
});

test('folders can be reordered', () => {
    let data = s.createFolder(s.empty(), 'a', 'Tulsa', []);
    data = s.createFolder(data, 'b', 'Watching', []);
    data = s.createFolder(data, 'c', 'Old', []);
    expect(s.reorderFolder(data, 'b', 'a', 'before').folders.map((f) => f.id)).toEqual(['b', 'a', 'c']);
    expect(s.reorderFolder(data, 'a', 'c', 'after').folders.map((f) => f.id)).toEqual(['b', 'c', 'a']);
});
