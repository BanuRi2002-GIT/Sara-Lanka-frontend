// 📧 ඊමේල් (top bar): who gets the day-end business report, the customer / supplier bill copies
// and the printed-bill change alerts. Saved in the database (not in the code).
import React, { useEffect, useState } from 'react';
import api from '../../api';
import { tr } from '../../i18n';

const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v).trim());

const EmailSettingsPanel = ({ onClose }) => {
    const [emails, setEmails] = useState([]);
    const [usingDefaults, setUsingDefaults] = useState(false);
    const [input, setInput] = useState('');
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState(null); // { ok, text }
    const [dirty, setDirty] = useState(false);

    useEffect(() => {
        api.get('/report-emails')
            .then(({ data }) => { setEmails(data.emails || []); setUsingDefaults(!!data.using_defaults); })
            .catch((e) => setMessage({ ok: false, text: e.response?.data?.message || e.message }))
            .finally(() => setLoading(false));
    }, []);

    const add = () => {
        const v = input.trim().toLowerCase();
        if (!isEmail(v)) { setMessage({ ok: false, text: tr('නිවැරදි ඊමේල් ලිපිනයක් ඇතුළත් කරන්න') }); return; }
        if (!emails.includes(v)) { setEmails([...emails, v]); setDirty(true); }
        setInput(''); setMessage(null);
    };
    const remove = (e) => { setEmails(emails.filter(x => x !== e)); setDirty(true); };

    const save = async () => {
        setBusy(true); setMessage(null);
        try {
            const { data } = await api.post('/report-emails', { emails });
            setEmails(data.emails || []); setUsingDefaults(!!data.using_defaults); setDirty(false);
            setMessage({ ok: true, text: tr('සුරැකිණි') });
        } catch (e) {
            const errs = e.response?.data?.errors;
            setMessage({ ok: false, text: (errs && Object.values(errs).flat()[0]) || e.response?.data?.message || e.message });
        } finally { setBusy(false); }
    };

    const test = async () => {
        setBusy(true); setMessage(null);
        try {
            const { data } = await api.post('/report-emails/test');
            setMessage({ ok: true, text: `✅ ${data.message}` });
        } catch (e) {
            setMessage({ ok: false, text: e.response?.data?.message || e.message });
        } finally { setBusy(false); }
    };

    return (
        <div className="esp-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose(); }}>
            <style>{ESP_CSS}</style>
            <div className="esp-card">
                <div className="esp-head">
                    <h4>📧 {tr('ඊමේල් සැකසුම්')}</h4>
                    <button type="button" className="esp-x" onClick={onClose}>✕</button>
                </div>
                <div className="esp-body">
                    <div className="esp-info">
                        {tr('මෙම ලිපිනයන්ට ලැබේ')}: <b>📊 {tr('දින අවසන් ව්‍යාපාර වාර්තාව')}</b>, <b>🧾 {tr('ගනුදෙනුකරු / ගොවි බිල්පත් පිටපත්')}</b>, <b>🛡️ {tr('මුද්‍රිත බිල්පත් වෙනස් කිරීම් / මකා දැමීම්')}</b>
                    </div>
                    {loading ? <div>{tr('පූරණය වෙමින්...')}</div> : (
                        <>
                            {usingDefaults && !dirty && (
                                <div className="esp-warn">{tr('තවම සුරැකී නැත – දැනට පද්ධතියේ පෙරනිමි ලිපින භාවිතා වේ. අවශ්‍ය ලිපින තබා "සුරකින්න" ඔබන්න.')}</div>
                            )}
                            <ul className="esp-list">
                                {emails.map(e => (
                                    <li key={e}><span>{e}</span><button type="button" onClick={() => remove(e)} title={tr('ඉවත් කරන්න')}>✕</button></li>
                                ))}
                                {emails.length === 0 && <li className="esp-empty">{tr('ලිපින නැත')}</li>}
                            </ul>
                            <div className="esp-add">
                                <input type="email" value={input} placeholder="name@gmail.com" autoFocus
                                    onChange={(e) => setInput(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
                                <button type="button" onClick={add}>➕ {tr('එක් කරන්න')}</button>
                            </div>
                            <div className="esp-actions">
                                <button type="button" className="esp-save" onClick={save} disabled={busy || (!dirty && !usingDefaults)}>💾 {tr('සුරකින්න')}</button>
                                <button type="button" className="esp-test" onClick={test} disabled={busy || dirty}>✉️ {tr('පරීක්ෂණ ඊමේල් යවන්න')}</button>
                            </div>
                        </>
                    )}
                    {message && <div className={`esp-msg ${message.ok ? 'ok' : 'bad'}`}>{message.text}</div>}
                </div>
            </div>
        </div>
    );
};

const ESP_CSS = `
.esp-overlay { position: fixed; inset: 0; background: rgba(0,0,0,.55); z-index: 3200; display: flex; align-items: flex-start; justify-content: center; padding: 60px 16px; }
.esp-card { width: min(560px, 100%); background: #fff; color: #0f172a; border-radius: 14px; overflow: hidden; box-shadow: 0 20px 60px rgba(0,0,0,.4); }
.esp-head { display: flex; justify-content: space-between; align-items: center; padding: 14px 18px; background: #1b2433; color: #fff; }
.esp-head h4 { margin: 0; font-size: 1.15rem; font-weight: 700; }
.esp-x { background: transparent; border: 0; color: #cbd5e1; font-size: 1.3rem; cursor: pointer; }
.esp-body { padding: 16px 18px 18px; }
.esp-info { font-size: .9rem; color: #475569; margin-bottom: 12px; line-height: 1.6; }
.esp-warn { background: #fffbeb; color: #92400e; border-radius: 8px; padding: 8px 12px; font-size: .88rem; margin-bottom: 10px; }
.esp-list { list-style: none; padding: 0; margin: 0 0 12px; border: 1px solid #e2e8f0; border-radius: 10px; }
.esp-list li { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; border-bottom: 1px solid #e2e8f0; font-weight: 600; }
.esp-list li:last-child { border-bottom: 0; }
.esp-list li button { background: #fee2e2; color: #b91c1c; border: 0; border-radius: 6px; padding: 2px 9px; cursor: pointer; font-weight: 700; }
.esp-empty { color: #94a3b8; justify-content: center !important; }
.esp-add { display: flex; gap: 8px; margin-bottom: 14px; }
.esp-add input { flex: 1; padding: 8px 10px; border: 1px solid #94a3b8; border-radius: 8px; font-weight: 600; }
.esp-add button { padding: 8px 14px; border: 0; border-radius: 8px; background: #1d4ed8; color: #fff; font-weight: 700; cursor: pointer; }
.esp-actions { display: flex; gap: 10px; }
.esp-actions button { padding: 9px 16px; border: 0; border-radius: 8px; font-weight: 700; cursor: pointer; }
.esp-actions button:disabled { opacity: .55; cursor: default; }
.esp-save { background: #16a34a; color: #fff; }
.esp-test { background: #f59e0b; color: #111; }
.esp-msg { margin-top: 12px; font-weight: 700; font-size: .92rem; word-break: break-word; }
.esp-msg.ok { color: #15803d; }
.esp-msg.bad { color: #b91c1c; }
`;

export default EmailSettingsPanel;
