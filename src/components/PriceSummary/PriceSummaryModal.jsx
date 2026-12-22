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
        // One group per price per kg (highest first), each with its sale lines and a subtotal
        const byPrice = new Map();
        lines.forEach(s => {
            const price = num(s.price_per_kg);
            const row = byPrice.get(price) || { price, lines: 0, packs: 0, weight: 0, value: 0, sales: [] };
            row.lines += 1;
            row.packs += parseInt(s.packs) || 0;
            row.weight += num(s.weight);
            row.value += num(s.weight) * price;
            row.sales.push({
                date: s.Date ? String(s.Date).slice(0, 10) : (s.created_at ? String(s.created_at).slice(0, 10) : ''),
                billNo: s.bill_no || '-',
                customer: up(s.customer_code) || '-',
                weight: num(s.weight),
                price,
                packs: parseInt(s.packs) || 0,
                value: num(s.weight) * price,
            });
            byPrice.set(price, row);
        });
        const rows = [...byPrice.values()].sort((a, b) => b.price - a.price);
        rows.forEach(r => r.sales.sort((a, b) => String(a.billNo).localeCompare(String(b.billNo), undefined, { numeric: true })));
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

    const COLUMNS = [tr("🗓️ දිනය"), tr("බිල් අංකය"), tr("ගෙණුම්කරු කේතය"), tr("බර (kg)"), tr("මිල (1kg)"), tr("පැක්"), tr("මුළු මුදල (Rs.)")];

    const handlePrint = () => {
        if (!report) return;
        const cell = 'border:1px solid #1e5a14;padding:6px 8px';
        const body = report.rows.map(g => g.sales.map(l => `
            <tr><td style="${cell};text-align:center">${l.date}</td><td style="${cell};text-align:center">${l.billNo}</td>
            <td style="${cell};text-align:center">${l.customer}</td><td style="${cell};text-align:right">${kg(l.weight)}</td>
            <td style="${cell};text-align:right">${money(l.price)}</td><td style="${cell};text-align:right">${l.packs}</td>
            <td style="${cell};text-align:right;font-weight:bold">${money(l.value)}</td></tr>`).join('') + `
            <tr style="background:#e2efda;font-weight:bold"><td colspan="3" style="${cell};text-align:right">${tr("මිල")} ${money(g.price)} ${tr("එකතුව:")}</td>
            <td style="${cell};text-align:right">${kg(g.weight)}</td><td style="${cell}"></td>
            <td style="${cell};text-align:right">${g.packs}</td><td style="${cell};text-align:right">${money(g.value)}</td></tr>`).join('');
        printHtml(`<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
            body{font-family:Arial,sans-serif;padding:16px;color:#000} table{width:100%;border-collapse:collapse;font-size:13px}
        </style></head><body>
            <h3 style="margin:0 0 4px">${SHOP_NAME} — ${tr("මිල එකතුව")}</h3>
            <div style="margin-bottom:10px">${tr("සැපයුම්කරු")}: <b>${report.supplier}</b> &nbsp; ${tr("භාණ්ඩය")}: <b>${report.item}${report.itemName ? ' - ' + report.itemName : ''}</b> &nbsp; ${new Date().toLocaleDateString('en-GB')}</div>
            <table><thead><tr>${COLUMNS.map(c => `<th style="${cell};background:#fff;font-weight:bold;text-align:center">${c}</th>`).join('')}</tr></thead>
            <tbody>${body}</tbody>
            <tfoot><tr style="font-weight:bold;background:#c6e0b4"><td colspan="3" style="${cell};text-align:right">${tr("මුළු එකතුව:")}</td>
            <td style="${cell};text-align:right">${kg(report.totals.weight)}</td><td style="${cell};text-align:right">${money(report.average)}</td>
            <td style="${cell};text-align:right">${report.totals.packs}</td><td style="${cell};text-align:right">${money(report.totals.value)}</td></tr></tfoot></table>
        </body></html>`);
    };

    if (!isOpen) return null;

    // Same look as the GRN sales report: white header, green lines, light grey rows
    const th = { backgroundColor: '#fff', color: '#000', padding: '10px 8px', border: '1px solid #1e5a14', fontWeight: 'bold', textAlign: 'center', whiteSpace: 'nowrap' };
    const td = { padding: '7px 8px', border: '1px solid #1e5a14', color: '#000' };

    return (
        <div className="modal show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1050 }} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
            <div className={`modal-dialog ${report ? 'modal-xl' : 'modal-md'}`}>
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
                                <div style={{ backgroundColor: '#2b5f19', padding: '10px', borderRadius: '6px', overflowX: 'auto' }}>
                                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.95rem', backgroundColor: '#ececec' }}>
                                        <thead>
                                            <tr>{COLUMNS.map(c => <th key={c} style={th}>{c}</th>)}</tr>
                                        </thead>
                                        <tbody>
                                            {report.rows.map(g => (
                                                <React.Fragment key={g.price}>
                                                    {g.sales.map((l, i) => (
                                                        <tr key={i}>
                                                            <td style={{ ...td, textAlign: 'center' }}>{l.date}</td>
                                                            <td style={{ ...td, textAlign: 'center' }}>{l.billNo}</td>
                                                            <td style={{ ...td, textAlign: 'center' }}>{l.customer}</td>
                                                            <td style={{ ...td, textAlign: 'right' }}>{kg(l.weight)}</td>
                                                            <td style={{ ...td, textAlign: 'right' }}>{money(l.price)}</td>
                                                            <td style={{ ...td, textAlign: 'right' }}>{l.packs}</td>
                                                            <td style={{ ...td, textAlign: 'right', fontWeight: 'bold' }}>{money(l.value)}</td>
                                                        </tr>
                                                    ))}
                                                    <tr style={{ backgroundColor: '#e2efda', fontWeight: 'bold' }}>
                                                        <td colSpan={3} style={{ ...td, textAlign: 'right' }}>{tr("මිල")} {money(g.price)} {tr("එකතුව:")}</td>
                                                        <td style={{ ...td, textAlign: 'right' }}>{kg(g.weight)}</td>
                                                        <td style={td}></td>
                                                        <td style={{ ...td, textAlign: 'right' }}>{g.packs}</td>
                                                        <td style={{ ...td, textAlign: 'right' }}>{money(g.value)}</td>
                                                    </tr>
                                                </React.Fragment>
                                            ))}
                                        </tbody>
                                        <tfoot>
                                            <tr style={{ backgroundColor: '#c6e0b4', fontWeight: 'bold' }}>
                                                <td colSpan={3} style={{ ...td, textAlign: 'right' }}>{tr("මුළු එකතුව:")}</td>
                                                <td style={{ ...td, textAlign: 'right' }}>{kg(report.totals.weight)}</td>
                                                <td style={{ ...td, textAlign: 'right' }} title={tr("සාමාන්‍ය මිල")}>{money(report.average)}</td>
                                                <td style={{ ...td, textAlign: 'right' }}>{report.totals.packs}</td>
                                                <td style={{ ...td, textAlign: 'right' }}>{money(report.totals.value)}</td>
                                            </tr>
                                        </tfoot>
                                    </table>
                                </div>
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
