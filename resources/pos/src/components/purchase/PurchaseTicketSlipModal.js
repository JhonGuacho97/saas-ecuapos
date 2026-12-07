import { Fragment, useEffect, useRef, useState } from "react";
import { Modal } from "react-bootstrap";
import { connect } from "react-redux";
import { useReactToPrint } from "react-to-print";
import apiConfig from "../../config/apiConfig";
import { apiBaseURL } from "../../constants";
import { getFormattedDate } from "../../shared/sharedMethod";

// Ticket de 80 mm de una compra, con el mismo formato que el de ventas
// (TicketSlipModal). Solo imprime: compras no se comparte.
const PURCHASE_STATUS = { 1: "Recibida", 2: "Pendiente", 3: "Ordenada" };
const PAYMENT_TYPE = { 1: "Efectivo", 2: "Cheque", 3: "Transferencia", 4: "Otro" };

const toNumber = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
};
const money = (value) => toNumber(value).toFixed(2);
// Datos importados guardan a veces el texto "null" en vez de vacío.
const text = (value) => {
    const clean = value === null || value === undefined ? "" : String(value).trim();
    return clean && clean.toLowerCase() !== "null" ? clean : "";
};

const ticketStyle = {
    width: "72mm",
    maxWidth: "72mm",
    margin: "0 auto",
    fontFamily: "'Courier New', Courier, monospace",
    fontSize: "12px",
    color: "#000",
    backgroundColor: "#fff",
    padding: "6px",
    lineHeight: "1.4",
};
const rowStyle = {
    display: "flex",
    justifyContent: "space-between",
    gap: "8px",
    padding: "4px 0",
    fontSize: "12px",
};
const dividerStyle = { borderBottom: "1px dashed #000", margin: "6px 0" };

