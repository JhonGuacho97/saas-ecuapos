import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import dayjs from 'dayjs';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import { toastType } from '../../constants';
import CreditNoteCategoryModal from './CreditNoteCategoryModal';
import CreditNoteItemsTable from './CreditNoteItemsTable';
import InvoicePickerModal, { invoiceBadge } from './InvoicePickerModal';
import {
    CONCEPTOS, DEVOLUCION, MOTIVOS_SUGERIDOS, lineaParaEnviar, montosDeLinea, money, valorUnitarioOriginal,
} from './creditNoteLines';
import '../../assets/scss/custom/pages/sales-form.scss';
import '../../assets/scss/custom/pages/credit-note-form.scss';

// Nueva nota de crédito en tres pasos: elegir la factura, decir qué tipo
// de ajuste es y marcar qué se acredita. El resumen de la derecha avisa
// antes de guardar si algo no cuadra.
const GENERAR_COMO = [
    { value: 'SALDO', label: 'Rebajar de la factura', help: 'Descuenta de lo que el cliente debe por esta factura.' },
    { value: 'ANTICIPO', label: 'Saldo a favor', help: 'Queda a favor del cliente; no cambia lo que debe de esta factura.' },
];

const nombreUsuario = () => {
    try {
        const user = JSON.parse(localStorage.getItem('loginUserArray') || '{}');
        return [user.first_name, user.last_name].filter((part) => part && part !== 'null').join(' ');
    } catch (e) {
        return '';
    }
};

const edicionInicial = (lines) => Object.fromEntries(
    lines.map((line) => [line.id, { qty: 0, valor: Number(valorUnitarioOriginal(line).toFixed(4)) }])
);

