import React, { useMemo, useRef, useState } from "react";
import "./chip-picker.scss";

const normalize = (text) =>
    String(text || "")
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .trim()
        .toLowerCase();

/**
 * Selector de una opción con botones ("chips") en vez de una lista
 * desplegable: las opciones se ven sin abrir nada y se elige con un clic.
 *
 * options:  [{ value, label, count? }]  -- count ordena (más usadas primero)
 * value:    { value, label } | null
 * onChange: (option | null) => void
 * onCreate: async (name) => option      -- opcional; sin él no se crea nada
 * limit:    cuántas se ven antes de "Ver todas"; con más opciones aparece
 *           también el buscador.
 * allowClear: un segundo clic sobre la elegida la deja sin elegir.
 */
const ChipPicker = ({
    options = [],
    value,
    onChange,
    onCreate,
    limit = 10,
    allowClear = false,
    searchPlaceholder = "Buscar",
    createLabel = "Nueva",
    emptyText = "Todavía no hay opciones.",
    error,
    ariaLabel,
}) => {
    const [query, setQuery] = useState("");
    const [showAll, setShowAll] = useState(false);
    const [adding, setAdding] = useState(false);
    const [draft, setDraft] = useState("");
    const [saving, setSaving] = useState(false);
    const [createError, setCreateError] = useState("");
    const inputRef = useRef(null);

    const selectedValue = value?.value ?? (Array.isArray(value) ? value[0]?.value : null);

    const sorted = useMemo(
        () =>
            [...options].sort(
                (a, b) =>
                    (Number(b.count) || 0) - (Number(a.count) || 0) ||
                    String(a.label).localeCompare(String(b.label), "es")
            ),
        [options]
    );

    const searchable = sorted.length > limit;
    const term = normalize(query);
    const filtered = term ? sorted.filter((option) => normalize(option.label).includes(term)) : sorted;

    let visible = term || showAll ? filtered : filtered.slice(0, limit);
    // La elegida siempre se ve, aunque esté más abajo en la lista.
    if (selectedValue != null && !visible.some((option) => String(option.value) === String(selectedValue))) {
        const selected = sorted.find((option) => String(option.value) === String(selectedValue));
        if (selected) visible = [selected, ...visible];
    }

    const exactMatch = term && sorted.find((option) => normalize(option.label) === term);

    const pick = (option) => {
        if (allowClear && String(option.value) === String(selectedValue)) {
            onChange(null);
            return;
        }
        onChange({ value: option.value, label: option.label });
    };

    const create = async (rawName) => {
        const name = String(rawName || "").trim();
        if (!name) {
            setCreateError("Escribe un nombre.");
            return;
        }
        // Si ya existe (sin importar mayúsculas o tildes) se elige esa.
        const existing = sorted.find((option) => normalize(option.label) === normalize(name));
        if (existing) {
            onChange({ value: existing.value, label: existing.label });
            closeCreate();
            setQuery("");
            return;
        }
        setSaving(true);
        setCreateError("");
        try {
            const created = await onCreate(name);
            if (created) {
                onChange({ value: created.value, label: created.label });
                closeCreate();
                setQuery("");
            }
        } catch (err) {
            setCreateError(err?.message || "No se pudo crear. Intenta de nuevo.");
        } finally {
            setSaving(false);
        }
    };

    const openCreate = () => {
        setAdding(true);
        setDraft(query);
        setCreateError("");
        setTimeout(() => inputRef.current?.focus(), 0);
    };

    const closeCreate = () => {
        setAdding(false);
        setDraft("");
        setCreateError("");
    };

    return (
        <div className={`chip-picker${error ? " has-error" : ""}`}>
            {searchable && (
                <div className="chip-picker__search">
                    <i className="bi bi-search" aria-hidden="true" />
                    <input
                        type="search"
                        value={query}
                        placeholder={searchPlaceholder}
                        aria-label={searchPlaceholder}
                        onChange={(event) => setQuery(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key !== "Enter") return;
                            event.preventDefault();
                            if (filtered.length === 1) {
                                pick(filtered[0]);
                                setQuery("");
                            } else if (term && !exactMatch && onCreate) {
                                create(query);
                            }
                        }}
                    />
                </div>
            )}

            <div className="chip-picker__chips" role="group" aria-label={ariaLabel}>
                {visible.map((option) => {
                    const isActive = String(option.value) === String(selectedValue);
                    return (
                        <button
                            type="button"
                            key={option.value}
                            className={`chip-picker__chip${isActive ? " is-active" : ""}`}
                            aria-pressed={isActive}
                            onClick={() => pick(option)}
                        >
                            {isActive && <i className="bi bi-check2" aria-hidden="true" />}
                            {option.label}
                        </button>
                    );
                })}

                {onCreate && term && !exactMatch && (
                    <button
                        type="button"
                        className="chip-picker__chip is-create"
                        disabled={saving}
                        onClick={() => create(query)}
                    >
                        <i className="bi bi-plus-lg" aria-hidden="true" />
                        {saving ? "Creando…" : `Crear «${query.trim()}»`}
                    </button>
                )}

                {onCreate && !term && !adding && (
                    <button type="button" className="chip-picker__chip is-create" onClick={openCreate}>
                        <i className="bi bi-plus-lg" aria-hidden="true" />
                        {createLabel}
                    </button>
                )}

                {onCreate && adding && !term && (
                    <span className="chip-picker__new">
                        <input
                            ref={inputRef}
                            value={draft}
                            maxLength={60}
                            placeholder="Nombre"
                            aria-label={`Nombre (${createLabel.toLowerCase()})`}
                            onChange={(event) => {
                                setDraft(event.target.value);
                                setCreateError("");
                            }}
                            onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                    event.preventDefault();
                                    create(draft);
                                } else if (event.key === "Escape") {
                                    closeCreate();
                                }
                            }}
                        />
                        <button type="button" className="chip-picker__ok" disabled={saving} onClick={() => create(draft)}>
                            {saving ? "Creando…" : "Crear"}
                        </button>
                        <button type="button" className="chip-picker__cancel" aria-label="Cancelar" onClick={closeCreate}>
                            <i className="bi bi-x-lg" aria-hidden="true" />
                        </button>
                    </span>
                )}

                {!visible.length && !term && !onCreate && <span className="chip-picker__empty">{emptyText}</span>}
            </div>

            {term && !filtered.length && !onCreate && <p className="chip-picker__hint">No hay coincidencias.</p>}
            {!term && filtered.length > limit && (
                <button type="button" className="chip-picker__more" onClick={() => setShowAll((current) => !current)}>
                    {showAll ? "Ver menos" : `Ver todas (${filtered.length})`}
                </button>
            )}
            {createError && <p className="chip-picker__error">{createError}</p>}
        </div>
    );
};

export default ChipPicker;
