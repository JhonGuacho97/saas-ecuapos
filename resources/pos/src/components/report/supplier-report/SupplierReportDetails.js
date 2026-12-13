import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import MasterLayout from "../../MasterLayout";
import TabTitle from "../../../shared/tab-title/TabTitle";
import { currencySymbolHandling, placeholderText } from "../../../shared/sharedMethod";
import TopProgressBar from "../../../shared/components/loaders/TopProgressBar";
import { EXCEL_ICON, ExportMenu } from "../../../shared/components/report/ReportHeader";
import { apiBaseURL } from "../../../constants";
import { downloadExcel } from "../../../store/action/downloadReportAction";
import { fetchSupplierReportWidget } from "../../../store/action/supplierReportWidgetAction";
import { fetchFrontSetting } from "../../../store/action/frontSettingAction";
import PurchaseTab from "./supplier-tab/PurchaseTabs";
import PurchaseReturnTabs from "./supplier-tab/PurchaseReturnTabs";
import "../report-workspace.scss";
import "../report-segments.scss";

// Pestañas propias (las .nav-tabs de react-bootstrap quedan pisadas por
// un estilo global). Cada una con su Excel.
const SECTIONS = [
    { key: "purchase", label: "Compras", icon: "bi-bag-check", Component: PurchaseTab, excel: apiBaseURL.SUPPLIER_PURCHASE_REPORT_EXCEL },
    { key: "purchase-return", label: "Devoluciones", icon: "bi-arrow-return-right", Component: PurchaseReturnTabs, excel: apiBaseURL.SUPPLIER_PURCHASE_RETURN_EXCEL },
];

const SupplierReportDetails = () => {
    const [activeKey, setActiveKey] = useState("purchase");
    const { id } = useParams();
    const dispatch = useDispatch();
    const { supplierReportWidgetData = {}, frontSetting, allConfigData } = useSelector((state) => state);
    const supplier = supplierReportWidgetData?.supplier || {};
    const currency = frontSetting?.value?.currency_symbol || "$";
    const money = (value) => currencySymbolHandling(allConfigData, currency, Number(value || 0));
    const count = (value) => Number(value || 0).toLocaleString();
    const initials = (supplier.name || "Proveedor").split(/\s+/).slice(0, 2).map((part) => part.charAt(0)).join("").toUpperCase();
    const active = SECTIONS.find((section) => section.key === activeKey) || SECTIONS[0];
    const ActiveTab = active.Component;

    useEffect(() => {
        if (id) dispatch(fetchSupplierReportWidget(id));
        dispatch(fetchFrontSetting());
    }, [id]);

    const kpis = [
        { label: "Compras", value: money(supplierReportWidgetData?.purchases_total_amount), help: `${count(supplierReportWidgetData?.purchases_count)} compras` },
        { label: "Devoluciones", value: money(supplierReportWidgetData?.purchases_returns_total_amount), help: `${count(supplierReportWidgetData?.purchases_returns_count)} devoluciones` },
    ];

    return (
        <MasterLayout>
            <TopProgressBar />
            <TabTitle title={placeholderText("supplier.report.details.title")} />
            <main className="report-hub customer-detail-hub">
                <header className="report-hub__header customer-detail-hub__header">
                    <div className="customer-detail-hub__identity">
                        <Link to="/app/report/suppliers" className="customer-detail-hub__back">
                            <i className="bi bi-arrow-left" aria-hidden="true" /> Proveedores
                        </Link>
                        <div className="customer-detail-hub__name">
                            <span className="customer-detail-hub__avatar" aria-hidden="true">{initials}</span>
                            <div>
                                <h1>{supplier.name || "Proveedor"}</h1>
                                {(supplier.phone || supplier.email) && (
                                    <p>
                                        {supplier.phone && <span><i className="bi bi-telephone" aria-hidden="true" /> {supplier.phone}</span>}
                                        {supplier.email && <span><i className="bi bi-envelope" aria-hidden="true" /> {supplier.email}</span>}
                                    </p>
                                )}
                            </div>
                        </div>
                    </div>
                    <div className="report-hub__filters">
                        <ExportMenu
                            title={active.label}
                            items={[{
                                label: "Excel",
                                icon: EXCEL_ICON,
                                onClick: () => dispatch(downloadExcel(`${active.excel}?supplier_id=${id}`, null, null, false)),
                            }]}
                        />
                    </div>
                </header>

                <section className="report-hub__kpis supplier-detail-hub__kpis" aria-label="Resumen del proveedor">
                    {kpis.map((item) => (
                        <div key={item.label} className="report-hub__kpi is-static">
                            <small>{item.label}</small>
                            <strong>{item.value}</strong>
                            <span>{item.help}</span>
                        </div>
                    ))}
                </section>

                <section className="report-workspace__panel report-hub__panel">
                    <div className="report-segments" role="tablist" aria-label="Historial del proveedor">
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
                        <ActiveTab key={active.key} allConfigData={allConfigData} id={id} />
                    </div>
                </section>
            </main>
        </MasterLayout>
    );
};

export default SupplierReportDetails;
