import React, { useEffect, useState } from "react";
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import isoWeek from 'dayjs/plugin/isoWeek';
import relativeTime from 'dayjs/plugin/relativeTime';
dayjs.extend(utc);
dayjs.extend(localizedFormat);
dayjs.extend(isoWeek);
dayjs.extend(relativeTime);
import { connect, useDispatch, useSelector } from "react-redux";
import MasterLayout from "../MasterLayout";
import TabTitle from "../../shared/tab-title/TabTitle";
import ReactDataTable from "../../shared/table/ReactDataTable";
import { fetchSales } from "../../store/action/salesAction";
import DeleteSale from "./DeleteSale";
import {
    currencySymbolHandling,
    getFormattedDate,
    getFormattedMessage,
    placeholderText,
} from "../../shared/sharedMethod";
import { downloadPdf } from "../../store/action/downloadReportAction";
import apiConfig from "../../config/apiConfig";
import { addToast } from "../../store/action/toastAction";
import { toastType } from "../../constants";
import SweetAlert from "react-bootstrap-sweetalert";
import ActionDropDownButton from "../../shared/action-buttons/ActionDropDownButton";
import { fetchFrontSetting } from "../../store/action/frontSettingAction";
import ShowPayment from "../../shared/showPayment/ShowPayment";
import CreatePaymentModal from "./CreatePaymentModal";
import { fetchSalePayments } from "../../store/action/salePaymentAction";
import TopProgressBar from "../../shared/components/loaders/TopProgressBar";
import TicketSlipModal from "../../frontend/components/paymentSlipModal/TicketSlipModal";
import ResourceListHeader from "../../shared/components/ResourceListHeader";
import "../../assets/scss/custom/pages/resource-list.scss";

