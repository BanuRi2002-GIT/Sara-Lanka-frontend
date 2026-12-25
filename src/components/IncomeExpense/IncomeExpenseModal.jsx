// ආදායම/වියදම dashboard (top bar of the billing screen).
// Six buttons as on the old shop screen:
//   අලුත් ණය එකතුව  – a customer takes a new loan  (loan_type 'today', with a due date)
//   පෙර ණය ලැබීම    – a customer settles a loan     (loan_type 'old')
//   වියදම / වෙනත් ගෙවීම / වැටුප් – money going out    (loan_type 'outgoing' + category)
//   ආදායම          – money coming in               (loan_type 'ingoing')
// For the two loan buttons the customer's current loan balance is shown, and the backend sends the
// customer an SMS (when the SMS settings are saved and the customer has a phone number).
// The monthly balance SMS (with the due date) is sent by the backend once a month.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../../api';
import { tr } from '../../i18n';
import LoanReportModal from './LoanReportModal';

const MODES = [
    { key: 'new_loan', label: 'අලුත් ණය එකතුව', loan_type: 'today', description: 'ණයට ගැනීම', loan: true },
    { key: 'settle_loan', label: 'පෙර ණය ලැබීම', loan_type: 'old', description: 'පෙර ණය ගෙවීම', loan: true },
    { key: 'expense', label: 'වියදම', loan_type: 'outgoing', category: 'expense', description: 'වියදම' },
    { key: 'other_payment', label: 'වෙනත් ගෙවීම', loan_type: 'outgoing', category: 'other_payment', description: 'වෙනත් ගෙවීම' },
    { key: 'salary', label: 'වැටුප්', loan_type: 'outgoing', category: 'salary', description: 'වැටුප්' },
    { key: 'income', label: 'ආදායම', loan_type: 'ingoing', category: 'income', description: 'ආදායම' },
];

const CATEGORY_LABEL = { expense: 'වියදම', other_payment: 'වෙනත් ගෙවීම', salary: 'වැටුප්', income: 'ආදායම' };
const TYPE_LABEL = {
    today: 'අලුත් ණය එකතුව', old: 'පෙර ණය ලැබීම', outgoing: 'වියදම', ingoing: 'ආදායම',
    farmer_today: 'ගොවි ණය', farmer_old: 'ගොවි ණය ලැබීම', grn_damage: 'GRN හානි',
};

const money = (n) => (parseFloat(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isoDate = (d) => {
    const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return z.toISOString().slice(0, 10);
};
const plusDays = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return isoDate(d); };
const timeOf = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
};
// 0771234567 / 771234567 / +94771234567 -> 0771234567, or '' when it is not a mobile number
const smsPhone = (phone) => {
    let d = String(phone || '').replace(/\D/g, '');
    if (d.length === 11 && d.startsWith('94')) d = '0' + d.slice(2);
    if (d.length === 9 && d.startsWith('7')) d = '0' + d;
    return /^07\d{8}$/.test(d) ? d : '';
};

const emptyForm = (mode) => ({
    customerText: '',
    customerId: null,   // an existing customer
    newCode: '',        // or a new customer code typed in (saved as a new customer)
    // loans start with their usual text; expenses / salaries / income start empty for the user's own details
    description: mode.loan ? tr(mode.description) : '',
    amount: '',
    dueDate: plusDays(30),
    phone: '',
});

