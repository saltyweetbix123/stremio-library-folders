const React = require('react');
const PropTypes = require('prop-types');
const styles = require('./folders.less');

const DAY = 86400000;
const dateLabel = (at, long) => new Date(at).toLocaleDateString(undefined, long ? { day: 'numeric', month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short' });
// Short and readable: "625h", "12h 5m", "45m".
const hours = (ms) => {
    const minutes = Math.round((ms || 0) / 60000);
    if (minutes < 60) return minutes + 'm';
    const h = Math.floor(minutes / 60);
    return h >= 100 ? h.toLocaleString() + 'h' : h + 'h' + (minutes % 60 ? ' ' + (minutes % 60) + 'm' : '');
};
const count = (n, one, many) => n.toLocaleString() + ' ' + (n === 1 ? one : many);

const Tile = ({ label, ms, titles, shows, movies }) => <div className={styles.tile}>
    <div className={styles.tileHead}><span>{label}</span>{titles !== undefined && <span>{count(titles, 'title', 'titles')}</span>}</div>
    <div className={styles.tileValue}>{hours(ms)}</div>
    {shows !== undefined && <div className={styles.tileSplit}><span><i className={styles.dotSeries} />Shows {hours(shows)}</span><span><i className={styles.dotMovies} />Movies {hours(movies)}</span></div>}
</div>;
Tile.propTypes = { label: PropTypes.string.isRequired, ms: PropTypes.number, titles: PropTypes.number, shows: PropTypes.number, movies: PropTypes.number };

// Your watch time, from the totals Stremio keeps for every title (corrected, see watchHistory.js) plus this add-on's daily log.
const WatchStats = ({ stats }) => {
    const [hover, setHover] = React.useState(null);
    const movies = stats.byType.movie || { ms: 0, titles: 0 };
    const series = stats.byType.series || { ms: 0, titles: 0 };
    const share = stats.total ? Math.round(movies.ms / stats.total * 100) : 0;
    const peak = Math.max(...stats.daily.map((entry) => entry.ms), 1);
    const month = stats.daily.reduce((sum, entry) => sum + entry.ms, 0);
    const minimum = stats.since > Date.now() - 365 * DAY;
    if (stats.total === 0) return <div className={styles.stats}><p className={styles.statHint}>No watch time yet. Watch something and come back.</p></div>;
    return <div className={styles.stats}>
        <section className={styles.hero}>
            <div>
                <div className={styles.heroTop}><span className={styles.statLabel}>Total watch time</span><span className={styles.trackPill} title="From this date every minute you watch is counted on the day you watch it">Tracking since {dateLabel(stats.since, true)}</span></div>
                <div className={styles.heroValue}>{hours(stats.total)}</div>
                <div className={styles.statNote}>
                    {count(stats.titles, 'title', 'titles')}
                    {stats.average.account && <> · account since {dateLabel(stats.average.since, true)} · {(stats.average.share * 100).toFixed(1)}% of that time</>}
                </div>
            </div>
            <div className={styles.heroSplit}>
                <div className={styles.splitRow}>
                    <div><i className={styles.dotMovies} />Movies<b>{hours(movies.ms)}</b></div>
                    <div><i className={styles.dotSeries} />Shows<b>{hours(series.ms)}</b></div>
                </div>
                <div className={styles.split} title={'Movies ' + share + '% · Shows ' + (100 - share) + '%'}><span className={styles.splitMovies} style={{ width: share + '%' }} /></div>
            </div>
        </section>

        <section className={styles.tiles}>
            <Tile label="Past 24 hours" ms={stats.last24} />
            {stats.periods.map((period) => <Tile key={period.id} label={period.label} ms={period.ms} titles={period.titles} shows={period.series.ms} movies={period.movie.ms} />)}
        </section>

        <section className={styles.lower}>
            <div className={styles.card}>
                <div className={styles.cardHead}><span>Last 30 days</span><span className={styles.statNote}>{hours(month)} · tracked since {dateLabel(stats.since)}</span></div>
                <div className={styles.chart} role="img" aria-label="Watch time per day for the last 30 days">
                    {stats.daily.map((entry, index) => <div key={entry.day} className={[styles.bar, hover === index ? styles.barHover : ''].join(' ')}
                        onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)}>
                        <span className={entry.ms > 0 ? '' : styles.barEmpty} style={{ height: entry.ms > 0 ? Math.max(4, entry.ms / peak * 100) + '%' : undefined }} />
                        {hover === index && <div className={[styles.dayTip, index > stats.daily.length - 6 ? styles.dayTipLeft : index < 5 ? styles.dayTipRight : ''].join(' ')} role="tooltip">
                            <div className={styles.dayTipHead}><span>{new Date(entry.at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</span><b>{hours(entry.ms)}</b></div>
                            {entry.titles.length ? entry.titles.slice(0, 8).map((title) => <div key={title.id} className={styles.dayTipRow}><i className={title.type === 'movie' ? styles.dotMovies : styles.dotSeries} /><span>{title.name}</span><b>{hours(title.ms)}</b></div>)
                                : <div className={styles.dayTipEmpty}>Nothing watched</div>}
                            {entry.titles.length > 8 && <div className={styles.dayTipEmpty}>+{entry.titles.length - 8} more</div>}
                        </div>}
                    </div>)}
                </div>
                <div className={styles.chartAxis}><span>{dateLabel(stats.daily[0].at)}</span><span>Today</span></div>
            </div>
            <div className={styles.card}>
                <div className={styles.cardHead}><span>Average</span><span className={styles.statNote}>over {stats.average.days.toLocaleString()} days</span></div>
                <div className={styles.avgRow}><span>Per day</span><b>{hours(stats.average.day)}</b></div>
                <div className={styles.avgRow}><span>Per week</span><b>{hours(stats.average.week)}</b></div>
                <div className={styles.avgRow}><span>Per month</span><b>{hours(stats.average.month)}</b></div>
            </div>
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

        <p className={styles.statHint}>
            Stremio counts every finished episode twice in its own totals, so the hours here are corrected for that.
            {minimum && <> It also keeps no full history: from {dateLabel(stats.since)} every minute is counted, and before that only the last episode or movie of each title is on record, so earlier days, weeks and months show at least what you watched.</>}
        </p>
    </div>;
};
WatchStats.propTypes = { stats: PropTypes.object.isRequired };
module.exports = WatchStats;
