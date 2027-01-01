import React, { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../api';
import { tr } from '../../i18n';

// Today's sales as a line that grows through the day, shown in place of the billing form.
// `sales` is the billing screen's own list, which follows the server every few seconds. Day process
// moves it to the history, so today's part of the history is added.

const HOUR = 3600 * 1000;
const COLOMBO = 5.5 * HOUR; // Sri Lanka time, whatever the computer is set to
const LINE = '#3987e5';
const INK = '#ffffff';
const INK_SOFT = '#c3c2b7';
const GRID = '#2c2c2a';
const MARGIN = { top: 28, right: 24, bottom: 34, left: 62 };

const num = (value) => parseFloat(value) || 0;
const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** Server times are UTC: "2027-01-01T05:44:51.000000Z" or "2027-01-01 05:44:51" */
const toTime = (value) => {
    if (!value) return NaN;
    const text = String(value).replace(' ', 'T');
    return Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(text) ? text : `${text}Z`);
};
const startOfDay = (time) => Math.floor((time + COLOMBO) / (24 * HOUR)) * 24 * HOUR - COLOMBO;
const dayOf = (time) => new Date(time + COLOMBO).toISOString().slice(0, 10);
const clock = (time) => {
    const d = new Date(time + COLOMBO);
    const h = d.getUTCHours();
    return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const hourName = (time) => clock(time).replace(':00', '');

/** About four round steps for the amount axis */
const niceStep = (max) => {
    const raw = max / 4;
    const power = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 2.5, 5, 10].map(n => n * power).find(step => step >= raw);
};

const readUser = () => {
    try { return JSON.parse(localStorage.getItem('user')) || {}; } catch { return {}; }
};

const useTodaysHistory = (openCount) => {
    const [history, setHistory] = useState({ rows: [], failed: false });
    const lastCount = useRef(null);
    useEffect(() => {
        // When the graph opens, and when the open list shrinks (day process on another computer)
        const needed = lastCount.current === null || openCount < lastCount.current;
        lastCount.current = openCount;
        if (!needed) return;
        const now = Date.now();
        api.get('/sales-report', { params: { start_date: dayOf(now - 24 * HOUR) }, timeout: 30000 })
            .then(({ data }) => {
                const user = readUser();
                const mine = (data.salesData || []).filter(s => user.role !== 'User' || String(s.UniqueCode) === String(user.user_id));
                setHistory({ rows: mine, failed: false });
            })
            .catch(() => setHistory(old => ({ ...old, failed: true })));
    }, [openCount]);
    return history;
};

const useWidth = () => {
    const ref = useRef(null);
    const [width, setWidth] = useState(0);
    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, []);
    return [ref, width];
};

/**
 * A figure that changes while the page is open. Chrome's translate replaces the text it translates,
 * after which React can no longer update it, so figures are kept out of it.
 */
const Live = ({ children }) => <span translate="no" className="notranslate">{children}</span>;

const Tile = ({ label, value, count, note, main }) => (
    <div style={{ flex: main ? '1.4 1 190px' : '1 1 130px', padding: '10px 14px', border: `1px solid ${GRID}`, borderRadius: '10px' }}>
        <div style={{ color: INK_SOFT, fontSize: '13px' }}>{label}</div>
        <div style={{ color: INK, fontSize: main ? '28px' : '19px', fontWeight: 700, whiteSpace: 'nowrap' }}><Live>{value}</Live></div>
        {note && <div style={{ color: INK_SOFT, fontSize: '12px' }}><Live>{count}</Live> <span>{note}</span></div>}
    </div>
);

