import React, { forwardRef, useMemo, useRef, useState } from "react";
import { tr } from "../../i18n";

const up = (v) => String(v ?? "").trim().toUpperCase();

// Marks the part of `text` that the typed `query` matched (from the start).
const Highlight = ({ text, query }) => {
    const value = String(text ?? "");
    if (!query || !up(value).startsWith(up(query))) return value || "-";
    return (
        <>
            <mark style={{ backgroundColor: "#facc15", color: "#000", padding: 0 }}>{value.slice(0, query.length)}</mark>
            {value.slice(query.length)}
        </>
    );
};

/**
 * Supplier field of the billing screen: a search box with a dropdown table
 * (කෙටි නම | කෙ අකුර). Typing matches කෙ අකුර first (then කෙටි නම); Enter picks the
 * highlighted row. The sale still stores the supplier's code; the box shows only කෙටි නම.
 */
const SupplierPicker = forwardRef(({ suppliers, value, onChange, onEnter, style }, inputRef) => {
    const [query, setQuery] = useState(null); // null = not typing, show the chosen supplier
    const [active, setActive] = useState(0);
    const listRef = useRef(null);

    const selected = useMemo(
        () => suppliers.find((s) => up(s.code) === up(value)),
        [suppliers, value]
    );
    const displayText = selected ? (selected.short_name || selected.code) : (value || "");

    const matches = useMemo(() => {
        const q = up(query);
        if (!q) return suppliers;
        const byLetter = suppliers.filter((s) => up(s.short_letter).startsWith(q));
        const byName = suppliers.filter((s) => !byLetter.includes(s) && up(s.short_name).startsWith(q));
        return [...byLetter, ...byName];
    }, [suppliers, query]);

    const isOpen = query !== null;

    const choose = (supplier) => {
        onChange(supplier ? up(supplier.code) : up(query));
        setQuery(null);
    };

    const commitTyped = () => {
        if (query === null) return;
        if (!up(query)) { onChange(""); setQuery(null); return; }
        choose(matches[active] || matches[0] || null);
    };

    const moveActive = (step) => {
        if (!matches.length) return;
        const next = (active + step + matches.length) % matches.length;
        setActive(next);
        listRef.current?.querySelector(`[data-row="${next}"]`)?.scrollIntoView({ block: "nearest" });
    };

    const handleKeyDown = (e) => {
        if (e.key === "ArrowDown") { e.preventDefault(); if (!isOpen) setQuery(""); else moveActive(1); return; }
        if (e.key === "ArrowUp") { e.preventDefault(); moveActive(-1); return; }
        if (e.key === "Escape") { setQuery(null); return; }
        if (e.key === "Enter") {
            commitTyped();
            onEnter(e);
        }
    };

    return (
        <div style={{ position: "relative" }}>
            <input
                id="supplier_code"
                ref={inputRef}
                name="supplier_code"
                type="text"
                autoComplete="off"
                value={isOpen ? query : displayText}
                placeholder={tr("සැපයුම්කරු")}
                onFocus={(e) => e.target.select()}
                onChange={(e) => { setQuery(e.target.value); setActive(0); }}
                onKeyDown={handleKeyDown}
                onBlur={commitTyped}
                className="px-2 py-1 font-bold text-xs border rounded bg-white text-black placeholder-gray-500 w-full"
                style={style}
            />
            {isOpen && (
                <div
                    ref={listRef}
                    onMouseDown={(e) => e.preventDefault()} // keep focus in the box while clicking a row
                    style={{
                        position: "absolute", top: "100%", left: 0, marginTop: "4px", zIndex: 20000,
                        width: "260px", maxHeight: "260px", overflowY: "auto",
                        backgroundColor: "#fff", color: "#000", borderRadius: "0.5rem",
                        border: "1px solid #4a5568", boxShadow: "0 8px 20px rgba(0,0,0,0.4)"
                    }}
                >
                    <table style={{ width: "100%", borderCollapse: "collapse", margin: 0, backgroundColor: "#fff", color: "#000", fontSize: "15px" }}>
                        <thead>
                            <tr>
                                <th style={{ position: "sticky", top: 0, background: "#e5e7eb", color: "#000", padding: "6px 10px", textAlign: "left", border: "none" }}>{tr("කෙටි නම")}</th>
                                <th style={{ position: "sticky", top: 0, background: "#e5e7eb", color: "#000", padding: "6px 10px", textAlign: "left", border: "none" }}>{tr("කෙ අකුර")}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {matches.length === 0 ? (
                                <tr><td colSpan="2" style={{ padding: "8px 10px", color: "#6b7280", background: "#fff", border: "none" }}>{tr("සැපයුම්කරුවන් නොමැත")}</td></tr>
                            ) : matches.map((s, i) => {
                                const cell = { padding: "6px 10px", border: "none", borderTop: "1px solid #e5e7eb", color: "#000", background: i === active ? "#bfdbfe" : "#fff", cursor: "pointer" };
                                return (
                                    <tr key={s.id ?? s.code} data-row={i} onMouseEnter={() => setActive(i)} onClick={() => { choose(s); onEnter({ key: "Enter", preventDefault() {} }); }}>
                                        <td style={{ ...cell, fontWeight: 600 }}><Highlight text={s.short_name} query={query} /></td>
                                        <td style={{ ...cell, textTransform: "uppercase" }}><Highlight text={s.short_letter} query={query} /></td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
});

export default SupplierPicker;
