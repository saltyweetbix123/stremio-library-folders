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
const watchedMs = (entry) => num(entry.state && entry.state.overallTimeWatched);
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
        if (log && log.v === 1 && log.totals && log.days && num(log.since)) return log;
    } catch (_) { /* start a new log */ }
    return null;
}

function updateLog(log, entries, now) {
    if (!log) return { v: 1, since: now, recorded: now, totals: Object.fromEntries(entries.map((entry) => [entry._id, watchedMs(entry)])), days: {} };
    const totals = { ...log.totals };
    const days = { ...log.days };
    let changed = false;
    for (const entry of entries) {
        const total = watchedMs(entry);
        const before = totals[entry._id];
        // A title not seen before only counts if it was watched after the log started.
        const gained = before === undefined ? (lastWatched(entry) >= log.since ? total : 0) : total - before;
        if (before !== total) { totals[entry._id] = total; changed = true; }
        if (gained <= 0) continue;
        const watchedAt = lastWatched(entry);
        const day = dayKey(watchedAt > (log.recorded || log.since) && watchedAt <= now ? watchedAt : now);
        days[day] = { ...(days[day] || {}), [entry._id]: ((days[day] && days[day][entry._id]) || 0) + gained };
    }
    const oldest = dayKey(now - KEEP_DAYS * DAY);
    for (const day of Object.keys(days)) if (day < oldest) { delete days[day]; changed = true; }
    if (!changed) return log;
    return { ...log, recorded: now, totals, days };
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
    const periods = PERIODS.map((period) => {
        const from = now - period.days * DAY;
        const split = { movie: { ms: 0, titles: 0 }, series: { ms: 0, titles: 0 }, other: { ms: 0, titles: 0 } };
        for (let i = 0; i < period.days; i++) {
            for (const [id, ms] of Object.entries((log && log.days[dayKey(today - i * DAY)]) || {})) split[typeOf.get(id) || 'other'].ms += num(ms);
        }
        for (const entry of entries) {
            const at = lastWatched(entry);
            if (!played(entry) || at < from || at > now + DAY) continue;
            split[kind(entry)].titles += 1;
        }
        const ms = split.movie.ms + split.series.ms + split.other.ms;
        return { ...period, ms, titles: split.movie.titles + split.series.titles + split.other.titles, movie: split.movie, series: split.series, complete: Boolean(log) && since <= from };
    });
    const daily = Array.from({ length: 30 }, (_, i) => {
        const at = today - (29 - i) * DAY;
        return { day: dayKey(at), at, ms: dayTotal(log, dayKey(at)), tracked: Boolean(log) && at + DAY > since };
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
    return { average, today: { ms: todayMs, tracked: Boolean(log) }, total, titles: watched.length, plays: watched.reduce((sum, entry) => sum + num(entry.state.timesWatched), 0), byType, periods, daily, top, since: log ? log.since : now };
}

function formatDuration(ms) {
    const minutes = Math.round(num(ms) / 60000);
    if (minutes < 60) return minutes + 'm';
    const hours = Math.floor(minutes / 60);
    return hours.toLocaleString() + 'h ' + (minutes % 60) + 'm';
}

module.exports = { DAY, PERIODS, readAccount, readLibrary, recentKeys, readLog, updateLog, recordLog, computeStats, formatDuration, dayKey, lastWatched };
