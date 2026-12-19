import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api';
import { tr } from '../../i18n';

// Commission of each supplier code (supplier_commissions table).
//   Q (බර මත)      -> value is Rs. per kg
//   S (විකුණුම් මත) -> value is % of the sale total
// The backend applies it to every sale of that supplier (SupplierCommission::amountFor).

const EMPTY = { supplier_code: '', supplier_name: '', short_key: '', commission_type: 'Q', commission_value: '' };

const C = {
    black: '#000000',
    lightBlue: '#A6CAF0',
    navy: '#000080',
    teal: '#008080',
    button: '#F0F0F0',
    buttonBorder: '#808080',
};

const labelStyle = { color: 'white', fontWeight: 'bold', fontSize: '1rem', whiteSpace: 'nowrap' };
const inputStyle = (width, disabled) => ({
    width, height: '30px', backgroundColor: disabled ? '#d9e6f5' : C.lightBlue, color: 'black',
    border: '2px inset #d0d0d0', padding: '0 6px', fontWeight: 'bold', fontSize: '0.95rem',
    textTransform: 'uppercase', outline: 'none', boxSizing: 'border-box',
});
const buttonStyle = (enabled) => ({
    width: '100%', height: '30px', padding: 0, lineHeight: 1, backgroundColor: C.button, color: enabled ? 'black' : '#a0a0a0',
    border: `2px outset ${C.buttonBorder}`, fontWeight: 'bold', fontSize: '0.9rem',
    cursor: enabled ? 'pointer' : 'default', marginBottom: '8px',
});
const thStyle = {
    backgroundColor: C.button, color: 'black', border: '1px solid #808080', padding: '8px 10px',
    fontWeight: 'bold', fontSize: '1.05rem', textAlign: 'left', position: 'sticky', top: 0, whiteSpace: 'nowrap',
};
const tdStyle = { border: '1px solid #404040', padding: '6px 10px', fontSize: '1.05rem', whiteSpace: 'nowrap' };

const formatValue = (v) => (v === null || v === undefined || v === '' ? '' : String(parseFloat(v)));

const unitOf = (type) => (type === 'S' ? '%' : tr('රු./kg'));

