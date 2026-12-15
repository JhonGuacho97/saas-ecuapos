import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { buildSearchIndex, findExactCode, highlightParts, searchProducts } from './productSearch';
import './product-search-box.scss';

const SEARCH_DELAY_MS = 200;

const Highlight = ({ text, query }) => (
    <>
        {highlightParts(text, query).map((part, index) =>
            part.match ? <mark key={index}>{part.text}</mark> : <React.Fragment key={index}>{part.text}</React.Fragment>
        )}
    </>
);

// Foto pequeña del producto; si no tiene o no carga, un cuadrito con
// el ícono de caja para que la lista quede alineada.
const Thumb = ({ src }) => {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [src]);
    return (
        <span className="psearch__thumb" aria-hidden="true">
            {src && !failed
                ? <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
                : <i className="bi bi-box-seam" />}
        </span>
    );
};

/**
 * Buscador de productos con lista propia (sin búsqueda aproximada suelta).
 *
 * items: [{ id, code, name, variationLabel?, stock?, price?, image?, isService? }]
 * showImages: muestra la foto de cada producto (solo en el POS).
 * onSelect(item): se eligió un producto de la lista (clic o Enter).
 * onSearch(query): se llama mientras se escribe (con una pequeña pausa);
 *   si devuelve true es que ya se agregó el producto (p. ej. un código de
 *   barras exacto) y el campo se limpia.
 * initialQuery: texto con el que arranca el campo (p. ej. "Reponer").
 */
const ProductSearchBox = ({
    items,
    onSelect,
    onSearch,
    initialQuery = '',
    placeholder,
    autoFocus = false,
    inputProps = {},
    limit = 30,
    showPrice = true,
    showImages = false,
}) => {
    const [query, setQuery] = useState(initialQuery || '');
    const [open, setOpen] = useState(false);
    const [highlighted, setHighlighted] = useState(0);
    const timerRef = useRef(null);
    const listRef = useRef(null);
    const currency = useSelector((state) => state.frontSetting?.value?.currency_symbol) || '$';

    const index = useMemo(() => buildSearchIndex(items), [items]);
    const { results, total, approximate } = useMemo(
        () => searchProducts(index, query, limit),
        [index, query, limit]
    );

    useEffect(() => {
        if (initialQuery) {
            setQuery(initialQuery);
            setOpen(true);
        }
    }, [initialQuery]);

    useEffect(() => setHighlighted(0), [query]);

    useEffect(() => () => clearTimeout(timerRef.current), []);

    useEffect(() => {
        const row = listRef.current?.querySelector(`[data-index="${highlighted}"]`);
        row?.scrollIntoView({ block: 'nearest' });
    }, [highlighted]);

    const reset = () => {
        clearTimeout(timerRef.current);
        setQuery('');
        setOpen(false);
    };

    const choose = (item) => {
        if (!item) return;
        reset();
        onSelect?.(item);
    };

    const runSearch = (value) => {
        if (!value.trim() || !onSearch) return false;
        const handled = onSearch(value);
        if (handled) reset();
        return handled;
    };

    const onChange = (event) => {
        const value = event.target.value;
        setQuery(value);
        setOpen(true);
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => runSearch(value), SEARCH_DELAY_MS);
    };

    const onKeyDown = (event) => {
        if (event.key === 'ArrowDown' && results.length) {
            event.preventDefault();
            setOpen(true);
            setHighlighted((value) => (value + 1) % results.length);
        } else if (event.key === 'ArrowUp' && results.length) {
            event.preventDefault();
            setOpen(true);
            setHighlighted((value) => (value - 1 + results.length) % results.length);
        } else if (event.key === 'Enter') {
            event.preventDefault();
            clearTimeout(timerRef.current);
            // Un código exacto (lector de barras) gana sobre el resaltado.
            const exact = findExactCode(items, query);
            if (exact) return choose(exact);
            if (runSearch(query)) return;
            if (open && results.length) choose(results[highlighted] || results[0]);
        } else if (event.key === 'Escape') {
            if (open && query) {
                event.stopPropagation();
                setOpen(false);
            }
        }
    };

    const showPanel = open && query.trim().length > 0;

    return (
        <div className="psearch">
            <input
                type="text"
                value={query}
                onChange={onChange}
                onKeyDown={onKeyDown}
                onFocus={() => setOpen(true)}
                onBlur={() => setOpen(false)}
                placeholder={placeholder}
                autoFocus={autoFocus}
                autoComplete="off"
                spellCheck={false}
                role="combobox"
                aria-expanded={showPanel}
                aria-autocomplete="list"
                {...inputProps}
            />
            {showPanel && (
                <div className="psearch__panel" role="listbox">
                    {approximate && (
                        <div className="psearch__note">No hay coincidencias exactas. Productos parecidos:</div>
                    )}
                    {results.length === 0 ? (
                        <div className="psearch__empty">No se encontró «{query.trim()}»</div>
                    ) : (
                        <ul ref={listRef} className="psearch__list">
                            {results.map((item, position) => {
                                const stock = item.stock;
                                const hasStock = stock !== undefined && stock !== null;
                                return (
                                    <li
                                        key={`${item.id}-${item.code}`}
                                        data-index={position}
                                        role="option"
                                        aria-selected={position === highlighted}
                                        className={`psearch__item ${position === highlighted ? 'is-active' : ''}`}
                                        onMouseDown={(event) => event.preventDefault()}
                                        onMouseEnter={() => setHighlighted(position)}
                                        onClick={() => choose(item)}
                                    >
                                        {showImages && <Thumb src={item.image} />}
                                        <div className="psearch__main">
                                            <span className="psearch__name">
                                                <Highlight text={item.name} query={query} />
                                                {item.variationLabel && (
                                                    <span className="psearch__variant">
                                                        <Highlight text={item.variationLabel} query={query} />
                                                    </span>
                                                )}
                                            </span>
                                            <span className="psearch__meta">
                                                <span className="psearch__code"><Highlight text={item.code} query={query} /></span>
                                                {showPrice && Number.isFinite(Number(item.price)) && item.price !== null && (
                                                    <span>{currency}{Number(item.price).toFixed(2)}</span>
                                                )}
                                            </span>
                                        </div>
                                        {item.isService ? (
                                            <span className="psearch__stock is-service">Servicio</span>
                                        ) : hasStock && (
                                            <span className={`psearch__stock ${Number(stock) > 0 ? '' : 'is-empty'}`}>
                                                {Number(stock) > 0 ? `Stock ${Number(stock)}` : 'Sin stock'}
                                            </span>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                    {total > results.length && (
                        <div className="psearch__more">
                            Mostrando {results.length} de {total}. Escribe más para afinar.
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default ProductSearchBox;
