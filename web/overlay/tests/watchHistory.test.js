const h = require('../src/routes/Library/watchHistory');
const s = require('../src/routes/Library/folderStore');

const NOW = new Date(2026, 11, 26, 20, 0).getTime();
const ago = (days) => new Date(NOW - days * h.DAY).toISOString();
const entry = (id, days, minutes, extra = {}) => ({ _id: id, name: 'Title ' + id, type: extra.type || 'series', removed: false, temp: false, _mtime: ago(0),
    state: { lastWatched: days === null ? null : ago(days), overallTimeWatched: minutes * 60000, timeWatched: minutes * 60000, timesWatched: 1 }, ...extra });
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
    let log = h.updateLog(null, [entry('a', 400, 100)], start);
    expect(log.days).toEqual({});   // last watched over a year ago, so nothing to seed
    log = h.updateLog(log, [entry('a', 2, 160), entry('b', 1, 30), entry('c', 300, 50)], NOW);
    expect(log.days[h.dayKey(NOW - 2 * h.DAY)]).toEqual({ a: 60 * 60000 });
    expect(log.days[h.dayKey(NOW - 1 * h.DAY)]).toEqual({ b: 30 * 60000 });
    // c was last watched long before the log began, so its old time is not counted.
    expect(Object.values(log.days).some((day) => 'c' in day)).toBe(false);
    expect(h.updateLog(log, [entry('a', 2, 160), entry('b', 1, 30), entry('c', 300, 50)], NOW)).toBe(log);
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
    expect(stats.periods.map((p) => [p.id, p.titles, p.ms / 60000, p.complete])).toEqual([['week', 2, 120, true], ['month', 2, 120, true], ['year', 3, 150, false]]);   // year also has c's last episode, from before counting began
    expect(stats.periods[0].series).toEqual({ ms: 60 * 60000, titles: 1 });
    expect(stats.periods[0].movie).toEqual({ ms: 60 * 60000, titles: 1 });
    expect(stats.daily).toHaveLength(30);
    expect(stats.daily.find((d) => d.titles.length).titles[0]).toMatchObject({ name: expect.any(String), ms: expect.any(Number) });
    expect(stats.daily.reduce((sum, d) => sum + d.ms, 0)).toBe(120 * 60000);
    expect(stats.top.map((t) => t.id)).toEqual(['a', 'b', 'c']);
});

test('when counting starts, the time on the episode you were last on is put on the day you watched it', () => {
    const e = entry('show', 0.1, 300); e.state.timeWatched = 12 * 60000;
    const m = entry('film', 3, 100, { type: 'movie' }); m.state.timeWatched = 100 * 60000;
    const old = entry('old', 500, 100); old.state.timeWatched = 50 * 60000;
    const log = h.updateLog(null, [e, m, old], NOW);
    const stats = h.computeStats([e, m, old], log, NOW);
    expect(stats.today.ms).toBe(12 * 60000);
    expect(stats.periods[0].series.ms).toBe(12 * 60000);
    expect(stats.periods[0].movie.ms).toBe(100 * 60000);
    expect(stats.periods[2].ms).toBe(112 * 60000);
    // a log made before seeding existed gets seeded once, only with what came before it
    const legacy = { v: 3, since: NOW - 1000, recorded: NOW - 1000, totals: { show: 300 * 60000, film: 100 * 60000, old: 100 * 60000 }, days: {} };
    const fixed = h.updateLog(legacy, [e, m, old], NOW);
    expect(fixed.seeded).toBe(true);
    expect(h.updateLog(fixed, [e, m, old], NOW + 5)).toBe(fixed);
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
test("Stremio's double-counted episode time is halved back to the real time", () => {
    // watched 3 episodes of 40m: Stremio stores 2 x 80m + 40m = 200m, with 40m on the current episode
    const show = entry('s', 1, 200); show.state.timeWatched = 40 * 60000;
    const movie = entry('m', 1, 120, { type: 'movie' }); movie.state.timeWatched = 120 * 60000;
    const st = h.computeStats([show, movie], null, NOW);
    expect(st.byType.series.ms).toBe(120 * 60000);
    expect(st.byType.movie.ms).toBe(120 * 60000);
    // while you watch, the real time grows by what you watch; moving on to the next episode adds nothing
    let log = h.updateLog(null, [show], NOW - 1000);
    const watching = entry('s', 0, 230); watching.state.timeWatched = 70 * 60000;
    log = h.updateLog(log, [watching], NOW);
    expect(Object.values(log.days[h.dayKey(NOW)])[0]).toBe(30 * 60000);
    const next = entry('s', 0, 300); next.state.timeWatched = 0;
    expect(h.updateLog(log, [next], NOW + 10).days[h.dayKey(NOW)].s).toBe(30 * 60000);
});
test('past 24 hours counts what was watched in the last 24 hours, not the calendar day', () => {
    const a = entry('a', 0.5, 300); a.state.timeWatched = 30 * 60000;   // 12 hours ago
    const b = entry('b', 1.5, 300); b.state.timeWatched = 20 * 60000;   // 36 hours ago
    let log = h.updateLog(null, [a, b], NOW);
    expect(h.computeStats([a, b], log, NOW).last24).toBe(30 * 60000);
    const more = entry('a', 0, 340); more.state.timeWatched = 70 * 60000;
    log = h.updateLog(log, [more, b], NOW + 1000);
    expect(h.computeStats([more, b], log, NOW + 1000).last24).toBe(70 * 60000);
    expect(h.computeStats([more, b], log, NOW + 3 * h.DAY).last24).toBe(0);
});
test('a title started inside a period counts in full there, and a new account puts everything in it', () => {
    const fresh = entry('fresh', 1, 600, { _ctime: ago(20) }); fresh.state.timeWatched = 40 * 60000;
    const oldShow = entry('old', 1, 600, { _ctime: ago(200) }); oldShow.state.timeWatched = 40 * 60000;
    const st = h.computeStats([fresh, oldShow], h.updateLog(null, [fresh, oldShow], NOW), NOW);
    const month = st.periods[1], year = st.periods[2];
    expect(month.series.ms).toBe(h.computeStats([fresh], null, NOW).total + 40 * 60000);   // all of fresh + old's last episode
    expect(year.ms).toBe(st.total);
    const newAccount = h.computeStats([fresh, oldShow], null, NOW, { registered: Date.parse(ago(100)) });
    expect(newAccount.periods[2].ms).toBe(newAccount.total);
    expect(newAccount.periods[2].complete).toBe(true);
});
test('durations read as hours and minutes', () => {
    expect(h.formatDuration(0)).toBe('0m');
    expect(h.formatDuration(45 * 60000)).toBe('45m');
    expect(h.formatDuration((26 * 60 + 5) * 60000)).toBe('26h 5m');
});
