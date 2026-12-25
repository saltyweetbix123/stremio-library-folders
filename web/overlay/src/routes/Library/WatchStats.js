const React = require('react');
const PropTypes = require('prop-types');
const { formatDuration } = require('./watchHistory');
const styles = require('./folders.less');

const dateLabel = (at) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const days = (ms) => (ms / 86400000).toFixed(1);

const Tile = ({ label, value, note }) => <div className={styles.statTile}>
    <div className={styles.statLabel}>{label}</div>
    <div className={styles.statValue}>{value}</div>
    {note && <div className={styles.statNote}>{note}</div>}
</div>;
Tile.propTypes = { label: PropTypes.string.isRequired, value: PropTypes.node.isRequired, note: PropTypes.node };

// Your watch time, from the totals Stremio keeps for every title plus this add-on's own daily log.
const WatchStats = ({ stats }) => {
    const movies = stats.byType.movie || { ms: 0, titles: 0 };
    const series = stats.byType.series || { ms: 0, titles: 0 };
    const other = stats.byType.other || { ms: 0, titles: 0 };
    const peak = Math.max(...stats.daily.map((entry) => entry.ms), 1);
    const topPeak = Math.max(...stats.top.map((entry) => entry.ms), 1);
    const tracked = stats.daily.some((entry) => entry.ms > 0) || stats.periods.some((period) => period.ms > 0);
    const share = (ms) => stats.total ? (ms / stats.total * 100) : 0;
    return <div className={styles.stats}>
        <section>
            <h2 className={styles.statHeading}>All time</h2>
            <div className={styles.statGrid}>
                <Tile label="Total watch time" value={formatDuration(stats.total)} note={stats.total >= 86400000 ? days(stats.total) + ' days non-stop' : null} />
                <Tile label="Movies" value={formatDuration(movies.ms)} note={movies.titles + (movies.titles === 1 ? ' movie' : ' movies')} />
                <Tile label="Series" value={formatDuration(series.ms)} note={series.titles + (series.titles === 1 ? ' show' : ' shows')} />
                <Tile label="Titles watched" value={stats.titles.toLocaleString()} note={stats.plays.toLocaleString() + ' plays'} />
            </div>
            {stats.total > 0 && <div className={styles.split} aria-label="Movies versus series">
                <span className={styles.splitMovies} style={{ width: share(movies.ms) + '%' }} title={'Movies ' + Math.round(share(movies.ms)) + '%'} />
                <span className={styles.splitSeries} style={{ width: share(series.ms) + '%' }} title={'Series ' + Math.round(share(series.ms)) + '%'} />
                <span className={styles.splitOther} style={{ width: share(other.ms) + '%' }} title={'Other ' + Math.round(share(other.ms)) + '%'} />
            </div>}
            {stats.total > 0 && <div className={styles.legend}>
                <span><i className={styles.splitMovies} />Movies {Math.round(share(movies.ms))}%</span>
                <span><i className={styles.splitSeries} />Series {Math.round(share(series.ms))}%</span>
                {other.ms > 0 && <span><i className={styles.splitOther} />Other {Math.round(share(other.ms))}%</span>}
            </div>}
        </section>

        <section>
            <h2 className={styles.statHeading}>Recently</h2>
            <div className={styles.statGrid}>
                {stats.periods.map((period) => <Tile key={period.id} label={period.label} value={formatDuration(period.ms)}
                    note={period.titles + (period.titles === 1 ? ' title' : ' titles') + ' watched' + (period.complete ? '' : ' · time counted since ' + dateLabel(stats.since))} />)}
            </div>
            <div className={styles.chart} role="img" aria-label="Watch time per day for the last 30 days">
                {stats.daily.map((entry) => <div key={entry.day} className={styles.bar} title={dateLabel(entry.at) + ': ' + formatDuration(entry.ms)}>
                    <span style={{ height: (entry.ms / peak * 100) + '%' }} className={entry.ms > 0 ? '' : styles.barEmpty} />
                </div>)}
            </div>
            <div className={styles.chartAxis}><span>{dateLabel(stats.daily[0].at)}</span><span>Last 30 days</span><span>Today</span></div>
            {!tracked && <p className={styles.statHint}>Stremio only keeps a running total for each title, so time per day is counted from {dateLabel(stats.since)}, when this update was installed. Watch something and it will show up here.</p>}
        </section>

        {stats.top.length > 0 && <section>
            <h2 className={styles.statHeading}>Most watched</h2>
            <ol className={styles.top}>
                {stats.top.map((entry, index) => <li key={entry.type + entry.id}>
                    <a href={'#/detail/' + encodeURIComponent(entry.type) + '/' + encodeURIComponent(entry.id)} className={styles.topRow}>
                        <span className={styles.topRank}>{index + 1}</span>
                        {entry.poster ? <img src={entry.poster} alt="" loading="lazy" draggable={false} /> : <span className={styles.topPoster} />}
                        <span className={styles.topBody}>
                            <span className={styles.topName}>{entry.name}</span>
                            <span className={styles.topBar}><span style={{ width: (entry.ms / topPeak * 100) + '%' }} /></span>
                        </span>
                        <span className={styles.topTime}>{formatDuration(entry.ms)}<small>{entry.type === 'series' ? 'series' : entry.type === 'movie' ? 'movie' : entry.type}{entry.inLibrary ? '' : ' · not in Library'}</small></span>
                    </a>
                </li>)}
            </ol>
        </section>}
        {stats.total === 0 && <p className={styles.statHint}>No watch time yet. Watch something in Stremio and come back.</p>}
    </div>;
};
WatchStats.propTypes = { stats: PropTypes.object.isRequired };
module.exports = WatchStats;
