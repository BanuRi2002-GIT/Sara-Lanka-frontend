// මිල එකතුව: pick a supplier code, then an item code, and see that item's sales (today's
// working-day sales, as on the billing screen) added up for each price per kg.
import React, { useEffect, useMemo, useState } from 'react';
import api from '../../api';
import { tr } from '../../i18n';
import { SHOP_NAME } from '../../config/shop';
import { printHtml } from '../../utils/printHtml';

const up = (v) => String(v ?? '').trim().toUpperCase();
const num = (v) => parseFloat(v) || 0;
const money = (n) => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kg = (n) => num(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 3 });

const PriceSummaryModal = ({ isOpen, onClose }) => {
    const [sales, setSales] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [supplier, setSupplier] = useState('');
    const [item, setItem] = useState('');
    const [report, setReport] = useState(null); // { supplier, item, itemName, rows, totals }

    useEffect(() => {
        if (!isOpen) return;
        setSupplier(''); setItem(''); setReport(null); setError('');
        setLoading(true);
        api.get('/sales')
            .then(({ data }) => setSales(data?.sales || data?.data || (Array.isArray(data) ? data : [])))
            .catch((e) => setError(e.response?.data?.message || e.message))
            .finally(() => setLoading(false));
    }, [isOpen]);

    const supplierCodes = useMemo(
        () => [...new Set(sales.map(s => up(s.supplier_code)).filter(Boolean))].sort(),
        [sales]
    );

    const itemOptions = useMemo(() => {
        const map = new Map();
        sales.filter(s => up(s.supplier_code) === supplier).forEach(s => {
            const code = up(s.item_code);
            if (code && !map.has(code)) map.set(code, s.item_name || '');
        });
        return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    }, [sales, supplier]);

    const handleSubmit = (e) => {
        e.preventDefault();
        if (!supplier || !item) return;
        const lines = sales.filter(s => up(s.supplier_code) === supplier && up(s.item_code) === item);
        const byPrice = new Map();
        lines.forEach(s => {
            const price = num(s.price_per_kg);
            const row = byPrice.get(price) || { price, lines: 0, packs: 0, weight: 0, value: 0 };
            row.lines += 1;
            row.packs += parseInt(s.packs) || 0;
            row.weight += num(s.weight);
            row.value += num(s.weight) * price;
            byPrice.set(price, row);
        });
        const rows = [...byPrice.values()].sort((a, b) => b.price - a.price);
        const totals = rows.reduce((t, r) => ({
            lines: t.lines + r.lines, packs: t.packs + r.packs, weight: t.weight + r.weight, value: t.value + r.value,
        }), { lines: 0, packs: 0, weight: 0, value: 0 });
        setReport({
            supplier, item,
            itemName: itemOptions.find(([code]) => code === item)?.[1] || '',
            rows, totals,
            average: totals.weight > 0 ? totals.value / totals.weight : 0,
        });
    };

    const handlePrint = () => {
        if (!report) return;
        const rowsHtml = report.rows.map(r => `
            <tr><td style="text-align:right">${money(r.price)}</td><td style="text-align:center">${r.lines}</td>
            <td style="text-align:center">${r.packs}</td><td style="text-align:right">${kg(r.weight)}</td>
            <td style="text-align:right">${money(r.value)}</td></tr>`).join('');
        printHtml(`<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
            body{font-family:Arial,sans-serif;padding:16px;color:#000} table{width:100%;border-collapse:collapse;font-size:14px}
            th,td{border:1px solid #000;padding:5px 8px} th{background:#eee}
        </style></head><body>
            <h3 style="margin:0 0 4px">${SHOP_NAME} — ${tr("මිල එකතුව")}</h3>
            <div style="margin-bottom:10px">${tr("සැපයුම්කරු")}: <b>${report.supplier}</b> &nbsp; ${tr("භාණ්ඩය")}: <b>${report.item}${report.itemName ? ' - ' + report.itemName : ''}</b> &nbsp; ${new Date().toLocaleDateString('en-GB')}</div>
            <table><thead><tr><th>${tr("මිල (කි.ග්‍රෑ.)")}</th><th>${tr("වාර")}</th><th>${tr("මලු")}</th><th>${tr("බර (kg)")}</th><th>${tr("අගය")}</th></tr></thead>
            <tbody>${rowsHtml}</tbody>
            <tfoot><tr style="font-weight:bold"><td>${tr("එකතුව")}</td><td style="text-align:center">${report.totals.lines}</td>
            <td style="text-align:center">${report.totals.packs}</td><td style="text-align:right">${kg(report.totals.weight)}</td>
            <td style="text-align:right">${money(report.totals.value)}</td></tr></tfoot></table>
            <div style="margin-top:8px">${tr("සාමාන්‍ය මිල")}: <b>${money(report.average)}</b></div>
        </body></html>`);
    };

    if (!isOpen) return null;

    const th = { backgroundColor: '#343a40', color: '#fff', padding: '8px', border: '1px solid #555' };
    const td = { padding: '7px 8px', border: '1px solid #dee2e6', color: '#000' };

    return (
        <div className="modal show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1050 }} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
            <div className={`modal-dialog ${report ? 'modal-lg' : 'modal-md'}`}>
                <div className="modal-content" style={{ borderRadius: '12px', border: 'none', overflow: 'hidden' }}>
                    <div className="modal-header" style={{ backgroundColor: '#A6CAF0' }}>
                        <h5 className="modal-title fw-bold" style={{ color: '#000' }}>{tr("මිල එකතුව")}</h5>
                        <button type="button" className="btn-close" onClick={onClose} />
                    </div>
                    <div className="modal-body" style={{ color: '#000' }}>
                        {!report ? (
                            <form onSubmit={handleSubmit}>
                                {loading && <div className="mb-2">{tr("පූරණය වෙමින්...")}</div>}
                                {error && <div className="alert alert-danger py-2">{error}</div>}
                                <div className="mb-3">
                                    <label className="form-label fw-bold">{tr("සැපයුම්කරු කේතය")}</label>
                                    <select className="form-select" value={supplier} autoFocus
                                        onChange={(e) => { setSupplier(e.target.value); setItem(''); }}>
                                        <option value="">{tr("-- තෝරන්න --")}</option>
                                        {supplierCodes.map(code => <option key={code} value={code}>{code}</option>)}
                                    </select>
                                </div>
                                <div className="mb-3">
                                    <label className="form-label fw-bold">{tr("භාණ්ඩ කේතය")}</label>
                                    <select className="form-select" value={item} disabled={!supplier}
                                        onChange={(e) => setItem(e.target.value)}>
                                        <option value="">{tr("-- තෝරන්න --")}</option>
                                        {itemOptions.map(([code, name]) => <option key={code} value={code}>{code}{name ? ` - ${name}` : ''}</option>)}
                                    </select>
                                </div>
                                {!loading && supplierCodes.length === 0 && !error && (
                                    <div className="text-muted mb-2">{tr("අද විකුණුම් නොමැත")}</div>
                                )}
                                <button type="submit" className="btn btn-primary w-100 fw-bold" disabled={!supplier || !item}>
                                    {tr("වාර්තාව පෙන්වන්න")}
                                </button>
                            </form>
                        ) : (
                            <>
                                <div className="mb-2 fw-bold">
                                    {tr("සැපයුම්කරු")}: {report.supplier} &nbsp;·&nbsp; {tr("භාණ්ඩය")}: {report.item}{report.itemName ? ` - ${report.itemName}` : ''}
                                </div>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.95rem' }}>
                                    <thead>
                                        <tr>
                                            <th style={{ ...th, textAlign: 'right' }}>{tr("මිල (කි.ග්‍රෑ.)")}</th>
                                            <th style={{ ...th, textAlign: 'center' }}>{tr("වාර")}</th>
                                            <th style={{ ...th, textAlign: 'center' }}>{tr("මලු")}</th>
                                            <th style={{ ...th, textAlign: 'right' }}>{tr("බර (kg)")}</th>
                                            <th style={{ ...th, textAlign: 'right' }}>{tr("අගය")}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {report.rows.map(r => (
                                            <tr key={r.price}>
                                                <td style={{ ...td, textAlign: 'right', fontWeight: 'bold' }}>{money(r.price)}</td>
                                                <td style={{ ...td, textAlign: 'center' }}>{r.lines}</td>
                                                <td style={{ ...td, textAlign: 'center' }}>{r.packs}</td>
                                                <td style={{ ...td, textAlign: 'right' }}>{kg(r.weight)}</td>
                                                <td style={{ ...td, textAlign: 'right' }}>{money(r.value)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot>
                                        <tr style={{ backgroundColor: '#e9ecef', fontWeight: 'bold' }}>
                                            <td style={td}>{tr("එකතුව")}</td>
                                            <td style={{ ...td, textAlign: 'center' }}>{report.totals.lines}</td>
                                            <td style={{ ...td, textAlign: 'center' }}>{report.totals.packs}</td>
                                            <td style={{ ...td, textAlign: 'right' }}>{kg(report.totals.weight)}</td>
                                            <td style={{ ...td, textAlign: 'right' }}>{money(report.totals.value)}</td>
                                        </tr>
                                    </tfoot>
                                </table>
                                <div className="mt-2">{tr("සාමාන්‍ය මිල")}: <b>{money(report.average)}</b></div>
                                <div className="d-flex gap-2 mt-3">
                                    <button type="button" className="btn btn-secondary" onClick={() => setReport(null)}>← {tr("ආපසු")}</button>
                                    <button type="button" className="btn btn-success fw-bold" onClick={handlePrint}>🖨️ {tr("මුද්‍රණය")}</button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default PriceSummaryModal;
