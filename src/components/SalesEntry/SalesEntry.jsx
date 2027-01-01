import React, { useState, useEffect, useMemo, useRef, useCallback, lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";
import Select from "react-select";
import Layout from "../Layout/Layout";
import '../../App.css';
import api from "../../api";
import AdminView from "../AdminView";
import { ThermalBillHTML, A4BillHTML } from '../BillTemplates';
import ImagePreviewModal from '../ImagePreviewModal';
import { SHOP_PHONE } from '../../config/shop';
import { BACKEND_URL } from '../../config/paths';
import { printHtml } from '../../utils/printHtml';
import { tr } from '../../i18n';
import SupplierPicker from './SupplierPicker';
import { flushSaleQueue, getSaleQueue, newClientKey } from './saleQueue';
import { mergeSalesChanges } from './salesSync';
import { withRetry, SAVE_TIMEOUT_MS, REFRESH_TIMEOUT_MS } from '../../lib/requests';
import { readMasterList, saveMasterList } from '../../lib/masterCache';

const SalesGraph = lazy(() => import('./SalesGraph')); // today's sales, loaded when it is first opened

const routes = {
    markPrinted: "/sales/mark-printed",
    confirmPrint: "/sales/confirm-print",
    cancelPrint: "/sales/cancel-print",
    getLoanAmount: "/get-loan-amount",
    markAllProcessed: "/sales/mark-all-processed",
    givenAmount: "/sales",
    sales: "/sales",
    salesChanges: "/sales/changes",
    customers: "/customers",
    items: "/items",
    suppliers: "/suppliers",
    getCustomerGivenAmount: "/sales/customer/given-amount",
    bulkUpdateCustomer: "/sales/bulk-update-supplier",
    ttsSpeak: "/tts/speak"
};

const POLL_INTERVAL_MS = 4000;             // what changed on other computers (one small request)
const FULL_REFRESH_MS = 10 * 60 * 1000;    // the complete list, as a safety net
// The sales list from the last visit to this screen, so coming back shows it at once
let lastShownSales = null;

// Printed-bill keys are "CUSTOMERCODE-BILLNO". Customer codes can contain dashes themselves
// (e.g. B-2-6), so split at the LAST dash: "B-2-6-1424" -> ["B-2-6", "1424"]
const splitPrintedKey = (key) => {
    const i = String(key).lastIndexOf('-');
    return i < 0 ? [String(key), ''] : [String(key).slice(0, i), String(key).slice(i + 1)];
};
const LIST_PAGE_SIZE = 150; // long lists show this many rows; "Show more" adds the same again

const UNSAVED_LINES_MESSAGE = tr("සමහර වාර්තා තවම සුරැකී නැත. අන්තර්ජාල සම්බන්ධතාවය පරීක්ෂා කර නැවත උත්සාහ කරන්න.");

const ShowMoreButton = ({ hidden, onClick }) => (
    <button type="button" onClick={onClick} className="w-full py-1 text-xs font-bold" style={{ width: '100%', cursor: 'pointer' }}>
        {tr("තවත් පෙන්වන්න")} ({hidden})
    </button>
);

// --- Sinhala number-to-words + speech announcement for the bill total (F1 print) ---
const numberToSinhalaWords = (num) => {
    const ones = ['', 'එක', 'දෙක', 'තුන', 'හතර', 'පහ', 'හය', 'හත', 'අට', 'නවය'];
    const teens = ['දහය', 'එකොළහ', 'දොළහ', 'දහතුන', 'දාහතර', 'පහළොව්', 'දහසය', 'දාහත', 'දහඅට', 'දහනවය'];
    const tensPrefix = ['', '', 'විසි', 'තිස්', 'හතළිස්', 'පණස්', 'හැට', 'හැත්තෑ', 'අසූ', 'අනූ'];
    const tensStandalone = ['', '', 'විස්ස', 'තිහ', 'හතළිහ', 'පනහ', 'හැට', 'හැත්තෑව', 'අසූව', 'අනූව'];
    const hundredsWord = ['', 'එකසිය', 'දෙසිය', 'තුන්සිය', 'හාරසිය', 'පන්සිය', 'හයසිය', 'හත්සිය', 'අටසිය', 'නවසිය'];

    const twoDigits = (n) => {
        if (n === 0) return '';
        if (n < 10) return ones[n];
        if (n < 20) return teens[n - 10];
        const t = Math.floor(n / 10);
        const o = n % 10;
        return o === 0 ? tensStandalone[t] : tensPrefix[t] + ones[o];
    };

    const threeDigits = (n) => {
        const h = Math.floor(n / 100);
        const rest = n % 100;
        const parts = [];
        if (h > 0) parts.push(hundredsWord[h]);
        if (rest > 0) parts.push(twoDigits(rest));
        return parts.join(' ');
    };

    const groupWords = (n, suffix) => (n > 0 ? `${threeDigits(n)} ${suffix}` : '');

    let n = Math.round(Math.abs(num));
    if (n === 0) return 'බිංදුව';

    const crore = Math.floor(n / 10000000); n %= 10000000;
    const lakh = Math.floor(n / 100000); n %= 100000;
    const thousand = Math.floor(n / 1000); n %= 1000;
    const rest = n;

    const parts = [];
    if (crore > 0) parts.push(groupWords(crore, 'කෝටි'));
    if (lakh > 0) parts.push(groupWords(lakh, 'ලක්ෂ'));
    if (thousand > 0) parts.push(groupWords(thousand, 'දහස්'));
    if (rest > 0) parts.push(threeDigits(rest));

    return parts.join(' ').trim();
};

// Fetches Sinhala speech audio from the backend (Google Cloud TTS proxy, cached server-side
// by text) once, then plays that single clip back-to-back `times` times.
const speakSinhalaBillTotal = async (amount, times = 3) => {
    const words = numberToSinhalaWords(amount);
    const text = `බිල්පත් එකතුව රුපියල් ${words} යි`;
    try {
        const res = await api.post(routes.ttsSpeak, { text }, { background: true, timeout: 15000 });
        const audioContent = res.data?.audioContent;
        if (!audioContent) throw new Error("No audio returned from TTS endpoint");
        const audioSrc = `data:audio/mp3;base64,${audioContent}`;

        for (let i = 0; i < times; i++) {
            await new Promise((resolve) => {
                const audioEl = new Audio(audioSrc);
                audioEl.onended = resolve;
                audioEl.onerror = resolve;
                audioEl.play().catch(resolve);
            });
        }
    } catch (e) {
        console.warn("Sinhala bill total announcement failed:", e);
    }
};

// --- Sub-Components  ---
const BreakdownDisplay = ({ sale, formatDecimal }) => {
    if (!sale?.breakdown_history) return null;
    let history = [];
    try {
        history = typeof sale.breakdown_history === 'string' ? JSON.parse(sale.breakdown_history) : sale.breakdown_history;
    } catch (e) { return null; }
    if (!Array.isArray(history) || history.length < 2) return null;

    return (
        <div className="mt-4 p-3 bg-white rounded-lg border-2 border-blue-500 shadow-sm" style={{ width: '450px', margin: '10px auto' }}>
            <div style={{ maxHeight: '150px' }}>
                <table className="w-full text-xs text-black" style={{ marginTop: "-6px" }}>
                    <thead>
                        <tr className="text-gray-500 border-b">
                            <th className="text-left py-1">{tr("(වේලාව)")}</th>
                            <th className="text-right py-1">{tr("(බර)")}</th>
                            <th className="text-right py-1">{tr("(මලු)")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {history.map((entry, i) => (
                            <tr key={i} className="border-b border-gray-50 last:border-0">
                                <td className="py-1 text-white">{entry.time}</td>
                                <td className="py-1 text-right font-bold text-white">{formatDecimal(entry.weight)} kg</td>
                                <td className="py-1 text-right font-bold text-white">{entry.packs}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <div className="mt-2 pt-1 border-t-2 border-blue-200 text-right font-black text-sm text-black">
                Total: {formatDecimal(sale.weight)}kg / {sale.packs}p
            </div>
        </div>
    );
};

//customer list section
const saleTimestamp = (sale) => sale.timestamp || sale.created_at || sale.date || sale.id;

// Every bill of the sidebar with its sales, built in one pass over the list
const buildPrintedBills = (allSales, isCashFilterActive) => {
    // Ticked: only credit bills ('Y'); unticked: only the others ('N')
    const wantedCredit = isCashFilterActive ? 'Y' : 'N';
    const bills = new Map();
    allSales.forEach(sale => {
        if (!sale.bill_no) return;
        const key = `${sale.customer_code}-${sale.bill_no}`;
        let bill = bills.get(key);
        if (!bill) {
            bill = { customerCode: sale.customer_code, billNo: sale.bill_no, sales: [], isShown: false };
            bills.set(key, bill);
        }
        bill.sales.push(sale);
        if (sale.bill_printed === 'Y' && sale.credit_transaction === wantedCredit) bill.isShown = true;
    });
    return [...bills.values()]
        .filter(bill => bill.isShown)
        .sort((a, b) => (parseInt(b.billNo) || 0) - (parseInt(a.billNo) || 0));
};

const buildUnprintedBills = (allSales) => {
    const bills = new Map();
    allSales.forEach(sale => {
        if ((sale.bill_printed && sale.bill_printed !== 'N') || sale._printing) return;
        let bill = bills.get(sale.customer_code);
        if (!bill) {
            bill = { customerCode: sale.customer_code, billNo: null, sales: [], latest: null };
            bills.set(sale.customer_code, bill);
        }
        bill.sales.push(sale);
        // Only held lines ('N') put a customer on the list; new ones are still on the screen
        if (sale.bill_printed === 'N') {
            const time = new Date(saleTimestamp(sale)).getTime();
            if (bill.latest === null || time > bill.latest) bill.latest = time;
        }
    });
    return [...bills.values()]
        .filter(bill => bill.latest !== null)
        .sort((a, b) => b.latest - a.latest);
};

const CustomerList = React.memo(({ type, searchQuery, onSearchChange, selectedPrintedCustomer, selectedUnprintedCustomer, handleCustomerClick, allSales, isCashFilterActive, toggleCashFilter }) => {
    const [shownCount, setShownCount] = useState(LIST_PAGE_SIZE);

    const bills = useMemo(
        () => (type === "printed" ? buildPrintedBills(allSales, !!isCashFilterActive) : buildUnprintedBills(allSales)),
        [allSales, type, isCashFilterActive]
    );

    // The search looks through every bill, not only the ones shown
    const matchingBills = useMemo(() => {
        if (!searchQuery) return bills;
        const query = searchQuery.toLowerCase();
        return bills.filter(bill => bill.customerCode.toLowerCase().startsWith(query)
            || (type === "printed" && bill.billNo.toString().toLowerCase().startsWith(query)));
    }, [bills, searchQuery, type]);

    const displayItems = matchingBills.slice(0, shownCount);
    const isSelected = (item) => type === "printed" ? selectedPrintedCustomer === `${item.customerCode}-${item.billNo}` : selectedUnprintedCustomer === item.customerCode;

    return (
        <div className="w-full shadow-xl rounded-xl overflow-y-auto border border-black" style={{ backgroundColor: "#A6CAF0", maxHeight: "80.5vh", overflowY: "auto" }}>
            <div style={{ backgroundColor: "#000080" }} className="p-1 rounded-t-xl">
                <div className="flex items-center justify-center gap-2 mb-1">
                    <h2 className="font-bold text-white whitespace-nowrap" style={{ fontSize: '14px' }}>
                        {type === "printed" ? tr("මුද්‍රණය කළ") : tr("මුද්‍රණය නොකළ")}
                    </h2>

                    {/* Only show the checkbox for the "printed" column */}
                    {type === "printed" && (
                        <div onClick={() => toggleCashFilter()} className="cursor-pointer transition-all border border-white rounded" style={{ width: '18px', height: '18px', backgroundColor: isCashFilterActive ? '#2563eb' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginLeft: '90px', marginTop: '-22px' }}>
                            {isCashFilterActive && <span style={{ color: 'white', fontSize: '12px', fontWeight: 'bold' }}>✓</span>}
                        </div>
                    )}
                </div>

                <input
                    type="text"
                    name={`sidebar-search-${type}`}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={`${tr("සෙවීම")} ${type === "printed" ? tr("බිල්පත් අංකය/කේතය...") : tr("ගනුදෙනු කේතය...")}`}
                    value={searchQuery}
                    onChange={(e) => onSearchChange(e.target.value.toUpperCase())}
                    className="px-4 py-0.5 border rounded-xl focus:ring-2 focus:ring-blue-300 uppercase block mx-auto"
                    style={{ width: '169px' }}
                />
            </div>
            <div className="py-1">
                {displayItems.length === 0 ? (<p className="text-gray-700 p-2 text-center text-xs">{tr("වාර්තා නොමැත.")}</p>) : (
                    <ul className="flex flex-col px-1">
                        {displayItems.map((item) => {
                            const { customerCode, sales: billSales } = item;
                            // customer_code-bill_no in the printed section, without the total amount
                            const displayText = type === "printed" ? `${customerCode}-${item.billNo}` : customerCode;
                            const isItemSelected = isSelected(item);
                            // Remove the total amount from button text
                            const buttonText = displayText.replace(/\n/g, ' ');

                            return (
                                <li key={type === "printed" ? `${item.customerCode}-${item.billNo}` : item.customerCode} className="flex">
                                    <button
                                        onClick={() => handleCustomerClick(type, customerCode, item.billNo || null, billSales)}
                                        className={`py-1 mb-2 rounded-xl border ${isItemSelected ? "border-blue-600" : "bg-gray-50 hover:bg-gray-100 border-gray-200"}`}
                                        style={isItemSelected ? { backgroundColor: '#93C5FD', paddingLeft: '05px', width: '280px', textAlign: 'left' } : { paddingLeft: '1px', width: '280px', textAlign: 'left' }}
                                    >
                                        <span
                                            style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textAlign: 'inherit', width: '100%' }}
                                            className={`font-semibold ${isItemSelected ? 'text-black' : 'text-gray-700'}`}
                                        >
                                            {buttonText}
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                        {matchingBills.length > displayItems.length && (
                            <li><ShowMoreButton hidden={matchingBills.length - displayItems.length} onClick={() => setShownCount(count => count + LIST_PAGE_SIZE)} /></li>
                        )}
                    </ul>
                )}
            </div>
        </div>
    );
});

const ItemSummary = ({ sales }) => {

    const formatWeight = (value) => {
        if (!value) return "0";
        const num = parseFloat(value);
        return num % 1 === 0 ? num.toString() : num.toFixed(1);
    };

    const formatPacks = (value) => {
        if (!value) return "0";
        return parseInt(value).toString();
    };

    const summary = useMemo(() => {
        const result = {};
        sales.forEach(sale => {
            const itemName = sale.item_name || 'Unknown';
            if (!result[itemName]) result[itemName] = { totalWeight: 0, totalPacks: 0 };
            result[itemName].totalWeight += parseFloat(sale.weight) || 0;
            result[itemName].totalPacks += parseInt(sale.packs) || 0;
        });
        return result;
    }, [sales]);

    if (Object.keys(summary).length === 0) return null;

    const items = Object.entries(summary);

    const rows = [];
    for (let i = 0; i < items.length; i += 3) {
        rows.push(items.slice(i, i + 3));
    }

    return (
        <div style={{
            width: '100%',
            backgroundColor: '#ffffff',
            color: '#000000',
            fontFamily: "'Segoe UI', Tahoma",
            marginTop: '10px'
        }}>
            <div style={{
                textAlign: 'center',
                marginBottom: '10px'
            }}>
                <span style={{ fontSize: '18px', fontWeight: '800' }}>Item Summary</span>
            </div>

            {rows.map((row, rowIndex) => (
                <div
                    key={rowIndex}
                    style={{
                        display: 'flex',
                        gap: '10px',
                        marginBottom: '5px',
                        backgroundColor: '#ffffff'
                    }}
                >
                    {row.map(([itemName, data]) => (
                        <div key={itemName} style={{ flex: 1 }}>

                            {/* Compact format */}
                            <span style={{
                                fontSize: '16px',
                                fontWeight: '700',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                display: 'block'
                            }}>
                                {itemName}: {formatWeight(data.totalWeight)}kg/{formatPacks(data.totalPacks)}p
                            </span>

                        </div>
                    ))}

                    {row.length < 3 &&
                        Array.from({ length: 3 - row.length }).map((_, idx) => (
                            <div key={idx} style={{ flex: 1 }} />
                        ))
                    }
                </div>
            ))}
        </div>
    );
};


const SalesSummaryFooter = ({ sales, formatDecimal }) => {
    const totals = useMemo(() => {
        return sales.reduce((acc, s) => {
            const weight = parseFloat(s.weight) || 0;
            const price = parseFloat(s.price_per_kg) || 0;
            acc.billTotal += (weight * price);
            return acc;
        }, { billTotal: 0 });
    }, [sales]);

    const finalPayable = totals.billTotal;

    return (
        <div className="sales-totals-bar flex flex-row flex-nowrap items-center justify-between w-full p-2 mt-2 rounded-xl border-2 border-blue-500 bg-gray-900 text-white font-bold shadow-lg overflow-hidden">
            <div className="flex items-center gap-4 px-3 border-r border-gray-700 flex-1 justify-center">
                <span className="text-gray-400 uppercase text-[10px] whitespace-nowrap">{tr("එකතුව:")}</span>
                <span className="text-white text-sm whitespace-nowrap" style={{ marginLeft: '6px' }}>
                    {formatDecimal(totals.billTotal)}
                </span>

            </div>
            <div className="flex flex-row items-center whitespace-nowrap px-4 border-r border-gray-700 h-full ml-auto" style={{ transform: 'translateY(-24px)' }}>
                <span className="text-gray-400 uppercase text-[10px] mr-2" style={{ marginLeft: '480px' }}>{tr("ගෙවිය:")}</span>
                <span className="font-bold text-sm text-yellow-400" style={{ marginLeft: '6px' }}>{formatDecimal(finalPayable)}</span>
            </div>
        </div>
    );
};

// --- Main Export Component ---
// Hoisted to module scope so it keeps a stable identity across SalesEntry re-renders.
// Defined inside SalesEntry, the 5s sales poll made React remount it on every render,
// wiping the typed customer code and stealing focus from the input.
const ContextMenu = React.memo(({ show, onClose, onUpdate, selectionCriteria, selectedCount }) => {
    const [localCustomerCode, setLocalCustomerCode] = React.useState('');

    React.useEffect(() => {
        if (show) {
            setLocalCustomerCode('');
        }
    }, [show]);

    const handleInputChange = (e) => {
        const value = e.target.value.toUpperCase();
        setLocalCustomerCode(value);
    };

    const handleUpdate = () => {
        if (localCustomerCode.trim()) {
            onUpdate(localCustomerCode.trim().toUpperCase());
            setLocalCustomerCode('');
        } else {
            alert("Please enter a customer code");
        }
    };

    const handleClose = () => {
        setLocalCustomerCode('');
        onClose();
    };

    if (!show) return null;

    return (
        <>
            {/* Backdrop Overlay */}
            <div
                style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: 'rgba(0, 0, 0, 0.5)',
                    backdropFilter: 'blur(4px)',
                    zIndex: 9999
                }}
                onClick={handleClose}
            />

            {/* Modal Container */}
            <div
                style={{
                    position: 'fixed',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    backgroundColor: '#ffffff',
                    borderRadius: '16px',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                    zIndex: 10000,
                    width: '90%',
                    maxWidth: '450px',
                    maxHeight: '90vh',
                    overflow: 'auto'
                }}
                onClick={(e) => e.stopPropagation()}
            >
                <style>{`
                @keyframes fadeIn { 
                    from { opacity: 0; } 
                    to { opacity: 1; } 
                } 
                .modal-button { 
                    transition: all 0.2s ease; 
                    cursor: pointer; 
                } 
                .modal-button:hover { 
                    transform: translateY(-1px); 
                    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15); 
                } 
                .modal-button:active { 
                    transform: translateY(0); 
                }
            `}</style>

                {/* Header with Icon */}
                <div style={{
                    background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                    padding: '12px 20px',
                    borderTopLeftRadius: '16px',
                    borderTopRightRadius: '16px',
                    color: 'white'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{
                            width: '32px',
                            height: '32px',
                            background: 'rgba(255, 255, 255, 0.2)',
                            borderRadius: '8px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '16px'
                        }}>
                            ⚡
                        </div>
                        <div>
                            <h2 style={{
                                margin: 0,
                                fontSize: '16px',
                                fontWeight: 'bold',
                                letterSpacing: '-0.5px'
                            }}>
                                Bulk Update Customer
                            </h2>
                            <p style={{
                                margin: '2px 0 0 0',
                                fontSize: '11px',
                                opacity: 0.9
                            }}>
                                Update multiple customer codes at once
                            </p>
                        </div>
                    </div>
                </div>

                {/* Content */}
                <div style={{ padding: '16px 20px' }}>
                    {/* Selection Criteria Card */}
                    {selectionCriteria && (
                        <div style={{
                            background: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)',
                            borderRadius: '10px',
                            padding: '10px 12px',
                            marginBottom: '16px',
                            border: '1px solid #fbbf24'
                        }}>
                            <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                marginBottom: '8px'
                            }}>
                                <span style={{ fontSize: '14px' }}>📋</span>
                                <span style={{
                                    fontWeight: 'bold',
                                    fontSize: '11px',
                                    color: '#92400e',
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.5px'
                                }}>
                                    Current Selection
                                </span>
                            </div>

                            <div style={{ display: 'grid', gap: '6px' }}>
                                <div style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    padding: '6px 8px',
                                    background: 'white',
                                    borderRadius: '6px'
                                }}>
                                    <span style={{ fontSize: '11px', color: '#78350f' }}>Customer:</span>
                                    <span style={{
                                        fontWeight: 'bold',
                                        fontSize: '12px',
                                        color: '#92400e',
                                        fontFamily: 'monospace'
                                    }}>
                                        {selectionCriteria.customer_code}
                                    </span>
                                </div>

                                <div style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    padding: '6px 8px',
                                    background: 'white',
                                    borderRadius: '6px'
                                }}>
                                    <span style={{ fontSize: '11px', color: '#78350f' }}>Item:</span>
                                    <span style={{
                                        fontWeight: 'bold',
                                        fontSize: '12px',
                                        color: '#92400e',
                                        fontFamily: 'monospace'
                                    }}>
                                        {selectionCriteria.item_code}
                                    </span>
                                </div>

                                <div style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    padding: '6px 8px',
                                    background: '#000080',
                                    borderRadius: '6px',
                                    color: 'white'
                                }}>
                                    <span style={{ fontSize: '11px' }}>Selected:</span>
                                    <span style={{
                                        fontWeight: 'bold',
                                        fontSize: '14px'
                                    }}>
                                        {selectedCount || 0}
                                    </span>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Input Field */}
                    <div style={{ marginBottom: '20px' }}>
                        <label style={{
                            display: 'block',
                            marginBottom: '6px',
                            fontWeight: '600',
                            fontSize: '12px',
                            color: '#374151'
                        }}>
                            ✏️ New Customer Code
                        </label>
                        <input
                            type="text"
                            value={localCustomerCode}
                            onChange={handleInputChange}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleUpdate();
                                }
                            }}
                            style={{
                                width: '100%',
                                padding: '10px 12px',
                                border: '2px solid #e5e7eb',
                                borderRadius: '10px',
                                fontSize: '13px',
                                fontWeight: '500',
                                transition: 'all 0.2s ease',
                                outline: 'none',
                                boxSizing: 'border-box',
                                fontFamily: 'monospace'
                            }}
                            onFocus={(e) => {
                                e.target.style.borderColor = '#667eea';
                                e.target.style.boxShadow = '0 0 0 3px rgba(102, 126, 234, 0.1)';
                            }}
                            onBlur={(e) => {
                                e.target.style.borderColor = '#e5e7eb';
                                e.target.style.boxShadow = 'none';
                            }}
                            autoFocus
                            placeholder="e.g., CUST001"
                        />
                    </div>

                    {/* Primary Action Button */}
                    <button
                        onClick={handleUpdate}
                        className="modal-button"
                        style={{
                            width: '100%',
                            padding: '12px',
                            background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                            color: 'white',
                            border: 'none',
                            borderRadius: '10px',
                            cursor: 'pointer',
                            fontWeight: 'bold',
                            fontSize: '14px',
                            marginBottom: '0'
                        }}
                    >
                        🚀 Update {selectedCount || 0} Record{selectedCount !== 1 ? 's' : ''}
                    </button>
                </div>

                {/* Footer with Close Button */}
                <div style={{
                    padding: '12px 20px',
                    background: '#f9fafb',
                    borderBottomLeftRadius: '16px',
                    borderBottomRightRadius: '16px',
                    borderTop: '1px solid #e5e7eb',
                    display: 'flex',
                    justifyContent: 'flex-end'
                }}>
                    <button
                        onClick={handleClose}
                        style={{
                            padding: '6px 16px',
                            background: 'transparent',
                            border: '1px solid #e5e7eb',
                            borderRadius: '6px',
                            color: '#6b7280',
                            fontSize: '12px',
                            cursor: 'pointer',
                            transition: 'all 0.2s ease',
                            fontWeight: '500'
                        }}
                        onMouseEnter={(e) => {
                            e.target.style.background = '#f3f4f6';
                            e.target.style.borderColor = '#d1d5db';
                        }}
                        onMouseLeave={(e) => {
                            e.target.style.background = 'transparent';
                            e.target.style.borderColor = '#e5e7eb';
                        }}
                    >
                        Cancel (ESC)
                    </button>
                </div>
            </div>
        </>
    );
});

