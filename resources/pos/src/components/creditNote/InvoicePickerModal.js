import React, { useEffect, useRef, useState } from "react";
import { Modal } from "react-bootstrap";
import dayjs from "dayjs";
import apiConfig from "../../config/apiConfig";
import { money } from "./creditNoteLines";
import "../../assets/scss/frontend/recent-sales.scss";

// Todas las facturas, con buscador y «Cargar más», para elegir la que se
// va a acreditar. Usa el mismo estilo del modal de ventas recientes.
const PER_PAGE = 10;

export const invoiceBadge = (factura) => {
    if (factura.consumidor_final) return { label: "Consumidor final", tone: "is-pending" };
    if (Number(factura.disponible_acreditar) <= 0) return { label: "Ya acreditada", tone: "is-pending" };
    if (factura.estado_sri && factura.estado_sri !== "AUTORIZADA") return { label: "Sin autorizar", tone: "is-partial" };
    return { label: "Disponible", tone: "is-paid" };
};

const InvoicePickerModal = ({ show, onHide, onSelect, initialSearch = "" }) => {
    const [search, setSearch] = useState(initialSearch);
    const [rows, setRows] = useState([]);
    const [meta, setMeta] = useState({ current_page: 0, last_page: 1, total: 0 });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const requestRef = useRef(0);

    const load = (page, term, append) => {
        const requestId = ++requestRef.current;
        setLoading(true);
        setError(null);
        apiConfig.get("credit-notes/facturas", { params: { page, per_page: PER_PAGE, search: term || undefined } })
            .then((response) => {
                if (requestId !== requestRef.current) return;
                const data = response.data.data || [];
                setRows((current) => (append ? [...current, ...data] : data));
                setMeta(response.data.meta || {});
            })
            .catch((err) => requestId === requestRef.current
                && setError(err?.response?.data?.message || "No se pudieron cargar las facturas."))
            .finally(() => requestId === requestRef.current && setLoading(false));
    };

    useEffect(() => {
        if (show) setSearch(initialSearch);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [show]);

    useEffect(() => {
        if (!show) return undefined;
        const timer = setTimeout(() => load(1, search.trim(), false), search ? 350 : 0);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [show, search]);

    return (
        <Modal show={show} onHide={onHide} centered size="xl" className="pos-modal recent-sales-modal" aria-labelledby="invoice-picker-title">
            <Modal.Header closeButton>
                <div>
                    <span className="recent-sales-modal__eyebrow">Nota de crédito</span>
                    <Modal.Title id="invoice-picker-title">Elegir factura</Modal.Title>
                    <p>Busca por número de factura, referencia o cliente.</p>
                </div>
            </Modal.Header>
            <Modal.Body>
                <div className="recent-sales-modal__search">
                    <i className="bi bi-search" />
                    <input type="search" className="form-control" value={search} autoFocus
                        placeholder="001-001-000000123, VE_123 o nombre del cliente"
                        aria-label="Buscar factura" onChange={(e) => setSearch(e.target.value)} />
                    {meta.total > 0 && <span>{meta.total} {meta.total === 1 ? "factura" : "facturas"}</span>}
                </div>

                {error && <div className="recent-sales-modal__notice"><i className="bi bi-exclamation-triangle" /> {error}</div>}

                {!loading && !error && rows.length === 0 ? (
                    <div className="recent-sales-modal__empty">
                        <i className="bi bi-receipt" />
                        <strong>No encontramos facturas</strong>
                        <span>Prueba con otro número o nombre de cliente.</span>
                    </div>
                ) : (
                    <div className="recent-sales-table">
                        <table>
                            <thead>
                                <tr>
                                    <th>Fecha</th>
                                    <th>Factura</th>
                                    <th>Cliente</th>
                                    <th className="is-num">Total</th>
                                    <th>Estado</th>
                                    <th className="is-num is-hide-sm">Disponible</th>
                                    <th className="is-actions">Elegir</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((factura) => {
                                    const badge = invoiceBadge(factura);
                                    return (
                                        <tr key={factura.sale_id}>
                                            <td className="is-date">
                                                <span className="recent-sales-table__day">{factura.fecha ? dayjs(factura.fecha).format("DD/MM/YYYY") : "—"}</span>
                                            </td>
                                            <td className="is-ref">
                                                <strong className="recent-sales-table__ref">{factura.numero_comprobante}</strong>
                                                {factura.numero_comprobante !== factura.reference_code && <small>{factura.reference_code}</small>}
                                            </td>
                                            <td className="recent-sales-table__customer" title={factura.customer_name}>
                                                {factura.customer_name}
                                                {factura.customer_identification && <small>{factura.customer_identification}</small>}
                                            </td>
                                            <td className="is-num is-total"><strong>{money(factura.total)}</strong></td>
                                            <td className="is-status"><span className={`recent-sales-table__status ${badge.tone}`}>{badge.label}</span></td>
                                            <td className="is-num is-hide-sm">{money(factura.disponible_acreditar)}</td>
                                            <td className="is-actions">
                                                <div className="recent-sales-table__actions">
                                                    <button type="button" className="is-edit" title="Elegir esta factura"
                                                        aria-label={`Elegir ${factura.numero_comprobante}`}
                                                        onClick={() => onSelect(factura)}>
                                                        <i className="bi bi-check2" />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}

                {loading && <div className="recent-sales-modal__loading"><i className="bi bi-arrow-repeat" /> Cargando facturas…</div>}
                {!loading && meta.current_page < meta.last_page && (
                    <button type="button" className="recent-sales-modal__more" onClick={() => load(meta.current_page + 1, search.trim(), true)}>
                        Cargar más
                    </button>
                )}
            </Modal.Body>
        </Modal>
    );
};

export default InvoicePickerModal;