const IncomeExpenseModal = ({ isOpen, onClose }) => {
    const [modeKey, setModeKey] = useState('new_loan');
    const mode = MODES.find(m => m.key === modeKey);
    const [form, setForm] = useState(() => emptyForm(MODES[0]));
    const [customers, setCustomers] = useState([]);
    const [entries, setEntries] = useState([]);
    const [balance, setBalance] = useState(null); // number (negative = customer owes) or null
    const [loanParts, setLoanParts] = useState(null); // { taken, paid }: balance = taken − paid
    const [balanceLoading, setBalanceLoading] = useState(false);
    const [listOpen, setListOpen] = useState(false);
    const [active, setActive] = useState(0);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState(null); // { ok, text }
    const [showLoanReport, setShowLoanReport] = useState(false);
    const customerRef = useRef(null);
    const descRef = useRef(null);
    const amountRef = useRef(null);
    const dueRef = useRef(null);
    const phoneRef = useRef(null);

    const loadEntries = useCallback(() => {
        api.get('/customers-loans/data')
            .then(({ data }) => setEntries(Array.isArray(data?.loans) ? data.loans : []))
            .catch(() => {});
    }, []);

    const loadCustomers = useCallback(() => {
        api.get('/customers')
            .then(({ data }) => setCustomers(Array.isArray(data) ? data : (data?.data || [])))
            .catch(() => {});
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        setModeKey('new_loan');
        setForm(emptyForm(MODES[0]));
        setBalance(null);
        setMessage(null);
        loadCustomers();
        loadEntries();
        setTimeout(() => customerRef.current?.focus(), 50);
    }, [isOpen, loadCustomers, loadEntries]);

    const selectedCustomer = useMemo(
        () => customers.find(c => String(c.id) === String(form.customerId)) || null,
        [customers, form.customerId]
    );
    const savedPhone = smsPhone(selectedCustomer?.telephone_no);

    // Customer dropdown: every customer code (A-Z) when nothing is typed; otherwise codes starting
    // with the typed text first, then codes / names containing it. A code that is not in the list
    // can be added as a new customer ("➕ නව ගෙණුම්කරු").
    const options = useMemo(() => {
        const t = form.customerText.trim().toUpperCase();
        const byCode = (a, b) => String(a.short_name || '').localeCompare(String(b.short_name || ''));
        if (!t) return [...customers].sort(byCode).slice(0, 300).map(c => ({ c }));
        const starts = [], contains = [];
        let exact = false;
        customers.forEach(c => {
            const code = String(c.short_name || '').toUpperCase();
            const name = String(c.name || '').toUpperCase();
            if (code === t) exact = true;
            if (code.startsWith(t)) starts.push(c);
            else if (code.includes(t) || name.includes(t)) contains.push(c);
        });
        starts.sort(byCode);
        const list = [...starts, ...contains].slice(0, 100).map(c => ({ c }));
        if (exact) return list;
        // new code: first when nothing starts with it, otherwise last
        return starts.length ? [...list, { newCode: t }] : [{ newCode: t }, ...list];
    }, [customers, form.customerText]);
    const chosen = !!(form.customerId || form.newCode);

    const fetchBalance = useCallback((id) => {
        if (!id) { setBalance(null); return; }
        setBalanceLoading(true);
        api.get(`/customers/${id}/loans-total`)
            .then(({ data }) => {
                setBalance(parseFloat(data?.total_amount) || 0);
                setLoanParts(data && data.loans_taken !== undefined ? { taken: parseFloat(data.loans_taken) || 0, paid: parseFloat(data.loans_paid) || 0 } : null);
            })
            .catch(() => setBalance(null))
            .finally(() => setBalanceLoading(false));
    }, []);

    const fetchBalanceByName = useCallback((code) => {
        setBalanceLoading(true);
        api.get(`/customers-loans-total-by-name?name=${encodeURIComponent(code)}`)
            .then(({ data }) => {
                setBalance(parseFloat(data?.total_amount) || 0);
                setLoanParts(data && data.loans_taken !== undefined ? { taken: parseFloat(data.loans_taken) || 0, paid: parseFloat(data.loans_paid) || 0 } : null);
            })
            .catch(() => setBalance(null))
            .finally(() => setBalanceLoading(false));
    }, []);

    const afterPick = () => setTimeout(() => (mode.key === 'new_loan' ? dueRef.current : descRef.current)?.focus(), 0);

    const pickCustomer = (c) => {
        setForm(f => ({ ...f, customerId: c.id, newCode: '', customerText: String(c.short_name || '').toUpperCase(), phone: '' }));
        setListOpen(false);
        fetchBalance(c.id);
        afterPick();
    };

    const pickNewCode = (code) => {
        setForm(f => ({ ...f, customerId: null, newCode: code, customerText: code }));
        setListOpen(false);
        fetchBalanceByName(code);
        afterPick();
    };

    const pickOption = (o) => (o.newCode ? pickNewCode(o.newCode) : pickCustomer(o.c));

    // A new code becomes a real customer when it is saved: switch to that customer once the list has it
    useEffect(() => {
        if (!form.newCode) return;
        const c = customers.find(x => String(x.short_name || '').toUpperCase() === form.newCode);
        if (c) setForm(f => (f.newCode === form.newCode ? { ...f, customerId: c.id, newCode: '' } : f));
    }, [customers, form.newCode]);

    const switchMode = (m) => {
        setModeKey(m.key);
        setMessage(null);
        setForm(f => ({
            ...emptyForm(m),
            // keep the chosen customer when moving between the two loan buttons
            ...(m.loan && mode.loan ? { customerId: f.customerId, newCode: f.newCode, customerText: f.customerText, phone: f.phone } : {}),
        }));
        if (!(m.loan && mode.loan)) setBalance(null);
        setTimeout(() => (m.loan ? customerRef.current : descRef.current)?.focus(), 0);
    };

    const handleSave = async () => {
        if (saving) return;
        const amount = parseFloat(form.amount);
        if (mode.loan && !chosen) {
            setMessage({ ok: false, text: tr('ණය කරු තෝරන්න') });
            customerRef.current?.focus();
            return;
        }
        if (!(amount > 0)) {
            setMessage({ ok: false, text: tr('මුදල ඇතුළත් කරන්න') });
            amountRef.current?.focus();
            return;
        }
        const payload = {
            loan_type: mode.loan_type,
            settling_way: 'cash',
            amount,
            description: (form.description || '').trim() || tr(mode.description),
        };
        if (mode.category) payload.category = mode.category;
        if (mode.loan) {
            if (form.customerId) payload.customer_id = form.customerId;
            else { payload.customer_short_name = form.newCode; payload.create_customer = true; }
            payload.send_sms = true;
            if (!savedPhone && smsPhone(form.phone)) payload.telephone_no = smsPhone(form.phone);
            if (mode.key === 'new_loan' && form.dueDate) payload.due_date = form.dueDate;
        }

        setSaving(true);
        try {
            const res = await api.post('/customers-loans', payload);
            const sms = res?.data?.sms;
            let text = `✔ ${tr(mode.label)}: Rs. ${money(amount)} ${tr('සුරැකිණි')}`;
            if (mode.loan) {
                if (sms?.status === 'queued' || sms?.status === 'sent') text += ` · 📱 ${tr('SMS යැවේ')}`;
                else if (sms?.message) text += ` · 📱 ${sms.message}`;
            }
            setMessage({ ok: true, text });
            const keepId = form.customerId;
            const keepCode = form.newCode;
            setForm(f => ({ ...emptyForm(mode), ...(mode.loan ? { customerId: f.customerId, newCode: f.newCode, customerText: f.customerText } : {}) }));
            if (mode.loan) (keepId ? fetchBalance(keepId) : fetchBalanceByName(keepCode));
            if (payload.telephone_no || payload.create_customer) loadCustomers();
            loadEntries();
            setTimeout(() => (mode.loan ? customerRef.current : descRef.current)?.focus(), 0);
        } catch (err) {
            const errors = err.response?.data?.errors;
            const first = errors ? Object.values(errors).flat()[0] : null;
            setMessage({ ok: false, text: first || err.response?.data?.message || err.message });
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async (id) => {
        if (!window.confirm(tr('මෙම වාර්තාව මකන්නද?'))) return;
        try {
            await api.delete(`/customers-loans/${id}`);
            loadEntries();
            if (mode.loan && form.customerId) fetchBalance(form.customerId);
            else if (mode.loan && form.newCode) fetchBalanceByName(form.newCode);
        } catch {
            alert('Failed to delete record.');
        }
    };

    // Enter moves to the next field; Enter on the amount saves. Esc closes.
    const nextOnEnter = (nextRef) => (e) => {
        if (e.key === 'Enter') { e.preventDefault(); nextRef.current?.focus(); }
    };
    const onCustomerKey = (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!listOpen) { setListOpen(true); setActive(0); } else setActive(a => Math.min(a + 1, options.length - 1));
        }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
        else if (e.key === 'Enter') {
            e.preventDefault();
            if (listOpen && options[active] && form.customerText.trim()) pickOption(options[active]);
            else if (listOpen && options[active] && !chosen) pickOption(options[active]);
            else if (chosen) (mode.key === 'new_loan' ? dueRef : descRef).current?.focus();
        } else if (e.key === 'Escape' && listOpen) { e.stopPropagation(); setListOpen(false); }
    };

    const totals = useMemo(() => {
        let income = 0, expense = 0;
        entries.forEach(e => {
            const a = parseFloat(e.amount) || 0;
            if (a >= 0) income += a; else expense += -a;
        });
        return { income, expense };
    }, [entries]);

    if (!isOpen) return null;

    const owes = balance !== null && balance < -0.004;
    const credit = balance !== null && balance > 0.004;

    return (
        <div
            className="iem-overlay"
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape' && !showLoanReport) onClose(); }}
            onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
        >
            <style>{IEM_CSS}</style>
            <div className="iem-card" role="dialog" aria-label={tr('ආදායම/වියදම')}>
                <div className="iem-head">
                    <h3>{tr('ආදායම/වියදම')}</h3>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <button type="button" className="iem-report" onClick={() => setShowLoanReport(true)}>📄 {tr('ණය වාර්තාව')}</button>
                        <button type="button" className="iem-x" onClick={onClose} title="Esc">✕</button>
                    </div>
                </div>

                <div className="iem-modes">
                    {MODES.map(m => (
                        <button
                            key={m.key}
                            type="button"
                            className={`iem-mode ${m.key === modeKey ? 'on' : ''} ${m.loan ? 'loan' : (m.loan_type === 'ingoing' ? 'in' : 'out')}`}
                            onClick={() => switchMode(m)}
                        >
                            {tr(m.label)}
                        </button>
                    ))}
                </div>

                <div className="iem-body">
                    <div className="iem-form">
                        {mode.loan && (
                            <div className="iem-row">
                                <label>{tr('ණය කරු')} :</label>
                                <div className="iem-picker">
                                    <input
                                        ref={customerRef}
                                        value={form.customerText}
                                        placeholder={tr('ගෙණුම්කරු කේතය')}
                                        onChange={(e) => {
                                            const v = e.target.value.toUpperCase();
                                            setForm(f => ({ ...f, customerText: v, customerId: null, newCode: '' }));
                                            setBalance(null);
                                            setListOpen(true);
                                            setActive(0);
                                        }}
                                        onFocus={(e) => { e.target.select(); setListOpen(true); setActive(0); }}
                                        onClick={() => setListOpen(true)}
                                        onKeyDown={onCustomerKey}
                                        onBlur={() => setTimeout(() => setListOpen(false), 150)}
                                        autoComplete="off"
                                    />
                                    <button
                                        type="button"
                                        className="iem-caret"
                                        tabIndex={-1}
                                        onMouseDown={(e) => { e.preventDefault(); setListOpen(o => !o); customerRef.current?.focus(); }}
                                    >▼</button>
                                    {listOpen && options.length > 0 && (
                                        <div className="iem-list">
                                            {options.map((o, i) => (
                                                <div
                                                    key={o.newCode ? `new-${o.newCode}` : o.c.id}
                                                    ref={i === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                                                    className={`iem-opt ${i === active ? 'on' : ''} ${o.newCode ? 'new' : ''}`}
                                                    onMouseDown={(e) => { e.preventDefault(); pickOption(o); }}
                                                >
                                                    {o.newCode
                                                        ? <><b>➕ {o.newCode}</b><span>{tr('නව ගෙණුම්කරු ලෙස එක් කරන්න')}</span></>
                                                        : <><b>{String(o.c.short_name || '').toUpperCase()}</b><span>{o.c.name}</span></>}
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                {form.newCode && <span className="iem-newtag">➕ {tr('නව ගෙණුම්කරු')}</span>}
                            </div>
                        )}

                        {mode.loan && chosen && (
                            <div className={`iem-balance ${owes ? 'owes' : credit ? 'credit' : 'clear'}`}>
                                {balanceLoading ? tr('ණය ශේෂය ලබා ගනිමින්...') : balance === null ? '' : (
                                    // loan balance = loans taken − paid back (negative total_amount = owes)
                                    <>{tr('ණය ශේෂය')}: <b>Rs. {money(-balance)}</b></>
                                )}
                            </div>
                        )}

                        {mode.key === 'new_loan' && (
                            <div className="iem-row">
                                <label>{tr('ගෙවිය යුතු දිනය')} :</label>
                                <input
                                    ref={dueRef}
                                    type="date"
                                    className="iem-short"
                                    value={form.dueDate}
                                    onChange={(e) => setForm(f => ({ ...f, dueDate: e.target.value }))}
                                    onKeyDown={nextOnEnter(descRef)}
                                />
                            </div>
                        )}

                        <div className="iem-row">
                            <label>{tr('විස්තරය')} :</label>
                            <input
                                ref={descRef}
                                className="iem-desc"
                                placeholder={mode.loan ? '' : `${tr('විස්තරය ඇතුළත් කරන්න')} (${tr(mode.label)})`}
                                value={form.description}
                                onChange={(e) => setForm(f => ({ ...f, description: e.target.value }))}
                                onFocus={(e) => e.target.select()}
                                onKeyDown={nextOnEnter(amountRef)}
                            />
                        </div>

                        <div className="iem-row">
                            <label>{tr('මුදල')} :</label>
                            <input
                                ref={amountRef}
                                type="number"
                                min="0"
                                step="0.01"
                                className="iem-short"
                                value={form.amount}
                                onChange={(e) => setForm(f => ({ ...f, amount: e.target.value }))}
                                onKeyDown={(e) => {
                                    if (e.key !== 'Enter') return;
                                    e.preventDefault();
                                    if (mode.loan && chosen && !savedPhone && !form.phone) phoneRef.current?.focus();
                                    else handleSave();
                                }}
                            />
                            <button type="button" className="iem-save" onClick={handleSave} disabled={saving}>
                                {saving ? '...' : `💾 ${tr('සුරකින්න')}`}
                            </button>
                        </div>

                        {mode.loan && chosen && (
                            <div className="iem-sms">
                                {savedPhone
                                    ? <>📱 {tr('SMS යැවේ')} → {savedPhone}</>
                                    : (
                                        <>
                                            <input
                                                ref={phoneRef}
                                                className="iem-short"
                                                placeholder={tr('📱 දුරකථන අංකය (SMS සඳහා)')}
                                                value={form.phone}
                                                onChange={(e) => setForm(f => ({ ...f, phone: e.target.value }))}
                                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleSave(); } }}
                                            />
                                            <span>{smsPhone(form.phone) ? `${tr('අංකය සුරැකී SMS යැවේ')} → ${smsPhone(form.phone)}` : tr('දුරකථන අංකයක් නැත · SMS නොයැවේ')}</span>
                                        </>
                                    )}
                            </div>
                        )}

                        {message && <div className={`iem-msg ${message.ok ? 'ok' : 'bad'}`}>{message.text}</div>}
                    </div>

                    <div className="iem-table-wrap">
                        <table className="iem-table">
                            <thead>
                                <tr>
                                    <th>{tr('කුමක්ද')}</th>
                                    <th>{tr('විස්තරය')}</th>
                                    <th className="r">{tr('මුදල')}</th>
                                    <th>{tr('වේලා')}</th>
                                    <th></th>
                                </tr>
                            </thead>
                            <tbody>
                                {entries.length === 0 ? (
                                    <tr><td colSpan="5" className="empty">{tr('අද සඳහා වාර්තා කිසිවක් නැත')}</td></tr>
                                ) : entries.map(e => {
                                    const what = (e.category && CATEGORY_LABEL[e.category]) || TYPE_LABEL[e.loan_type] || e.loan_type;
                                    const who = e.customer_short_name ? ` · ${e.customer_short_name}` : '';
                                    const a = parseFloat(e.amount) || 0;
                                    return (
                                        <tr key={e.id}>
                                            <td>{tr(what)}{who}</td>
                                            <td>{e.description}{e.due_date ? ` (${tr('ගෙවිය යුතු')} ${String(e.due_date).slice(0, 10)})` : ''}</td>
                                            <td className={`r ${a >= 0 ? 'in' : 'out'}`}>{money(Math.abs(a))}</td>
                                            <td>{timeOf(e.created_at)}</td>
                                            <td><button type="button" className="iem-del" onClick={() => handleDelete(e.id)} title={tr('මකන්න')}>🗑️</button></td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                            {entries.length > 0 && (
                                <tfoot>
                                    <tr>
                                        <td colSpan="5">
                                            {tr('ලැබීම්')}: <b className="in">Rs. {money(totals.income)}</b>
                                            <span style={{ marginLeft: 24 }}>{tr('ගෙවීම්')}: <b className="out">Rs. {money(totals.expense)}</b></span>
                                        </td>
                                    </tr>
                                </tfoot>
                            )}
                        </table>
                    </div>
                </div>
            </div>
            {showLoanReport && <LoanReportModal onClose={() => setShowLoanReport(false)} />}
        </div>
    );
};

const IEM_CSS = `
.iem-overlay { position: fixed; inset: 0; background: rgba(0,0,0,.55); z-index: 3000; display: flex; align-items: flex-start; justify-content: center; padding: 30px 16px; overflow-y: auto; }
.iem-card { width: min(1150px, 100%); background: #10151f; color: #fff; border-radius: 14px; box-shadow: 0 20px 60px rgba(0,0,0,.5); overflow: hidden; }
.iem-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 20px; background: #1b2433; border-bottom: 1px solid #2c3a52; }
.iem-head h3 { margin: 0; font-size: 1.35rem; font-weight: 700; }
.iem-report { padding: 7px 14px; border-radius: 8px; border: 0; background: #f59e0b; color: #111; font-weight: 700; cursor: pointer; }
.iem-x { background: transparent; border: 0; color: #cbd5e1; font-size: 1.4rem; cursor: pointer; }
.iem-modes { display: grid; grid-template-columns: repeat(6, 1fr); gap: 10px; padding: 16px 20px; background: #141b27; }
.iem-mode { padding: 14px 8px; border-radius: 10px; border: 2px solid #2c3a52; background: #1b2433; color: #e2e8f0; font-weight: 700; font-size: 1.02rem; cursor: pointer; transition: all .12s; }
.iem-mode:hover { border-color: #64748b; }
.iem-mode.on.loan { background: #1d4ed8; border-color: #60a5fa; color: #fff; }
.iem-mode.on.out { background: #b91c1c; border-color: #f87171; color: #fff; }
.iem-mode.on.in { background: #15803d; border-color: #4ade80; color: #fff; }
.iem-body { padding: 18px 20px 22px; }
.iem-form { background: #000; border: 1px solid #2c3a52; border-radius: 10px; padding: 16px 18px; margin-bottom: 16px; }
.iem-row { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
.iem-row label { width: 170px; font-weight: 700; font-size: 1.05rem; flex-shrink: 0; }
.iem-row input, .iem-sms input { flex: 1; max-width: 560px; padding: 8px 10px; border-radius: 6px; border: 1px solid #94a3b8; background: #a6caf0; color: #0b1a33; font-weight: 700; font-size: 1.05rem; }
.iem-row input.iem-short, .iem-sms input.iem-short { flex: 0 0 220px; }
.iem-picker { position: relative; flex: 0 0 300px; }
.iem-picker input { width: 100%; max-width: none; padding-right: 36px; }
.iem-caret { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); background: transparent; border: 0; color: #0b1a33; font-size: .9rem; cursor: pointer; padding: 4px 8px; }
.iem-opt.new { background: #ecfdf5; color: #065f46; }
.iem-opt.new.on, .iem-opt.new:hover { background: #a7f3d0; }
.iem-newtag { background: #065f46; color: #d1fae5; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: .9rem; }
.iem-row input.iem-desc { max-width: 760px; }
.iem-row input.iem-desc::placeholder { color: #334155; font-weight: 600; }
.iem-list { position: absolute; top: 100%; left: 0; right: -120px; max-height: 260px; overflow-y: auto; background: #fff; color: #000; border-radius: 6px; box-shadow: 0 10px 24px rgba(0,0,0,.4); z-index: 10; }
.iem-opt { display: flex; gap: 12px; padding: 7px 10px; cursor: pointer; border-bottom: 1px solid #e5e7eb; }
.iem-opt b { min-width: 70px; }
.iem-opt.on, .iem-opt:hover { background: #dbeafe; }
.iem-balance { margin: -2px 0 12px 182px; display: inline-block; padding: 8px 14px; border-radius: 8px; font-size: 1.1rem; }
.iem-balance.owes { background: #7f1d1d; color: #fee2e2; }
.iem-balance.credit { background: #14532d; color: #dcfce7; }
.iem-balance.clear { background: #1e293b; color: #e2e8f0; }
.iem-calc { font-size: .9rem; opacity: .9; margin-top: 3px; }
.iem-save { padding: 8px 22px; border-radius: 6px; border: 0; background: #16a34a; color: #fff; font-weight: 700; font-size: 1.05rem; cursor: pointer; }
.iem-save:disabled { opacity: .6; }
.iem-sms { margin-left: 182px; display: flex; align-items: center; gap: 12px; color: #b9f6ca; font-weight: 700; font-size: .95rem; }
.iem-msg { margin: 12px 0 0 182px; font-weight: 700; }
.iem-msg.ok { color: #4ade80; }
.iem-msg.bad { color: #f87171; }
.iem-table-wrap { max-height: 380px; overflow-y: auto; border-radius: 10px; border: 1px solid #2c3a52; }
.iem-table { width: 100%; border-collapse: collapse; background: #000; }
.iem-table th { position: sticky; top: 0; background: #fff7dc; color: #8b0000; padding: 8px 10px; text-align: left; font-weight: 700; border-right: 1px solid #ccc; }
.iem-table td { padding: 7px 10px; border-top: 1px solid #1f2937; border-right: 1px solid #1f2937; color: #fff; background: #000; font-size: 1rem; }
.iem-table .r { text-align: right; }
.iem-table .in, .iem-table td.in { color: #4ade80; }
.iem-table .out, .iem-table td.out { color: #f87171; }
.iem-table td.empty { text-align: center; color: #94a3b8; padding: 18px; }
.iem-table tfoot td { background: #141b27; color: #fff; font-size: 1rem; padding: 10px; }
.iem-del { background: transparent; border: 0; cursor: pointer; }
@media (max-width: 900px) { .iem-modes { grid-template-columns: repeat(3, 1fr); } .iem-row { flex-wrap: wrap; } .iem-row label { width: 100%; } .iem-balance, .iem-sms, .iem-msg { margin-left: 0; } }
`;

export default IncomeExpenseModal;