// One shared formatter: creating an Intl.NumberFormat per call was the most expensive part of
// re-rendering the tables on every keystroke.
const decimalFormatter = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatDecimal = (value) => decimalFormatter.format(Number(value || 0));

const initialFormData = { customer_code: "", customer_name: "", supplier_code: "", code: "", item_code: "", item_name: "", weight: "", price_per_kg: "", pack_due: "", total: "", packs: "", given_amount: "", pack_cost: "", telephone_no: "", };
const fieldOrder = ["telephone_no", "customer_code_input", "customer_code_select", "supplier_code", "item_code_select", "weight", "price_per_kg_grid_item", "packs"];
const skipMap = { telephone_no: "customer_code_input", customer_code_input: "supplier_code", customer_code_select: "supplier_code", given_amount: "supplier_code", supplier_code: "item_code_select", item_code_select: "weight", price_per_kg: "packs", price_per_kg_grid_item: "packs", packs: null };

export default function SalesEntry({ printMode: propPrintMode = 'thermal', setPrintMode: propSetPrintMode }) {
    const [localPrintMode, setLocalPrintMode] = useState(propPrintMode || 'thermal');

    // Use propPrintMode if available, otherwise use local state
    const printMode = propPrintMode || localPrintMode;
    const setPrintMode = propSetPrintMode || setLocalPrintMode;
    // True until the first load of sales data finishes (drives the records table's loading row)
    const [isLoadingAllSales, setIsLoadingAllSales] = useState(!lastShownSales);
    // Last printed bill's final total, persisted in localStorage so it survives reloads/navigation
    const [lastPrintedBill, setLastPrintedBill] = useState(() => {
        try {
            const saved = localStorage.getItem('lastPrintedBill');
            return saved ? JSON.parse(saved) : null;
        } catch (e) {
            return null;
        }
    });
    const refs = {
        telephone_no: useRef(null), customer_code_input: useRef(null), customer_code_select: useRef(null), given_amount: useRef(null),
        supplier_code: useRef(null), item_code_select: useRef(null), item_name: useRef(null),
        weight: useRef(null), price_per_kg: useRef(null), packs: useRef(null), total: useRef(null),
        price_per_kg_grid_item: useRef(null),
    };
    const adminViewRef = useRef(null);
    // ?view=graph (button in the top bar): today's sales graph instead of the billing form
    const [searchParams, setSearchParams] = useSearchParams();
    const showGraph = searchParams.get('view') === 'graph';
    const closeGraph = () => setSearchParams({}, { replace: true });
    const graphWasOpenRef = useRef(showGraph);
    useEffect(() => {
        if (graphWasOpenRef.current && !showGraph) refs.customer_code_input.current?.focus();
        graphWasOpenRef.current = showGraph;
    }, [showGraph]);
    // New bill lines wait in this queue and are saved many at a time (see saleQueue.js)
    const saleQueue = useMemo(() => getSaleQueue(), []);
    const [isSavingDelayed, setIsSavingDelayed] = useState(false);
    const [rejectedLines, setRejectedLines] = useState([]); // messages of lines the server refused
    // Tracks in-flight edit requests so printing (F1) can wait for them to land
    // before snapshotting what to print.
    const pendingSaveRequestsRef = useRef([]);
    const savedIdByTempIdRef = useRef(new Map()); // waiting row's temporary id -> id of its saved record (null: refused)
    const heldTempIdsRef = useRef(new Set());     // waiting rows put on hold (F5) before they were saved
    const holdsRunningRef = useRef(0);
    const holdChainRef = useRef(Promise.resolve());
    const printingIdsRef = useRef(new Set());     // records of bills being printed right now
    const printsRunningRef = useRef(0);
    const printChainRef = useRef(Promise.resolve());
    const salesAsOfRef = useRef(null);            // server time of the last sales refresh
    const lastFullRefreshRef = useRef(0);

    const [state, setState] = useState({
        allSales: lastShownSales || [], selectedPrintedCustomer: null, selectedUnprintedCustomer: null, editingSaleId: null,
        searchQueries: { printed: "", unprinted: "", farmerPrinted: "", farmerUnprinted: "" }, errors: {}, loanAmount: 0, isManualClear: false,
        isSubmitting: false, formData: initialFormData, packCost: 0, customerSearchInput: "", itemSearchInput: "",
        supplierSearchInput: "", currentBillNo: null, isLoading: false, customers: readMasterList('customers'), items: readMasterList('items'), suppliers: readMasterList('suppliers'),
        isPrinting: false, billSize: '3inch', priceManuallyChanged: false,
        gridPricePerKg: "", selectedSaleForBreakdown: null, showSavePhoneButton: false, isTelephoneValid: false,
        currentUser: null, bulkUpdateCustomerCode: "",
        isGivenAmountManuallyTouched: false, filterOnlyCash: false, customerProfilePic: null, supplierProfilePic: null, customerNameDisplay: "", supplierNameDisplay: "", isImageModalOpen: false, selectedImageData: { profile: null, nic_front: null, nic_back: null, title: "" }, selectedSalesIds: [], selectionCriteria: null, isBulkUpdateModalOpen: false, bulkUpdateSupplierCode: "", bulkUpdateContextMenu: { x: 0, y: 0, show: false }, isBulkPrintEnabled: true, showBillPreview: false,
    });

    const setFormData = (updater) => setState(prev => ({ ...prev, formData: typeof updater === 'function' ? updater(prev.formData) : updater }));
    const updateState = (updates) => setState(prev => ({ ...prev, ...updates }));

    const { allSales, customerSearchInput, selectedPrintedCustomer, selectedUnprintedCustomer, editingSaleId,
        searchQueries, errors, loanAmount, isManualClear, formData, packCost, isLoading, customers,
        items, suppliers, isPrinting, billSize, gridPricePerKg, selectedSaleForBreakdown, currentUser,
    } = state;

    // --- Single source of truth for the sales list ---
    // allSalesRef always holds the latest list, even between a setState and the next render,
    // so async handlers (F1/F5/save callbacks) never work from a stale closure snapshot.
    const allSalesRef = useRef(allSales);
    allSalesRef.current = allSales;
    useEffect(() => { lastShownSales = allSales.filter(s => !s._pending && !s._printing); }, [allSales]);
    // Bumped on every local change to the list; a poll response that started before a local
    // change is discarded so it can't wipe out a record that was just saved/printed.
    const localSalesVersionRef = useRef(0);
    const commitAllSales = (updater) => {
        const next = typeof updater === 'function' ? updater(allSalesRef.current) : updater;
        allSalesRef.current = next;
        localSalesVersionRef.current += 1;
        setState(prev => ({ ...prev, allSales: next }));
    };

    // Newest-first view for the records table, without disturbing the original array's order

    // Add this function to combine sales records for bulk printing
    // Add this function to combine sales records for bulk printing
    const combineSalesForPrinting = (salesData) => {
        const combinedMap = new Map();

        salesData.forEach(sale => {
            // Create a unique key based on supplier_code, item_code, and price_per_kg
            const key = `${sale.supplier_code}|${sale.item_code}|${sale.price_per_kg}`;

            if (combinedMap.has(key)) {
                // Combine existing record with new one
                const existing = combinedMap.get(key);

                // Check if CustomerPackCost is the same
                const existingPackCost = parseFloat(existing.CustomerPackCost) || 0;
                const newPackCost = parseFloat(sale.CustomerPackCost) || 0;

                // If pack costs are different, we should NOT combine
                if (existingPackCost !== newPackCost) {
                    console.warn(`Different CustomerPackCost for key ${key}: ${existingPackCost} vs ${newPackCost}`);
                    // Add a new entry with a modified key including pack cost
                    const newKey = `${key}|${newPackCost}`;
                    if (!combinedMap.has(newKey)) {
                        combinedMap.set(newKey, {
                            ...sale,
                            original_ids: [sale.id]
                        });
                    } else {
                        const existingAlt = combinedMap.get(newKey);
                        existingAlt.weight = (parseFloat(existingAlt.weight) || 0) + (parseFloat(sale.weight) || 0);
                        existingAlt.packs = (parseInt(existingAlt.packs) || 0) + (parseInt(sale.packs) || 0);
                        existingAlt.total = existingAlt.weight * (parseFloat(sale.price_per_kg) || 0);
                        existingAlt.CustomerPackCost = newPackCost;
                        existingAlt.original_ids.push(sale.id);
                    }
                    return;
                }

                // If pack costs are the same, combine weights and packs
                const newWeight = (parseFloat(existing.weight) || 0) + (parseFloat(sale.weight) || 0);
                const newPacks = (parseInt(existing.packs) || 0) + (parseInt(sale.packs) || 0);
                const newTotal = newWeight * (parseFloat(sale.price_per_kg) || 0);

                combinedMap.set(key, {
                    ...existing,
                    weight: newWeight,
                    packs: newPacks,
                    total: newTotal,
                    CustomerPackCost: existingPackCost,
                    original_ids: [...(existing.original_ids || [existing.id]), sale.id]
                });
            } else {
                // Add new record
                combinedMap.set(key, {
                    ...sale,
                    original_ids: [sale.id]
                });
            }
        });

        // Convert map back to array
        return Array.from(combinedMap.values());
    };
    //functions related to multiselect and bulk update
    const toggleSaleSelection = (saleId, e) => {
        if (e) {
            e.stopPropagation();
            e.preventDefault();
        }

        const saleToSelect = displayedSales.find(s => s.id === saleId);
        if (!saleToSelect || saleToSelect._pending) return;

        const isCurrentlySelected = state.selectedSalesIds.includes(saleId);

        if (isCurrentlySelected) {
            setState(prev => {
                const newSelectedIds = prev.selectedSalesIds.filter(id => id !== saleId);
                return {
                    ...prev,
                    selectedSalesIds: newSelectedIds,
                    selectionCriteria: newSelectedIds.length === 0 ? null : prev.selectionCriteria
                };
            });
            return;
        }

        // Any record can be selected; criteria just records the first selection for the bulk-update modal header
        setState(prev => ({
            ...prev,
            selectedSalesIds: [...prev.selectedSalesIds, saleId],
            selectionCriteria: prev.selectionCriteria || {
                customer_code: saleToSelect.customer_code,
                item_code: saleToSelect.item_code
            }
        }));
    };

    // Select-all checkbox: ticks/unticks every record currently shown in the table
    const toggleSelectAllSales = () => {
        const allDisplayedSelected = displayedSales.length > 0 && displayedSales.every(s => state.selectedSalesIds.includes(s.id));
        if (allDisplayedSelected) {
            setState(prev => ({ ...prev, selectedSalesIds: [], selectionCriteria: null }));
            return;
        }
        const first = displayedSales[0];
        setState(prev => ({
            ...prev,
            selectedSalesIds: displayedSales.filter(s => !s._pending).map(s => s.id),
            selectionCriteria: prev.selectionCriteria || { customer_code: first.customer_code, item_code: first.item_code }
        }));
    };
    useEffect(() => {
        const handleEsc = (e) => {
            if (e.key === 'Escape' && state.bulkUpdateContextMenu.show) {
                closeContextMenu();
            }
        };
        window.addEventListener('keydown', handleEsc);
        return () => window.removeEventListener('keydown', handleEsc);
    }, [state.bulkUpdateContextMenu.show]);

    // Handle right-click on selected records on bulk update
    const handleRightClick = (e, sale) => {
        e.preventDefault();
        e.stopPropagation();
        if (sale?._pending) return;

        const isSelected = state.selectedSalesIds.includes(sale.id);

        if (!isSelected) {
            setState(prev => ({
                ...prev,
                selectedSalesIds: [...prev.selectedSalesIds, sale.id],
                selectionCriteria: prev.selectionCriteria || {
                    customer_code: sale.customer_code,
                    item_code: sale.item_code
                }
            }));
        }

        setState(prev => ({
            ...prev,
            bulkUpdateContextMenu: {
                show: true,
                x: e.clientX,
                y: e.clientY
            },
            bulkUpdateCustomerCode: ""  // ← CHANGED
        }));
    };
    const handleBulkUpdateCustomer = async (newCustomerCode) => {
        const customerCodeToUpdate = newCustomerCode || state.bulkUpdateCustomerCode;
        const finalCustomerCode = customerCodeToUpdate.trim().toUpperCase();

        if (!finalCustomerCode) {
            alert("Please enter a customer code");
            return;
        }

        if (state.selectedSalesIds.length === 0) {
            alert("No sales selected");
            return;
        }

        try {
            updateState({ isSubmitting: true });

            // Same endpoint the Supplier Report bulk edit uses; it updates customer_code
            // when given only that field. (POST /sales/bulk-update-customer 404s on the live server.)
            await api.put(routes.bulkUpdateCustomer, {
                transaction_ids: state.selectedSalesIds,
                customer_code: finalCustomerCode
            });

            // Full page refresh
            window.location.reload();
        } catch (error) {
            console.error("Bulk update error:", error);
            const data = error.response?.data;
            const reason = data?.errors ? Object.values(data.errors).flat().join('\n') : (data?.message || data?.error || error.message);
            alert("Failed to update customer codes:\n" + reason);
            updateState({ isSubmitting: false });
        }
    };

    // Handle bulk update submission
    const handleBulkUpdateSupplier = async (newSupplierCode) => {
        // Use the passed parameter instead of state
        const supplierCodeToUpdate = newSupplierCode || state.bulkUpdateSupplierCode;
        const finalSupplierCode = supplierCodeToUpdate.trim().toUpperCase();

        if (!finalSupplierCode) {
            alert("Please enter a supplier code");
            return;
        }

        if (state.selectedSalesIds.length === 0) {
            alert("No sales selected");
            return;
        }

        try {
            // Show loading state
            updateState({ isSubmitting: true });

            // Send bulk update request
            const response = await api.post('/sales/bulk-update-supplier', {
                sale_ids: state.selectedSalesIds,
                supplier_code: finalSupplierCode
            });

            if (response.data.success) {
                // Update local state with new supplier codes
                const updatedSales = response.data.sales || [];
                const updatedSalesMap = {};
                updatedSales.forEach(sale => {
                    updatedSalesMap[sale.id] = sale;
                });

                commitAllSales(prev => prev.map(s => updatedSalesMap[s.id] ? updatedSalesMap[s.id] : s));
                updateState({
                    selectedSalesIds: [], // Clear selection after update
                    bulkUpdateContextMenu: { show: false, x: 0, y: 0 },
                    bulkUpdateSupplierCode: "", // Reset
                    isSubmitting: false
                });
                fetchSalesOnly();

            } else {
                throw new Error(response.data.message || "Update failed");
            }
        } catch (error) {
            console.error("Bulk update error:", error);
            alert("Failed to update supplier codes. Please try again.");
            updateState({ isSubmitting: false });
        }
    };

    // Close context menu
    const closeContextMenu = () => {
        setState(prev => ({
            ...prev,
            bulkUpdateContextMenu: { show: false, x: 0, y: 0 },
            bulkUpdateSupplierCode: "",
            bulkUpdateCustomerCode: ""
        }));
    };
    //End of functions releated to multiselect and bulk update

    const { newSales, printedSales, unprintedSales } = useMemo(() => ({
        // _printing: the bill is on its way to the printer, so it is no longer on the screen
        newSales: allSales.filter(s => s.id && !s._printing && s.bill_printed !== 'Y' && s.bill_printed !== 'N'),
        printedSales: allSales.filter(s => s.bill_printed === 'Y'),
        unprintedSales: allSales.filter(s => !s._printing && (s.bill_printed === 'N' || !s.bill_printed || s.bill_printed === ''))
    }), [allSales]);

    const filterCustomers = (sales, query) => {
        const allCustomers = [...new Set(sales.map(s => s.customer_code))];
        if (!query) return allCustomers;
        const lowerQuery = query.toLowerCase();
        return allCustomers.filter(code => code.toLowerCase().includes(lowerQuery));
    };

    const unprintedCustomers = useMemo(() => filterCustomers(unprintedSales, searchQueries.unprinted), [unprintedSales, searchQueries.unprinted]);

    const displayedSales = useMemo(() => {
        let sales = newSales;

        if (selectedUnprintedCustomer) {
            // Filter by customer code for unprinted records
            sales = [...sales, ...unprintedSales.filter(s => s.customer_code === selectedUnprintedCustomer)];
        }
        else if (selectedPrintedCustomer) {
            if (selectedPrintedCustomer.includes('-')) {
                // Split the key "CODE-BILLNO" and filter by both fields
                const [cCode, bNo] = splitPrintedKey(selectedPrintedCustomer);
                sales = [...sales, ...printedSales.filter(s =>
                    s.customer_code === cCode && String(s.bill_no) === String(bNo)
                )];
            } else {
                // Fallback for single code selection
                sales = [...sales, ...printedSales.filter(s => s.customer_code === selectedPrintedCustomer)];
            }
        }

        // A customer's open lines are in both lists above: show and total each line once,
        // as the printed bill does
        const seenIds = new Set();
        return sales.slice().reverse().filter(s => {
            if (seenIds.has(s.id)) return false;
            seenIds.add(s.id);
            return true;
        });
    }, [newSales, unprintedSales, printedSales, selectedUnprintedCustomer, selectedPrintedCustomer]);

    const allDisplayedSelected = displayedSales.length > 0 && displayedSales.every(s => state.selectedSalesIds.includes(s.id));
    // Customers/items across every ticked record, for the bulk-update modal's "Current Selection" card
    const selectedSalesSummary = useMemo(() => {
        const selected = displayedSales.filter(s => state.selectedSalesIds.includes(s.id));
        if (selected.length === 0) return null;
        const unique = (key) => [...new Set(selected.map(s => s[key]).filter(Boolean))].join(', ');
        return { customer_code: unique('customer_code'), item_code: unique('item_code') };
    }, [displayedSales, state.selectedSalesIds]);
    const autoCustomerCode = useMemo(() => displayedSales.length > 0 && !isManualClear ? displayedSales[0].customer_code || "" : "", [displayedSales, isManualClear]);
    const currentBillNo = useMemo(() => {
        if (selectedPrintedCustomer && selectedPrintedCustomer.includes('-')) return splitPrintedKey(selectedPrintedCustomer)[1] || "N/A";
        if (selectedPrintedCustomer) return printedSales.find(s => s.customer_code === selectedPrintedCustomer)?.bill_no || "N/A";
        return "";
    }, [selectedPrintedCustomer, printedSales]);


    // The loan total of the customer on screen. Only the latest customer's answer is shown; an older one
    // arriving late is ignored. A bill sent to the printer keeps its own `loan`, even when the screen
    // has moved on to the next customer.
    const loanRef = useRef({ code: '', amount: 0, load: null });
    const loanTimerRef = useRef(null);
    const startLoan = (customerCode) => {
        clearTimeout(loanTimerRef.current);
        const loan = { code: customerCode || '', amount: 0, request: null };
        loan.load = () => {
            if (!loan.code) return Promise.resolve(0);
            loan.request ??= (async () => {
                try {
                    const response = await api.post(routes.getLoanAmount, { customer_short_name: loan.code }, { timeout: 8000 });
                    loan.amount = parseFloat(response.data.total_loan_amount) || 0;
                } catch { /* no loan amount: shown as 0 */ }
                if (loanRef.current === loan) updateState({ loanAmount: loan.amount });
                return loan.amount;
            })();
            return loan.request;
        };
        loanRef.current = loan;
        return loan;
    };
    const cancelLoanRequest = () => { startLoan(''); };
    const fetchLoanAmount = (customerCode) => {
        const loan = startLoan(customerCode);
        if (!customerCode) { updateState({ loanAmount: 0 }); return Promise.resolve(0); }
        return loan.load();
    };
    // While a customer code is being typed: one request when the typing pauses, not one per letter
    const fetchLoanAmountWhileTyping = (customerCode) => {
        if (!customerCode) return fetchLoanAmount("");
        const loan = startLoan(customerCode);
        loanTimerRef.current = setTimeout(loan.load, 300);
    };

    // First list from the server, plus what the server doesn't know yet: rows added while it was
    // loading and the waiting lines of the save queue.
    const [shownFromLastVisit] = useState(() => new Set((lastShownSales || []).map(s => s.id)));
    const showLoadedSales = (salesData) => {
        commitAllSales(prev => {
            const loadedIds = new Set(salesData.map(s => s.id));
            // Rows shown from the last visit that the server no longer lists are gone, not new
            const addedMeanwhile = prev.filter(s => !loadedIds.has(s.id) && !shownFromLastVisit.has(s.id));
            const shownIds = new Set(addedMeanwhile.map(s => s.id));
            const waiting = saleQueue.lines.filter(line => !shownIds.has(line.tempId)).map(line => line.row);
            return [...salesData, ...addedMeanwhile, ...waiting];
        });
    };

    const fetchInitialData = async () => {
        try {
            const userData = JSON.parse(localStorage.getItem('user'));
            // Lines left from before a reload may already have reached the server. Settle them before
            // asking for the list, or they would show twice: as a saved and as a waiting row.
            const loadSales = async () => {
                await flushSaleQueue(3000);
                return withRetry(() => api.get(routes.sales, { timeout: 60000 }));
            };
            updateState({ currentUser: userData });
            // The lists are shown from this computer's copy at once and refreshed here, each on its own:
            // a slow one does not hold up the others
            const refreshMaster = async (name) => {
                const { data } = await withRetry(() => api.get(routes[name]), { tries: 3, delayMs: 1500 });
                const list = data.data || data[name] || data || [];
                if (!Array.isArray(list)) return;
                saveMasterList(name, list);
                updateState({ [name]: list });
            };
            ['customers', 'items', 'suppliers'].forEach(name => refreshMaster(name)
                .catch(() => updateState({ errors: { form: 'Failed to load data. Check console.' } })));

            const resSales = await loadSales();
            salesAsOfRef.current = resSales.data.as_of || null;
            lastFullRefreshRef.current = Date.now();
            const salesData = resSales.data.data || resSales.data.sales || resSales.data || [];
            showLoadedSales(Array.isArray(salesData) ? salesData : []);
            updateState({ isLoading: false });
        } catch {
            updateState({ errors: { form: 'Failed to load data. Check console.' } });
            if (!lastShownSales?.length) showLoadedSales([]); // lines still waiting to be saved stay visible
        } finally {
            setIsLoadingAllSales(false);
            // Lines left from before the page was closed or reloaded
            saleQueue.flush();
        }
    };

    // Lightweight refresh of just the sales list (used for real-time sidebar sync, no full page reload).
    // Skipped while the tab is hidden, a save is waiting or running, or the print window is open, so
    // it never competes with the requests the cashier is actually waiting on. One at a time.
    // If the list was changed locally while this request was in flight (a save, print or F5),
    // the response is older than what is on screen, so it is dropped; the next poll catches up.
    const refreshInFlightRef = useRef(false);
    const fetchSalesOnly = async () => {
        const busy = () => saleQueue.isBusy || holdsRunningRef.current > 0 || printsRunningRef.current > 0 || pendingSaveRequestsRef.current.length > 0;
        if (refreshInFlightRef.current || document.hidden || busy()) return;

        refreshInFlightRef.current = true;
        const versionAtStart = localSalesVersionRef.current;
        const changedHere = () => localSalesVersionRef.current !== versionAtStart || holdsRunningRef.current > 0 || printsRunningRef.current > 0;
        const show = (next) => {
            allSalesRef.current = next;
            setState(prev => ({ ...prev, allSales: next }));
        };
        try {
            // Usual case: ask only for what changed since the last refresh, a few hundred bytes
            if (salesAsOfRef.current && Date.now() - lastFullRefreshRef.current < FULL_REFRESH_MS) {
                const { data } = await api.get(routes.salesChanges, { params: { since: salesAsOfRef.current }, timeout: REFRESH_TIMEOUT_MS });
                if (changedHere()) return;
                const merged = mergeSalesChanges(allSalesRef.current, data);
                if (merged) {
                    salesAsOfRef.current = data.as_of;
                    if (merged !== allSalesRef.current) show(merged);
                    return;
                }
                // null: the server has records this screen does not know: read the complete list
            }
            const { data } = await api.get(routes.sales, { timeout: 60000 });
            if (changedHere()) return;
            const salesData = data.data || data.sales || data || [];
            if (!Array.isArray(salesData)) return;
            salesAsOfRef.current = data.as_of || null;
            lastFullRefreshRef.current = Date.now();
            show(mergeSalesChanges(allSalesRef.current, { ids: salesData.map(s => s.id), changed: salesData }));
        } catch (error) {
            console.error("Failed to refresh sales data:", error);
            if (error.response) salesAsOfRef.current = null; // refused by the server: next time the complete list
        } finally {
            refreshInFlightRef.current = false;
        }
    };

    // Live sidebars: a bill printed, held or entered on another computer shows up within this time
    useEffect(() => {
        const interval = setInterval(fetchSalesOnly, POLL_INTERVAL_MS);
        return () => clearInterval(interval);
    }, []);

    // Results of the save queue
    useEffect(() => {
        setIsSavingDelayed(saleQueue.delayed);
        saleQueue.setListener({
            onDelayed: setIsSavingDelayed,
            onResults: ({ saved, rejected }) => {
                // Put each saved record in the place of its pending row. Lines the server merged
                // come back as one record, so it can take the place of several rows.
                const saleById = new Map();
                const saleIdByTempId = new Map();
                saved.forEach(({ line, sale }) => {
                    if (sale) {
                        let row = sale;
                        // Put on hold (F5) while it was being saved: it stays in the unprinted list
                        if (heldTempIdsRef.current.delete(line.tempId) && sale.bill_printed !== 'Y') row = { ...row, bill_printed: 'N' };
                        // Its bill is being printed: it stays off the screen
                        if (printingIdsRef.current.has(line.tempId)) { printingIdsRef.current.add(sale.id); row = { ...row, _printing: true }; }
                        saleById.set(sale.id, row);
                    }
                    saleIdByTempId.set(line.tempId, sale?.id ?? null);
                });
                rejected.forEach(({ line }) => saleIdByTempId.set(line.tempId, null));
                saleIdByTempId.forEach((saleId, tempId) => savedIdByTempIdRef.current.set(tempId, saleId));

                commitAllSales(prev => {
                    const next = [];
                    const placed = new Set();
                    prev.forEach(row => {
                        if (saleIdByTempId.has(row.id)) {
                            const saleId = saleIdByTempId.get(row.id);
                            if (saleId !== null && !placed.has(saleId)) {
                                placed.add(saleId);
                                next.push(saleById.get(saleId));
                            }
                        } else if (!saleById.has(row.id)) {
                            next.push(row);
                        }
                    });
                    return next;
                });

                if (rejected.length > 0) {
                    setRejectedLines(prev => [...prev, ...rejected.map(({ line, error }) => {
                        const { customer_code, supplier_code, item_code, weight } = line.payload;
                        return `${customer_code} / ${supplier_code} / ${item_code} / ${weight}kg: ${error}`;
                    })]);
                }
            },
        });
        return () => {
            saleQueue.setListener(null);
            saleQueue.flush();
        };
    }, []);

    useEffect(() => {
        if (displayedSales.length > 0) {
            const totals = displayedSales.reduce((acc, s) => {
                const weight = parseFloat(s.weight) || 0;
                const price = parseFloat(s.price_per_kg) || 0;
                const packs = parseFloat(s.packs) || 0;
                const pCost = 0; // pack cost is no longer charged
                const pLabour = 0; // කුලිය is no longer charged
                acc.billTotal += (weight * price);
                acc.totalBagPrice += (packs * pCost);
                acc.totalLabour += (packs * pLabour);
                return acc;
            }, { billTotal: 0, totalBagPrice: 0, totalLabour: 0 });
            const calculatedFinal = totals.billTotal + totals.totalBagPrice;
            //  setFormData(prev => prev.given_amount === null || prev.given_amount === "" ? { ...prev, given_amount: calculatedFinal.toFixed(2) } : prev);
        } else {
            setFormData(prev => ({ ...prev, given_amount: "" }));
        }
    }, [displayedSales]);
    useEffect(() => {
        // Determine the code to search for: manually entered, phone-matched, or sidebar-selected
        const code = formData.customer_code || autoCustomerCode;

        if (code && customers.length > 0) {
            const customer = customers.find(c =>
                String(c.short_name).toUpperCase() === String(code).toUpperCase()
            );

            if (customer) {
                const baseUrl = BACKEND_URL;
                let fileName = customer.profile_pic;
                let fullPath = null;

                if (fileName) {
                    if (fileName.startsWith('http')) {
                        fullPath = fileName;
                    } else {
                        const cleanFileName = fileName.replace('public/', '');
                        const subPath = cleanFileName.includes('customers')
                            ? cleanFileName
                            : `customers/${cleanFileName}`;

                        fullPath = `${baseUrl}/storage/${subPath}`;
                    }
                }

                updateState({
                    customerProfilePic: fullPath,
                    customerNameDisplay: customer.name || ""
                });
            } else {
                updateState({ customerProfilePic: null, customerNameDisplay: "" });
            }
        } else {
            updateState({ customerProfilePic: null, customerNameDisplay: "" });
        }
    }, [formData.customer_code, autoCustomerCode, customers]);
    // useEffect to fetch Supplier profile pic
    useEffect(() => {
        const code = formData.supplier_code;
        if (code && suppliers.length > 0) {
            const supplier = suppliers.find(s =>
                String(s.code).toUpperCase() === String(code).toUpperCase()
            );

            if (supplier) {
                // Root path where the 'storage' symlink is located
                const baseUrl = BACKEND_URL;
                let fileName = supplier.profile_pic;

                let fullPath = null;

                if (fileName) {
                    if (fileName.startsWith('http')) {
                        // Use directly if it's already a full URL
                        fullPath = fileName;
                    } else {
                        // Check if 'suppliers/profiles' is already in the filename string from DB
                        // If not, we manually add it to match your folder structure
                        const subPath = fileName.includes('suppliers/profiles')
                            ? fileName.replace('public/', '')
                            : `suppliers/profiles/${fileName.replace('public/', '')}`;

                        fullPath = `${baseUrl}/storage/${subPath}`;
                    }
                }

                updateState({
                    supplierProfilePic: fullPath,
                    supplierNameDisplay: supplier.name || ""
                });
            } else {
                updateState({ supplierProfilePic: null, supplierNameDisplay: "" });
            }
        } else {
            updateState({ supplierProfilePic: null, supplierNameDisplay: "" });
        }
    }, [formData.supplier_code, suppliers]);
    useEffect(() => {
        const w = parseFloat(formData.weight) || 0;
        const p = parseFloat(formData.price_per_kg) || 0;
        const packs = parseInt(formData.packs) || 0;
        const packDue = parseFloat(formData.pack_due) || 0;
        const total = (w * p);
        setFormData(prev => ({ ...prev, total: Number(total.toFixed(2)) }));
        if (!state.priceManuallyChanged) updateState({ gridPricePerKg: formData.price_per_kg });
    }, [formData.weight, formData.price_per_kg, formData.packs, formData.pack_due]);

    useEffect(() => {
        const handleWindowFocus = () => {
            fetchSalesOnly();
        };
        window.addEventListener('focus', handleWindowFocus);
        return () => window.removeEventListener('focus', handleWindowFocus);
    }, []);

    useEffect(() => { fetchInitialData(); refs.customer_code_input.current?.focus(); }, []);

    const handleKeyDown = async (e, currentFieldName) => {
        if (e.key === "Enter") {
            e.preventDefault();

            // 1. Handle Given Amount
            if (currentFieldName === "given_amount") {
                const success = await handleSubmitGivenAmount(e);
                if (success) {
                    handlePrintAndClear();
                }
                return;
            }

            // 2. PACKS is the last field - Submit form when Enter pressed on packs
            if (currentFieldName === "packs") {
                await handleSubmit(e);
                return;
            }

            // 3. Logic for TELEPHONE input
            if (currentFieldName === "telephone_no") {
                updateState({ showSavePhoneButton: false });
                refs.customer_code_input.current?.focus();
                return;
            }

            // 4. Logic for CUSTOMER CODE input
            if (currentFieldName === "customer_code_input") {
                const code = (formData.customer_code || autoCustomerCode).trim().toUpperCase();

                // IF EMPTY: Smoothly pass the cursor forward to supplier_code anyway
                if (!code) {
                    refs.supplier_code.current?.focus();
                    return;
                }

                // If filled, process profile mappings normally
                const match = customers.find(c => String(c.short_name).toUpperCase() === code);
                if (match) {
                    setFormData(prev => ({ ...prev, customer_name: match.name || "" }));
                    fetchLoanAmount(code);
                }

                refs.supplier_code.current?.focus();
                return;
            }

            // 5. Logic for SUPPLIER CODE input
            if (currentFieldName === "supplier_code") {
                // IF EMPTY or filled: Pass focus seamlessly to item selection container
                if (refs.item_code_select.current) {
                    refs.item_code_select.current.focus();
                }
                return;
            }

            // 6. Logic for ITEM SELECT
            if (currentFieldName === "item_code_select") {
                // IF EMPTY or filled: Move straight into the weight input box
                if (refs.weight.current) {
                    refs.weight.current.focus();
                    refs.weight.current.select();
                }
                return;
            }

            // 7. Logic for WEIGHT field (The Hard Boundary Stop)
            if (currentFieldName === "weight") {
                const weightValue = formData.weight?.trim();

                // STOP RIGHT HERE: If weight is completely blank, enforce input
                if (!weightValue) {
                    updateState({ errors: { form: tr("කරුණාකර බර ඇතුළත් කරන්න") } });
                    refs.weight.current?.focus();
                    refs.weight.current?.select();
                    return; // Enforces the hold at the weight field
                }

                // Enforce correct value formatting
                const weightNum = parseFloat(weightValue);
                if (isNaN(weightNum) || weightNum <= 0) {
                    updateState({ errors: { form: tr("කරුණාකර වලංගු බරක් ඇතුළත් කරන්න") } });
                    refs.weight.current?.focus();
                    refs.weight.current?.select();
                    return;
                }

                // SUCCESS: If a correct weight value exists, step to the price element
                if (refs.price_per_kg_grid_item.current) {
                    refs.price_per_kg_grid_item.current.focus();
                    refs.price_per_kg_grid_item.current.select();
                }
                return;
            }

            // 8. Logic for PRICE field
            if (currentFieldName === "price_per_kg_grid_item") {
                if (refs.packs.current) {
                    refs.packs.current.focus();
                    refs.packs.current.select();
                }
                return;
            }

            // 10. Fallback standard positioning loop
            let nextFieldName = skipMap[currentFieldName];

            if (!nextFieldName && currentFieldName !== "packs") {
                const currentIndex = fieldOrder.indexOf(currentFieldName);
                let nextIndex = currentIndex + 1;
                while (nextIndex < fieldOrder.length &&
                    ["customer_code_select", "item_name"].includes(fieldOrder[nextIndex])) {
                    nextIndex++;
                }
                nextFieldName = nextIndex < fieldOrder.length ? fieldOrder[nextIndex] : null;
            }

            if (nextFieldName) {
                const nextRef = refs[nextFieldName];
                if (nextRef?.current) {
                    nextRef.current.focus();
                    if (!nextFieldName.includes("select")) nextRef.current.select();
                }
            }
        }
    };

    const salesTotal = displayedSales.reduce((sum, s) => sum + ((parseFloat(s.weight) || 0) * (parseFloat(s.price_per_kg) || 0)), 0);
    const totalSalesValue = salesTotal; // pack cost is no longer charged

    const handleInputChange = (field, value) => {
        if (field === 'price_per_kg') {
            setFormData(prev => ({ ...prev, [field]: value }));
            updateState({ priceManuallyChanged: true, gridPricePerKg: value });
        } else if (field === 'price_per_kg_grid_item') {
            setFormData(prev => ({ ...prev, 'price_per_kg': value }));
            updateState({ gridPricePerKg: value, priceManuallyChanged: false });
        } else {
            setFormData(prev => ({ ...prev, [field]: value }));
        }

        if (field === 'customer_code') {
            const trimmedValue = value.trim();
            updateState({ isManualClear: value === '' });
            const matchingCustomer = unprintedCustomers.find(code => code.toLowerCase() === trimmedValue.toLowerCase());

            if (matchingCustomer) updateState({ selectedUnprintedCustomer: matchingCustomer, selectedPrintedCustomer: null });
            else if (selectedUnprintedCustomer) updateState({ selectedUnprintedCustomer: null });

            if (!trimmedValue) {
                updateState({ loanAmount: 0 });
                setFormData(prev => ({ ...prev, given_amount: "" }));
            }

            const customer = customers.find(c => c.short_name === value);
            const firstSale = allSales.find(s => s.customer_code === trimmedValue);
            const givenAmount = firstSale?.given_amount || "";
            setFormData(prev => ({ ...prev, customer_name: customer?.name || "", given_amount: givenAmount }));
            fetchLoanAmountWhileTyping(trimmedValue);

            // Check if both conditions are met to show the save button
            const telephoneNo = formData.telephone_no || "";
            const hasValidPhone = telephoneNo.length === 10 && /^\d+$/.test(telephoneNo);
            updateState({
                showSavePhoneButton: value.trim().length > 0 && hasValidPhone
            });
        }

        if (field === 'telephone_no') {
            // Check if phone number has exactly 10 digits
            const isValidPhone = value.length === 10 && /^\d+$/.test(value);
            updateState({ isTelephoneValid: isValidPhone });

            // Show save button only if customer code is filled AND phone number has 10 digits
            const customerCode = formData.customer_code || autoCustomerCode;
            updateState({
                showSavePhoneButton: customerCode.trim().length > 0 && isValidPhone
            });
        }

        if (field === 'supplier_code') setFormData(prev => ({ ...prev, supplier_code: value }));
        if (field === "given_amount") {
            updateState({ isGivenAmountManuallyTouched: true });
        }
    };
    const handleItemSelect = (selectedOption) => {
        if (selectedOption) {
            const { item } = selectedOption;
            const fetchedPackDue = 0; // කුලිය is no longer charged
            const fetchedPackCost = 0; // pack cost is no longer charged

            // Grab instant values from input references to bypass React state sync lags
            const liveWeightVal = refs.weight.current ? refs.weight.current.value : formData.weight;
            const livePacksVal = refs.packs.current ? refs.packs.current.value : formData.packs;

            const parsedWeight = parseFloat(liveWeightVal) || 0;
            const parsedPacks = parseInt(livePacksVal) || 0;

            // Update form data synchronously with new item codes AND live grid values
            setFormData(prev => ({
                ...prev,
                item_code: item.no,
                item_name: item.type,
                pack_due: fetchedPackDue,
                weight: liveWeightVal,
                packs: livePacksVal
            }));

            updateState({
                packCost: fetchedPackCost,
                itemSearchInput: "",
                gridPricePerKg: formData.price_per_kg || ""
            });

            refs.weight.current?.focus();
        } else {
            setFormData(prev => ({
                ...prev,
                item_code: "",
                item_name: "",
                pack_due: ""
            }));
            updateState({ packCost: 0, itemSearchInput: "" });
        }
    };

    const handleCustomerSelect = (selectedOption) => {
        const short = selectedOption ? selectedOption.value : "";
        const customer = customers.find(x => String(x.short_name) === String(short));
        updateState({ selectedUnprintedCustomer: unprintedCustomers.includes(short) ? short : null, selectedPrintedCustomer: null, customerSearchInput: "" });
        const existingGivenAmount = allSales.find(s => s.customer_code === short)?.given_amount || "";
        setFormData(prev => ({ ...prev, customer_code: short || "", customer_name: customer?.name || "", given_amount: existingGivenAmount }));
        fetchLoanAmount(short);
        updateState({ isManualClear: false });
        refs.price_per_kg.current?.focus();
        refs.price_per_kg.current?.select();
    };
    //function to display customer image
    const handleImageClick = (entityType) => {
        const code = entityType === 'customer' ? (formData.customer_code || autoCustomerCode) : formData.supplier_code;
        const list = entityType === 'customer' ? customers : suppliers;

        const person = list.find(p =>
            String(entityType === 'customer' ? p.short_name : p.code).toUpperCase() === String(code).toUpperCase()
        );

        if (person) {
            updateState({
                isImageModalOpen: true,
                selectedImageData: {
                    profile: entityType === 'customer' ? state.customerProfilePic : state.supplierProfilePic,
                    nic_front: person.nic_front,
                    nic_back: person.nic_back,
                    title: person.name || code,
                    type: entityType // <--- ADD THIS LINE
                }
            });
        }
    };

    const handleEditClick = (sale) => {
        // A row still being saved has no real id yet — send it now; it becomes editable once saved
        if (sale?._pending) {
            saleQueue.flush();
            return;
        }
        // If same record clicked again → clear fields EXCEPT customer/contact fields
        if (state.editingSaleId === sale.id) {
            setFormData((prev) => ({
                ...prev,
                customer_code: sale.customer_code || "",
                customer_name: sale.customer_name || "",
                telephone_no: prev.telephone_no || "",
                supplier_code: "",
                item_code: "",
                item_name: "",
                weight: "",
                price_per_kg: "",
                pack_due: "",
                total: "",
                packs: ""
            }));

            updateState({
                editingSaleId: null,
                isManualClear: true,
                priceManuallyChanged: false,
                gridPricePerKg: "",
                selectedSaleForBreakdown: null
            });

            setTimeout(() => {
                refs.supplier_code?.current?.focus();
                refs.supplier_code?.current?.select();
            }, 0);

            return;
        }

        // === Normal behavior when selecting a record to edit ===
        let fetchedPackDue = sale.pack_due || "";
        if (sale.item_code) {
            const matchingItem = items.find(i => String(i.no) === String(sale.item_code));
            fetchedPackDue = parseFloat(matchingItem?.pack_due) || sale.pack_due || "";
        }

        setFormData((prev) => ({
            ...sale,
            item_name: sale.item_name || "",
            customer_code: sale.customer_code || "",
            customer_name: sale.customer_name || "",
            telephone_no: sale.telephone_no || prev.telephone_no || "",
            supplier_code: sale.supplier_code || "",
            item_code: sale.item_code || "",
            weight: sale.weight || "",
            price_per_kg: sale.price_per_kg || "",
            pack_due: fetchedPackDue,
            total: sale.total || "",
            packs: sale.packs || ""
        }));
        updateState({
            editingSaleId: sale.id,
            isManualClear: false,
            priceManuallyChanged: false,
            gridPricePerKg: sale.price_per_kg || "",
            selectedSaleForBreakdown: sale
        });

        // FIX: Set focus to weight field and ensure Enter key navigation works
        setTimeout(() => {
            if (refs.weight.current) {
                refs.weight.current.focus();
                // Select the text so user can type over it if they want
                refs.weight.current.select();

                // Add a one-time keydown listener to handle Enter when value hasn't changed
                const handleWeightEnter = (e) => {
                    if (e.key === "Enter") {
                        e.preventDefault();
                        // Remove this listener to avoid duplicates
                        refs.weight.current.removeEventListener('keydown', handleWeightEnter);
                        // Move focus to price field
                        if (refs.price_per_kg_grid_item.current) {
                            refs.price_per_kg_grid_item.current.focus();
                            refs.price_per_kg_grid_item.current.select();
                        }
                    }
                };

                // Remove any existing listener first to avoid duplicates
                refs.weight.current.removeEventListener('keydown', handleWeightEnter);
                // Add the new listener
                refs.weight.current.addEventListener('keydown', handleWeightEnter);
            }
        }, 0);
    };

    // Set while the screen is being cleared (F1/F5): the supplier box, losing the cursor at that
    // moment, must not put its typed supplier back into the cleared form.
    const clearingFormRef = useRef(false);
    const handleClearForm = (clearBillNo = false) => {
        clearingFormRef.current = true;
        setTimeout(() => { clearingFormRef.current = false; }, 0);
        cancelLoanRequest();
        setFormData(initialFormData);
        updateState({
            editingSaleId: null,
            loanAmount: 0,
            isManualClear: false,
            packCost: 0,
            customerSearchInput: "",
            itemSearchInput: "",
            supplierSearchInput: "",
            priceManuallyChanged: false,
            gridPricePerKg: "",
            isGivenAmountManuallyTouched: false,
            selectedSaleForBreakdown: null,
            ...(clearBillNo && { currentBillNo: null })
        });
    };
    const handleDeleteRecord = async (saleId) => {
        if (!saleId || saleId < 0 || !window.confirm("Are you sure you want to delete this sales record?")) return;
        try {
            await api.delete(`${routes.sales}/${saleId}`);
            commitAllSales(prev => prev.filter(s => s.id !== saleId));
            if (editingSaleId === saleId) handleClearForm();
        } catch (error) { updateState({ errors: { form: error.response?.data?.message || error.message } }); }
    };

    // Sends the waiting lines and waits for edits still in flight, so the latest list includes
    // them. False when lines are still unsaved: whatever needs them must not go ahead.
    const waitForPendingSaves = async () => {
        const linesSaved = await saleQueue.flush();
        await Promise.allSettled(pendingSaveRequestsRef.current.slice());
        return linesSaved;
    };

    // The records on the current bill (same selection the table shows), taken from the latest
    // list rather than this render's snapshot. Rows still being saved are left out unless asked for.
    const getCurrentBillSales = ({ withPending = false } = {}) => {
        const list = allSalesRef.current.filter(s => !s._printing && (withPending || !s._pending));
        let sales = list.filter(s => s.id && s.bill_printed !== 'Y' && s.bill_printed !== 'N');
        if (selectedUnprintedCustomer) {
            sales = [...sales, ...list.filter(s => (s.bill_printed === 'N' || !s.bill_printed) && s.customer_code === selectedUnprintedCustomer)];
        } else if (selectedPrintedCustomer) {
            if (selectedPrintedCustomer.includes('-')) {
                const [cCode, bNo] = splitPrintedKey(selectedPrintedCustomer);
                sales = [...sales, ...list.filter(s => s.bill_printed === 'Y' && s.customer_code === cCode && String(s.bill_no) === String(bNo))];
            } else {
                sales = [...sales, ...list.filter(s => s.bill_printed === 'Y' && s.customer_code === selectedPrintedCustomer)];
            }
        }
        const seenIds = new Set();
        return sales.filter(s => {
            if (!s.id || seenIds.has(s.id)) return false;
            seenIds.add(s.id);
            return true;
        });
    };

    const handleSubmitGivenAmount = async (e) => {
        if (e) e.preventDefault();
        updateState({ errors: {} });

        const customerCode = (formData.customer_code || autoCustomerCode).trim().toUpperCase();
        if (!customerCode) return null;

        if (!(await waitForPendingSaves())) {
            updateState({ errors: { form: UNSAVED_LINES_MESSAGE } });
            return null;
        }
        const salesToUpdate = getCurrentBillSales();
        if (salesToUpdate.length === 0) return null;

        try {
            // 1. Get the entered amount
            const currentInputAmount = parseFloat(formData.given_amount.toString().replace(/,/g, "")) || 0;

            // 2. DETECT CREDIT STATUS based on your calculated logic
            // We calculate it here to know if we should block the process before the API call
            const totals = salesToUpdate.reduce((acc, s) => {
                const weight = parseFloat(s.weight) || 0;
                const price = parseFloat(s.price_per_kg) || 0;
                const packs = parseFloat(s.packs) || 0;
                const pCost = 0; // pack cost is no longer charged
                const pLabour = 0; // කුලිය is no longer charged
                acc.billTotal += (weight * price);
                acc.totalBagPrice += (packs * pCost);
                acc.totalLabour += (packs * pLabour);
                return acc;
            }, { billTotal: 0, totalBagPrice: 0, totalLabour: 0 });

            const autoCalculatedGrandTotal = totals.billTotal + totals.totalBagPrice;
            const isCredit = Math.abs(currentInputAmount - autoCalculatedGrandTotal) > 0.01;
            const creditTransactionStatus = isCredit ? 'Y' : 'N';

            // 4. PROCEED: Update database with the determined status
            const updatePromises = salesToUpdate.map(sale =>
                api.put(`${routes.sales}/${sale.id}/given-amount`, {
                    given_amount: currentInputAmount,
                    credit_transaction: creditTransactionStatus
                })
            );

            const results = await Promise.all(updatePromises);
            updateState({ isGivenAmountManuallyTouched: false });

            const updatedSalesFromApi = results.map(response => response.data.sale);
            const updatedSalesMap = {};
            updatedSalesFromApi.forEach(sale => { updatedSalesMap[sale.id] = sale; });

            commitAllSales(prev => prev.map(s => updatedSalesMap[s.id] ? updatedSalesMap[s.id] : s));

            return updatedSalesFromApi;
        } catch (error) {
            updateState({ errors: { form: error.response?.data?.message || error.message } });
            return null;
        }
    };
    const handleSubmit = async (e) => {
        e.preventDefault();
        // NOTE: no isSubmitting guard here — each Enter press is a distinct, legitimate
        // record. Every one of them goes into the save queue; nothing is dropped or blocked
        // while earlier lines are still being saved.

        // --- 1. VALIDATION LOGIC ---
        const requiredFields = [
            { key: "customer_code", ref: "customer_code_input", label: "Customer Code" },
            { key: "supplier_code", ref: "supplier_code", label: "Supplier Code" },
            { key: "item_code", ref: "item_code_select", label: "Item" },
            { key: "weight", ref: "weight", label: "Weight" },
            { key: "packs", ref: "packs", label: "Packs" }
        ];

        for (const field of requiredFields) {
            const value = formData[field.key];
            if (value === null || value === undefined || value.toString().trim() === "") {
                updateState({ errors: { form: `${tr("කරුණාකර")} ${field.label} ${tr("ඇතුළත් කරන්න")}` } });
                const targetRef = refs[field.ref];
                if (targetRef?.current) {
                    targetRef.current.focus();
                    if (!field.ref.includes("select")) targetRef.current.select();
                }
                return;
            }
        }

        // --- 2. PRE-FLIGHT PREPARATION ---
        // Capture these now so they are available for the reset after the async gap
        const isEditing = editingSaleId !== null;

        // Printed bills are closed: existing records can still be edited, but no new ones added
        if (!isEditing && selectedPrintedCustomer) {
            updateState({ errors: { form: tr("මුද්‍රණය කළ බිලට නව වාර්තා එක් කළ නොහැක") } });
            return;
        }
        const customerCode = (formData.customer_code || autoCustomerCode).toUpperCase();
        const currentSupplierCode = formData.supplier_code;
        const currentCustomerName = formData.customer_name;
        const currentTelephone = formData.telephone_no;
        const shouldUpdateRelatedPrice = state.priceManuallyChanged;

        // --- 3. BILLING LOGIC ---
        let billPrintedStatus = undefined, billNoToUse = null;
        if (!isEditing) {
            if (state.currentBillNo) {
                billPrintedStatus = 'Y';
                billNoToUse = state.currentBillNo;
            } else if (selectedPrintedCustomer) {
                billPrintedStatus = 'Y';
                billNoToUse = selectedPrintedCustomer.includes('-')
                    ? splitPrintedKey(selectedPrintedCustomer)[1]
                    : printedSales.find(s => s.customer_code === selectedPrintedCustomer)?.bill_no;
            } else if (selectedUnprintedCustomer) {
                billPrintedStatus = 'N';
            }
        }

        const payload = {
            supplier_code: currentSupplierCode.toUpperCase(),
            customer_code: customerCode,
            customer_name: currentCustomerName,
            item_code: formData.item_code,
            item_name: formData.item_name,
            weight: parseFloat(formData.weight) || 0,
            price_per_kg: parseFloat(formData.price_per_kg) || 0,
            pack_due: parseFloat(formData.pack_due) || 0,
            total: parseFloat(formData.total) || 0,
            packs: parseFloat(formData.packs) || 0,
            given_amount: formData.given_amount ? parseFloat(formData.given_amount) : null,
            ...(billPrintedStatus && { bill_printed: billPrintedStatus }),
            ...(billNoToUse && { bill_no: billNoToUse }),
            update_related_price: shouldUpdateRelatedPrice
        };

        // --- INSTANT UI: show the record in the table right away as a pending row (computed the
        // same way the server does: net weight = weight − bag weight × packs), clear the form and
        // jump the cursor to supplier_code. The pending row is swapped for the saved record when
        // the server answers, or removed again if the server refuses it. Pending rows can't be edited,
        // deleted, selected or printed until they are saved. ---
        const selectedItem = items.find(i => String(i.no) === String(formData.item_code));
        const grossWeight = parseFloat(formData.weight) || 0;
        const packsNum = parseInt(formData.packs) || 0;
        const netWeight = grossWeight - (parseFloat(selectedItem?.bag_real_price) || 0) * packsNum;
        const optimisticFields = {
            supplier_code: payload.supplier_code,
            customer_code: payload.customer_code,
            customer_name: payload.customer_name,
            item_code: payload.item_code,
            item_name: payload.item_name,
            weight: netWeight,
            price_per_kg: payload.price_per_kg,
            pack_due: payload.pack_due,
            packs: packsNum,
            total: netWeight * payload.price_per_kg,
            _pending: true,
        };

        const tempId = isEditing ? null : -(Date.now() + Math.random());
        const originalRecord = isEditing ? allSalesRef.current.find(s => s.id === editingSaleId) : null;
        if (isEditing) {
            commitAllSales(prev => prev.map(s => s.id === editingSaleId ? { ...s, ...optimisticFields } : s));
        } else {
            const row = {
                id: tempId,
                ...optimisticFields,
                CustomerPackCost: 0,
                CustomerPackLabour: 0,
                given_amount: payload.given_amount,
                ...(billPrintedStatus && { bill_printed: billPrintedStatus }),
                ...(billNoToUse && { bill_no: billNoToUse }),
            };
            commitAllSales(prev => [...prev, row]);
            saleQueue.add({ client_key: newClientKey(), tempId, payload, row });
        }

        setFormData({ ...initialFormData, customer_code: customerCode, customer_name: currentCustomerName, telephone_no: currentTelephone, supplier_code: currentSupplierCode });
        updateState({ errors: {}, editingSaleId: null, isManualClear: false, priceManuallyChanged: false, gridPricePerKg: "" });
        if (refs.supplier_code.current) {
            refs.supplier_code.current.focus();
            refs.supplier_code.current.select();
        }

        if (!isEditing) return; // new lines are saved by the queue

        // --- 4. SAVE THE EDIT ---
        // The tracked promise covers the request AND merging its result into the list, so
        // F1/F5/given-amount can wait on it and then read a list that already includes it.
        const keepPrinting = (s) => (printingIdsRef.current.has(s.id) && s.bill_printed !== 'Y' ? { ...s, _printing: true } : s);
        const savePromise = (async () => {
            try {
                // The new price also goes to the customer's other lines of this item, so lines
                // entered before this edit must be on the server first
                if (shouldUpdateRelatedPrice && !(await saleQueue.flush())) throw new Error(UNSAVED_LINES_MESSAGE);

                const response = await api.put(`${routes.sales}/${editingSaleId}`, payload, { timeout: SAVE_TIMEOUT_MS });

                // --- 5. DATA SYNC: merge against the LATEST list (allSalesRef), not this
                // submit's snapshot, so several saves resolving out of order never erase each other.
                const updatedSales = response.data.sales || [response.data.sale || response.data.data || response.data];
                const updatedIds = new Set(updatedSales.map(s => s.id));
                commitAllSales(prev => prev
                    .filter(s => !updatedIds.has(s.id))
                    .concat(updatedSales.map(keepPrinting)));
                return true;
            } catch (error) {
                // Put the edited row's original values back
                commitAllSales(prev => prev.map(s => s.id === editingSaleId ? keepPrinting(originalRecord || { ...s, _pending: false }) : s));
                updateState({
                    errors: { form: error.response?.data?.message || error.message || "An error occurred" }
                });
                return false;
            }
        })();
        savePromise.saleId = editingSaleId;
        pendingSaveRequestsRef.current.push(savePromise);
        await savePromise;
        pendingSaveRequestsRef.current = pendingSaveRequestsRef.current.filter(p => p !== savePromise);
    };
    const handleCustomerClick = async (type, customerCode, billNo = null, salesRecords = []) => {
        if (showGraph) closeGraph(); // the bill opens in the billing form
        if (currentUser?.role === 'Admin') {
            console.log("Admin user clicked customer:", { customerCode, billNo, salesRecords });
            console.log("adminViewRef current:", adminViewRef.current);

            // Call the function from AdminView to open customer bill modal
            if (adminViewRef.current && adminViewRef.current.openCustomerBill) {
                adminViewRef.current.openCustomerBill(customerCode, billNo, salesRecords);
            } else {
                console.error("AdminView ref not available", adminViewRef.current);
                alert("Customer bill view is loading. Please try again.");
            }
            return;
        }

        const isPrinted = type === 'printed';
        let selectionKey = customerCode;
        if (isPrinted && billNo) selectionKey = `${customerCode}-${billNo}`;
        const isCurrentlySelected = isPrinted ? selectedPrintedCustomer === selectionKey : selectedUnprintedCustomer === selectionKey;

        if (isPrinted) {
            updateState({
                selectedPrintedCustomer: isCurrentlySelected ? null : selectionKey,
                selectedUnprintedCustomer: null,
                currentBillNo: isCurrentlySelected ? null : billNo
            });
        } else {
            updateState({
                selectedUnprintedCustomer: isCurrentlySelected ? null : selectionKey,
                selectedPrintedCustomer: null,
                currentBillNo: null
            });
        }

        const customer = customers.find(x => String(x.short_name).toUpperCase() === String(customerCode).toUpperCase());

        if (!isCurrentlySelected) {
            // --- NEW CALCULATION LOGIC FOR GIVEN AMOUNT ---
            // We calculate the sum of the records that are about to be displayed
            const totals = salesRecords.reduce((acc, s) => {
                const weight = parseFloat(s.weight) || 0;
                const price = parseFloat(s.price_per_kg) || 0;
                const packs = parseFloat(s.packs) || 0;
                const pCost = 0; // pack cost is no longer charged

                acc.billTotal += (weight * price);
                acc.totalBagPrice += (packs * pCost);

                return acc;
            }, { billTotal: 0, totalBagPrice: 0, totalLabour: 0 });

            const calculatedFinal = totals.billTotal + totals.totalBagPrice;

            // Fill the form at once from the records already here; the stored given amount of a printed
            // bill follows when the server answers, if that bill is still on screen
            setFormData({
                ...initialFormData,
                customer_code: customerCode,
                customer_name: customer?.name || "",
                telephone_no: customer?.telephone_no || "",
                given_amount: isPrinted ? (salesRecords[0]?.given_amount || calculatedFinal.toFixed(2)) : ""
            });
            fetchLoanAmount(customerCode);
            refs.supplier_code.current?.focus();

            if (isPrinted) {
                api.get(`${routes.getCustomerGivenAmount}/${encodeURIComponent(customerCode)}`, { timeout: REFRESH_TIMEOUT_MS })
                    .then(response => {
                        const stored = response.data?.given_amount ?? calculatedFinal.toFixed(2);
                        setState(prev => (prev.selectedPrintedCustomer === selectionKey && prev.editingSaleId === null && prev.formData.customer_code === customerCode
                            ? { ...prev, formData: { ...prev.formData, given_amount: stored } }
                            : prev));
                    })
                    .catch(() => { });
            }
        } else {
            handleClearForm();
        }

        updateState({ editingSaleId: null, isManualClear: false, customerSearchInput: "", priceManuallyChanged: false, gridPricePerKg: "" });
    };
    // Stable callbacks for the memoized sidebar lists (new functions every render made
    // React.memo useless, so both lists re-rendered on every keystroke).
    const handleCustomerClickRef = useRef(handleCustomerClick);
    handleCustomerClickRef.current = handleCustomerClick;
    const stableHandleCustomerClick = useCallback((...args) => handleCustomerClickRef.current(...args), []);
    const handlePrintedSearchChange = useCallback((value) => setState(prev => ({ ...prev, searchQueries: { ...prev.searchQueries, printed: value } })), []);
    const handleUnprintedSearchChange = useCallback((value) => setState(prev => ({ ...prev, searchQueries: { ...prev.searchQueries, unprinted: value } })), []);
    const toggleCashFilter = useCallback(() => setState(prev => ({ ...prev, isCashFilterActive: !prev.isCashFilterActive })), []);


    // F5 (hold bill): the bill moves to the unprinted list and the screen clears at once; the
    // server is told in the background. If the server refuses, the records are put back.
    // Every entry field empty, no bill selected, cursor back in the customer box
    const clearScreenForNextBill = () => {
        handleClearForm();
        updateState({ selectedUnprintedCustomer: null, selectedPrintedCustomer: null });
        refs.customer_code_input.current?.focus();
    };
    // Records still on their way to the server are included: they are held as soon as they are saved.
    const handleMarkAllProcessed = () => {
        const toHold = allSalesRef.current.filter(s => s.id && !s._printing && (s.bill_printed === 'N' || !s.bill_printed));
        // Nothing to hold: F5 still gives a clean screen
        clearScreenForNextBill();
        if (toHold.length > 0) holdRows(toHold);
    };

    // Moves records to the unprinted list here at once and on the server in the background
    // (one hold after the other).
    const holdRows = (toHold) => {
        const rowIds = new Set(toHold.map(s => s.id));
        const previousStatus = new Map(toHold.map(s => [s.id, s.bill_printed]));

        // Lines not saved yet are saved as unprinted straight away
        toHold.forEach(s => { if (s.id < 0) heldTempIdsRef.current.add(s.id); });
        saleQueue.patchWaiting(rowIds, { bill_printed: 'N' });
        commitAllSales(prev => prev.map(s => rowIds.has(s.id) ? { ...s, bill_printed: "N", _printing: undefined } : s));

        holdsRunningRef.current += 1;
        const hold = async () => {
            await waitForPendingSaves(); // lines the server did not take yet stay in the queue, as unprinted
            const savedIdOf = (id) => (id < 0 ? savedIdByTempIdRef.current.get(id) : id);
            const ids = [...new Set([...rowIds].map(savedIdOf).filter(Boolean))];
            if (ids.length === 0) return;
            try {
                const response = await withRetry(() => api.post(routes.markAllProcessed, { sales_ids: ids }, { timeout: SAVE_TIMEOUT_MS }), { tries: 3 });
                if (!response.data.success) throw new Error(response.data.message);
            } catch (error) {
                console.error("Failed to mark sales as processed:", error.message);
                const before = new Map([...rowIds].map(id => [savedIdOf(id), previousStatus.get(id)]));
                commitAllSales(prev => prev.map(s => before.has(s.id) && s.bill_printed === 'N' ? { ...s, bill_printed: before.get(s.id) } : s));
                updateState({ errors: { form: "Hold (F5) failed — the bill was not saved as unprinted. Please press F5 again." } });
            }
        };
        holdChainRef.current = holdChainRef.current.then(hold).catch(err => console.error(err)).finally(() => { holdsRunningRef.current -= 1; });
    };
    const printSingleContent = async (html, customerName) => {
        return new Promise((resolve) => {
            const printWindow = window.open('', '_blank', 'width=800,height=600');
            if (!printWindow) { alert("Please allow pop-ups for printing"); resolve(); return; }
            printWindow.document.open();
            printWindow.document.write(`<!DOCTYPE html><html><head><title>Print Bill - ${customerName}</title><style>body { margin: 0; padding: 20px; }@media print { body { padding: 0; } }</style></head><body>${html}<script>window.onload = function() { setTimeout(function() { window.print(); setTimeout(function() { window.close(); }, 1000); }, 500); }; window.onafterprint = function() { setTimeout(function() { window.close(); }, 500); };</script></body></html>`);
            printWindow.document.close();
            const checkPrintWindow = setInterval(() => { if (printWindow.closed) { clearInterval(checkPrintWindow); resolve(); } }, 500);
            setTimeout(() => { clearInterval(checkPrintWindow); if (!printWindow.closed) printWindow.close(); resolve(); }, 10000);
        });
    };

    const buildFullReceiptHTML = (salesData, billNo, customerName, mobile, globalLoanAmount = 0, billSize = '3inch') => {
        return ThermalBillHTML({ salesData, billNo, customerName, mobile, globalLoanAmount, billSize });
    };

    const formatReceiptValue = (value) => {
        if (value === null || value === undefined || value === '') return '0.00';
        const num = parseFloat(value);
        if (isNaN(num)) return '0.00';
        return num.toFixed(2);
    };
    const buildA4ReceiptHTML = (salesData, billNo, customerName, mobile, globalLoanAmount = 0) => {
        return A4BillHTML({ salesData, billNo, customerName, mobile, globalLoanAmount });
    };

    // F2 quick preview: shows the bill exactly as F1 would print it, built straight from
    // the currently displayed sales (no server refetch), in a small modal — no print dialog.
    const renderBillPreviewModal = () => {
        if (!state.showBillPreview) return null;
        if (displayedSales.length === 0) return null;

        const onClose = () => updateState({ showBillPreview: false });

        const printData = state.isBulkPrintEnabled ? combineSalesForPrinting(displayedSales) : displayedSales;
        const customerName = displayedSales[0]?.customer_code || "N/A";
        const mobile = formData.telephone_no || SHOP_PHONE;
        const currentLoan = loanAmount || 0;
        const isA4 = printMode === 'a4';
        const previewHtml = isA4
            ? buildA4ReceiptHTML(printData, currentBillNo || "N/A", customerName, mobile, currentLoan)
            : buildFullReceiptHTML(printData, currentBillNo || "N/A", customerName, mobile, currentLoan, billSize);

        return (
            <div
                style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', backgroundColor: 'rgba(0, 0, 0, 0.75)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000 }}
                onClick={onClose}
            >
                <div
                    style={{ backgroundColor: '#ffffff', borderRadius: '12px', width: '95%', maxWidth: isA4 ? '650px' : '380px', maxHeight: '90vh', padding: '0', position: 'relative', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
                    onClick={(e) => e.stopPropagation()}
                >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', backgroundColor: '#000000' }}>
                        <span style={{ color: 'white', fontWeight: 'bold', fontSize: '14px' }}>
                            {tr("බිල් පෙරදසුන (F2) —")} {customerName}
                        </span>
                        <button
                            onClick={onClose}
                            style={{ background: '#374151', border: 'none', color: 'white', width: '28px', height: '28px', borderRadius: '50%', cursor: 'pointer', fontSize: '14px' }}
                        > ✕ </button>
                    </div>
                    <div style={{ overflowY: 'auto', padding: '16px', backgroundColor: '#f1f1f1' }}>
                        <div dangerouslySetInnerHTML={{ __html: previewHtml }} />
                    </div>
                    <div style={{ padding: '12px 16px', borderTop: '1px solid #ddd', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                        <button
                            onClick={() => { onClose(); handlePrintAndClear(); }}
                            style={{ padding: '8px 18px', backgroundColor: '#ffc107', color: '#343a40', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}
                        >🖨️ Print (F1)</button>
                        <button
                            onClick={onClose}
                            style={{ padding: '8px 18px', backgroundColor: '#6c757d', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}
                        >Close</button>
                    </div>
                </div>
            </div>
        );
    };

    // In your SalesEntry component, modify the handlePrintAndClear function:

    // F1: the bill leaves the screen at once and goes to the printer in the background, whatever the
    // connection is doing; the cashier can enter the next bill meanwhile. If it cannot be printed the
    // bill comes back (see returnUnprintedBill).
    const handlePrintAndClear = () => {
        const salesData = getCurrentBillSales({ withPending: true });

        if (!salesData.length) {
            alert(tr("මුද්‍රණය කිරීමට දත්ත නොමැත!"));
            clearScreenForNextBill();
            return;
        }

        // --- ZERO PRICE VALIDATION ---
        if (salesData.some(s => !(parseFloat(s.price_per_kg) || 0))) {
            alert(tr("මිල 0 ලෙස ඇති අයිතම මුද්‍රණය කළ නොහැක."));
            return;
        }

        const customerCode = salesData[0].customer_code || "N/A";
        // The loan total: normally here already, otherwise its request starts now
        const loan = loanRef.current.code ? loanRef.current : { amount: loanAmount || 0, load: () => Promise.resolve(loanAmount || 0) };
        loan.load();

        const job = {
            lineIds: salesData.map(s => s.id),
            isReprint: salesData.every(s => s.bill_printed === 'Y'),
            customerCode,
            loan,
            telephoneNo: formData.telephone_no,
            combine: state.isBulkPrintEnabled,
            selection: { selectedPrintedCustomer, selectedUnprintedCustomer, currentBillNo: state.currentBillNo },
        };

        job.lineIds.forEach(id => printingIdsRef.current.add(id));
        const ids = new Set(job.lineIds);
        if (!job.isReprint) commitAllSales(prev => prev.map(s => ids.has(s.id) ? { ...s, _printing: true } : s));
        clearScreenForNextBill();
        updateState({ currentBillNo: null, isPrinting: true });

        // One bill after the other, in the order F1 was pressed
        printsRunningRef.current += 1;
        printChainRef.current = printChainRef.current
            .then(() => printBill(job))
            .catch(error => returnUnprintedBill(job, error))
            .finally(() => {
                printsRunningRef.current -= 1;
                if (printsRunningRef.current > 0) return;
                printingIdsRef.current.clear();
                updateState({ isPrinting: false });
                fetchSalesOnly(); // sync with the server in the background
            });
    };

    // Saves the bill's waiting lines and marks the bill printed, in one request when it can.
    // Sending it again is safe: the server gives the same records and the same bill number.
    const markBillPrinted = async (job) => {
        const savedIds = () => [...new Set(job.lineIds.map(id => (id < 0 ? savedIdByTempIdRef.current.get(id) : id)))];
        const mark = (lines) => api.post(routes.markPrinted, {
            sales_ids: savedIds().filter(Boolean),
            ...(lines && { lines }),
            telephone_no: job.telephoneNo,
            customer_code: job.customerCode,
            customer_name: job.customerCode,
            loan_amount: job.loan.amount,
            defer_sms: true // sent by confirm-print, so the bill does not wait for the SMS and email
        }, { timeout: SAVE_TIMEOUT_MS });

        return withRetry(async () => {
            if (saleQueue.sending) await saleQueue.sending; // a batch on its way may hold lines of this bill
            const waiting = new Set(saleQueue.lines.map(line => line.tempId).filter(id => job.lineIds.includes(id)));
            let response = null;
            if (waiting.size > 0) {
                let failure = null;
                await saleQueue.sendBatch({
                    only: waiting,
                    send: async (lines) => {
                        try {
                            response = await mark(lines);
                        } catch (error) {
                            failure = error;
                            throw error;
                        }
                        return response.data.results || [];
                    },
                });
                if (failure) throw failure;
            }
            // A line the server refused is listed on screen with its reason; the bill is not printed without it
            if (savedIds().includes(undefined)) throw new Error("Some lines are not saved yet"); // tried again
            if (savedIds().includes(null)) throw Object.assign(new Error(tr("බිලේ සමහර වාර්තා සුරැකිය නොහැකි විය. කරුණාකර බිල පරීක්ෂා කරන්න.")), { response: { status: 422 }, forCashier: true });
            response = response || await mark();
            if (response.data.status !== "success") throw new Error(tr("මුද්‍රණය අසාර්ථකයි"));
            return { response, ids: savedIds() };
        }, { tries: 3 });
    };

    const printBill = async (job) => {
        // Edits of this bill still being saved
        const edits = await Promise.all(pendingSaveRequestsRef.current.filter(p => job.lineIds.includes(p.saleId)));
        if (edits.includes(false)) throw Object.assign(new Error(tr("බිලේ සමහර වාර්තා සුරැකිය නොහැකි විය. කරුණාකර බිල පරීක්ෂා කරන්න.")), { forCashier: true });
        await job.loan.load();
        const { response, ids } = await markBillPrinted(job);

        // Never print a customer bill without its number
        const billNo = response.data.bill_no;
        if (!billNo) throw new Error("No bill number was returned for this bill");

        // The bill is made from the saved records
        const byId = new Map(allSalesRef.current.map(s => [s.id, s]));
        const lines = ids.map(id => byId.get(id)).filter(Boolean);
        const { customerCode } = job;
        const mobile = lines[0]?.mobile || SHOP_PHONE;
        const printData = job.combine ? combineSalesForPrinting(lines) : lines;
        // The same bill total shown as "එකතුව" on the receipt, so the spoken amount matches the print
        const billFinalTotal = printData.reduce((sum, s) => sum + (parseFloat(s.weight) || 0) * (parseFloat(s.price_per_kg) || 0), 0);
        const receipt = printMode === 'a4'
            ? buildA4ReceiptHTML(printData, billNo, customerCode, mobile, job.loan.amount)
            : buildFullReceiptHTML(printData, billNo, customerCode, mobile, job.loan.amount, billSize);

        // Update the list first (merged against the latest one, so other saves are kept)
        const printedIds = new Set(ids);
        commitAllSales(prev => prev.map(s =>
            printedIds.has(s.id) ? { ...s, bill_printed: "Y", bill_no: String(billNo), _printing: undefined } : s
        ));

        // Printing takes the keyboard for a moment: give it back to the field being typed in
        const typingIn = document.activeElement;
        printHtml(receipt);
        window.focus();
        typingIn?.focus?.({ preventScroll: true });

        // Send the bill's SMS and email copy now that it is printing
        withRetry(() => api.post(routes.confirmPrint, { print_token: response.data.print_token }, { background: true, timeout: 60000 }), { tries: 5, delayMs: 3000 })
            .catch(err => console.warn("Bill SMS / email request failed:", err?.message || err));
        // Announce the bill total in Sinhala (x3) as it prints
        speakSinhalaBillTotal(billFinalTotal);

        // Persist the last printed bill's total so it's still shown after a page reload/navigation
        const lastPrintedBillInfo = { billNo, customerName: customerCode, total: billFinalTotal, timestamp: Date.now() };
        try {
            localStorage.setItem('lastPrintedBill', JSON.stringify(lastPrintedBillInfo));
        } catch (e) {
            console.warn("Failed to persist last printed bill to localStorage:", e);
        }
        setLastPrintedBill(lastPrintedBillInfo);
    };

    // The bill could not be printed. It comes back on the screen, unless the cashier is already
    // entering the next bill: then it goes to the unprinted list, so the two are never mixed.
    const returnUnprintedBill = (job, error) => {
        console.error("Printing error:", error);
        const message = error?.forCashier ? error.message : tr("මුද්‍රණය කිරීමේදී දෝෂයක් ඇති විය. / Printing failed, please try again.");
        const ids = new Set(job.lineIds.map(id => (id < 0 ? savedIdByTempIdRef.current.get(id) || id : id)));
        const rows = allSalesRef.current.filter(s => ids.has(s.id));
        const nextBillStarted = !!refs.customer_code_input.current?.value.trim()
            || allSalesRef.current.some(s => !ids.has(s.id) && !s._printing && s.bill_printed !== 'Y' && s.bill_printed !== 'N');

        if (!job.isReprint && nextBillStarted) {
            holdRows(rows);
            alert(`${message}\n\n${job.customerCode}: ${tr("බිල මුද්‍රණය නොකළ ලැයිස්තුවට යවන ලදී.")}`);
            return;
        }
        commitAllSales(prev => prev.map(s => ids.has(s.id) ? { ...s, _printing: undefined } : s));
        if (!nextBillStarted) {
            updateState({ ...job.selection, isManualClear: false });
            fetchLoanAmount(job.customerCode === "N/A" ? "" : job.customerCode);
        }
        alert(message);
    };

    // Dropdown options: rebuilt when their list or search text changes, not on every keystroke
    const customerOptions = useMemo(() => customers
        .filter(c => !customerSearchInput || c.short_name.charAt(0).toUpperCase() === customerSearchInput.charAt(0).toUpperCase())
        .map(c => ({ value: c.short_name, label: `${c.short_name}` })), [customers, customerSearchInput]);
    const itemOptions = useMemo(() => [...items]
        .filter(item => {
            if (!state.itemSearchInput) return true;
            const input = state.itemSearchInput.toUpperCase();
            return String(item.no).toUpperCase().startsWith(input);
        })
        .sort((a, b) => {
            const isANumeric = !isNaN(a.no);
            const isBNumeric = !isNaN(b.no);
            if (isANumeric && !isBNumeric) return 1;
            if (!isANumeric && isBNumeric) return -1;
            return String(a.no).toUpperCase().localeCompare(String(b.no).toUpperCase());
        })
        .map(item => ({ value: item.no, label: `${item.no} - ${item.type}`, item })), [items, state.itemSearchInput]);

    const handleBillSizeChange = (e) => updateState({ billSize: e.target.value });
    useEffect(() => {
        if (currentUser?.role === 'Admin') {
            console.log("AdminView ref after mount:", adminViewRef.current);
        }
    }, [currentUser]);


    useEffect(() => {
        const handleShortcut = (e) => {
            // The bill behind the graph is not visible: it must not be printed or held by accident
            if (showGraph && ["F1", "F2", "F5"].includes(e.key)) {
                e.preventDefault();
                return;
            }
            if (e.key === "F10") {
                e.preventDefault();
                // This reloads the entire page from the server
                window.location.reload();
            }
            if (selectedPrintedCustomer && e.key === "F5") {
                // A printed bill is not held again; F5 just clears the screen
                e.preventDefault();
                clearScreenForNextBill();
                return;
            }
            if (e.key === "F1") {
                e.preventDefault();
                // Directly call print function without focusing on given amount field
                handlePrintAndClear();
            }
            else if (e.key === "F5") {
                e.preventDefault();
                if (typeof handleMarkAllProcessed === "function") handleMarkAllProcessed();
            }
            else if (e.key === "F2" && displayedSales.length > 0) {
                e.preventDefault();
                updateState({ showBillPreview: true });
            }
        };
        window.addEventListener("keydown", handleShortcut);
        return () => window.removeEventListener("keydown", handleShortcut);
    }, [showGraph, displayedSales, newSales, selectedPrintedCustomer, handlePrintAndClear, handleMarkAllProcessed, handleSubmitGivenAmount]);

    //new function to save phone no 
    const savePhoneNumber = async () => {
        const phoneNumber = formData.telephone_no;
        const customerCode = formData.customer_code || autoCustomerCode;

        if (!phoneNumber || !customerCode) {
            alert("Please enter both phone number and customer code");
            return;
        }

        // Validate phone number has exactly 10 digits
        if (phoneNumber.length !== 10 || !/^\d+$/.test(phoneNumber)) {
            alert("Please enter a valid 10-digit phone number");
            return;
        }

        try {
            const response = await api.post('/customers/check-or-create', {
                short_name: customerCode,
                telephone_no: phoneNumber
            });

            if (response.data.customer) {
                // Update the customer name if returned
                setFormData(prev => ({
                    ...prev,
                    customer_name: response.data.customer.name || prev.customer_name
                }));
                // Hide the save button after saving
                updateState({
                    showSavePhoneButton: false,
                    isTelephoneValid: false
                });
            }
        } catch (err) {
            console.error("Failed to save phone number:", err);
            alert("Failed to save phone number. Please try again.");
        }
    };

    const hasData = allSales.length > 0 || customers.length > 0 || items.length > 0 || suppliers.length > 0;
    //context related to bulkupdate
    return (
        <div className="sales-layout" style={{ maxWidth: '1400px', margin: '0 auto' }}>
            {isLoading && (<div className="fixed top-0 left-0 right-0 bg-blue-500 text-white py-1 text-center text-sm z-50">Refreshing data...</div>)}
            {state.isPrinting && (<div className="fixed top-0 left-0 right-0 bg-yellow-500 text-black py-1 text-center text-sm z-50">Printing in progress...</div>)}

            <div className="three-column-layout" style={{ opacity: isLoading ? 0.7 : 1, display: 'grid', gridTemplateColumns: '200px 1fr 200px', gap: '16px', padding: '10px', marginTop: '-149px' }}>
                <div className="left-sidebar" style={{ backgroundColor: '#A6CAF0', borderRadius: '0.75rem', maxHeight: '80.5vh', overflowY: 'auto' }}>
                    {hasData ? (
                        <CustomerList type="printed" searchQuery={searchQueries.printed} onSearchChange={handlePrintedSearchChange} selectedPrintedCustomer={selectedPrintedCustomer} selectedUnprintedCustomer={selectedUnprintedCustomer} handleCustomerClick={stableHandleCustomerClick} allSales={allSales} isCashFilterActive={state.isCashFilterActive} toggleCashFilter={toggleCashFilter} />
                    ) : (
                        <div className="w-full shadow-xl rounded-xl overflow-y-auto border border-black p-4 text-center" style={{ backgroundColor: "#A6CAF0", maxHeight: "80.5vh" }}>
                            <div style={{ backgroundColor: "#000080" }} className="p-1 rounded-t-xl">
                                <h2 className="font-bold text-white mb-1 whitespace-nowrap text-center" style={{ fontSize: '14px' }}>
                                    {tr("මුද්‍රණය කළ")}
                                </h2>
                            </div>
                            <div className="py-4">
                                <p className="text-gray-700">{tr("මුද්‍රණය කළ ගනුදෙනු දත්ත නොමැත.")}</p>
                            </div>
                        </div>
                    )}
                </div>

                {/* The billing form stays as it is behind the graph, so a bill being typed is not lost */}
                {showGraph && (
                    <div className="center-form" style={{ backgroundColor: '#000000', padding: '20px', borderRadius: '0.75rem', color: 'white', minHeight: '80vh', boxSizing: 'border-box', gridColumnStart: 2, gridColumnEnd: 3 }}>
                        <Suspense fallback={null}><SalesGraph sales={allSales} isLoading={isLoadingAllSales} onClose={closeGraph} /></Suspense>
                    </div>
                )}
                <div className={`center-form flex flex-col ${showGraph ? 'behind-graph' : ''}`} style={{ backgroundColor: '#000000', padding: '20px', borderRadius: '0.75rem', color: 'white', minHeight: '100vh', height: 'auto', boxSizing: 'border-box', gridColumnStart: 2, gridColumnEnd: 3 }}>
                    {currentUser?.role === 'Admin' ? (
                        <AdminView
                            ref={adminViewRef}
                            allSales={allSales}
                            customers={customers}
                            items={items}
                            suppliers={suppliers}
                        />
                    ) : (
                        <div className="pos-sales-view flex flex-col h-full">
                            <div className="flex-shrink-0">
                                <form onSubmit={handleSubmit} className="space-y-4">
                                    <div className="w-full flex justify-between items-center">
                                        <div style={{ position: 'relative', top: '-20px', display: 'flex', alignItems: 'center', flexWrap: 'nowrap', flexShrink: 0, zIndex: 20 }}>
                                            <div className="font-bold text-lg whitespace-nowrap" style={{ color: 'red', fontSize: '1.35rem' }}>
                                                {tr("බිල් අං:")} {currentBillNo}
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '15px', marginLeft: '100px' }}>
                                                <div className="font-bold text-xl whitespace-nowrap" style={{ color: 'red', fontSize: '1.15rem' }}>
                                                    {tr("මුළු විකුණුම්: Rs.")} {formatDecimal(totalSalesValue)}
                                                </div>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                    <input
                                                        type="checkbox"
                                                        id="bulkPrintCheckbox"
                                                        checked={state.isBulkPrintEnabled}
                                                        onChange={(e) => updateState({ isBulkPrintEnabled: e.target.checked })}
                                                        style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: '#000080' }}
                                                    />
                                                    <label htmlFor="bulkPrintCheckbox" style={{ color: 'white', fontSize: '0.9rem', fontWeight: 'bold', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                                                        Bulk Printing
                                                    </label>
                                                    {lastPrintedBill && (
                                                        <div className="font-bold text-xl whitespace-nowrap" style={{ color: '#4ade80', fontSize: '1.15rem', marginLeft: '15px' }}>
                                                            {tr("අවසන් බිල් එකතුව: Rs.")} {formatDecimal(lastPrintedBill.total)} (#{lastPrintedBill.billNo})
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex gap-10 items-center justify-start mt-4 mb-4 relative" style={{ minHeight: '150px' }}>
                                            {state.customerProfilePic && (
                                                <div onClick={() => handleImageClick('customer')} className="cursor-pointer hover:scale-105 transition-transform" style={{ position: 'absolute', left: '805px', top: '100px', display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px', zIndex: 10 }}>
                                                    <span className="text-xs text-gray-400">{tr("ගැ")}</span>
                                                    <div style={{ width: '100px', height: '100px', backgroundColor: 'white', border: '5px solid #008080', borderRadius: '15px', overflow: 'hidden', boxShadow: '0 10px 20px rgba(0,0,0,0.5)', display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
                                                        <img src={state.customerProfilePic} alt="Customer" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                                    </div>
                                                </div>
                                            )}
                                            {state.supplierProfilePic && (
                                                <div onClick={() => handleImageClick('supplier')} className="cursor-pointer hover:scale-105 transition-transform" style={{ position: 'absolute', left: '940px', top: '100px', display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                                                    <span className="text-xs text-gray-400">{tr("සැ")}</span>
                                                    <div style={{ width: '100px', height: '100px', backgroundColor: 'white', border: '5px solid #3b82f6', borderRadius: '15px', overflow: 'hidden', boxShadow: '0 10px 20px rgba(0,0,0,0.5)', display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
                                                        <img src={state.supplierProfilePic} alt="Supplier Profile" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                                    </div>
                                                </div>
                                            )}
                                            <ImagePreviewModal isOpen={state.isImageModalOpen} onClose={() => updateState({ isImageModalOpen: false })} data={state.selectedImageData} />
                                        </div>
                                    </div>

                                    <div className="flex items-end gap-3 w-full" style={{ marginTop: '-160px' }}>
                                        <div className="flex flex-col gap-2 w-full">
                                            <div className="flex-1 min-w-0" style={{ position: 'relative', top: '-50px' }}>
                                                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                                    <input id="telephone_no" ref={refs.telephone_no} name="telephone_no" value={formData.telephone_no || ""} onChange={(e) => handleInputChange("telephone_no", e.target.value)} onKeyDown={(e) => handleKeyDown(e, "telephone_no")} type="tel" maxLength="10" pattern="\d*" placeholder={tr("දුරකථන අංකය (10 ඉලක්කම්)")} disabled={!!selectedPrintedCustomer} className="px-2 py-1 font-bold text-sm w-full border rounded text-black placeholder-gray-500" style={{ backgroundColor: selectedPrintedCustomer ? '#4a5568' : '#f6f6ff', border: '1px solid #4a5568', color: 'white', height: '36px', fontSize: '1rem', padding: '0 0.75rem', borderRadius: '0.5rem', boxSizing: 'border-box', cursor: selectedPrintedCustomer ? 'not-allowed' : 'text', opacity: selectedPrintedCustomer ? 0.7 : 1, flex: 1 }} />
                                                    {state.showSavePhoneButton && (
                                                        <button onClick={savePhoneNumber} style={{ backgroundColor: '#000080', color: 'white', border: 'none', padding: '8px 16px', borderRadius: '0.5rem', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.9rem', whiteSpace: 'nowrap', height: '36px' }}>
                                                            Save
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="flex-1 min-w-0" style={{ marginTop: '-40px' }}>
                                                <input id="customer_code_input" ref={refs.customer_code_input} name="customer_code" value={formData.customer_code || autoCustomerCode} onChange={(e) => handleInputChange("customer_code", e.target.value.toUpperCase())} onKeyDown={(e) => handleKeyDown(e, "customer_code_input")} type="text" placeholder={tr("පාරිභෝගික කේතය")} className="px-2 py-1 uppercase font-bold text-sm w-full border rounded bg-white text-black placeholder-gray-500" style={{ backgroundColor: '#0d0d4d', border: '1px solid #4a5568', color: 'white', height: '36px', fontSize: '1rem', padding: '0 0.75rem', borderRadius: '0.5rem', boxSizing: 'border-box' }} />
                                            </div>
                                        </div>
                                        <div style={{ flex: '0 0 150px', minWidth: '120px', marginLeft: '-100px' }}>
                                            <Select id="customer_code_select" ref={refs.customer_code_select} value={formData.customer_code ? { value: formData.customer_code, label: `${formData.customer_code}` } : null} onChange={handleCustomerSelect} options={customerOptions} onInputChange={(v, { action }) => action === "input-change" && updateState({ customerSearchInput: v.toUpperCase() })} inputValue={customerSearchInput} placeholder={tr("පාරිභෝගිකයා තෝරන්න")} isClearable isSearchable styles={{ control: b => ({ ...b, minHeight: "36px", height: "36px", fontSize: "25px", backgroundColor: "white", borderColor: "#4a5568", borderRadius: "0.5rem" }), valueContainer: b => ({ ...b, padding: "0 6px", height: "36px" }), placeholder: b => ({ ...b, fontSize: "12px", color: "#a0aec0" }), input: b => ({ ...b, fontSize: "12px", color: "black", fontWeight: "bold" }), singleValue: b => ({ ...b, color: "black", fontSize: "12px", fontWeight: "bold" }), option: (b, s) => ({ ...b, color: "black", fontWeight: "bold", fontSize: "12px", backgroundColor: s.isFocused ? "#e5e7eb" : "white", cursor: "pointer" }) }} />
                                        </div>
                                        <div style={{ flex: '0 0 60px', minWidth: '120px' }}>
                                            <input id="price_per_kg" ref={refs.price_per_kg} name="price_per_kg" type="text" value={formData.price_per_kg} onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && handleInputChange('price_per_kg', e.target.value)} onKeyDown={(e) => handleKeyDown(e, "price_per_kg")} placeholder={tr("එකවර මිල")} className="px-2 py-1 uppercase font-bold text-sm w-full border rounded bg-white text-black placeholder-gray-500" style={{ backgroundColor: '#0d0d4d', border: '1px solid #4a5568', color: 'white', height: '36px', fontSize: '1rem', padding: '0 0.75rem', borderRadius: '0.5rem', boxSizing: 'border-box' }} />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="rounded-lg border relative bg-white flex items-center justify-start pl-2 pt-2.5" style={{ flex: "0 0 100px", marginLeft: "5px", height: "36px" }}>
                                                <span className="absolute left-2 top-1 text-gray-400 text-[10px] pointer-events-none">Loan Amount</span>
                                                <span className="text-black font-bold text-sm">Rs. {loanAmount < 0 ? formatDecimal(Math.abs(loanAmount)) : formatDecimal(loanAmount)}</span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="w-full" style={{ display: "grid", gridTemplateColumns: "repeat(12, 1fr)", columnGap: "8px", alignItems: "end", marginTop: "8px" }}>
                                        <div style={{ gridColumnStart: 1, gridColumnEnd: 3 }}>
                                            <SupplierPicker ref={refs.supplier_code} suppliers={suppliers} value={formData.supplier_code} onChange={(code) => { if (!clearingFormRef.current) handleInputChange("supplier_code", code); }} onEnter={(e) => handleKeyDown(e, "supplier_code")} style={{ width: "150px", backgroundColor: '#0d0d4d', border: '1px solid #4a5568', color: 'white', height: '44px', fontSize: '1.25rem', padding: '0 1rem', borderRadius: '0.5rem', boxSizing: 'border-box' }} />
                                        </div>
                                        <div style={{ gridColumnStart: 5, gridColumnEnd: 7, marginLeft: "-120px", marginRight: "-2px", position: "relative", zIndex: 5 }}>
                                            {(() => {
                                                return (
                                                    <Select
                                                        id="item_code_select"
                                                        ref={refs.item_code_select}
                                                        openMenuOnFocus={false}
                                                        isSearchable
                                                        tabSelectsValue={false}
                                                        closeMenuOnSelect={true}
                                                        blurInputOnSelect={true}
                                                        inputValue={state.itemSearchInput}
                                                        options={itemOptions}
                                                        placeholder={tr("භාණ්ඩය")}
                                                        defaultMenuIsOpen={false}
                                                        value={formData.item_code ? { value: formData.item_code, label: `${formData.item_code} - ${formData.item_name}` } : null}
                                                        onInputChange={(value, meta) => {
                                                            if (meta.action !== "input-change") return;
                                                            const typed = value.toUpperCase();
                                                            const q = typed.trim();
                                                            if (q) {
                                                                // Typed code is exactly one item's code (and no longer code starts with it): choose it now, no Enter needed
                                                                const code = (it) => String(it.no ?? "").trim().toUpperCase();
                                                                const exact = items.filter(it => code(it) === q);
                                                                const longer = items.some(it => code(it) !== q && code(it).startsWith(q));
                                                                if (exact.length === 1 && !longer) {
                                                                    const it = exact[0];
                                                                    handleItemSelect({ value: it.no, label: `${it.no} - ${it.type}`, item: it });
                                                                    updateState({ itemSearchInput: "" });
                                                                    setTimeout(() => { refs.weight.current?.focus(); refs.weight.current?.select(); }, 0);
                                                                    return;
                                                                }
                                                            }
                                                            updateState({ itemSearchInput: typed });
                                                        }}
                                                        onChange={(selectedOption) => {
                                                            if (!selectedOption) return;
                                                            handleItemSelect(selectedOption);
                                                            updateState({ itemSearchInput: "" });
                                                            refs.weight.current?.focus();
                                                            refs.weight.current?.select();
                                                        }}
                                                        onKeyDown={(e) => {
                                                            // Handle Enter key - Let react-select handle selection when menu is open
                                                            if (e.key === "Enter") {
                                                                // Check if the user is currently highlighting an item in the open menu using arrow keys
                                                                const isMenuFocused = refs.item_code_select.current?.state?.focusedOptionId;

                                                                if (isMenuFocused) {
                                                                    // Let react-select natively select the highlighted item with Enter.
                                                                    // The native onChange handler above will automatically push focus to the weight field.
                                                                    return;
                                                                }

                                                                // FIXED: Prevent native HTML form submission from jumping focus back to Customer Code
                                                                e.preventDefault();

                                                                // Don't prevent default if menu might be open
                                                                // The onChange will handle moving to weight after selection
                                                                // We'll let react-select do its thing first
                                                                setTimeout(() => {
                                                                    // After a short delay, check if an item was selected
                                                                    // If no item was selected (formData.item_code is still empty), move to weight
                                                                    if (!formData.item_code) {
                                                                        // Check for shortcut keys (+, 0, 1, 2, 3)
                                                                        const shortcutKeys = ["+", "0", "1", "2", "3"];
                                                                        if (shortcutKeys.includes(state.itemSearchInput)) {
                                                                            const searchValue = state.itemSearchInput;
                                                                            let itemToUse = null;
                                                                            if (searchValue !== "+") {
                                                                                const matchingItem = items.find(item => String(item.no).toUpperCase() === searchValue.toUpperCase());
                                                                                if (matchingItem) {
                                                                                    itemToUse = { no: matchingItem.no, type: matchingItem.type, pack_due: matchingItem.pack_due, price_per_kg: matchingItem.price_per_kg };
                                                                                }
                                                                            }
                                                                            if (!itemToUse) {
                                                                                const lastSale = displayedSales[0];
                                                                                if (lastSale) {
                                                                                    itemToUse = { no: lastSale.item_code, type: lastSale.item_name, pack_due: lastSale.pack_due, price_per_kg: lastSale.price_per_kg };
                                                                                }
                                                                            }
                                                                            if (itemToUse) {
                                                                                const mockOption = { value: itemToUse.no, label: `${itemToUse.no} - ${itemToUse.type}`, item: { no: itemToUse.no, type: itemToUse.type, pack_due: itemToUse.pack_due, pack_cost: itemToUse.pack_cost, price_per_kg: itemToUse.price_per_kg } };
                                                                                handleItemSelect(mockOption);
                                                                                updateState({ itemSearchInput: "" });
                                                                            }
                                                                        }

                                                                        // Move to weight field after a short delay
                                                                        setTimeout(() => {
                                                                            if (refs.weight.current) {
                                                                                refs.weight.current.focus();
                                                                                refs.weight.current.select();
                                                                            }
                                                                        }, 100);
                                                                    }
                                                                }, 50);
                                                                // Don't call preventDefault here - let react-select handle selection
                                                                return;
                                                            }
                                                        }}
                                                        className="react-select-container font-bold text-sm w-full"
                                                        styles={{
                                                            control: base => ({
                                                                ...base,
                                                                height: "44px",
                                                                minHeight: "44px",
                                                                fontSize: "1.25rem",
                                                                backgroundColor: "white",
                                                                borderColor: "#4a5568",
                                                                borderRadius: "0.5rem"
                                                            }),
                                                            valueContainer: base => ({ ...base, padding: "0 1rem", height: "44px" }),
                                                            input: base => ({ ...base, color: "black", fontSize: "1.25rem" }),
                                                            singleValue: base => ({ ...base, color: "black", fontWeight: "bold", fontSize: "1.25rem" }),
                                                            option: (base, state) => ({
                                                                ...base,
                                                                fontWeight: "bold",
                                                                color: "black",
                                                                backgroundColor: state.isFocused ? "#e5e7eb" : "white",
                                                                fontSize: "1rem",
                                                                ...(state.isSelected && { backgroundColor: "#e5e7eb" }),
                                                                zIndex: 10002
                                                            }),
                                                            menu: base => ({
                                                                ...base,
                                                                marginTop: "4px",
                                                                zIndex: 10003,
                                                                position: "absolute"
                                                            }),
                                                            menuPortal: base => ({ ...base, zIndex: 10003 })
                                                        }}
                                                        openMenuOnClick={true}
                                                        menuPlacement="auto"
                                                        menuPortalTarget={document.body}
                                                    />
                                                );
                                            })()}
                                        </div>
                                        {[
                                            { id: 'weight', placeholder: tr("බර"), fieldRef: refs.weight },
                                            { id: 'price_per_kg_grid_item', placeholder: tr("මිල"), fieldRef: refs.price_per_kg_grid_item },
                                            { id: 'packs', placeholder: tr("අසුරුම්"), fieldRef: refs.packs }
                                        ].map(({ id, placeholder, fieldRef, isReadOnly = false }) => (
                                            <div key={id} style={{
                                                ...(id === 'weight' && { gridColumnStart: 8, gridColumnEnd: 9, marginLeft: "-70px", width: "100px" }),
                                                ...(id === 'price_per_kg_grid_item' && { gridColumnStart: 9, gridColumnEnd: 10, marginLeft: "-30px", width: "105px" }),
                                                ...(id === 'packs' && { gridColumnStart: 10, gridColumnEnd: 11 })
                                            }}>
                                                <input
                                                    id={id}
                                                    ref={fieldRef}
                                                    name={id}
                                                    type="text"
                                                    value={id === 'price_per_kg_grid_item' ? gridPricePerKg : formData[id]}
                                                    onChange={(e) => {
                                                        if (id === 'price_per_kg_grid_item') {
                                                            handleInputChange(id, e.target.value);
                                                        } else if (/^\d*\.?\d*$/.test(e.target.value)) {
                                                            handleInputChange(id, e.target.value);
                                                        }
                                                    }}
                                                    onKeyDown={(e) => handleKeyDown(e, id)}
                                                    placeholder={placeholder}
                                                    readOnly={isReadOnly}
                                                    className="px-2 py-1 uppercase font-bold text-xs border rounded bg-white text-black placeholder-gray-500 text-center"
                                                    style={{
                                                        backgroundColor: isReadOnly ? '#e2e8f0' : 'white',
                                                        borderRadius: '0.5rem',
                                                        textAlign: 'right',
                                                        fontSize: '1.125rem',
                                                        height: '40px',
                                                        boxSizing: 'border-box',
                                                        width: '100%'
                                                    }}
                                                />
                                            </div>
                                        ))}
                                    </div>
                                    <button type="submit" style={{ display: "none" }}></button>
                                </form>
                                {isSavingDelayed && (
                                    <div className="mt-6 p-3 rounded-xl" style={{ backgroundColor: '#fef3c7', color: '#92400e' }}>
                                        {tr("සුරැකීම ප්‍රමාදයි, නැවත උත්සාහ කරමින්...")}
                                    </div>
                                )}
                                {rejectedLines.length > 0 && (
                                    <div className="mt-6 p-3 bg-red-100 text-red-700 rounded-xl">
                                        <button type="button" onClick={() => setRejectedLines([])} style={{ float: 'right' }}>✕</button>
                                        <strong>{tr("මෙම වාර්තා සුරැකුණේ නැත, නැවත ඇතුළත් කරන්න:")}</strong>
                                        {rejectedLines.map((message, index) => <div key={index}>{message}</div>)}
                                    </div>
                                )}
                                {errors.form && <div className="mt-6 p-3 bg-red-100 text-red-700 rounded-xl">{errors.form}</div>}
                            </div>

                            {/* MAIN TABLE SECTION - ONLY ONE INSTANCE */}
                            <div className="flex-grow overflow-y-auto mt-1">
                                {displayedSales.length > 0 ? (
                                    <>
                                        <table className="min-w-full border-gray-200 rounded-xl text-sm" style={{ backgroundColor: '#000000', color: 'white', borderCollapse: 'collapse', margin: '0px 0', width: '100%' }}>
                                            <thead>
                                                <tr style={{ backgroundColor: '#000000' }}>
                                                    <th className="px-2 py-2 border text-center" style={{ backgroundColor: '#f5fafb', color: '#000000', width: '40px' }}>
                                                        <input type="checkbox" checked={allDisplayedSelected} onChange={toggleSelectAllSales} disabled={displayedSales.length === 0} title="Select all" style={{ cursor: 'pointer' }} />
                                                    </th>
                                                    {['Sup code', tr("කේතය"), tr("අයිතමය"), tr("බර(kg)"), tr("මිල"), tr("අගය"), tr("මලු"), 'Actions'].map((header, index) => (
                                                        <th key={index} className="px-4 py-2 border" style={{ backgroundColor: '#f5fafb', color: '#000000' }}>{header}</th>
                                                    ))}
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {displayedSales.map((s, idx) => {
                                                    const isSelected = state.selectedSalesIds.includes(s.id);
                                                    return (
                                                        <tr key={idx} tabIndex={0} className={`text-center cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500 ${isSelected ? 'bg-blue-900' : ''}`} onClick={() => handleEditClick(s)} onContextMenu={(e) => handleRightClick(e, s)} style={{ backgroundColor: isSelected ? '#1e40af' : 'transparent', opacity: s._pending ? 0.6 : 1 }} title={s._pending ? 'Saving…' : undefined}>
                                                            <td className="px-2 py-2 border text-center" onClick={(e) => e.stopPropagation()}>
                                                                <input type="checkbox" checked={isSelected} onChange={() => toggleSaleSelection(s.id)} onClick={(e) => e.stopPropagation()} style={{ cursor: 'pointer' }} />
                                                            </td>
                                                            <td className="px-4 py-2 border">{s.supplier_code}</td>
                                                            <td className="px-4 py-2 border">{s.item_code}</td>
                                                            <td className="px-4 py-2 border">{s.item_name}</td>
                                                            <td className="px-2 py-2 border">{formatDecimal(s.weight)}</td>
                                                            <td className="px-2 py-2 border">{formatDecimal(s.price_per_kg)}</td>
                                                            <td className="px-2 py-2 border">
                                                                {formatDecimal((parseFloat(s.weight) || 0) * (parseFloat(s.price_per_kg) || 0))}
                                                            </td>
                                                            <td className="px-2 py-2 border">{s.packs}</td>
                                                            <td className="px-2 py-2 border text-center">
                                                                <button onClick={(e) => { e.stopPropagation(); handleDeleteRecord(s.id); }} className="text-black font-bold p-1 rounded-full bg-white hover:bg-gray-200">🗑️</button>
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>

                                        <ContextMenu show={state.bulkUpdateContextMenu.show} onClose={closeContextMenu} onUpdate={handleBulkUpdateCustomer} selectionCriteria={selectedSalesSummary} selectedCount={state.selectedSalesIds.length} />

                                        {displayedSales.length > 0 && (<SalesSummaryFooter sales={displayedSales} formatDecimal={formatDecimal} />)}

                                        <div className="flex gap-4 items-start">
                                            <ItemSummary sales={displayedSales} formatDecimal={formatDecimal} />
                                            <BreakdownDisplay sale={selectedSaleForBreakdown} formatDecimal={formatDecimal} />
                                        </div>

                                        <div className="flex items-center justify-between mb-4" style={{ marginTop: "35px" }}>
                                            {displayedSales.length > 0 && (
                                                <div className="text-2xl font-bold" style={{ color: 'red' }}>
                                                    {tr("(විකුණුම්: Rs.")} {formatDecimal(salesTotal)} )
                                                </div>
                                            )}
                                        </div>
                                    </>
                                ) : null}
                            </div>
                        </div>
                    )}
                </div>

                <div className="right-sidebar" style={{ backgroundColor: '#A6CAF0', borderRadius: '0.75rem', maxHeight: '80.5vh', overflowY: 'auto', gridColumnStart: 3, gridColumnEnd: 4 }}>
                    {hasData ? (
                        <CustomerList type="unprinted" searchQuery={searchQueries.unprinted} onSearchChange={handleUnprintedSearchChange} selectedPrintedCustomer={selectedPrintedCustomer} selectedUnprintedCustomer={selectedUnprintedCustomer} handleCustomerClick={stableHandleCustomerClick} allSales={allSales} />
                    ) : (
                        <div className="w-full shadow-xl rounded-xl overflow-y-auto border border-black p-4 text-center" style={{ backgroundColor: "#A6CAF0", maxHeight: "80.5vh" }}>
                            <div style={{ backgroundColor: "#000080" }} className="p-1 rounded-t-xl">
                                <h2 className="font-bold text-white mb-1 whitespace-nowrap text-center" style={{ fontSize: '14px' }}>{tr("මුද්‍රණය නොකළ")}</h2>
                            </div>
                            <div className="py-4">
                                <p className="text-gray-700">{tr("මුද්‍රණය නොකළ විකුණුම් කිසිවක් සොයාගත නොහැක")}</p>
                            </div>
                        </div>
                    )}
                </div>
            </div>
            {renderBillPreviewModal()}
        </div>
    );
}