const Sales = (props) => {
    const {
        sales,
        fetchSales,
        totalRecord,
        isLoading,
        downloadPdf,
        fetchFrontSetting,
        frontSetting,
        isCallSaleApi,
        allConfigData,
    } = props;

    const [deleteModel, setDeleteModel] = useState(false);
    const [isShowPaymentModel, setIsShowPaymentModel] = useState(false);
    const [isCreatePaymentOpen, setIsCreatePaymentOpen] = useState(false);
    const [isDelete, setIsDelete] = useState(null);
    const [createPaymentItem, setCreatePaymentItem] = useState({});
    const { allSalePayments } = useSelector((state) => state);
    const [tableArray, setTableArray] = useState([]);

    const [modalShowPaymentSlip, setModalShowPaymentSlip] = useState(false);
    const [selectedSale, setSelectedSale] = useState(null);

    useEffect(() => {
        fetchFrontSetting();
    }, []);

    const currencySymbol =
        frontSetting &&
        frontSetting.value &&
        frontSetting.value.currency_symbol;

    const onChange = (filter) => {
        fetchSales(filter, true);
    };

    //sale edit function
    const goToEdit = (item) => {
        const id = item.id;
        window.location.href = "#/app/sales/edit/" + id;
    };

    // delete sale function
    const onClickDeleteModel = (isDelete = null) => {
        setDeleteModel(!deleteModel);
        setIsDelete(isDelete);
    };
    const dispatch = useDispatch();

    const onShowPaymentClick = (item) => {
        setIsShowPaymentModel(!isShowPaymentModel);
        setCreatePaymentItem(item);
        if (item) {
            dispatch(fetchSalePayments(item.id));
        }
    };

    const onCreatePaymentClick = (item) => {
        setIsCreatePaymentOpen(!isCreatePaymentOpen);
        setCreatePaymentItem(item);
        if (item) {
            dispatch(fetchSalePayments(item.id));
        }
    };

    // Abre la nota de crédito con esta factura ya cargada.
    const goToCreditNote = (item) => {
        window.location.href = "#/app/credit-notes/create?sale=" + item.id;
    };

    //sale details function
    const goToDetailScreen = (ProductId) => {
        window.location.href = "#/app/sales/detail/" + ProductId;
    };

    //onClick pdf function
    const onPdfClick = (id) => {
        downloadPdf(`sale-pdf-download/${id}`, 'sale_pdf_url');
    };

    const onShowReceiptClick = (sale) => {
        //document.body.click();
        setSelectedSale(sale);
        setModalShowPaymentSlip(true);
    };

    const [ventaAEmitir, setVentaAEmitir] = useState(null);
    // IDs de venta con una emisión en curso -- evita que un doble clic en
    // "Emitir Factura" (mientras la primera petición todavía está en
    // vuelo, antes de que numero_comprobante se actualice) dispare dos
    // POST /emitir para la misma venta y arriesgue consumir dos
    // secuenciales reales del SRI.
    const [emitiendoIds, setEmitiendoIds] = useState(() => new Set());

    const onEmitirFacturaClick = (item) => {
        // Solo pide confirmación acá -- la emisión real ocurre en
        // confirmarEmitirFactura(), para que un clic de más (por
        // ejemplo, apuntando a "Ver Ticket" y errando al botón de al
        // lado) no gaste un secuencial real por accidente.
        setVentaAEmitir(item);
    };

    const confirmarEmitirFactura = () => {
        const item = ventaAEmitir;
        setVentaAEmitir(null);
        setEmitiendoIds((prev) => new Set(prev).add(item.id));
        apiConfig
            .post(`/sales/${item.id}/electronic-invoice/emitir`)
            .then((res) => {
                dispatch(addToast({ text: res.data.message }));
            })
            .catch((error) => {
                const mensaje = error?.response?.data?.message || 'No se pudo emitir la factura electrónica.';
                dispatch(addToast({ text: mensaje, type: toastType.ERROR }));
            })
            .finally(() => {
                setEmitiendoIds((prev) => {
                    const next = new Set(prev);
                    next.delete(item.id);
                    return next;
                });
            });
    };

    const handleCloseTicketModal = () => {
        setModalShowPaymentSlip(false);
        setSelectedSale(null);
    };

    const onCreateSaleReturnClick = (item) => {
        const id = item.id;
        window.location.href =
            item.is_return === 1
                ? "#/app/sales/return/edit/" + id
                : "#/app/sales/return/" + id;
    };

    const itemsValue =
        currencySymbol &&
        sales.length >= 0 &&
        sales.map((sale) => ({
            date: getFormattedDate(
                sale.attributes.date,
                allConfigData && allConfigData
            ),
            // date_for_payment: sale.attributes.date,
            // En ventas protegidas por el outbox mostramos la hora real del
            // cobro, no la hora posterior en que recuperaron conexión.
            time: dayjs(
                sale.attributes.offline_created_at || sale.attributes.created_at
            ).format("LT"),
            reference_code: sale.attributes.reference_code,
            customer_name: sale.attributes.customer_name,
            warehouse_name: sale.attributes.warehouse_name,
            status: sale.attributes.status,
            payment_status: sale.attributes.payment_status,
            payment_type: sale.attributes.payment_type,
            payments_count: sale.attributes.payments_count,
            payments: Array.isArray(sale.attributes.payments) ? sale.attributes.payments : [],
            grand_total: sale.attributes.grand_total,
            paid_amount: sale.attributes.paid_amount
                ? sale.attributes.paid_amount
                : (0.0).toFixed(2),
            id: sale.id,
            currency: currencySymbol,
            is_return: sale.attributes.is_return,
            numero_comprobante: sale.attributes.numero_comprobante,
            tipo_comprobante: sale.attributes.tipo_comprobante,
        }));

    useEffect(() => {
        const grandTotalSum = () => {
            let x = 0;
            itemsValue.length &&
                itemsValue.map((item) => {
                    x = x + Number(item.grand_total);
                    return x;
                });
            return x;
        };
        const paidTotalSum = (itemsValue) => {
            let x = 0;
            itemsValue.length &&
                itemsValue.map((item) => {
                    x = x + Number(item.paid_amount);
                    return x;
                });
            return x;
        };
        if (sales.length) {
            const newObject = itemsValue.length && {
                date: "",
                time: "",
                reference_code: "Total",
                customer_name: "",
                warehouse_name: "",
                status: "",
                payment_status: "",
                payment_type: "",
                grand_total: grandTotalSum(itemsValue),
                paid_amount: paidTotalSum(itemsValue),
                // react-data-table-component usa `id` como key de la fila.
                // Si queda vacio, cae al indice (por ejemplo 1) y puede
                // colisionar con el id real de una venta.
                id: "sales-total-row",
                currency: currencySymbol,
            };
            const newItemValue =
                itemsValue.length && newObject && itemsValue.concat(newObject);
            const latestArray = newItemValue.map((item) => item);
            newItemValue.length && setTableArray(latestArray);
        } else {
            setTableArray([]);
        }
    }, [sales]);

    const columns = [
        {
            name: getFormattedMessage("dashboard.recentSales.reference.label"),
            sortField: "reference_code",
            sortable: false,
            cell: (row) => {
                return row.reference_code === "Total" ? (
                    <span className="fw-bold fs-4">
                        {getFormattedMessage("pos-total.title")}
                    </span>
                ) : (
                    <span className="badge bg-light-danger">
                        <span>{row.reference_code}</span>
                    </span>
                );
            },
        },
        {
            name: getFormattedMessage("customer.title"),
            selector: (row) => row.customer_name,
            sortField: "customer_name",
            sortable: false,
        },
        {
            name: getFormattedMessage("warehouse.title"),
            selector: (row) => row.warehouse_name,
            sortField: "warehouse_name",
            sortable: false,
        },
        {
            name: getFormattedMessage("dashboard.recentSales.paid.label"),
            sortField: "paid_amount",
            cell: (row) => {
                return row.reference_code === "Total" ? (
                    <span className="fw-bold fs-4">
                        {currencySymbolHandling(
                            allConfigData,
                            row.currency,
                            row.paid_amount
                        )}
                    </span>
                ) : (
                    <span>
                        {currencySymbolHandling(
                            allConfigData,
                            row.currency,
                            row.paid_amount
                        )}
                    </span>
                );
            },
            sortable: true,
        },
        {
            name: getFormattedMessage(
                "dashboard.recentSales.paymentStatus.label"
            ),
            sortField: "payment_status",
            sortable: false,
            cell: (row) => {
                return (
                    (row.payment_status === 1 && (
                        <span className="badge bg-light-success">
                            <span>
                                {getFormattedMessage(
                                    "payment-status.filter.paid.label"
                                )}
                            </span>
                        </span>
                    )) ||
                    (row.payment_status === 2 && (
                        <span className="badge bg-light-danger">
                            <span>
                                {getFormattedMessage(
                                    "payment-status.filter.unpaid.label"
                                )}
                            </span>
                        </span>
                    )) ||
                    (row.payment_status === 3 && (
                        <span className="badge bg-light-warning">
                            {/*<span>{getFormattedMessage("payment-status.filter.unpaid.label")}</span>*/}
                            <span>
                                {getFormattedMessage(
                                    "payment-status.filter.partial.label"
                                )}
                            </span>
                        </span>
                    ))
                );
            },
        },
        {
            name: getFormattedMessage("select.payment-type.label"),
            sortField: "payment_type",
            sortable: false,
            cell: (row) => {
                const paymentLabels = {
                    1: getFormattedMessage("cash.label"),
                    2: getFormattedMessage("payment-type.filter.cheque.label"),
                    3: getFormattedMessage("payment-type.filter.bank-transfer.label"),
                    4: getFormattedMessage("payment-type.filter.other.label"),
                };
                if (row.reference_code === "Total") return null;
                if (row.payments?.length) {
                    return <span className="d-flex flex-wrap gap-1">{row.payments.map((payment, index) => (
                        <span
                            key={`${row.id}-payment-${payment.id || index}`}
                            className={`badge ${Number(payment.payment_type) === 3 ? 'bg-light-info' : 'bg-light-primary'}`}
                            title={payment.reference ? `Comprobante: ${payment.reference}` : ''}
                        >
                            {paymentLabels[Number(payment.payment_type)] || 'Otro'} {currencySymbolHandling(allConfigData, currencySymbol, Number(payment.amount || 0).toFixed(2))}
                        </span>
                    ))}</span>;
                }
                return (
                    <span>
                        {(row.payment_type === 1 && (
                            <span className="badge bg-light-primary">
                                <span>{getFormattedMessage("cash.label")}</span>
                            </span>
                        )) ||
                            (row.payment_type === 2 && (
                                <span className="badge bg-light-primary">
                                    <span>
                                        {getFormattedMessage(
                                            "payment-type.filter.cheque.label"
                                        )}
                                    </span>
                                </span>
                            )) ||
                            (row.payment_type === 3 && (
                                <span className="badge bg-light-primary">
                                    <span>
                                        {getFormattedMessage(
                                            "payment-type.filter.bank-transfer.label"
                                        )}
                                    </span>
                                </span>
                            )) ||
                            (row.payment_type === 4 && (
                                <span className="badge bg-light-primary">
                                    <span>
                                        {getFormattedMessage(
                                            "payment-type.filter.other.label"
                                        )}
                                    </span>
                                </span>
                            ))}
                    </span>
                );
            },
        },
        {
            name: getFormattedMessage(
                "globally.react-table.column.created-date.label"
            ),
            selector: (row) => row.date,
            sortField: "date",
            sortable: true,
            cell: (row) => {
                return (
                    row.date && (
                        <span className="badge bg-light-info">
                            <div className="mb-1">{row.time}</div>
                            <div>{row.date}</div>
                        </span>
                    )
                );
            },
        },
        {
            name: getFormattedMessage("react-data-table.action.column.label"),
            right: true,
            ignoreRowClick: true,
            allowOverflow: true,
            button: true,
            cell: (row) =>
                row.reference_code === "Total" ? null : (
                    <ActionDropDownButton
                        item={row}
                        goToEditProduct={goToEdit}
                        isEditMode={true}
                        isPdfIcon={true}
                        onClickDeleteModel={onClickDeleteModel}
                        onPdfClick={onPdfClick}
                        title={getFormattedMessage("sale.title")}
                        isPaymentShow={true}
                        isCreatePayment={true}
                        isViewIcon={true}
                        goToDetailScreen={goToDetailScreen}
                        onShowPaymentClick={onShowPaymentClick}
                        isCreateSaleReturn={true}
                        onCreatePaymentClick={onCreatePaymentClick}
                        onCreateSaleReturnClick={onCreateSaleReturnClick}
                        /* NUEVO */
                        isReceiptShow={true}
                        onShowReceiptClick={onShowReceiptClick}
                        isEmitirFacturaShow={true}
                        onEmitirFacturaClick={onEmitirFacturaClick}
                        isEmitiendoFactura={emitiendoIds.has(row.id)}
                        isCreditNoteShow={true}
                        onCreditNoteClick={goToCreditNote}
                    />
                ),
        },
    ];

    const visibleSales = Array.isArray(itemsValue) ? itemsValue : [];
    const visibleGrandTotal = visibleSales.reduce(
        (total, sale) => total + Number(sale.grand_total || 0),
        0
    );
    const visiblePaidTotal = visibleSales.reduce(
        (total, sale) => total + Number(sale.paid_amount || 0),
        0
    );
    const formatListCurrency = (value) =>
        currencySymbolHandling(allConfigData, currencySymbol, value);

    const salesStats = [
        {
            label: "Ventas registradas",
            value: totalRecord || 0,
            helper: "Coinciden con los filtros",
            tone: "primary",
        },
        {
            label: "Total visible",
            value: formatListCurrency(visibleGrandTotal),
            helper: `${visibleSales.length} registros en esta página`,
        },
        {
            label: "Cobrado visible",
            value: formatListCurrency(visiblePaidTotal),
            helper: "Pagos recibidos",
            tone: "success",
        },
        {
            label: "Pendiente visible",
            value: formatListCurrency(
                Math.max(visibleGrandTotal - visiblePaidTotal, 0)
            ),
            helper: "Saldo por cobrar",
            tone: "warning",
        },
    ];

    return (
        <MasterLayout>
            <TopProgressBar />
            <TabTitle title={placeholderText("sales.title")} />
            <div className="resource-list-v2 resource-list-v2--sales">
                <ResourceListHeader
                    eyebrow="Operación comercial"
                    title={placeholderText("sales.title")}
                    description="Consulta ventas, pagos y comprobantes desde un espacio más claro y fácil de recorrer."
                    type="sales"
                    stats={salesStats}
                />
                <div className="resource-list-table-shell sale_table">
                    <ReactDataTable
                        columns={columns}
                        items={tableArray}
                        to="#/app/sales/create"
                        ButtonValue={getFormattedMessage("sale.create.title")}
                        isShowPaymentModel={isShowPaymentModel}
                        isCallSaleApi={isCallSaleApi}
                        isShowDateRangeField
                        onChange={onChange}
                        totalRows={totalRecord}
                        goToEdit={goToEdit}
                        isLoading={isLoading}
                        isShowFilterField
                        isPaymentStatus
                        isStatus
                        isPaymentType
                    />
                </div>
            </div>
            <DeleteSale
                onClickDeleteModel={onClickDeleteModel}
                deleteModel={deleteModel}
                onDelete={isDelete}
            />
            {ventaAEmitir && (
                <SweetAlert
                    custom
                    confirmBtnBsStyle='primary mb-3 fs-5 rounded'
                    cancelBtnBsStyle='secondary mb-3 fs-5 rounded text-white'
                    confirmBtnText='Sí, emitir'
                    cancelBtnText='Cancelar'
                    title='¿Emitir factura electrónica?'
                    onConfirm={confirmarEmitirFactura}
                    onCancel={() => setVentaAEmitir(null)}
                    showCancel
                    focusCancelBtn
                >
                    <span className='sweet-text'>
                        Se va a generar un comprobante electrónico real ante el SRI para la venta '{ventaAEmitir.reference_code}'.
                        Esta acción no se puede deshacer. ¿Continuar?
                    </span>
                </SweetAlert>
            )}
            <ShowPayment
                allConfigData={allConfigData}
                setIsShowPaymentModel={setIsShowPaymentModel}
                currencySymbol={currencySymbol}
                allSalePayments={allSalePayments}
                createPaymentItem={createPaymentItem}
                onShowPaymentClick={onShowPaymentClick}
                isShowPaymentModel={isShowPaymentModel}
            />
            <CreatePaymentModal
                setIsCreatePaymentOpen={setIsCreatePaymentOpen}
                onCreatePaymentClick={onCreatePaymentClick}
                isCreatePaymentOpen={isCreatePaymentOpen}
                createPaymentItem={createPaymentItem}
            />

            <TicketSlipModal
                saleId={selectedSale?.id}
                allConfigData={allConfigData}
                modalShowPaymentSlip={modalShowPaymentSlip}
                handleCloseTicketModal={handleCloseTicketModal}
                frontSetting={frontSetting}
            />
        </MasterLayout>
    );
};

const mapStateToProps = (state) => {
    const {
        sales,
        totalRecord,
        isLoading,
        frontSetting,
        isCallSaleApi,
        allConfigData,
    } = state;
    return {
        sales,
        totalRecord,
        isLoading,
        frontSetting,
        isCallSaleApi,
        allConfigData,
    };
};

export default connect(mapStateToProps, {
    fetchSales,
    downloadPdf,
    fetchFrontSetting,
})(Sales);
