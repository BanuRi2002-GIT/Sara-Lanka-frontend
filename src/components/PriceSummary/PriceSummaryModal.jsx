// මිල එකතුව: today's working-day sales (as on the billing screen) added up per item and price per kg.
// Supplier code and item code are both optional:
//   - nothing chosen      → every sale, as "විකුණුම් මිල එකතුවක් ලෙස" (නම | මලු | බැගින් | කිලෝ | අගය)
//   - supplier and/or item → the same table for those sales, with the totals, the commission and
//                            the final total underneath (like the old shop's supplier summary)
import React, { useEffect, useMemo, useState } from 'react';
import api from '../../api';
import { tr } from '../../i18n';
import { SHOP_NAME, BILL_PHONES } from '../../config/shop';
import { printHtml } from '../../utils/printHtml';
import { saleGross, saleCommission } from '../../utils/supplierCommission';

const up = (v) => String(v ?? '').trim().toUpperCase();
const num = (v) => parseFloat(v) || 0;
const money = (n) => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plain = (n) => num(n).toFixed(2); // table cells, as on the old report (155465.00)
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// 2026-12-24 -> 26/12/24
const shortDate = (v) => {
    const d = String(v || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(2, 4)}/${d.slice(5, 7)}/${d.slice(8, 10)}` : d;
};
const pct = (p) => `${Number(p.toFixed(2))}%`;

const REPORT_CSS = `
.ps-paper { background: #fffef5; color: #000; padding: 18px 22px; font-family: 'Iskoola Pota', 'Noto Sans Sinhala', Arial, sans-serif; }
.ps-top { display: flex; justify-content: space-between; align-items: baseline; }
.ps-shop { font-size: 22px; font-weight: 800; }
.ps-date { font-size: 14px; }
.ps-sub { display: flex; gap: 60px; font-weight: 700; margin: 2px 0 6px 14px; font-size: 15px; }
.ps-filter { margin: 0 0 6px 14px; font-size: 14px; }
.ps-table { width: 100%; border-collapse: separate; border-spacing: 0 4px; font-size: 15px; }
.ps-table th { font-weight: 600; text-align: left; padding: 6px 10px; border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; }
.ps-table th:first-child { border-left: 1.5px solid #000; }
.ps-table th:last-child { border-right: 1.5px solid #000; }
.ps-table td { padding: 4px 10px; border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; }
.ps-table td:first-child { border-left: 1.5px solid #000; font-size: 17px; }
.ps-table td:last-child { border-right: 1.5px solid #000; }
.ps-table .r { text-align: right; }
.ps-table th.r { text-align: right; }
.ps-total td { border: 0 !important; font-size: 18px; padding-top: 8px; border-bottom: 4px double #000 !important; }
.ps-sum { width: 62%; margin-left: auto; margin-right: 15%; font-size: 17px; border-collapse: collapse; }
.ps-sum td { padding: 3px 6px; }
.ps-sum .r { text-align: right; }
.ps-final td { border-top: 1.5px solid #000; border-bottom: 4px double #000; font-weight: 700; }
`;

/** One report as HTML: used on screen and for printing, so both look the same */
const reportHtml = (r) => {
    const rows = r.rows.map(x => `
        <tr><td>${esc(x.name)}</td><td class="r">${x.packs}</td><td class="r">${plain(x.price)}</td>
        <td class="r">${plain(x.weight)}</td><td class="r">${plain(x.value)}</td></tr>`).join('');
    const filter = r.filtered
        ? `<div class="ps-filter">${r.supplier ? `${esc(tr('සැපයුම්කරු'))}: <b>${esc(r.supplier)}</b>` : ''}${r.supplier && r.item ? ' &nbsp; ' : ''}${r.item ? `${esc(tr('භාණ්ඩය'))}: <b>${esc(r.item)}${r.itemName ? ' - ' + esc(r.itemName) : ''}</b>` : ''}</div>`
        : '';
    const totals = r.filtered ? `
        <tr class="ps-total"><td></td><td class="r">${r.totals.packs}</td><td></td>
        <td class="r">${money(r.totals.weight)}</td><td class="r">${money(r.totals.value)}</td></tr>` : '';
    const summary = r.filtered ? `
        <table class="ps-sum">
            <tr><td>${esc(tr('එකතුව :'))}</td><td></td><td class="r">${money(r.totals.value)}</td></tr>
            <tr><td>${esc(tr('කොමිස් මුදල :'))}</td><td class="r">${r.commissionPct !== null ? pct(r.commissionPct) : ''}</td><td class="r">${money(r.totals.commission)}</td></tr>
            <tr class="ps-final"><td>${esc(tr('අවසන් එකතුව :'))}</td><td></td><td class="r">${money(r.totals.value - r.totals.commission)}</td></tr>
        </table>` : '';
    return `
    <div class="ps-paper">
        <div class="ps-top"><div class="ps-shop">${esc(SHOP_NAME)}</div><div class="ps-date">${esc(tr('දිනය'))} : ${esc(shortDate(r.date))}</div></div>
        <div class="ps-sub"><span>${esc(tr('විකුණුම් මිල එකතුවක් ලෙස'))}</span><span>${esc(tr('දු.අ'))} :${esc(BILL_PHONES.split(',').join(', '))}</span></div>
        ${filter}
        <table class="ps-table">
            <thead><tr><th>${esc(tr('නම'))}</th><th class="r">${esc(tr('මලු'))}</th><th class="r">${esc(tr('බැගින්'))}</th><th class="r">${esc(tr('කිලෝ'))}</th><th class="r">${esc(tr('අගය'))}</th></tr></thead>
            <tbody>${rows || `<tr><td colspan="5" style="text-align:center">${esc(tr('විකුණුම් නොමැත'))}</td></tr>`}${totals}</tbody>
        </table>
        ${summary}
    </div>`;
};

const PriceSummaryModal = ({ isOpen, onClose }) => {
    const [sales, setSales] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [supplier, setSupplier] = useState('');
    const [item, setItem] = useState('');
    const [report, setReport] = useState(null);

    useEffect(() => {
        if (!isOpen) return;
        setSupplier(''); setItem(''); setReport(null); setError('');
        setLoading(true);
        api.get('/sales')
            .then(({ data }) => setSales(data?.sales || data?.data || (Array.isArray(data) ? data : [])))
            .catch((e) => setError(e.response?.data?.message || e.message))
            .finally(() => setLoading(false));
    }, [isOpen]);

    // Supplier list (narrowed to the chosen item), item list (narrowed to the chosen supplier)
    const supplierCodes = useMemo(
        () => [...new Set(sales.filter(s => !item || up(s.item_code) === item).map(s => up(s.supplier_code)).filter(Boolean))].sort(),
        [sales, item]
    );
    const itemOptions = useMemo(() => {
        const map = new Map();
        sales.filter(s => !supplier || up(s.supplier_code) === supplier).forEach(s => {
            const code = up(s.item_code);
            if (code && !map.has(code)) map.set(code, s.item_name || '');
        });
        return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    }, [sales, supplier]);

    const handleSubmit = (e) => {
        e.preventDefault();
        const lines = sales.filter(s => (!supplier || up(s.supplier_code) === supplier) && (!item || up(s.item_code) === item));
        // One row per item and price per kg: item name A-Z, then price low to high
        const groups = new Map();
        lines.forEach(s => {
            const price = num(s.price_per_kg);
            const key = `${up(s.item_code)}|${price}`;
            const g = groups.get(key) || { name: s.item_name || up(s.item_code), price, packs: 0, weight: 0, value: 0 };
            g.packs += parseInt(s.packs) || 0;
            g.weight += num(s.weight);
            g.value += num(s.weight) * price;
            groups.set(key, g);
        });
        const rows = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || a.price - b.price);
        const totals = {
            packs: rows.reduce((t, r) => t + r.packs, 0),
            weight: rows.reduce((t, r) => t + r.weight, 0),
            value: rows.reduce((t, r) => t + r.value, 0),
            commission: lines.reduce((t, s) => t + saleCommission(s), 0),
        };
        const gross = lines.reduce((t, s) => t + saleGross(s), 0);
        const firstDate = lines.find(s => s.Date)?.Date || sales.find(s => s.Date)?.Date || new Date().toISOString();
        setReport({
            supplier, item,
            itemName: item ? (itemOptions.find(([code]) => code === item)?.[1] || '') : '',
            filtered: !!(supplier || item),
            rows, totals,
            // the commission rate, when one supplier is chosen
            commissionPct: supplier && gross > 0 ? (totals.commission / gross) * 100 : null,
            date: firstDate,
        });
    };

    const handlePrint = () => {
        if (!report) return;
        printHtml(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${esc(tr('මිල එකතුව'))}</title><style>
            @page { size: A4 portrait; margin: 10mm; } body { margin: 0; } ${REPORT_CSS}
            .ps-paper { background: #fff; }
        </style></head><body>${reportHtml(report)}</body></html>`);
    };

    if (!isOpen) return null;

    return (
        <div className="modal show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1050 }} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
            <style>{REPORT_CSS}</style>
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
                                        onChange={(e) => {
                                            const v = e.target.value;
                                            setSupplier(v);
                                            // keep the item only if that supplier sold it
                                            if (v && item && !sales.some(s => up(s.supplier_code) === v && up(s.item_code) === item)) setItem('');
                                        }}>
                                        <option value="">{tr("-- සියලුම --")}</option>
                                        {supplierCodes.map(code => <option key={code} value={code}>{code}</option>)}
                                    </select>
                                </div>
                                <div className="mb-3">
                                    <label className="form-label fw-bold">{tr("භාණ්ඩ කේතය")}</label>
                                    <select className="form-select" value={item} onChange={(e) => setItem(e.target.value)}>
                                        <option value="">{tr("-- සියලුම --")}</option>
                                        {itemOptions.map(([code, name]) => <option key={code} value={code}>{code}{name ? ` - ${name}` : ''}</option>)}
                                    </select>
                                </div>
                                {!loading && sales.length === 0 && !error && (
                                    <div className="text-muted mb-2">{tr("අද විකුණුම් නොමැත")}</div>
                                )}
                                <button type="submit" className="btn btn-primary w-100 fw-bold" disabled={loading}>
                                    {tr("වාර්තාව පෙන්වන්න")}
                                </button>
                            </form>
                        ) : (
                            <>
                                <div style={{ border: '1px solid #ccc', borderRadius: 6, overflowX: 'auto' }}
                                    dangerouslySetInnerHTML={{ __html: reportHtml(report) }} />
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
