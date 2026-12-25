const h = require('../src/routes/Library/watchHistory');
const s = require('../src/routes/Library/folderStore');

const NOW = new Date(2026, 11, 26, 20, 0).getTime();
const ago = (days) => new Date(NOW - days * h.DAY).toISOString();
const entry = (id, days, minutes, extra = {}) => ({ _id: id, name: 'Title ' + id, type: extra.type || 'series', removed: false, temp: false, _mtime: ago(0),
    state: { lastWatched: days === null ? null : ago(days), overallTimeWatched: minutes * 60000, timesWatched: 1 }, ...extra });
const memoryStorage = (values = {}) => ({ getItem: (k) => (k in values ? values[k] : null), setItem: (k, v) => { values[k] = String(v); }, values });

test('reads both parts of the saved Stremio library and keeps the newer copy of a title', () => {
    const storage = memoryStorage({
        library: JSON.stringify({ uid: 'u', items: { a: entry('a', 40, 10, { _mtime: ago(5) }), b: entry('b', 2, 5) } }),
        library_recent: JSON.stringify({ uid: 'u', items: { a: entry('a', 1, 20, { _mtime: ago(1) }) } })
    });
    const all = h.readLibrary(storage);
    expect(all.map((e) => e._id).sort()).toEqual(['a', 'b']);
    expect(all.find((e) => e._id === 'a').state.overallTimeWatched).toBe(20 * 60000);
});

test('broken or missing storage reads as an empty library', () => {
    expect(h.readLibrary(memoryStorage({ library: '{oops', library_recent: 'null' }))).toEqual([]);
});

test('titles only added or favourited, never played, stay out of the period folders', () => {
    const entries = [entry('added', 1, 0), entry('played', 2, 25)];
    expect(h.recentKeys(entries, 7, NOW, s.itemKey)).toEqual([s.itemKey({ type: 'series', _id: 'played' })]);
    expect(h.computeStats(entries, null, NOW).periods[0].titles).toBe(1);
});
test('period folders hold Library titles watched in that period, newest first', () => {
    const entries = [entry('old', 400, 5), entry('month', 20, 5), entry('week', 3, 5), entry('today', 0.1, 5, { type: 'movie' }),
        entry('gone', 1, 5, { removed: true }), entry('never', null, 0)];
    expect(h.recentKeys(entries, 7, NOW, s.itemKey)).toEqual([s.itemKey({ type: 'movie', _id: 'today' }), s.itemKey({ type: 'series', _id: 'week' })]);
    expect(h.recentKeys(entries, 30, NOW, s.itemKey)).toHaveLength(3);
    expect(h.recentKeys(entries, 365, NOW, s.itemKey)).toHaveLength(3);
});

test('the watch log starts from a baseline and then counts growth on the day it was watched', () => {
    const start = NOW - 10 * h.DAY;
    let log = h.updateLog(null, [entry('a', 12, 100)], start);
    expect(log.days).toEqual({});
    log = h.updateLog(log, [entry('a', 2, 160), entry('b', 1, 30), entry('c', 300, 50)], NOW);
    expect(log.days[h.dayKey(NOW - 2 * h.DAY)]).toEqual({ a: 60 * 60000 });
    expect(log.days[h.dayKey(NOW - 1 * h.DAY)]).toEqual({ b: 30 * 60000 });
    // c was last watched long before the log began, so its old time is not counted.
    expect(Object.values(log.days).some((day) => 'c' in day)).toBe(false);
    expect(h.updateLog(log, [entry('a', 2, 160), entry('b', 1, 30), entry('c', 300, 50)], NOW + 1000)).toBe(log);
});

test('stats add up totals, types, periods, the 30-day chart and the top list', () => {
    const entries = [entry('a', 2, 120), entry('b', 1, 60, { type: 'movie' }), entry('c', 100, 30), entry('d', null, 0)];
    let log = h.updateLog(null, [entry('a', 12, 60), entry('b', 12, 0, { type: 'movie' }), entry('c', 100, 30)], NOW - 40 * h.DAY);
    log = h.updateLog(log, entries, NOW);
    const stats = h.computeStats(entries, log, NOW);
    expect(stats.total).toBe(210 * 60000);
    expect(stats.titles).toBe(3);
    expect(stats.byType.movie.ms).toBe(60 * 60000);
    expect(stats.byType.series).toEqual({ ms: 150 * 60000, titles: 2 });
    expect(stats.periods.map((p) => [p.id, p.titles, p.ms / 60000, p.complete])).toEqual([['week', 2, 120, true], ['month', 2, 120, true], ['year', 3, 120, false]]);
    expect(stats.periods[0].series).toEqual({ ms: 60 * 60000, titles: 1 });
    expect(stats.periods[0].movie).toEqual({ ms: 60 * 60000, titles: 1 });
    expect(stats.daily).toHaveLength(30);
    expect(stats.daily.reduce((sum, d) => sum + d.ms, 0)).toBe(120 * 60000);
    expect(stats.top.map((t) => t.id)).toEqual(['a', 'b', 'c']);
});

test('time before the log began is never guessed; days before it are marked untracked', () => {
    const e = entry('show', 3, 300); e.state.timeWatched = 40 * 60000;
    const stats = h.computeStats([e], h.updateLog(null, [e], NOW), NOW);
    expect(stats.periods[0].ms).toBe(0);
    expect(stats.periods[0].titles).toBe(1);
    expect(stats.periods[0].complete).toBe(false);
    expect(stats.daily[29].tracked).toBe(true);
    expect(stats.daily[28].tracked).toBe(false);
});
test('averages spread the total over the time since the oldest title was added', () => {
    const a = entry('a', 2, 600, { _ctime: ago(10) }); const b = entry('b', 1, 600, { _ctime: ago(5) });
    const st = h.computeStats([a, b], null, NOW);
    expect(Math.round(st.average.day / 60000)).toBe(120);
    expect(Math.round(st.average.week / 60000)).toBe(840);
    expect(st.average.since).toBe(Date.parse(ago(10)));
});
test('the account sign-up date comes from the saved profile and sets the averages', () => {
    const storage = memoryStorage({ profile: JSON.stringify({ auth: { key: 'k', user: { _id: 'u', email: 'x', dateRegistered: ago(20) } } }) });
    const account = h.readAccount(storage);
    expect(account.registered).toBe(Date.parse(ago(20)));
    const st = h.computeStats([entry('a', 2, 1200, { _ctime: ago(10) })], null, NOW, account);
    expect(Math.round(st.average.day / 60000)).toBe(60);
    expect(st.average.account).toBe(true);
    expect(st.average.days).toBe(20);
    expect(h.readAccount(memoryStorage({ profile: '{}' }))).toBe(null);
});
test('durations read as hours and minutes', () => {
    expect(h.formatDuration(0)).toBe('0m');
    expect(h.formatDuration(45 * 60000)).toBe('45m');
    expect(h.formatDuration((26 * 60 + 5) * 60000)).toBe('26h 5m');
});