const SalesGraph = ({ sales, isLoading, onClose }) => {
    const { rows: history, failed } = useTodaysHistory(sales.length);
    const [boxRef, width] = useWidth();
    const [hover, setHover] = useState(null); // time under the pointer
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30000);
        return () => clearInterval(timer);
    }, []);

    const day = startOfDay(now);
    const today = useMemo(() => {
        const inDay = (time) => time >= day && time < day + 24 * HOUR;
        const lines = [
            ...sales.filter(s => !s._pending).map(s => ({ sale: s, time: toTime(s.created_at) })),
            ...history.map(s => ({ sale: s, time: toTime(s.created_at || s.CustomerBillEnteredOn) })),
        ].filter(l => inDay(l.time)).sort((a, b) => a.time - b.time);

        const points = [];   // one per minute with sales: { time, total }
        const hours = new Map();
        const printedBills = new Set();
        const openCustomers = new Set();
        let total = 0, printed = 0, weight = 0;
        lines.forEach(({ sale, time }) => {
            const amount = num(sale.weight) * num(sale.price_per_kg); // same as the totals of the billing screen
            total += amount;
            weight += num(sale.weight);
            if (sale.bill_printed === 'Y') {
                printed += amount;
                printedBills.add(`${sale.customer_code}|${sale.bill_no}`);
            } else openCustomers.add(sale.customer_code);
            const minute = Math.ceil(time / 60000) * 60000;
            if (points.at(-1)?.time === minute) points.at(-1).total = total;
            else points.push({ time: minute, total });
            const hour = Math.floor((time - day) / HOUR);
            const row = hours.get(hour) || { hour, amount: 0, weight: 0, total: 0 };
            row.amount += amount;
            row.weight += num(sale.weight);
            row.total = total;
            hours.set(hour, row);
        });
        return { points, hours: [...hours.values()], total, printed, weight, bills: printedBills.size, open: openCustomers.size };
    }, [sales, history, day]);

    const { points } = today;
    const hasSales = today.total > 0;
    const height = Math.max(260, Math.min(440, Math.round(width * 0.5)));

    const chart = useMemo(() => {
        if (!hasSales || width < 200) return null;
        const from = Math.floor((points[0].time - 60000 - day) / HOUR) * HOUR + day;
        const end = Math.max(now, points.at(-1).time);
        const to = Math.max(end, from + 2 * HOUR);
        const step = niceStep(today.total);
        const top = Math.ceil(today.total / step) * step;
        const x = (time) => MARGIN.left + ((time - from) / (to - from)) * (width - MARGIN.left - MARGIN.right);
        const y = (amount) => height - MARGIN.bottom - (amount / top) * (height - MARGIN.top - MARGIN.bottom);

        const every = [1, 2, 3, 4, 6].find(h => ((to - from) / HOUR / h) * 62 <= width - MARGIN.left - MARGIN.right) || 8;
        const hourTicks = [];
        for (let t = from; t <= to; t += every * HOUR) hourTicks.push(t);
        const amountTicks = [];
        for (let a = 0; a <= top + step / 2; a += step) amountTicks.push(a);

        // Starts at zero, stays level until the next sale, and runs on to the present time
        const line = [{ time: Math.max(from, points[0].time - 60000), total: 0 }, ...points, { time: end, total: today.total }];
        const path = line.map((p, i) => (i
            ? `H${x(p.time).toFixed(1)}V${y(p.total).toFixed(1)}`
            : `M${x(p.time).toFixed(1)},${y(p.total).toFixed(1)}`)).join('');
        const area = `${path}L${x(end).toFixed(1)},${y(0)}L${x(line[0].time).toFixed(1)},${y(0)}Z`;
        return { from, to, end, x, y, hourTicks, amountTicks, path, area };
    }, [points, hasSales, width, height, now, day, today.total]);

    // The values at the pointer: the total up to then and the sales of that hour so far
    const reading = useMemo(() => {
        if (hover === null || !chart) return null;
        const time = Math.min(Math.max(hover, chart.from), chart.end);
        const at = points.filter(p => p.time <= time).at(-1);
        const hourStart = Math.floor((time - day) / HOUR) * HOUR + day;
        const before = points.filter(p => p.time <= hourStart).at(-1);
        return { time, total: at?.total || 0, inHour: (at?.total || 0) - (before?.total || 0), hourStart };
    }, [hover, chart, points, day]);

    const onMove = (e) => {
        const box = e.currentTarget.getBoundingClientRect();
        const share = (e.clientX - box.left - MARGIN.left) / (width - MARGIN.left - MARGIN.right);
        setHover(chart.from + share * (chart.to - chart.from));
    };
    const onKeyDown = (e) => {
        const move = { ArrowLeft: -10, ArrowRight: 10 }[e.key];
        if (!move) return;
        e.preventDefault();
        setHover(time => Math.min(chart.end, Math.max(chart.from, (time ?? chart.end) + move * 60000)));
    };

    const tipLeft = reading && chart ? chart.x(reading.time) : 0;
    return (
        <div style={{ color: INK }}>
            <style>{'.center-form.behind-graph{display:none !important}'}</style>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '12px', marginBottom: '12px' }}>
                <h2 style={{ fontSize: '20px', fontWeight: 700, margin: 0 }}>
                    {tr('අද විකුණුම්')} <span style={{ color: INK_SOFT, fontSize: '14px', fontWeight: 400 }}><Live>{`${dayOf(now)} · ${clock(now)}`}</Live></span>
                </h2>
                <button type="button" onClick={onClose} className="btn btn-sm btn-outline-light" style={{ whiteSpace: 'nowrap' }}>✕ {tr('බිල් කිරීමට')}</button>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '16px' }}>
                <Tile main label={tr('අද මුළු විකුණුම්')} value={`Rs. ${money.format(today.total)}`} />
                <Tile label={tr('මුද්‍රණය කළ')} value={`Rs. ${money.format(today.printed)}`} count={today.bills} note={tr('බිල්පත් ගණන')} />
                <Tile label={tr('මුද්‍රණය නොකළ')} value={`Rs. ${money.format(today.total - today.printed)}`} count={today.open} note={tr('ගනුදෙනුකරුවන් ගණන')} />
                <Tile label={tr('අද මුළු බර')} value={`${money.format(today.weight)} kg`} />
            </div>

            <div ref={boxRef} style={{ position: 'relative', minHeight: `${height}px` }}>
                {!hasSales && (
                    <div style={{ height: `${height}px`, display: 'grid', placeItems: 'center', border: `1px solid ${GRID}`, borderRadius: '10px', color: INK_SOFT }}>
                        <span key={isLoading ? 'loading' : 'none'}>{isLoading ? 'Loading...' : tr('අද තවම විකුණුම් නොමැත')}</span>
                    </div>
                )}
                {chart && (
                    <svg translate="no" className="notranslate" width={width} height={height} role="img" tabIndex={0} aria-label={`${tr('අද මුළු විකුණුම්')}: Rs. ${money.format(today.total)}`}
                        style={{ display: 'block', touchAction: 'pan-y', outlineOffset: '2px' }}
                        onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} onKeyDown={onKeyDown} onBlur={() => setHover(null)}>
                        {chart.amountTicks.map(a => (
                            <g key={a}>
                                <line x1={MARGIN.left} x2={width - MARGIN.right} y1={chart.y(a)} y2={chart.y(a)} stroke={a === 0 ? '#52514e' : GRID} />
                                <text x={MARGIN.left - 8} y={chart.y(a) + 4} textAnchor="end" fontSize="12" fill={INK_SOFT}>{short.format(a)}</text>
                            </g>
                        ))}
                        <text x={MARGIN.left - 8} y={14} textAnchor="end" fontSize="12" fill={INK_SOFT}>Rs.</text>
                        {chart.hourTicks.map(t => (
                            <text key={t} x={chart.x(t)} y={height - 12} textAnchor="middle" fontSize="12" fill={INK_SOFT}>{hourName(t)}</text>
                        ))}
                        <path d={chart.area} fill={LINE} opacity="0.12" />
                        <path d={chart.path} fill="none" stroke={LINE} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                        <circle cx={chart.x(chart.end)} cy={chart.y(today.total)} r="5" fill={LINE} stroke="#000" strokeWidth="2" />
                        {reading && (
                            <>
                                <line x1={tipLeft} x2={tipLeft} y1={MARGIN.top} y2={height - MARGIN.bottom} stroke={INK_SOFT} />
                                <circle cx={tipLeft} cy={chart.y(reading.total)} r="5" fill={LINE} stroke="#fff" strokeWidth="2" />
                            </>
                        )}
                    </svg>
                )}
                {reading && chart && (
                    <div style={{
                        position: 'absolute', top: 0, pointerEvents: 'none', whiteSpace: 'nowrap', padding: '8px 12px', borderRadius: '8px',
                        background: '#1a1a19', border: '1px solid #52514e', fontSize: '13px', zIndex: 5,
                        ...(tipLeft > width / 2 ? { right: `${width - tipLeft + 12}px` } : { left: `${tipLeft + 12}px` }),
                    }}>
                        <div style={{ color: INK_SOFT }}><Live>{clock(reading.time)}</Live></div>
                        <div style={{ fontSize: '17px', fontWeight: 700 }}><Live>{`Rs. ${money.format(reading.total)}`}</Live></div>
                        <div style={{ color: INK_SOFT }}><span>{tr('මෙම පැයේ')}</span> <Live>{`(${hourName(reading.hourStart)}): Rs. ${money.format(reading.inHour)}`}</Live></div>
                    </div>
                )}
            </div>
            {failed && <p style={{ color: INK_SOFT, fontSize: '13px', marginTop: '8px' }}>{tr('අද දින අවසාන ක්‍රියාවලියට පෙර විකුණුම් ලබා ගත නොහැකි විය.')}</p>}

            {hasSales && (
                <details style={{ marginTop: '14px' }}>
                    <summary style={{ cursor: 'pointer', color: INK_SOFT, fontSize: '14px' }}>{tr('පැය අනුව විකුණුම්')}</summary>
                    <table style={{ width: '100%', marginTop: '8px', fontSize: '14px', fontVariantNumeric: 'tabular-nums' }}>
                        <thead>
                            <tr>
                                <th style={{ textAlign: 'left', padding: '4px', background: '#1a1a19', color: INK }}>{tr('පැය')}</th>
                                <th style={{ textAlign: 'right', padding: '4px', background: '#1a1a19', color: INK }}>{tr('බර (kg)')}</th>
                                <th style={{ textAlign: 'right', padding: '4px', background: '#1a1a19', color: INK }}>{tr('විකුණුම් (Rs.)')}</th>
                                <th style={{ textAlign: 'right', padding: '4px', background: '#1a1a19', color: INK }}>{tr('එතෙක් එකතුව (Rs.)')}</th>
                            </tr>
                        </thead>
                        <tbody translate="no" className="notranslate">
                            {today.hours.map(h => (
                                <tr key={h.hour} style={{ borderBottom: `1px solid ${GRID}` }}>
                                    <td style={{ padding: '4px' }}>{hourName(day + h.hour * HOUR)} – {hourName(day + (h.hour + 1) * HOUR)}</td>
                                    <td style={{ textAlign: 'right', padding: '4px' }}>{money.format(h.weight)}</td>
                                    <td style={{ textAlign: 'right', padding: '4px' }}>{money.format(h.amount)}</td>
                                    <td style={{ textAlign: 'right', padding: '4px' }}>{money.format(h.total)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </details>
            )}
        </div>
    );
};

export default SalesGraph;