const CreditNoteForm = () => {
    const navigate = useNavigate();
    const dispatch = useDispatch();
    const location = useLocation();
    const searchRef = useRef(null);

    // Paso 1: factura
    const [search, setSearch] = useState('');
    const [results, setResults] = useState([]);
    const [searching, setSearching] = useState(false);
    const [showResults, setShowResults] = useState(false);
    const [activeIndex, setActiveIndex] = useState(0);
    const [showPicker, setShowPicker] = useState(false);
    const [factura, setFactura] = useState(null);
    const [loadingFactura, setLoadingFactura] = useState(false);

    // Pasos 2 y 3
    const [concepto, setConcepto] = useState(DEVOLUCION);
    const [generarComo, setGenerarComo] = useState('SALDO');
    const [motivo, setMotivo] = useState('');
    const [edits, setEdits] = useState({});
    const [showMore, setShowMore] = useState(false);
    const [date, setDate] = useState(dayjs().format('YYYY-MM-DD'));
    const [vendedor, setVendedor] = useState(nombreUsuario);
    const [categoryId, setCategoryId] = useState('');
    const [categorias, setCategorias] = useState([]);
    const [showCategoryModal, setShowCategoryModal] = useState(false);
    const [saving, setSaving] = useState(null);
    const [motivoError, setMotivoError] = useState(false);

    const cargarCategorias = () => {
        apiConfig.get('/credit-note-categories').then((res) => setCategorias(res.data.data || []));
    };

    useEffect(() => {
        cargarCategorias();
    }, []);

    const elegirFactura = (saleId) => {
        setShowResults(false);
        setShowPicker(false);
        setLoadingFactura(true);
        apiConfig.get('/credit-notes/buscar-factura', { params: { sale_id: saleId } })
            .then((res) => {
                const data = res.data.data;
                setFactura(data);
                setEdits(edicionInicial(data.sale_items || []));
                setSearch('');
            })
            .catch((error) => dispatch(addToast({
                text: error?.response?.data?.message || 'No se pudo cargar la factura.',
                type: toastType.ERROR,
            })))
            .finally(() => setLoadingFactura(false));
    };

    // Acceso directo desde Ventas o Facturas electrónicas: ?sale=ID
    useEffect(() => {
        const saleId = new URLSearchParams(location.search).get('sale');
        if (saleId) elegirFactura(saleId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [location.search]);

    // Buscador con sugerencias mientras se escribe.
    useEffect(() => {
        if (factura || !showResults) return undefined;
        const timer = setTimeout(() => {
            setSearching(true);
            apiConfig.get('/credit-notes/facturas', { params: { search: search.trim() || undefined, per_page: 6 } })
                .then((res) => {
                    setResults(res.data.data || []);
                    setActiveIndex(0);
                })
                .catch(() => setResults([]))
                .finally(() => setSearching(false));
        }, search ? 300 : 0);
        return () => clearTimeout(timer);
    }, [search, showResults, factura]);

    const onSearchKeyDown = (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setShowResults(true);
            setActiveIndex((i) => Math.min(i + 1, results.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((i) => Math.max(i - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (results[activeIndex]) elegirFactura(results[activeIndex].sale_id);
        } else if (e.key === 'Escape') {
            setShowResults(false);
        }
    };

    const cambiarFactura = () => {
        setFactura(null);
        setEdits({});
        setTimeout(() => searchRef.current?.focus(), 0);
    };

    const cambiarConcepto = (value) => {
        if (value === concepto) return;
        // Un motivo sugerido del concepto anterior ya no corresponde.
        if ((MOTIVOS_SUGERIDOS[concepto] || []).includes(motivo)) setMotivo('');
        setConcepto(value);
        // Cambia lo que se puede acreditar por línea: se empieza de cero.
        setEdits(edicionInicial(factura?.sale_items || []));
    };

    const lines = factura?.sale_items || [];
    const bloqueada = factura && (factura.consumidor_final || Number(factura.disponible_acreditar) <= 0);

    const totales = useMemo(() => lines.reduce((acc, line) => {
        const edit = edits[line.id];
        if (!edit || !(edit.qty > 0)) return acc;
        const montos = montosDeLinea(line, edit, concepto);
        return {
            subtotal: acc.subtotal + montos.subtotal,
            impuesto: acc.impuesto + montos.impuesto,
            total: acc.total + montos.total,
            lineas: acc.lineas + 1,
        };
    }, { subtotal: 0, impuesto: 0, total: 0, lineas: 0 }), [lines, edits, concepto]);

    const disponible = Number(factura?.disponible_acreditar || 0);
    const excede = totales.total > disponible + 0.02;
    const valorInvalido = concepto !== DEVOLUCION && lines.some((line) => {
        const edit = edits[line.id];
        return edit?.qty > 0 && !(Number(edit.valor) > 0 && Number(edit.valor) <= valorUnitarioOriginal(line) + 0.0001);
    });

    const pendiente = !factura ? 'Elige la factura de origen.'
        : factura.consumidor_final ? 'El SRI no permite notas de crédito a consumidor final.'
            : disponible <= 0 ? 'Esta factura ya fue acreditada por completo.'
                : totales.lineas === 0 ? 'Marca al menos un producto.'
                    : valorInvalido ? 'Revisa el valor unitario: debe ser mayor a 0 y no pasar del facturado.'
                        : excede ? `El total pasa lo disponible de la factura (${money(disponible)}).`
                            : null;

    const guardar = (emitir) => {
        if (pendiente) {
            dispatch(addToast({ text: pendiente, type: toastType.ERROR }));
            return;
        }
        if (!motivo.trim()) {
            setMotivoError(true);
            dispatch(addToast({ text: 'Escribe el motivo de la nota de crédito.', type: toastType.ERROR }));
            return;
        }

        const items = lines
            .filter((line) => edits[line.id]?.qty > 0)
            .map((line) => lineaParaEnviar(line, edits[line.id], concepto));

        const payload = {
            date,
            sale_id: factura.sale_id,
            customer_id: factura.customer_id,
            warehouse_id: factura.warehouse_id,
            vendedor,
            generar_como: generarComo,
            concepto,
            credit_note_category_id: categoryId || null,
            motivo: motivo.trim(),
            tax_rate: 0,
            discount: 0,
            shipping: 0,
            credit_note_items: items,
        };

        setSaving(emitir ? 'emitir' : 'borrador');
        apiConfig.post('/credit-notes', payload)
            .then(async (res) => {
                const id = res.data.data.id;
                if (!emitir) {
                    dispatch(addToast({ text: 'Nota de crédito guardada. Puedes emitirla desde su detalle.' }));
                    navigate(`/app/credit-notes/${id}`);
                    return;
                }
                try {
                    const emision = await apiConfig.post(`/credit-notes/${id}/emitir`);
                    dispatch(addToast({ text: emision.data.message || 'Nota guardada y enviada al SRI.' }));
                } catch (error) {
                    dispatch(addToast({
                        text: `La nota se guardó, pero no se pudo enviar al SRI: ${error?.response?.data?.message || 'inténtalo desde su detalle.'}`,
                        type: toastType.WARNING,
                    }));
                }
                navigate(`/app/credit-notes/${id}`);
            })
            .catch((error) => {
                dispatch(addToast({
                    text: error?.response?.data?.message || 'No se pudo crear la nota de crédito.',
                    type: toastType.ERROR,
                }));
            })
            .finally(() => setSaving(null));
    };

    const customer = factura?.customer?.attributes || factura?.customer || {};
    const conceptoActual = CONCEPTOS.find((c) => c.value === concepto);
    const facturaBadge = factura ? invoiceBadge(factura) : null;

    return (
        <div className="sale-form-v2 credit-note-form-v2">
            <div className="sale-form-heading">
                <div>
                    <span className="sale-form-eyebrow">Documentos tributarios</span>
                    <h1>Nueva nota de crédito</h1>
                    <p>Elige la factura, indica el tipo de ajuste y marca qué se acredita.</p>
                </div>
                <div className={`sale-form-heading-status ${factura && !bloqueada ? 'is-ready' : ''}`}>
                    <span className="sale-status-dot" />
                    {factura ? (bloqueada ? 'Revisa la factura' : 'Factura vinculada') : 'Borrador'}
                </div>
            </div>

            <div className="row g-4 align-items-start">
                <div className="col-xl-8">
                    {/* Paso 1: factura */}
                    <section className="sale-panel credit-step">
                        <div className="sale-panel-heading">
                            <div className="credit-step__number">1</div>
                            <div>
                                <h2>Factura de origen</h2>
                                <p>Busca por número de factura, referencia o nombre del cliente.</p>
                            </div>
                            {factura && (
                                <button type="button" className="btn credit-link-button" onClick={cambiarFactura}>
                                    <i className="bi bi-arrow-repeat" /> Cambiar
                                </button>
                            )}
                        </div>

                        {loadingFactura && (
                            <div className="credit-loading"><span className="spinner-border spinner-border-sm" /> Cargando factura…</div>
                        )}

                        {!factura && !loadingFactura && (
                            <div className="credit-search">
                                <div className="credit-search__box">
                                    <i className="bi bi-search" />
                                    <input
                                        ref={searchRef}
                                        type="search"
                                        className="form-control"
                                        placeholder="001-001-000000123, VE_123 o nombre del cliente"
                                        aria-label="Buscar factura"
                                        value={search}
                                        autoFocus
                                        // Con el cursor listo para escribir, la lista solo se
                                        // abre al escribir o al hacer clic, no al entrar.
                                        onClick={() => setShowResults(true)}
                                        onBlur={() => setTimeout(() => setShowResults(false), 150)}
                                        onChange={(e) => {
                                            setSearch(e.target.value);
                                            setShowResults(true);
                                        }}
                                        onKeyDown={onSearchKeyDown}
                                    />
                                    {searching && <span className="spinner-border spinner-border-sm" />}
                                    <button type="button" className="btn credit-link-button" onClick={() => setShowPicker(true)}>
                                        <i className="bi bi-list-ul" /> Ver todas
                                    </button>
                                </div>

                                {showResults && (
                                    <div className="credit-search__results" role="listbox">
                                        {!searching && results.length === 0 && (
                                            <div className="credit-search__empty">No encontramos facturas con «{search}».</div>
                                        )}
                                        {results.map((row, index) => {
                                            const badge = invoiceBadge(row);
                                            return (
                                                <button
                                                    type="button"
                                                    role="option"
                                                    aria-selected={index === activeIndex}
                                                    key={row.sale_id}
                                                    className={`credit-search__item ${index === activeIndex ? 'is-active' : ''}`}
                                                    onMouseDown={(e) => e.preventDefault()}
                                                    onMouseEnter={() => setActiveIndex(index)}
                                                    onClick={() => elegirFactura(row.sale_id)}
                                                >
                                                    <span className="credit-search__main">
                                                        <strong>{row.numero_comprobante}</strong>
                                                        <small>{row.customer_name}{row.customer_identification ? ` · ${row.customer_identification}` : ''}</small>
                                                    </span>
                                                    <span className="credit-search__meta">
                                                        <strong>{money(row.total)}</strong>
                                                        <small>{row.fecha ? dayjs(row.fecha).format('DD/MM/YYYY') : ''}</small>
                                                    </span>
                                                    <span className={`credit-badge ${badge.tone}`}>{badge.label}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        )}

                        {factura && !loadingFactura && (
                            <>
                                <div className="credit-invoice-card">
                                    <div className="credit-invoice-card__head">
                                        <div>
                                            <span>Factura</span>
                                            <strong>{factura.numero_comprobante}</strong>
                                            <small>
                                                {factura.fecha ? dayjs(factura.fecha).format('DD/MM/YYYY') : ''}
                                                {factura.reference_code && factura.reference_code !== factura.numero_comprobante ? ` · ${factura.reference_code}` : ''}
                                            </small>
                                        </div>
                                        <span className={`credit-badge ${facturaBadge.tone}`}>{facturaBadge.label}</span>
                                    </div>
                                    <div className="credit-invoice-card__grid">
                                        <div><span>Cliente</span><strong>{customer.name || 'Sin cliente'}</strong></div>
                                        <div><span>Cédula / RUC</span><strong>{customer.identification || '—'}</strong></div>
                                        <div><span>Total factura</span><strong>{money(factura.grand_total)}</strong></div>
                                        <div><span>Disponible para acreditar</span><strong className="is-highlight">{money(disponible)}</strong></div>
                                    </div>
                                </div>
                                {factura.consumidor_final && (
                                    <div className="credit-alert is-danger">
                                        <i className="bi bi-x-octagon" />
                                        <span>El SRI no permite notas de crédito a <b>consumidor final</b>. Solo sobre facturas a un cliente con cédula, RUC o pasaporte.</span>
                                    </div>
                                )}
                                {!factura.consumidor_final && disponible <= 0 && (
                                    <div className="credit-alert is-danger">
                                        <i className="bi bi-x-octagon" />
                                        <span>Esta factura ya fue acreditada por completo ({money(factura.ya_acreditado)}).</span>
                                    </div>
                                )}
                                {!bloqueada && factura.estado_sri && factura.estado_sri !== 'AUTORIZADA' && (
                                    <div className="credit-alert is-warning">
                                        <i className="bi bi-exclamation-triangle" />
                                        <span>La factura todavía no está autorizada por el SRI ({factura.estado_sri}). La nota se puede guardar, pero el SRI la rechazará hasta que la factura esté autorizada.</span>
                                    </div>
                                )}
                            </>
                        )}
                    </section>

                    {/* Paso 2: tipo de nota */}
                    <section className={`sale-panel credit-step ${!factura || bloqueada ? 'is-locked' : ''}`}>
                        <div className="sale-panel-heading">
                            <div className="credit-step__number">2</div>
                            <div>
                                <h2>Tipo de nota</h2>
                                <p>{conceptoActual?.help}</p>
                            </div>
                        </div>

                        <div className="credit-concepts" role="radiogroup" aria-label="Concepto">
                            {CONCEPTOS.map((item) => (
                                <button
                                    type="button"
                                    role="radio"
                                    aria-checked={concepto === item.value}
                                    key={item.value}
                                    className={`credit-concept ${concepto === item.value ? 'is-active' : ''}`}
                                    disabled={!factura || bloqueada}
                                    onClick={() => cambiarConcepto(item.value)}
                                >
                                    <i className={`bi ${item.icon}`} />
                                    <span>{item.label}</span>
                                </button>
                            ))}
                        </div>

                        <label className="form-label mt-4" htmlFor="credit-note-reason">Motivo <span className="text-danger">*</span></label>
                        {MOTIVOS_SUGERIDOS[concepto]?.length > 0 && (
                            <div className="credit-chips">
                                {MOTIVOS_SUGERIDOS[concepto].map((sugerido) => (
                                    <button type="button" key={sugerido} disabled={!factura || bloqueada}
                                        className={motivo === sugerido ? 'is-active' : ''}
                                        onClick={() => {
                                            setMotivo(sugerido);
                                            setMotivoError(false);
                                        }}>
                                        {sugerido}
                                    </button>
                                ))}
                            </div>
                        )}
                        <textarea
                            id="credit-note-reason"
                            className={`form-control ${motivoError ? 'is-invalid' : ''}`}
                            rows="2"
                            value={motivo}
                            disabled={!factura || bloqueada}
                            onChange={(e) => {
                                setMotivo(e.target.value);
                                if (motivoError) setMotivoError(false);
                            }}
                            placeholder="Elige una sugerencia o escribe el motivo…"
                        />
                        {motivoError && <span className="credit-field-error">El motivo es obligatorio.</span>}

                        <label className="form-label mt-4">¿Cómo se aplica?</label>
                        <div className="credit-segment">
                            {GENERAR_COMO.map((item) => (
                                <button type="button" key={item.value} disabled={!factura || bloqueada}
                                    className={generarComo === item.value ? 'is-active' : ''}
                                    onClick={() => setGenerarComo(item.value)}>
                                    <strong>{item.label}</strong>
                                    <small>{item.help}</small>
                                </button>
                            ))}
                        </div>

                        <button type="button" className="btn credit-more-toggle" onClick={() => setShowMore((v) => !v)} aria-expanded={showMore}>
                            <i className={`bi ${showMore ? 'bi-chevron-up' : 'bi-chevron-down'}`} /> Más opciones
                            <small>Fecha, vendedor y categoría</small>
                        </button>
                        {showMore && (
                            <div className="row g-3 credit-more">
                                <div className="col-md-4">
                                    <label className="form-label" htmlFor="credit-date">Fecha de emisión</label>
                                    <input id="credit-date" type="date" className="form-control" value={date} onChange={(e) => setDate(e.target.value)} />
                                </div>
                                <div className="col-md-4">
                                    <label className="form-label" htmlFor="credit-seller">Vendedor</label>
                                    <input id="credit-seller" type="text" className="form-control" value={vendedor} onChange={(e) => setVendedor(e.target.value)} placeholder="Nombre del vendedor" />
                                </div>
                                <div className="col-md-4">
                                    <label className="form-label" htmlFor="credit-category">Categoría</label>
                                    <div className="credit-category-row">
                                        <select id="credit-category" className="form-select" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                                            <option value="">Sin categoría</option>
                                            {categorias.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                                        </select>
                                        <button type="button" className="btn credit-icon-button is-primary" onClick={() => setShowCategoryModal(true)} title="Nueva categoría" aria-label="Nueva categoría">
                                            <i className="bi bi-plus-lg" />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}
                    </section>

                    {/* Paso 3: productos */}
                    <section className={`sale-panel credit-step ${!factura || bloqueada ? 'is-locked' : ''}`}>
                        <div className="sale-panel-heading">
                            <div className="credit-step__number">3</div>
                            <div>
                                <h2>{concepto === DEVOLUCION ? 'Productos que devuelve' : 'Productos a acreditar'}</h2>
                                <p>{concepto === DEVOLUCION
                                    ? 'Marca lo que regresa y cuántas unidades. Vuelven al stock.'
                                    : 'Marca las líneas y ajusta la cantidad o el valor por unidad a acreditar.'}</p>
                            </div>
                            {factura && !bloqueada && lines.length > 0 && (
                                <div className="credit-bulk">
                                    <button type="button" onClick={() => setEdits(Object.fromEntries(lines.map((line) => [
                                        line.id,
                                        { ...edits[line.id], qty: concepto === DEVOLUCION ? Number(line.disponible) || 0 : Number(line.vendido) || 0 },
                                    ])))}>Todo</button>
                                    <button type="button" onClick={() => setEdits(Object.fromEntries(lines.map((line) => [
                                        line.id, { ...edits[line.id], qty: 0 },
                                    ])))}>Nada</button>
                                </div>
                            )}
                        </div>

                        {!factura ? (
                            <div className="credit-empty-state">
                                <i className="bi bi-receipt-cutoff" />
                                <div><strong>Primero elige una factura</strong><span>Sus productos aparecerán aquí.</span></div>
                            </div>
                        ) : (
                            <CreditNoteItemsTable
                                lines={lines}
                                edits={edits}
                                concepto={concepto}
                                onChange={(id, value) => setEdits((current) => ({ ...current, [id]: value }))}
                            />
                        )}
                    </section>
                </div>

                <div className="col-xl-4">
                    <aside className="sale-summary-panel credit-summary-panel">
                        <div className="sale-summary-heading">
                            <div>
                                <span className="sale-form-eyebrow">Resumen</span>
                                <h2>Nota de crédito</h2>
                            </div>
                            <i className="bi bi-calculator" />
                        </div>

                        <div className="credit-total-list">
                            <div><span>Total de la factura</span><strong>{money(factura?.grand_total)}</strong></div>
                            <div><span>Ya acreditado</span><strong>{money(factura?.ya_acreditado)}</strong></div>
                            <div><span>Disponible</span><strong>{money(disponible)}</strong></div>
                        </div>

                        <div className="credit-total-list is-note">
                            <div><span>Concepto</span><strong>{conceptoActual?.label}</strong></div>
                            <div><span>Líneas</span><strong>{totales.lineas}</strong></div>
                            <div><span>Subtotal</span><strong>{money(totales.subtotal)}</strong></div>
                            <div><span>IVA</span><strong>{money(totales.impuesto)}</strong></div>
                            <div className={`credit-grand-total ${excede ? 'is-over' : ''}`}>
                                <span>Total a acreditar</span><strong>{money(totales.total)}</strong>
                            </div>
                            {factura && !bloqueada && (
                                <div className="credit-remaining">
                                    <span>Quedará disponible</span>
                                    <strong>{money(Math.max(disponible - totales.total, 0))}</strong>
                                </div>
                            )}
                        </div>

                        {pendiente && (
                            <div className={`credit-summary-note ${factura && (bloqueada || excede || valorInvalido) ? 'is-danger' : ''}`}>
                                <i className="bi bi-info-circle" />
                                <span>{pendiente}</span>
                            </div>
                        )}

                        <div className="sale-form-actions credit-form-actions">
                            <button className="btn btn-primary" type="button" onClick={() => guardar(true)} disabled={Boolean(saving) || Boolean(pendiente)}>
                                {saving === 'emitir'
                                    ? <><span className="spinner-border spinner-border-sm" /> Guardando y emitiendo…</>
                                    : <><i className="bi bi-send-check" /> Guardar y emitir al SRI</>}
                            </button>
                            <button className="btn credit-draft-button" type="button" onClick={() => guardar(false)} disabled={Boolean(saving) || Boolean(pendiente)}>
                                {saving === 'borrador'
                                    ? <><span className="spinner-border spinner-border-sm" /> Guardando…</>
                                    : <><i className="bi bi-save" /> Guardar sin emitir</>}
                            </button>
                            <button className="btn btn-secondary" type="button" onClick={() => navigate('/app/credit-notes')} disabled={Boolean(saving)}>Cancelar</button>
                        </div>
                    </aside>
                </div>
            </div>

            <CreditNoteCategoryModal
                show={showCategoryModal}
                onHide={() => setShowCategoryModal(false)}
                onCreated={(nueva) => {
                    cargarCategorias();
                    setCategoryId(nueva.id);
                }}
            />
            <InvoicePickerModal
                show={showPicker}
                onHide={() => setShowPicker(false)}
                initialSearch={search}
                onSelect={(row) => elegirFactura(row.sale_id)}
            />
        </div>
    );
};

export default CreditNoteForm;
