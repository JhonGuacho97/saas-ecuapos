import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import MasterLayout from "../../MasterLayout";
import TabTitle from "../../../shared/tab-title/TabTitle";
import { currencySymbolHandling, placeholderText } from "../../../shared/sharedMethod";
import TopProgressBar from "../../../shared/components/loaders/TopProgressBar";
import { ExportMenu, PDF_ICON } from "../../../shared/components/report/ReportHeader";
import { fetchFrontSetting } from "../../../store/action/frontSettingAction";
import { fetchCustomerReportWidget } from "../../../store/action/customerReportWidgetAction";
import {
    customerQutationReportPDF,
    customerSalePaymentReportPDF,
    customerSaleReportPDF,
    customerSaleReturnReportPDF,
} from "../../../store/action/customerReportAction";
import SalesTab from "./customer-tab/SalesTab";
import QuotationsTeb from "./customer-tab/QuotationsTeb";
import SaleReturnTabs from "./customer-tab/SaleReturnTabs";
import SalePayment from "./customer-tab/SalePayment";
import "../report-workspace.scss";
import "../report-segments.scss";
import "./customer-report.scss";

// Pestañas propias (no las de react-bootstrap: un estilo global de
// .nav-tabs les pisa el diseño). Cada una con su PDF.
const SECTIONS = [
    { key: "sale", label: "Ventas", icon: "bi-cart-check", Component: SalesTab, pdf: customerSaleReportPDF },
    { key: "payments", label: "Pagos", icon: "bi-wallet2", Component: SalePayment, pdf: customerSalePaymentReportPDF },
    { key: "quotations", label: "Cotizaciones", icon: "bi-file-earmark-text", Component: QuotationsTeb, pdf: customerQutationReportPDF },
    { key: "returns", label: "Devoluciones", icon: "bi-arrow-return-left", Component: SaleReturnTabs, pdf: customerSaleReturnReportPDF },
];

const CustomerReportDetails = () => {
    const [activeKey, setActiveKey] = useState("sale");
    const { id } = useParams();
    const dispatch = useDispatch();
    const { frontSetting, customerReportWidgetData = {}, allConfigData } = useSelector((state) => state);
    const customer = customerReportWidgetData.customer || {};
    const currency = frontSetting?.value?.currency_symbol || "$";
    const totalAmount = Number(customerReportWidgetData.totalAmount || 0);
    const totalPaid = Number(customerReportWidgetData.totalPaid || 0);
    const totalDue = Math.max(0, Number(customerReportWidgetData.totalSalesDue || 0));
    const totalSales = Number(customerReportWidgetData.totalSale || 0);
    const collectionRate = totalAmount > 0 ? Math.min(100, (totalPaid / totalAmount) * 100) : 0;
    const money = (value) => currencySymbolHandling(allConfigData, currency, Number(value || 0));
    const initials = (customer.name || `Cliente ${id}`).split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join("").toUpperCase();
    const active = SECTIONS.find((section) => section.key === activeKey) || SECTIONS[0];
    const ActiveTab = active.Component;

    useEffect(() => {
        if (id) dispatch(fetchCustomerReportWidget(id));
        dispatch(fetchFrontSetting());
    }, [id]);

    const kpis = [
        { label: "Ventas", value: totalSales.toLocaleString(), help: totalSales === 1 ? "1 venta registrada" : `${totalSales.toLocaleString()} ventas registradas` },
        { label: "Facturado", value: money(totalAmount), help: "Total de sus compras" },
        { label: "Cobrado", value: money(totalPaid), help: `${collectionRate.toFixed(0)}% de lo facturado`, tone: "is-good" },
        { label: "Saldo pendiente", value: money(totalDue), help: totalDue > 0 ? "Por cobrar" : "Al día", tone: totalDue > 0 ? "is-due" : "is-good" },
    ];

    return (
        <MasterLayout>
            <TopProgressBar />
            <TabTitle title={placeholderText("customer.report.details.title")} />
            <main className="report-hub customer-detail-hub">
                <header className="report-hub__header customer-detail-hub__header">
                    <div className="customer-detail-hub__identity">
                        <Link to="/app/report/customers" className="customer-detail-hub__back">
                            <i className="bi bi-arrow-left" aria-hidden="true" /> Clientes
                        </Link>
                        <div className="customer-detail-hub__name">
                            <span className="customer-detail-hub__avatar" aria-hidden="true">{initials}</span>
                            <div>
                                <h1>{customer.name || "Cliente"}</h1>
                                <p>
                                    <span><i className="bi bi-person-vcard" aria-hidden="true" /> {customer.identification || `Cliente #${id}`}</span>
                                    {customer.phone && <span><i className="bi bi-telephone" aria-hidden="true" /> {customer.phone}</span>}
                                    {customer.email && <span><i className="bi bi-envelope" aria-hidden="true" /> {customer.email}</span>}
                                </p>
                            </div>
                        </div>
                    </div>
                    <div className="report-hub__filters">
                        <ExportMenu
                            title={active.label}
                            items={[{ label: "PDF", icon: PDF_ICON, onClick: () => dispatch(active.pdf(id)) }]}
                        />
                    </div>
                </header>

                <section className="report-hub__kpis customer-detail-hub__kpis" aria-label="Resumen del cliente">
                    {kpis.map((item) => (
                        <div key={item.label} className={`report-hub__kpi is-static ${item.tone || ""}`}>
                            <small>{item.label}</small>
                            <strong>{item.value}</strong>
                            <span>{item.help}</span>
                        </div>
                    ))}
                </section>

                <section className="report-workspace__panel report-hub__panel">
                    <div className="report-segments" role="tablist" aria-label="Historial del cliente">
                        {SECTIONS.map((section) => (
                            <button
                                key={section.key}
                                type="button"
                                role="tab"
                                aria-selected={activeKey === section.key}
                                className={`report-segments__item ${activeKey === section.key ? "is-active" : ""}`}
                                onClick={() => setActiveKey(section.key)}
                            >
                                <i className={`bi ${section.icon}`} aria-hidden="true" />
                                <span>{section.label}</span>
                            </button>
                        ))}
                    </div>
                    <div className="report-segments__content" role="tabpanel">
                        <ActiveTab key={active.key} allConfigData={allConfigData} customerId={id} />
                    </div>
                </section>
            </main>
        </MasterLayout>
    );
};

export default CustomerReportDetails;
