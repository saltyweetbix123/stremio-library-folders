const r = require('../src/routes/Library/runtime');

const NOW = Date.parse('2026-12-27T00:00:00Z');
const storage = () => { const v = {}; return { getItem: (k) => (k in v ? v[k] : null), setItem: (k, x) => { v[k] = String(x); } }; };
const ep = (season, episode, released) => ({ season, episode, released });

test('reads running times in the forms Cinemeta uses', () => {
    expect(r.parseMinutes('43 min')).toBe(43);
    expect(r.parseMinutes('1h 30min')).toBe(90);
    expect(r.parseMinutes('2 h')).toBe(120);
    expect(r.parseMinutes('142')).toBe(142);
    expect(r.parseMinutes('')).toBe(0);
    expect(r.parseMinutes(undefined)).toBe(0);
});

test('a show is every aired episode, specials and future episodes left out', () => {
    const meta = { runtime: '43 min', videos: [ep(0, 1, '2009-01-01'), ep(1, 1, '2009-01-01'), ep(1, 2, '2009-01-08'), ep(2, 1, '2030-01-01')] };
    expect(r.summarize('series', meta, NOW)).toEqual({ minutes: 86, episodes: 2, perEpisode: 43, estimate: true });
    expect(r.summarize('movie', { runtime: '142 min' }, NOW)).toEqual({ minutes: 142 });
    expect(r.summarize('series', { videos: [ep(1, 1)] }, NOW)).toBe(null);
});

test('fetches once and then answers from the saved copy', async () => {
    const store = storage(); let calls = 0;
    const fetcher = async () => { calls += 1; return { ok: true, json: async () => ({ meta: { runtime: '2 h 22 min' } }) }; };
    expect(await r.runtimeOf('movie', 'tt0111161', { storage: store, fetcher, now: NOW })).toEqual({ minutes: 142 });
    expect(await r.runtimeOf('movie', 'tt0111161', { storage: store, fetcher, now: NOW + 1000 })).toEqual({ minutes: 142 });
    expect(calls).toBe(1);
    expect(await r.runtimeOf('movie', 'kitsu:1', { storage: store, fetcher, now: NOW })).toBe(null);
});

test('hours and minutes', () => {
    expect(r.hoursMinutes(6493)).toBe('108h 13m');
    expect(r.hoursMinutes(45)).toBe('45m');
});
