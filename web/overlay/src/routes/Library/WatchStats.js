const React = require('react');
const PropTypes = require('prop-types');
const styles = require('./folders.less');

const dateLabel = (at) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
// Short and readable: "625h", "12h 5m", "45m".
const hours = (ms) => {
    const minutes = Math.round((ms || 0) / 60000);
    if (minutes < 60) return minutes + 'm';
    const h = Math.floor(minutes / 60);
    return h >= 100 ? h.toLocaleString() + 'h' : h + 'h' + (minutes % 60 ? ' ' + (minutes % 60) + 'm' : '');
};
const count = (n, one, many) => n.toLocaleString() + ' ' + (n === 1 ? one : many);

// Your watch time, from the totals Stremio keeps for every title plus this add-on's own daily log.
const WatchStats = ({ stats }) => {
    const movies = stats.byType.movie || { ms: 0, titles: 0 };
    const series = stats.byType.series || { ms: 0, titles: 0 };
    const share = stats.total ? Math.round(movies.ms / stats.total * 100) : 0;
    const peak = Math.max(...stats.daily.map((entry) => entry.ms), 1);
    const month = stats.daily.reduce((sum, entry) => sum + entry.ms, 0);
    const partial = stats.periods.some((period) => !period.complete);
    const since = 'Counting since ' + dateLabel(stats.since);
    // Before the count began there is nothing to show, so it says so instead of a made-up 0m.
    const known = (period, ms) => period.complete || period.ms > 0 ? hours(ms) : '—';
    if (stats.total === 0) return <div className={styles.stats}><p className={styles.statHint}>No watch time yet. Watch something and come back.</p></div>;
    return <div className={styles.stats}>
        <section className={styles.hero}>
            <div>
                <div className={styles.statLabel}>Total watch time</div>
                <div className={styles.heroValue}>{hours(stats.total)}</div>
                <div className={styles.statNote}>{count(stats.titles, 'title', 'titles')} · {count(stats.plays, 'play', 'plays')}{stats.total >= 86400000 ? ' · ' + (stats.total / 86400000).toFixed(1) + ' days' : ''}</div>
            </div>
            <div className={styles.heroSplit}>
                <div className={styles.splitRow}>
                    <div><span className={[styles.dot, styles.dotMovies].join(' ')} />Movies<b>{hours(movies.ms)}</b></div>
                    <div><span className={[styles.dot, styles.dotSeries].join(' ')} />Shows<b>{hours(series.ms)}</b></div>
                </div>
                <div className={styles.split} title={'Movies ' + share + '% · Shows ' + (100 - share) + '%'}>
                    <span className={styles.splitMovies} style={{ width: share + '%' }} />
                </div>
            </div>
        </section>

        <section className={styles.averages}>
            <div className={styles.cardHead}><span>{stats.average.account ? 'Account' : 'On average'}</span><span className={styles.statNote}>{stats.average.account ? 'Stremio account since ' : 'since '}{new Date(stats.average.since).toLocaleDateString(undefined, stats.average.account ? { day: 'numeric', month: 'long', year: 'numeric' } : { month: 'long', year: 'numeric' })} · {stats.average.days.toLocaleString()} days · {(stats.average.share * 100).toFixed(1)}% of that time watching</span></div>
            <div className={styles.avgRow}>
                <div><div className={styles.statLabel}>Per day</div><div className={styles.periodValue}>{hours(stats.average.day)}</div></div>
                <div><div className={styles.statLabel}>Per week</div><div className={styles.periodValue}>{hours(stats.average.week)}</div></div>
                <div><div className={styles.statLabel}>Per month</div><div className={styles.periodValue}>{hours(stats.average.month)}</div></div>
                <div><div className={styles.statLabel}>Today</div><div className={styles.periodValue}>{hours(stats.today.ms)}</div></div>
            </div>
        </section>

        <section className={styles.periods}>
            {stats.periods.map((period) => <div key={period.id} className={styles.period}>
                <div className={styles.statLabel}>{period.label}</div>
                <div className={styles.periodValue}>{period.complete || period.ms > 0 ? hours(period.ms) : <span className={styles.counting}>{since}</span>}<span className={styles.statNote}>{count(period.titles, 'title', 'titles')}</span></div>
                <div className={styles.periodSplit}>
                    <div><span className={[styles.dot, styles.dotSeries].join(' ')} />Shows<b>{known(period, period.series.ms)}</b><em>{period.series.titles}</em></div>
                    <div><span className={[styles.dot, styles.dotMovies].join(' ')} />Movies<b>{known(period, period.movie.ms)}</b><em>{period.movie.titles}</em></div>
                </div>
            </div>)}
        </section>

        <section className={styles.card}>
            <div className={styles.cardHead}><span>Last 30 days</span><span className={styles.statNote}>{stats.daily.every((entry) => entry.tracked) ? hours(month) : since + (month ? ' · ' + hours(month) : '')}</span></div>
            <div className={styles.chart} role="img" aria-label="Watch time per day for the last 30 days">
                {stats.daily.map((entry) => <div key={entry.day} className={styles.bar} title={dateLabel(entry.at) + ': ' + (entry.tracked ? hours(entry.ms) : 'before counting started')}>
                    <span className={entry.ms > 0 ? '' : entry.tracked ? styles.barEmpty : styles.barUntracked} style={{ height: entry.ms > 0 ? Math.max(4, entry.ms / peak * 100) + '%' : undefined }} />
                </div>)}
            </div>
            <div className={styles.chartAxis}><span>{dateLabel(stats.daily[0].at)}</span><span>Today</span></div>
        </section>

        {stats.top.length > 0 && <section>
            <div className={styles.cardHead}><span>Most watched</span></div>
            <div className={styles.topGrid}>
                {stats.top.map((entry, index) => <a key={entry.type + entry.id} className={styles.topCard} href={'#/detail/' + encodeURIComponent(entry.type) + '/' + encodeURIComponent(entry.id)} title={entry.name}>
                    <span className={styles.topPoster}>
                        {entry.poster ? <img src={entry.poster} alt="" loading="lazy" draggable={false} /> : null}
                        <span className={styles.topRank}>{index + 1}</span>
                    </span>
                    <span className={styles.topName}>{entry.name}</span>
                    <span className={styles.statNote}>{hours(entry.ms)}</span>
                </a>)}
            </div>
        </section>}

        {partial && <p className={styles.statHint}>Stremio doesn't record when you watch things, only a total for each title, so this counts every minute you watch from {dateLabel(stats.since)} on. Totals and title counts above cover everything.</p>}
    </div>;
};
WatchStats.propTypes = { stats: PropTypes.object.isRequired };
module.exports = WatchStats;
