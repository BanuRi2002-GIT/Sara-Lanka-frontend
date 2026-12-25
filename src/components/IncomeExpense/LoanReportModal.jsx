// ණය වාර්තාව (opened from the ආදායම/වියදම dashboard): "ණයට ගත් අයගේ විස්තර සටහන".
// Every customer loan line: ණය කරු | බිල් අංකය | විස්තරය | ලද ණය (paid back, minus) | අලුත් ණය | දිනය | ශේෂය.
// Grouped by customer (A-Z), oldest first, with each customer's running balance
// (loans taken − paid back, the same rule as everywhere else) and a total per customer.
import React, { useEffect, useMemo, useState } from 'react';
import api from '../../api';
import { tr } from '../../i18n';
import { SHOP_NAME } from '../../config/shop';
import { printHtml } from '../../utils/printHtml';

const num = (v) => parseFloat(v) || 0;
const money = (n) => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// 2022-01-03 -> 22/01/03
const shortDate = (v) => {
    const d = String(v || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(2, 4)}/${d.slice(5, 7)}/${d.slice(8, 10)}` : d;
};
const who = (l) => String(l.customer_short_name || '').trim().toUpperCase() || '-';

const LR_CSS = `
.lr-paper { background: #fffef5; color: #000; padding: 18px 22px; font-family: 'Iskoola Pota', 'Noto Sans Sinhala', Arial, sans-serif; }
.lr-shop { font-size: 22px; font-weight: 800; }
.lr-title { font-size: 18px; font-weight: 800; margin: 4px 0 10px; }
.lr-filter { font-size: 14px; margin-bottom: 6px; }
.lr-table { width: 100%; border-collapse: collapse; font-size: 15px; }
.lr-table th { font-weight: 600; text-align: left; padding: 7px 8px; border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; white-space: nowrap; }
.lr-table td { padding: 6px 8px; border-bottom: 1px solid #555; }
.lr-table .r { text-align: right; white-space: nowrap; }
.lr-sub td { font-weight: 700; background: #f1f1e6; border-bottom: 1.5px solid #000; }
.lr-grand td { font-weight: 800; font-size: 16px; border-top: 2px solid #000; border-bottom: 4px double #000; }
`;

const reportHtml = (r) => {
    const body = r.groups.map(g => g.lines.map(l => `
        <tr><td>${esc(g.code)}</td><td>${esc(l.bill_no || '')}</td><td>${esc(l.description || '')}</td>
        <td class="r">${l.paid ? '-' + money(l.paid) : ''}</td><td class="r">${l.taken ? money(l.taken) : ''}</td>
        <td>${esc(shortDate(l.date))}</td><td class="r">${money(l.balance)}</td></tr>`).join('') + `
        <tr class="lr-sub"><td colspan="3">${esc(g.code)} ${esc(tr('එකතුව'))}</td>
        <td class="r">${g.paid ? '-' + money(g.paid) : ''}</td><td class="r">${g.taken ? money(g.taken) : ''}</td>
        <td></td><td class="r">${money(g.taken - g.paid)}</td></tr>`).join('');
    const filter = [
        r.customer ? `${esc(tr('ණය කරු'))}: <b>${esc(r.customer)}</b>` : '',
        r.from || r.to ? `${esc(r.from || '…')} – ${esc(r.to || '…')}` : '',
    ].filter(Boolean).join(' &nbsp; ');
    return `
    <div class="lr-paper">
        <div class="lr-shop">${esc(SHOP_NAME)}</div>
        <div class="lr-title">${esc(tr('ණයට ගත් අයගේ විස්තර සටහන'))}</div>
        ${filter ? `<div class="lr-filter">${filter}</div>` : ''}
        <table class="lr-table">
            <thead><tr>
                <th>${esc(tr('ණය කරු'))}</th><th>${esc(tr('බිල් අංකය'))}</th><th>${esc(tr('විස්තරය'))}</th>
                <th class="r">${esc(tr('ලද ණය'))}</th><th class="r">${esc(tr('අලුත් ණය'))}</th><th>${esc(tr('දිනය'))}</th><th class="r">${esc(tr('ශේෂය'))}</th>
            </tr></thead>
            <tbody>${body || `<tr><td colspan="7" style="text-align:center">${esc(tr('ණය වාර්තා නොමැත'))}</td></tr>`}</tbody>
            ${r.groups.length ? `<tfoot><tr class="lr-grand"><td colspan="3">${esc(tr('මුළු එකතුව'))}</td>
                <td class="r">${r.paid ? '-' + money(r.paid) : ''}</td><td class="r">${money(r.taken)}</td><td></td>
                <td class="r">${money(r.taken - r.paid)}</td></tr></tfoot>` : ''}
        </table>
    </div>`;
};

const LoanReportModal = ({ onClose }) => {
    const [lines, setLines] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [customer, setCustomer] = useState('');
    // Today's lines by default (the working day); choose a date range to see older ones
    const [today, setToday] = useState('');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');

    useEffect(() => {
        // every loan line from the start (the loans endpoint takes a date range)
        api.get('/customers-loans/data', { params: { start_date: '2000-01-01', end_date: '2100-12-31' } })
            .then(({ data }) => {
                setLines((data?.loans || []).filter(l => l.loan_type === 'today' || l.loan_type === 'old'));
                const d = String(data?.settingDate || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
                setToday(d); setFrom(d); setTo(d);
            })
            .catch((e) => setError(e.response?.data?.message || e.message))
            .finally(() => setLoading(false));
    }, []);

    const customers = useMemo(() => [...new Set(lines.map(who))].sort(), [lines]);

    const report = useMemo(() => {
        const byCode = new Map();
        lines.forEach(l => {
            const code = who(l);
            if (customer && code !== customer) return;
            if (!byCode.has(code)) byCode.set(code, []);
            byCode.get(code).push(l);
        });
        let taken = 0, paid = 0;
        const groups = [...byCode.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([code, ls]) => {
            ls.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.created_at || '').localeCompare(String(b.created_at || '')) || a.id - b.id);
            // running balance over all of the customer's lines; the date range only chooses what is shown
            let bal = 0, gTaken = 0, gPaid = 0;
            const shown = [];
            ls.forEach(l => {
                const amount = Math.abs(num(l.amount));
                const t = l.loan_type === 'today' ? amount : 0;
                const p = l.loan_type === 'old' ? amount : 0;
                bal += t - p;
                const d = String(l.date || '').slice(0, 10);
                if ((from && d < from) || (to && d > to)) return;
                gTaken += t; gPaid += p;
                shown.push({ ...l, taken: t, paid: p, balance: bal });
            });
            taken += gTaken; paid += gPaid;
            return { code, lines: shown, taken: gTaken, paid: gPaid };
        }).filter(g => g.lines.length);
        return { groups, taken, paid, customer, from, to };
    }, [lines, customer, from, to]);

    const handlePrint = () => printHtml(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${esc(tr('ණය වාර්තාව'))}</title><style>
        @page { size: A4 portrait; margin: 10mm; } body { margin: 0; } ${LR_CSS} .lr-paper { background: #fff; }
    </style></head><body>${reportHtml(report)}</body></html>`);

    return (
        <div className="lr-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose(); }}>
            <style>{LR_CSS + `
                .lr-overlay { position: fixed; inset: 0; background: rgba(0,0,0,.6); z-index: 3100; display: flex; justify-content: center; align-items: flex-start; padding: 24px 16px; overflow-y: auto; }
                .lr-card { width: min(1150px, 100%); background: #fff; border-radius: 12px; overflow: hidden; box-shadow: 0 20px 60px rgba(0,0,0,.5); }
                .lr-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 12px 16px; background: #1b2433; color: #fff; }
                .lr-head h4 { margin: 0 auto 0 0; font-weight: 700; font-size: 1.2rem; }
                .lr-head select, .lr-head input { padding: 5px 8px; border-radius: 6px; border: 1px solid #94a3b8; font-weight: 600; }
                .lr-head button { padding: 6px 14px; border-radius: 6px; border: 0; font-weight: 700; cursor: pointer; }
                .lr-print { background: #16a34a; color: #fff; }
                .lr-close { background: #475569; color: #fff; }
            `}</style>
            <div className="lr-card">
                <div className="lr-head">
                    <h4>📄 {tr('ණය වාර්තාව')}</h4>
                    <select value={customer} onChange={(e) => setCustomer(e.target.value)} autoFocus>
                        <option value="">{tr('-- සියලුම ණය කරුවන් --')}</option>
                        {customers.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} title={tr('සිට')} />
                    <input type="date" value={to} onChange={(e) => setTo(e.target.value)} title={tr('දක්වා')} />
                    <button type="button" className="lr-close" onClick={() => { setFrom(today); setTo(today); }} title={tr('අද දින පමණක්')}>{tr('අද')}</button>
                    <button type="button" className="lr-close" onClick={() => { setFrom(''); setTo(''); }}>{tr('සියලුම දින')}</button>
                    <button type="button" className="lr-print" onClick={handlePrint} disabled={loading}>🖨️ {tr('මුද්‍රණය')}</button>
                    <button type="button" className="lr-close" onClick={onClose}>✕</button>
                </div>
                {loading ? <div style={{ padding: 24, color: '#000' }}>{tr('පූරණය වෙමින්...')}</div>
                    : error ? <div style={{ padding: 24, color: '#b91c1c' }}>{error}</div>
                        : <div dangerouslySetInnerHTML={{ __html: reportHtml(report) }} />}
            </div>
        </div>
    );
};

export default LoanReportModal;
