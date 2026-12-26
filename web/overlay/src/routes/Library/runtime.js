// How long it takes to watch a title: a movie's length, or every aired episode of a show (specials left out).
// It comes from Cinemeta, the catalogue Stremio itself uses, and is kept for a week so each title is fetched once.
const DAY = 86400000;
const KEEP = 7 * DAY;
const STORE = 'library-folders:runtime:v1';
const SOURCE = 'https://v3-cinemeta.strem.io/meta/';

// "43 min", "1h 30min", "2 h", "142" -> minutes
function parseMinutes(value) {
    if (typeof value === 'number' && isFinite(value)) return Math.round(value);
    if (typeof value !== 'string') return 0;
    const text = value.toLowerCase();
    const h = text.match(/(\d+(?:\.\d+)?)\s*h/), m = text.match(/(\d+)\s*m/);
    if (h || m) return Math.round((h ? parseFloat(h[1]) * 60 : 0) + (m ? parseInt(m[1], 10) : 0));
    const plain = parseFloat(text);
    return isFinite(plain) && plain > 0 ? Math.round(plain) : 0;
}

function summarize(type, meta, now) {
    const per = parseMinutes(meta && meta.runtime);
    if (type !== 'series') return per ? { minutes: per } : null;
    const aired = ((meta && meta.videos) || []).filter((video) => video && video.season > 0 && (!video.released || Date.parse(video.released) <= now));
    if (!per || !aired.length) return null;
    return { minutes: per * aired.length, episodes: aired.length, perEpisode: per, estimate: true };
}

function read(storage) { try { return JSON.parse(storage.getItem(STORE)) || {}; } catch (_) { return {}; } }
function write(storage, cache) { try { storage.setItem(STORE, JSON.stringify(cache)); } catch (_) { /* fetched again next time */ } }

const pending = new Map();
function runtimeOf(type, id, { storage = localStorage, fetcher = fetch, now = Date.now() } = {}) {
    if (!/^tt\d+$/.test(id) || (type !== 'movie' && type !== 'series')) return Promise.resolve(null);
    const key = type + '/' + id;
    const cache = read(storage);
    if (cache[key] && now - cache[key].at < KEEP) return Promise.resolve(cache[key].value);
    if (pending.has(key)) return pending.get(key);
    const job = fetcher(SOURCE + type + '/' + id + '.json')
        .then((response) => response.ok ? response.json() : null)
        .then((body) => {
            const value = summarize(type, body && body.meta, now);
            const fresh = read(storage);
            fresh[key] = { at: now, value };
            const keys = Object.keys(fresh);
            if (keys.length > 2000) keys.sort((a, b) => fresh[a].at - fresh[b].at).slice(0, keys.length - 2000).forEach((old) => delete fresh[old]);
            write(storage, fresh);
            return value;
        })
        .catch(() => null)
        .finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
}

const hoursMinutes = (minutes) => minutes >= 60 ? Math.floor(minutes / 60).toLocaleString() + 'h ' + (minutes % 60) + 'm' : minutes + 'm';

module.exports = { parseMinutes, summarize, runtimeOf, hoursMinutes };
