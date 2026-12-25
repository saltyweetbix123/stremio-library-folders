// Watch history for the period folders (Past week / month / year) and the Stats page.
// Read-only: it reads the copy of the library that Stremio itself keeps in local storage
// and never changes it. The only thing written is this add-on's own daily watch-time log.
const DAY = 86400000;
const PERIODS = [
    { id: 'week', label: 'Past week', days: 7 },
    { id: 'month', label: 'Past month', days: 30 },
    { id: 'year', label: 'Past year', days: 365 }
];
const KEEP_DAYS = 400;

const num = (value) => typeof value === 'number' && isFinite(value) && value > 0 ? value : 0;
const time = (value) => { const at = Date.parse(value); return isNaN(at) ? 0 : at; };
const lastWatched = (entry) => time(entry.state && entry.state.lastWatched);
// Stremio's own total counts every finished episode twice: the time is added while you watch, then the episode's
// time is added again when it moves on to the next one (stremio-core, player.rs and LibraryItem::advance_to_video).
// So the total is 2 x (episodes before this one) + (this one), and the real time is (total + this one) / 2.
// A movie has one video, so for most movies the two are the same.
const watchedMs = (entry) => {
    const total = num(entry.state && entry.state.overallTimeWatched), current = Math.min(num(entry.state && entry.state.timeWatched), total);
    return (total + current) / 2;
};
const dayKey = (at) => { const d = new Date(at); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const startOfDay = (at) => { const d = new Date(at); d.setHours(0, 0, 0, 0); return d.getTime(); };

function readBucket(storage, key) {
    try {
        const value = JSON.parse(storage.getItem(key));
        return value && value.items && typeof value.items === 'object' ? value.items : {};
    } catch (_) { return {}; }
}

// Stremio keeps its library in two parts: recently changed titles and the rest. The newer copy of a title wins.
function readLibrary(storage) {
    const all = { ...readBucket(storage, 'library') };
    for (const [id, entry] of Object.entries(readBucket(storage, 'library_recent'))) {
        const old = all[id];
        if (!old || time(entry && entry._mtime) >= time(old && old._mtime)) all[id] = entry;
    }
    return Object.values(all).filter((entry) => entry && typeof entry._id === 'string' && typeof entry.type === 'string' && entry.state && typeof entry.state === 'object');
}

// When your Stremio account was made, from the profile Stremio keeps on this computer. Nothing else is read.
function readAccount(storage) {
    try {
        const profile = JSON.parse(storage.getItem('profile'));
        const registered = time(profile && profile.auth && profile.auth.user && profile.auth.user.dateRegistered);
        return registered ? { registered } : null;
    } catch (_) { return null; }
}

const inLibrary = (entry) => !entry.removed && !entry.temp;
// Only titles you have actually spent time playing. Adding a title to the Library or marking it
// as watched can also move its "last watched" date, so that date alone is not enough.
const played = (entry) => watchedMs(entry) > 0;

// Titles in the Library last watched within the period, most recent first, as [type, id] keys.
function recentKeys(entries, days, now, keyOf) {
    const from = now - days * DAY;
    return entries.filter((entry) => inLibrary(entry) && played(entry) && lastWatched(entry) >= from && lastWatched(entry) <= now + DAY)
        .sort((a, b) => lastWatched(b) - lastWatched(a))
        .map(keyOf);
}

// Stremio only keeps a running total per title, so watch time per day is worked out by this add-on:
// each time the Library opens, any growth in a title's total is added to the day it was last watched.
function readLog(storage, key) {
    try {
        const log = JSON.parse(storage.getItem(key));
        if (log && log.v === 3 && log.totals && log.days && num(log.since)) return log;   // older logs used the double-counted totals or had no times
    } catch (_) { /* start a new log */ }
    return null;
}

// When counting starts, everything watched before it is already inside the totals. Stremio still remembers how
// long you watched the episode or movie you were last on for each title, and when, so that much is put on its day.
// It is the least you watched; earlier episodes of a show are not on record anywhere.
function seed(days, recent, entries, before, now) {
    const from = now - 366 * DAY;
    for (const entry of entries) {
        const at = lastWatched(entry), ms = Math.min(num(entry.state && entry.state.timeWatched), watchedMs(entry));
        if (!ms || at < from || at >= before) continue;
        const day = dayKey(at);
        days[day] = { ...(days[day] || {}), [entry._id]: ((days[day] && days[day][entry._id]) || 0) + ms };
        if (at >= now - 2 * DAY) recent.push([at, entry._id, ms]);
    }
}

function updateLog(log, entries, now) {
    // days: watch time per calendar day. recent: the last two days as [when, title, ms], for "past 24 hours".
    if (!log) { const days = {}, recent = []; seed(days, recent, entries, now, now); return { v: 3, since: now, recorded: now, seeded: true, totals: Object.fromEntries(entries.map((entry) => [entry._id, watchedMs(entry)])), days, recent }; }
    const totals = { ...log.totals };
    const days = { ...log.days };
    let recent = (log.recent || []).slice();
    let changed = false;
    if (!log.seeded) { seed(days, recent, entries, log.since, now); changed = true; }
    for (const entry of entries) {
        const total = watchedMs(entry);
        const before = totals[entry._id];
        // A title not seen before only counts if it was watched after the log started.
        const gained = before === undefined ? (lastWatched(entry) >= log.since ? total : 0) : total - before;
        if (before !== total) { totals[entry._id] = total; changed = true; }
        if (gained <= 0) continue;
        const watchedAt = lastWatched(entry);
        const at = watchedAt > (log.recorded || log.since) && watchedAt <= now ? watchedAt : now;
        const day = dayKey(at);
        days[day] = { ...(days[day] || {}), [entry._id]: ((days[day] && days[day][entry._id]) || 0) + gained };
        recent.push([at, entry._id, gained]);
    }
    if (recent.some(([at]) => at < now - 2 * DAY)) { recent = recent.filter(([at]) => at >= now - 2 * DAY); changed = true; }
    const oldest = dayKey(now - KEEP_DAYS * DAY);
    for (const day of Object.keys(days)) if (day < oldest) { delete days[day]; changed = true; }
    if (!changed) return log;
    return { ...log, recorded: now, seeded: true, totals, days, recent };
}

function recordLog(storage, key, entries, now) {
    const log = readLog(storage, key);
    const next = updateLog(log, entries, now);
    if (next !== log) { try { storage.setItem(key, JSON.stringify(next)); } catch (_) { /* stats just won't update */ } }
    return next;
}

const dayTotal = (log, day) => Object.values((log && log.days[day]) || {}).reduce((sum, ms) => sum + num(ms), 0);

function computeStats(entries, log, now, account = null) {
    const watched = entries.filter((entry) => watchedMs(entry) > 0);
    const total = watched.reduce((sum, entry) => sum + watchedMs(entry), 0);
    const byType = {};
    for (const entry of watched) {
        const type = entry.type === 'movie' || entry.type === 'series' ? entry.type : 'other';
        byType[type] = byType[type] || { ms: 0, titles: 0 };
        byType[type].ms += watchedMs(entry);
        byType[type].titles += 1;
    }
    const today = startOfDay(now);
    // Time per period is only what the daily log has recorded: Stremio keeps no record of when anything was
    // watched, so nothing before the log began can be placed on a day. Title counts use each title's last-watched date.
    const kind = (entry) => entry.type === 'movie' ? 'movie' : entry.type === 'series' ? 'series' : 'other';
    const typeOf = new Map(entries.map((entry) => [entry._id, kind(entry)]));
    const since = log ? log.since : now;
    // A title is added to Stremio the first time you play it, so if it was added inside a period, all of its time
    // belongs to that period (and if the account itself is newer than the period, everything does). For older titles
    // only what the daily log holds for them is known.
    const startOf = (entry) => time(entry._ctime);   // no date on record: not counted in full
    const periods = PERIODS.map((period) => {
        const from = now - period.days * DAY;
        const split = { movie: { ms: 0, titles: 0 }, series: { ms: 0, titles: 0 }, other: { ms: 0, titles: 0 } };
        const logged = new Map();
        for (let i = 0; i < period.days; i++) {
            for (const [id, ms] of Object.entries((log && log.days[dayKey(today - i * DAY)]) || {})) logged.set(id, (logged.get(id) || 0) + num(ms));
        }
        const whole = account && account.registered >= from;
        const seen = new Set();
        for (const entry of entries) {
            seen.add(entry._id);
            const at = lastWatched(entry);
            if (played(entry) && at >= from && at <= now + DAY) split[kind(entry)].titles += 1;
            split[kind(entry)].ms += whole || (played(entry) && startOf(entry) >= from) ? watchedMs(entry) : (logged.get(entry._id) || 0);
        }
        for (const [id, ms] of logged) if (!seen.has(id)) split.other.ms += ms;
        const ms = split.movie.ms + split.series.ms + split.other.ms;
        return { ...period, ms, titles: split.movie.titles + split.series.titles + split.other.titles, movie: split.movie, series: split.series, complete: whole || (Boolean(log) && since <= from) };
    });
    const names = new Map(entries.map((entry) => [entry._id, { name: entry.name, type: entry.type }]));
    const daily = Array.from({ length: 30 }, (_, i) => {
        const at = today - (29 - i) * DAY;
        const titles = Object.entries((log && log.days[dayKey(at)]) || {}).map(([id, ms]) => ({ id, ms: num(ms), name: (names.get(id) || {}).name || id, type: (names.get(id) || {}).type }))
            .filter((entry) => entry.ms >= 30000).sort((a, b) => b.ms - a.ms);
        return { day: dayKey(at), at, ms: dayTotal(log, dayKey(at)), titles };
    });
    const top = watched.slice().sort((a, b) => watchedMs(b) - watchedMs(a)).slice(0, 12).map((entry) => ({
        id: entry._id, type: entry.type, name: entry.name || entry._id, poster: entry.poster || null, ms: watchedMs(entry),
        plays: num(entry.state.timesWatched), inLibrary: inLibrary(entry)
    }));
    // Averages over the whole time you've used Stremio: from the oldest title you added (or watched) until now.
    const starts = entries.map((entry) => time(entry._ctime) || lastWatched(entry)).filter((at) => at > 0 && at <= now);
    const oldest = starts.length ? Math.min(...starts) : now;
    const first = account && account.registered && account.registered <= now ? Math.min(account.registered, oldest) : oldest;
    const span = Math.max(1, (now - first) / DAY);
    const average = { account: Boolean(account && account.registered), days: Math.floor(span), share: total / (now - first), since: first, day: total / span, week: total / span * 7, month: total / span * 30.44 };
    const todayMs = dayTotal(log, dayKey(now));
    const last24 = ((log && log.recent) || []).filter(([at]) => at >= now - DAY && at <= now + 60000).reduce((sum, [, , ms]) => sum + num(ms), 0);
    return { average, today: { ms: todayMs, tracked: Boolean(log) }, last24, total, titles: watched.length, plays: watched.reduce((sum, entry) => sum + num(entry.state.timesWatched), 0), byType, periods, daily, top, since: log ? log.since : now };
}

function formatDuration(ms) {
    const minutes = Math.round(num(ms) / 60000);
    if (minutes < 60) return minutes + 'm';
    const hours = Math.floor(minutes / 60);
    return hours.toLocaleString() + 'h ' + (minutes % 60) + 'm';
}

module.exports = { DAY, PERIODS, readAccount, readLibrary, recentKeys, readLog, updateLog, recordLog, computeStats, formatDuration, dayKey, lastWatched };
