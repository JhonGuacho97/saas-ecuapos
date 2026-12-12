import React, { useEffect, useRef, useState } from "react";
import { Modal } from "react-bootstrap";
import { useNavigate } from "react-router";
import dayjs from "dayjs";
import apiConfig from "../../../config/apiConfig";
import TicketSlipModal from "../paymentSlipModal/TicketSlipModal";
import "../../../assets/scss/frontend/recent-sales.scss";

// «Mis ventas recientes» del POS: solo las ventas de quien inició sesión
// (lo asegura el servidor). Desde aquí se reimprime el ticket o se abre
// la venta para editarla.
const METHOD = { 1: "Efectivo", 2: "Cheque", 3: "Transferencia", 4: "Otro" };
const STATUS = {
    1: { label: "Pagada", tone: "is-paid" },
    2: { label: "Pendiente", tone: "is-pending" },
    3: { label: "Abono", tone: "is-partial" },
};
const PER_PAGE = 10;

const dayLabel = (value) => {
    const day = dayjs(value);
    if (day.isSame(dayjs(), "day")) return "Hoy";
    if (day.isSame(dayjs().subtract(1, "day"), "day")) return "Ayer";
    return day.format("DD/MM/YYYY");
};

const RecentSalesModal = ({ show, onHide, cartCount = 0, currency = "$", frontSetting, allConfigData }) => {
    const navigate = useNavigate();
    const [search, setSearch] = useState("");
    const [sales, setSales] = useState([]);
    const [meta, setMeta] = useState({ current_page: 0, last_page: 1, total: 0, can_edit: false });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [confirmEdit, setConfirmEdit] = useState(null);
    const [ticketSaleId, setTicketSaleId] = useState(null);
    const requestRef = useRef(0);

    const load = (page, term, append) => {
        const requestId = ++requestRef.current;
        setLoading(true);
        setError(null);
        apiConfig.get("pos/my-recent-sales", { params: { page, per_page: PER_PAGE, search: term || undefined } })
            .then((response) => {
                if (requestId !== requestRef.current) return;
                const rows = response.data.data || [];
                setSales((current) => (append ? [...current, ...rows] : rows));
                setMeta(response.data.meta || {});
            })
            .catch((err) => requestId === requestRef.current
                && setError(err?.response?.data?.message || "No se pudieron cargar tus ventas."))
            .finally(() => requestId === requestRef.current && setLoading(false));
    };

    // Al abrir se carga la primera página; al escribir, con una pausa.
    useEffect(() => {
        if (!show) return undefined;
        const timer = setTimeout(() => load(1, search.trim(), false), search ? 350 : 0);
        return () => clearTimeout(timer);
    }, [show, search]);

    useEffect(() => {
        if (!show) {
            setConfirmEdit(null);
        }
    }, [show]);

    const money = (value) => `${currency}${Number(value || 0).toFixed(2)}`;
    const goToEdit = (sale) => {
        setConfirmEdit(null);
        onHide();
        navigate(`/app/sales/edit/${sale.id}?from=pos`);
    };

    return (
        <>
            <Modal show={show && !ticketSaleId} onHide={onHide} centered size="xl" className="pos-modal recent-sales-modal"
                aria-labelledby="recent-sales-title">
                <Modal.Header closeButton>
                    <div>
                        <span className="recent-sales-modal__eyebrow">Mis ventas</span>
                        <Modal.Title id="recent-sales-title">Ventas recientes</Modal.Title>
                        <p>Solo ves las ventas que registraste tú.</p>
                    </div>
                </Modal.Header>
                <Modal.Body>
                    <div className="recent-sales-modal__search">
                        <i className="bi bi-search" />
                        <input type="search" className="form-control" value={search} autoFocus
                            placeholder="Buscar por referencia o cliente"
                            aria-label="Buscar venta"
                            onChange={(e) => setSearch(e.target.value)} />
                        {meta.total > 0 && <span>{meta.total} {meta.total === 1 ? "venta" : "ventas"}</span>}
                    </div>

                    {error && <div className="recent-sales-modal__notice"><i className="bi bi-exclamation-triangle" /> {error}</div>}

                    {!loading && !error && sales.length === 0 ? (
                        <div className="recent-sales-modal__empty">
                            <i className="bi bi-receipt" />
                            <strong>{search ? "No encontramos ventas" : "Aún no tienes ventas"}</strong>
                            <span>{search ? "Prueba con otra referencia o nombre de cliente." : "Tus ventas aparecerán aquí apenas cobres la primera."}</span>
                        </div>
                    ) : (
                        <div className="recent-sales-table">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Fecha</th>
                                        <th>Referencia</th>
                                        <th>Cliente</th>
                                        <th className="is-num">Total</th>
                                        <th>Estado</th>
                                        <th className="is-hide-sm">Forma de pago</th>
                                        <th className="is-actions">Acciones</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sales.map((sale) => {
                                        const status = STATUS[sale.payment_status] || STATUS[2];
                                        const when = sale.created_at || sale.date;
                                        const authorized = sale.invoice_status === "AUTORIZADA";
                                        const payments = sale.payments || [];
                                        const confirming = confirmEdit === sale.id;
                                        return (
                                            <React.Fragment key={sale.id}>
                                                <tr className={confirming ? "is-confirming" : ""}>
                                                    <td className="is-date">
                                                        <span className="recent-sales-table__day">{dayLabel(when)}</span>
                                                        <small>{dayjs(when).format("HH:mm")}</small>
                                                    </td>
                                                    <td className="is-ref">
                                                        <strong className="recent-sales-table__ref">{sale.reference_code}</strong>
                                                        {sale.invoice_status && (
                                                            <small className={authorized ? "is-sri" : ""}>
                                                                <i className="bi bi-patch-check" /> {authorized ? "Factura autorizada" : "Factura en proceso"}
                                                            </small>
                                                        )}
                                                        {Number(sale.is_return) === 1 && <small>Con devolución</small>}
                                                    </td>
                                                    <td className="recent-sales-table__customer" title={sale.customer_name}>{sale.customer_name}</td>
                                                    <td className="is-num is-total"><strong>{money(sale.grand_total)}</strong></td>
                                                    <td className="is-status"><span className={`recent-sales-table__status ${status.tone}`}>{status.label}</span></td>
                                                    <td className="is-hide-sm">
                                                        <div className="recent-sales-table__methods">
                                                            {payments.length
                                                                ? payments.map((payment, index) => (
                                                                    <span key={index}>{METHOD[payment.payment_type] || "Otro"} <b>{money(payment.amount)}</b></span>
                                                                ))
                                                                : <span className="is-muted">Sin cobros</span>}
                                                        </div>
                                                    </td>
                                                    <td className="is-actions">
                                                        <div className="recent-sales-table__actions">
                                                            <button type="button" className="is-ticket" title="Ver ticket" aria-label={`Ver ticket de ${sale.reference_code}`}
                                                                onClick={() => setTicketSaleId(sale.id)}>
                                                                <i className="bi bi-printer" />
                                                            </button>
                                                            <button type="button" className="is-edit" disabled={!meta.can_edit}
                                                                title={meta.can_edit ? "Editar venta" : "Tu rol no tiene el permiso «Editar mis ventas»."}
                                                                aria-label={`Editar ${sale.reference_code}`}
                                                                onClick={() => setConfirmEdit(confirming ? null : sale.id)}>
                                                                <i className="bi bi-pencil-square" />
                                                            </button>
                                                        </div>
                                                    </td>
                                                </tr>
                                                {confirming && (
                                                    <tr className="recent-sales-table__confirm-row">
                                                        <td colSpan={7}>
                                                            <div className="recent-sales-table__confirm">
                                                                <div>
                                                                    <i className="bi bi-pencil-square" />
                                                                    <span>
                                                                        <strong>¿Editar la venta {sale.reference_code}?</strong>
                                                                        {cartCount > 0
                                                                            ? `Saldrás del POS y se perderán los ${cartCount} productos del pedido actual. Ponlo en espera si lo necesitas.`
                                                                            : "Saldrás del POS a la pantalla de edición y volverás al guardar."}
                                                                    </span>
                                                                </div>
                                                                <div>
                                                                    <button type="button" className="is-neutral" onClick={() => setConfirmEdit(null)}>Cancelar</button>
                                                                    <button type="button" className="is-confirm" onClick={() => goToEdit(sale)}>Sí, editar</button>
                                                                </div>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                )}
                                            </React.Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {loading && <div className="recent-sales-modal__loading"><i className="bi bi-arrow-repeat" /> Cargando ventas…</div>}
                    {!loading && meta.current_page < meta.last_page && (
                        <button type="button" className="recent-sales-modal__more" onClick={() => load(meta.current_page + 1, search.trim(), true)}>
                            Cargar más
                        </button>
                    )}
                </Modal.Body>
            </Modal>
            {ticketSaleId && (
                <TicketSlipModal
                    saleId={ticketSaleId}
                    modalShowPaymentSlip={Boolean(ticketSaleId)}
                    handleCloseTicketModal={() => setTicketSaleId(null)}
                    frontSetting={frontSetting}
                    allConfigData={allConfigData}
                />
            )}
        </>
    );
};

export default RecentSalesModal;