export default function SupplierCommissionPage() {
    const navigate = useNavigate();
    const [commissions, setCommissions] = useState([]);
    const [form, setForm] = useState(EMPTY);
    const [selectedId, setSelectedId] = useState(null);
    const [status, setStatus] = useState(null); // { ok, text }
    const [saving, setSaving] = useState(false);

    const refs = { supplier_code: useRef(null), supplier_name: useRef(null), short_key: useRef(null), commission_value: useRef(null) };

    const load = useCallback(async () => {
        try {
            const res = await api.get('/supplier-commissions');
            setCommissions(res.data || []);
        } catch {
            setStatus({ ok: false, text: tr('කොමිස් දත්ත ලබා ගැනීමට නොහැකි විය.') });
        }
    }, []);

    useEffect(() => { load(); refs.supplier_code.current?.focus(); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

    const isEditing = selectedId !== null;

    // While adding, the code typed so far filters the list.
    const rows = useMemo(() => {
        const q = form.supplier_code.trim().toUpperCase();
        if (isEditing || !q) return commissions;
        return commissions.filter(s => String(s.supplier_code || '').toUpperCase().startsWith(q));
    }, [commissions, form.supplier_code, isEditing]);

    const setField = (field, value) => setForm(prev => ({ ...prev, [field]: value }));

    const clearForm = () => {
        setForm(EMPTY);
        setSelectedId(null);
        setStatus(null);
        setTimeout(() => refs.supplier_code.current?.focus(), 0);
    };

    const selectRow = (s) => {
        setSelectedId(s.id);
        setForm({
            supplier_code: s.supplier_code || '',
            supplier_name: s.supplier_name || '',
            short_key: s.short_key || '',
            commission_type: s.commission_type || 'Q',
            commission_value: formatValue(s.commission_value),
        });
        setStatus(null);
        setTimeout(() => refs.commission_value.current?.select(), 0);
    };

    const showDone = (text, res) => {
        const n = res.data?.recalculated_sales || 0;
        setStatus({ ok: true, text: `${text}${n ? ` (${n} ${tr('විකුණුම් නැවත ගණනය කළා')})` : ''}` });
    };

    const remove = async () => {
        if (saving || !isEditing) return;
        if (!window.confirm(`${form.supplier_code}: ${tr('මෙම කොමිස් සැකසුම මකන්නද?')}`)) return;
        setSaving(true);
        try {
            const res = await api.delete(`/supplier-commissions/${selectedId}`);
            await load();
            clearForm();
            showDone(tr('මකා දැමුවා.'), res);
        } catch (err) {
            setStatus({ ok: false, text: err.response?.data?.message || tr('මකා දැමීමට නොහැකි විය.') });
        } finally {
            setSaving(false);
        }
    };

    const save = async () => {
        if (saving) return;
        if (!form.supplier_code.trim()) {
            setStatus({ ok: false, text: tr('කෙ නම ඇතුළත් කරන්න.') });
            refs.supplier_code.current?.focus();
            return;
        }
        if (form.commission_value === '' || isNaN(parseFloat(form.commission_value))) {
            setStatus({ ok: false, text: tr('කොමිස් අගය ඇතුළත් කරන්න.') });
            refs.commission_value.current?.focus();
            return;
        }

        const payload = { ...form, commission_value: parseFloat(form.commission_value) };
        setSaving(true);
        try {
            if (isEditing) {
                const res = await api.put(`/supplier-commissions/${selectedId}`, payload);
                showDone(tr('යාවත්කාලීන කළා.'), res);
            } else {
                const res = await api.post('/supplier-commissions', payload);
                showDone(tr('එකතු කළා.'), res);
            }
            await load();
            setForm(EMPTY);
            setSelectedId(null);
            setTimeout(() => refs.supplier_code.current?.focus(), 0);
        } catch (err) {
            const data = err.response?.data;
            const first = data?.errors ? Object.values(data.errors)[0]?.[0] : null;
            setStatus({ ok: false, text: first || data?.message || tr('සුරැකීමට නොහැකි විය.') });
        } finally {
            setSaving(false);
        }
    };

    // Enter moves to the next box; Enter on the value box saves.
    const order = ['supplier_code', 'supplier_name', 'short_key', 'commission_value'];
    const onEnter = (field) => (e) => {
        if (e.key === 'Escape') { clearForm(); return; }
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (field === 'commission_value') { save(); return; }
        refs[order[order.indexOf(field) + 1]]?.current?.focus();
    };

    return (
        <div style={{ width: 'calc(100vw - 50px)', minHeight: '100vh', backgroundColor: C.lightBlue, padding: '20px 0 20px', boxSizing: 'border-box' }}>
            <div style={{ width: '100%', margin: '0 auto', border: `2px solid ${C.buttonBorder}`, backgroundColor: C.black, boxShadow: '4px 4px 12px rgba(0,0,0,0.4)' }}>
                {/* Title bar */}
                <div style={{ backgroundColor: C.navy, color: 'white', padding: '4px 10px', fontWeight: 'bold', fontSize: '0.95rem', borderBottom: `3px solid ${C.teal}` }}>
                    {tr('සැපයුම්කරු කොමිස්')}
                </div>

                <div style={{ display: 'flex', gap: '12px', padding: '12px' }}>
                    {/* Left: entry fields + list */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', rowGap: '8px', alignItems: 'center', marginBottom: '12px' }}>
                            <label style={labelStyle}>{tr('කෙ නම')} :</label>
                            <input ref={refs.supplier_code} autoComplete="off" name={"sc_code"} value={form.supplier_code} disabled={isEditing}
                                onChange={e => setField('supplier_code', e.target.value.toUpperCase())} onKeyDown={onEnter('supplier_code')}
                                maxLength={20} style={inputStyle('110px', isEditing)} />

                            <label style={labelStyle}>{tr('නම')} :</label>
                            <input ref={refs.supplier_name} autoComplete="off" name={"sc_name"} value={form.supplier_name}
                                onChange={e => setField('supplier_name', e.target.value.toUpperCase())} onKeyDown={onEnter('supplier_name')}
                                maxLength={100} style={inputStyle('100%')} />

                            <label style={labelStyle}>{tr('කෙ අකුර')} :</label>
                            <input ref={refs.short_key} autoComplete="off" name={"sc_short_key"} value={form.short_key}
                                onChange={e => setField('short_key', e.target.value.toUpperCase())} onKeyDown={onEnter('short_key')}
                                maxLength={10} style={inputStyle('40px')} />
                        </div>

                        {/* Commission type + value */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '24px', border: '2px groove #808080', padding: '10px 12px', marginBottom: '12px' }}>
                            {[['Q', tr('බර මත')], ['S', tr('විකුණුම් මත')]].map(([type, label]) => (
                                <label key={type} style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                                    <input type="radio" name="commission_type" checked={form.commission_type === type}
                                        onChange={() => { setField('commission_type', type); refs.commission_value.current?.focus(); }}
                                        style={{ width: '16px', height: '16px', accentColor: C.teal }} />
                                    {label}
                                </label>
                            ))}
                            <input ref={refs.commission_value} autoComplete="off" name={"sc_commission_value"} value={form.commission_value} inputMode="decimal"
                                onChange={e => /^\d*\.?\d*$/.test(e.target.value) && setField('commission_value', e.target.value)}
                                onKeyDown={onEnter('commission_value')}
                                style={{ ...inputStyle('80px'), textAlign: 'right' }} />
                            <span style={{ color: '#d0d0d0', fontSize: '0.85rem' }}>{unitOf(form.commission_type)}</span>
                        </div>

                        {status && (
                            <div style={{ color: status.ok ? '#7CFC00' : '#ff6b6b', fontWeight: 'bold', fontSize: '0.9rem', marginBottom: '8px' }}>
                                {status.text}
                            </div>
                        )}

                        {/* Commission list */}
                        <div style={{ height: 'calc(100vh - 470px)', minHeight: '420px', overflowY: 'auto', backgroundColor: C.black, border: '2px inset #808080' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', color: 'white' }}>
                                <thead>
                                    <tr>
                                        <th style={{ ...thStyle, width: '18px', padding: 0 }}></th>
                                        <th style={thStyle}>{tr('කෙ නම')}</th>
                                        <th style={thStyle}>{tr('නම')}</th>
                                        <th style={thStyle}>{tr('කෙ අකුර')}</th>
                                        <th style={thStyle}>{tr('කොමිස් වර්ගය')}</th>
                                        <th style={{ ...thStyle, textAlign: 'right' }}>{tr('කොමිස්')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map(s => {
                                        const selected = s.id === selectedId;
                                        return (
                                            <tr key={s.id} onClick={() => selectRow(s)}
                                                style={{ cursor: 'pointer', backgroundColor: selected ? C.navy : 'transparent' }}>
                                                <td style={{ ...tdStyle, padding: 0, textAlign: 'center', backgroundColor: C.button, color: 'black' }}>{selected ? '▶' : ''}</td>
                                                <td style={tdStyle}>{s.supplier_code}</td>
                                                <td style={tdStyle}>{s.supplier_name}</td>
                                                <td style={tdStyle}>{s.short_key}</td>
                                                <td style={tdStyle}>{s.commission_type} - {s.commission_type === 'S' ? tr('විකුණුම් මත') : tr('බර මත')}</td>
                                                <td style={{ ...tdStyle, textAlign: 'right' }}>{formatValue(s.commission_value)} {unitOf(s.commission_type)}</td>
                                            </tr>
                                        );
                                    })}
                                    {rows.length === 0 && (
                                        <tr><td colSpan="6" style={{ ...tdStyle, textAlign: 'center', color: '#888', padding: '12px' }}>{tr('වාර්තා නොමැත.')}</td></tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {/* Right: buttons */}
                    <div style={{ width: '90px', display: 'flex', flexDirection: 'column' }}>
                        <button type="button" onClick={save} disabled={isEditing || saving} style={buttonStyle(!isEditing && !saving)}>{tr('එකතු')}</button>
                        <button type="button" onClick={save} disabled={!isEditing || saving} style={buttonStyle(isEditing && !saving)}>{tr('වෙනස් කරන්න')}</button>
                        <button type="button" onClick={remove} disabled={!isEditing || saving} style={buttonStyle(isEditing && !saving)}>{tr('මකන්න')}</button>
                        <button type="button" onClick={clearForm} style={buttonStyle(true)}>{tr('ආපසු')}</button>
                        <div style={{ flex: 1 }} />
                        <button type="button" onClick={() => navigate(-1)} style={{ ...buttonStyle(true), marginBottom: 0 }}>{tr('අවසන්')}</button>
                    </div>
                </div>
            </div>
        </div>
    );
}