const PurchaseTicketSlipModal = ({ purchaseId, show, onClose, frontSetting, allConfigData }) => {
    const printRef = useRef();
    const [purchase, setPurchase] = useState(null);
    const [error, setError] = useState(null);

    useEffect(() => {
        if (!show || !purchaseId) {
            return;
        }
        let active = true;
        setPurchase(null);
        setError(null);
        apiConfig
            .get(`${apiBaseURL.PURCHASE_DETAILS}/${purchaseId}`)
            .then((response) => active && setPurchase(response.data.data || {}))
            .catch((err) => active && setError(err?.response?.data?.message || "No se pudo cargar la compra."));
        return () => {
            active = false;
        };
    }, [show, purchaseId]);

    const handlePrint = useReactToPrint({
        content: () => printRef.current,
        pageStyle: `
@media print {
    * {
        box-sizing: border-box !important;
        font-family: Arial, sans-serif !important;
        -webkit-font-smoothing: none !important;
    }
    body {
        margin: 0 !important;
        padding: 0 !important;
        background: white !important;
        width: 80mm !important;
    }
    table {
        width: 100% !important;
        border-collapse: collapse !important;
    }
}
        `,
    });

    const details = purchase || {};
    const company = details.company_info || {};
    const supplier = details.supplier || {};
    const items = Array.isArray(details.purchase_items) ? details.purchase_items : [];
    const itemsSubtotal = items.reduce((total, item) => total + toNumber(item.sub_total), 0);
    const itemDiscountTotal = items.reduce((total, item) => total + toNumber(item.discount_amount), 0);
    const itemTaxTotal = items.reduce((total, item) => total + toNumber(item.tax_amount), 0);
    const orderTaxTotal = toNumber(details.tax_amount);
    const totalTax = itemTaxTotal + orderTaxTotal;
    const purchaseDiscount = toNumber(details.discount);
    const shipping = toNumber(details.shipping);
    const grandTotal = toNumber(details.grand_total);
    const paidAmount = toNumber(details.paid_amount);
    const paymentLabel = PAYMENT_TYPE[Number(details.payment_type)];
    const hasPayment = Boolean(paymentLabel) || paidAmount > 0;
    const supplierAddress = [text(supplier.address), text(supplier.city)].filter(Boolean).join(", ");

    return (
        <Modal
            show={show}
            onHide={onClose}
            size="md"
            aria-labelledby="purchase-ticket-title"
            centered
            className="pos-modal"
        >
            <Modal.Header closeButton className="pb-3">
                <Modal.Title id="purchase-ticket-title">Ticket de compra</Modal.Title>
            </Modal.Header>

            <Modal.Body className="pt-0 pb-3">
                {error ? (
                    <div className="text-center text-danger py-4">{error}</div>
                ) : !purchase ? (
                    <div className="text-center text-muted py-4">Cargando compra…</div>
                ) : (
                    <div ref={printRef} style={ticketStyle}>
                        {/* Empresa */}
                        <div style={{ textAlign: "center" }}>
                            {frontSetting?.value?.logo && (
                                <img src={frontSetting.value.logo} alt="" style={{ width: "55px", marginBottom: "4px" }} />
                            )}
                            <div style={{ fontWeight: "bold", fontSize: "13px" }}>
                                {company.sri_nombre_comercial || details.warehouse?.name || company.company_name}
                            </div>
                            {company.sri_ruc && <div style={{ fontSize: "10px" }}>RUC: {company.sri_ruc}</div>}
                            <div style={{ fontSize: "10px" }}>
                                {company.sri_dir_matriz || company.address}
                            </div>
                            {company.email && <div style={{ fontSize: "10px" }}>{company.email}</div>}
                        </div>

                        <div style={dividerStyle} />

                        {/* Documento */}
                        <div style={{ textAlign: "center", fontSize: "11px" }}>
                            <div style={{ fontWeight: "bold" }}>COMPROBANTE DE COMPRA</div>
                            <div style={{ fontSize: "10px", marginBottom: "3px" }}>Documento interno no tributario</div>
                            <div>No: {details.reference_code}</div>
                            <div>Fecha: {getFormattedDate(details.date, allConfigData)}</div>
                            {PURCHASE_STATUS[Number(details.status)] && (
                                <div>Estado: {PURCHASE_STATUS[Number(details.status)]}</div>
                            )}
                        </div>

                        <div style={dividerStyle} />

                        {/* Proveedor y bodega */}
                        <div style={{ fontSize: "11px" }}>
                            <div><strong>Proveedor:</strong> {text(supplier.name) || "-"}</div>
                            {text(supplier.phone) && <div><strong>Teléfono:</strong> {text(supplier.phone)}</div>}
                            {supplierAddress && <div><strong>Dirección:</strong> {supplierAddress}</div>}
                            <div><strong>Bodega:</strong> {details.warehouse?.name || "-"}</div>
                        </div>

                        <div style={dividerStyle} />

                        {/* Detalle de productos */}
                        <table style={{ width: "100%", fontSize: "11px", borderCollapse: "collapse", tableLayout: "fixed" }}>
                            <thead>
                                <tr style={{ borderBottom: "1px solid #000", borderTop: "1px solid #000" }}>
                                    <th align="left" style={{ width: "32%" }}>Detalle</th>
                                    <th align="center" style={{ width: "14%" }}>Cant.</th>
                                    <th align="right" style={{ width: "25%" }}>Costo</th>
                                    <th align="right" style={{ width: "29%" }}>Total</th>
                                </tr>
                            </thead>
                            <tbody>
                                {items.map((item, index) => {
                                    const product = item.product || {};
                                    const presentation = item.product_presentation || {};
                                    const variant = presentation?.variation_type?.name || product?.variation_type?.name;
                                    const productName = variant
                                        ? `${product.name || "Producto"} (${variant})`
                                        : product.name || "Producto";
                                    const usesPresentation = Boolean(item.product_presentation_id)
                                        && toNumber(item.presentation_quantity) > 0;
                                    const quantity = usesPresentation
                                        ? toNumber(item.presentation_quantity)
                                        : toNumber(item.quantity);
                                    const unitCost = toNumber(item.product_cost ?? item.net_unit_cost);
                                    const lineTotal = item.sub_total !== null && item.sub_total !== undefined
                                        ? toNumber(item.sub_total)
                                        : quantity * unitCost;
                                    const taxRate = toNumber(item.tax_value);
                                    const discountAmount = toNumber(item.discount_amount);
                                    const taxLabel = taxRate > 0
                                        ? `IVA ${taxRate}% ${Number(item.tax_type) === 2 ? "incluido" : "adicional"} · $${money(item.tax_amount)}`
                                        : "Sin IVA";

                                    return (
                                        <Fragment key={item.id || index}>
                                            <tr>
                                                <td colSpan="4" style={{ paddingTop: "5px", fontWeight: "bold", overflowWrap: "anywhere" }}>
                                                    {productName}
                                                </td>
                                            </tr>
                                            <tr style={{ borderBottom: "1px dotted #aaa" }}>
                                                <td style={{ fontSize: "9px", lineHeight: "1.25", paddingBottom: "5px" }}>
                                                    <div>{taxLabel}</div>
                                                    {discountAmount > 0 && <div>Desc. -${money(discountAmount)}</div>}
                                                </td>
                                                <td align="center" style={{ paddingBottom: "5px" }}>{quantity.toFixed(2)}</td>
                                                <td align="right" style={{ paddingBottom: "5px" }}>$ {money(unitCost)}</td>
                                                <td align="right" style={{ paddingBottom: "5px", fontWeight: "bold" }}>$ {money(lineTotal)}</td>
                                            </tr>
                                        </Fragment>
                                    );
                                })}
                            </tbody>
                        </table>

                        <div style={dividerStyle} />

                        {/* Totales */}
                        <div style={{ fontSize: "11px" }}>
                            <div style={rowStyle}>
                                <span>Subtotal</span>
                                <span>$ {money(itemsSubtotal)}</span>
                            </div>
                            {itemDiscountTotal > 0 && (
                                <div style={rowStyle}>
                                    <span>Descuentos en productos (aplicados)</span>
                                    <span>- $ {money(itemDiscountTotal)}</span>
                                </div>
                            )}
                            {purchaseDiscount > 0 && (
                                <div style={rowStyle}>
                                    <span>Descuento general</span>
                                    <span>- $ {money(purchaseDiscount)}</span>
                                </div>
                            )}
                            {totalTax <= 0 ? (
                                <div style={rowStyle}>
                                    <span>Condición tributaria</span>
                                    <strong>Sin IVA</strong>
                                </div>
                            ) : (
                                <>
                                    {itemTaxTotal > 0 && (
                                        <div style={rowStyle}>
                                            <span>IVA en productos (incluido)</span>
                                            <span>$ {money(itemTaxTotal)}</span>
                                        </div>
                                    )}
                                    {orderTaxTotal > 0 && (
                                        <div style={rowStyle}>
                                            <span>IVA adicional {toNumber(details.tax_rate) > 0 ? `(${toNumber(details.tax_rate)}%)` : ""}</span>
                                            <span>+ $ {money(orderTaxTotal)}</span>
                                        </div>
                                    )}
                                </>
                            )}
                            {shipping > 0 && (
                                <div style={rowStyle}>
                                    <span>Envío</span>
                                    <span>$ {money(shipping)}</span>
                                </div>
                            )}
                            <div style={{
                                ...rowStyle,
                                fontWeight: "bold",
                                fontSize: "13px",
                                borderTop: "1px dashed #000",
                                marginTop: "4px",
                                paddingTop: "4px",
                            }}>
                                <span>TOTAL</span>
                                <span>$ {money(grandTotal)}</span>
                            </div>
                        </div>

                        {/* Pago: solo si la compra registró uno */}
                        {hasPayment && (
                            <>
                                <div style={dividerStyle} />
                                <div style={{ fontSize: "11px" }}>
                                    <div style={{ fontWeight: "bold", marginBottom: "2px" }}>Pago</div>
                                    <div style={rowStyle}>
                                        <span>{paymentLabel || "Pagado"}</span>
                                        <span>$ {money(paidAmount)}</span>
                                    </div>
                                    {grandTotal - paidAmount > 0.005 && (
                                        <div style={rowStyle}>
                                            <span>Saldo pendiente</span>
                                            <span>$ {money(grandTotal - paidAmount)}</span>
                                        </div>
                                    )}
                                </div>
                            </>
                        )}

                        <div style={dividerStyle} />

                        <div style={{ fontSize: "11px" }}>
                            <strong>Notas:</strong>
                            <div>{text(details.notes) || "N/A"}</div>
                        </div>

                        <div style={dividerStyle} />

                        <div style={{ textAlign: "center", fontSize: "10px" }}>
                            <div>Conserve este comprobante</div>
                            <div>{details.reference_code}</div>
                        </div>
                    </div>
                )}
            </Modal.Body>

            <Modal.Footer className="justify-content-center pt-2">
                <button className="btn btn-primary text-white" onClick={handlePrint} disabled={!purchase}>
                    Imprimir
                </button>
                <button className="btn btn-danger" onClick={onClose}>
                    Cancelar
                </button>
            </Modal.Footer>
        </Modal>
    );
};

const mapStateToProps = (state) => {
    const { frontSetting, allConfigData } = state;
    return { frontSetting, allConfigData };
};

export default connect(mapStateToProps)(PurchaseTicketSlipModal);
