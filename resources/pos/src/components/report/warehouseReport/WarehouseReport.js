import React, { useEffect, useState } from "react";
import { connect } from "react-redux";
import MasterLayout from "../../MasterLayout";
import TabTitle from "../../../shared/tab-title/TabTitle";
import {
    getFormattedMessage,
    placeholderText,
} from "../../../shared/sharedMethod";
import ReactSelect from "../../../shared/select/reactSelect";
import { fetchAllWarehouses } from "../../../store/action/warehouseAction";
import SaleReturnTab from "./SaleReturnTab";
import SalesTab from "./SalesTab";
import PurchaseReturnTab from "./PurchaseReturnTab";
import ExpensesTab from "./ExpensesTab";
import PurchasesTab from "./PurchasesTab";
import { fetchWarehouseReport } from "../../../store/action/warehouseReportAction";
import TopProgressBar from "../../../shared/components/loaders/TopProgressBar";
import "../report-workspace.scss";
import "../report-segments.scss";

const ALL_WAREHOUSES = "Todos los almacenes";

const WarehouseReport = (props) => {
    const {
        warehouses,
        fetchAllWarehouses,
        fetchWarehouseReport,
        warehouseReportData,
        allConfigData,
    } = props;
    const [warehouseValue, setWarehouseValue] = useState({
        label: ALL_WAREHOUSES,
        value: null,
    });
    const [key, setKey] = useState("sales");

    useEffect(() => {
        fetchAllWarehouses();
    }, []);

    useEffect(() => {
        fetchWarehouseReport(warehouseValue.value);
    }, [warehouseValue]);

    const onWarehouseChange = (obj) => {
        setWarehouseValue(obj);
    };

    const array = warehouses;
    const newFirstElement = {
        attributes: { name: ALL_WAREHOUSES },
        id: null,
    };
    const newArray = [newFirstElement].concat(array);
    const selectedWarehouseName = warehouseValue?.label || ALL_WAREHOUSES;
    const count = (value) => Number(value || 0).toLocaleString();
    // Pestañas propias (no las de react-bootstrap: un estilo global de
    // .nav-tabs les pisaba el diseño). Cada una con ícono y contador.
    const sections = [
        { key: "sales", label: "Ventas", icon: "bi-cart-check", count: warehouseReportData?.sale_count },
        { key: "purchases", label: "Compras", icon: "bi-bag-check", count: warehouseReportData?.purchase_count },
        { key: "sales-return", label: "Devoluciones de venta", icon: "bi-arrow-return-left", count: warehouseReportData?.sale_return_count },
        { key: "purchase-return", label: "Devoluciones de compra", icon: "bi-arrow-return-right", count: warehouseReportData?.purchase_return_count },
        { key: "expenses", label: "Gastos", icon: "bi-receipt" },
    ];
    const summaryCards = [
        { key: "sales", label: "Ventas", value: warehouseReportData?.sale_count, helper: "Operaciones comerciales", icon: "bi-cart-check", tone: "is-blue" },
        { key: "purchases", label: "Compras", value: warehouseReportData?.purchase_count, helper: "Entradas registradas", icon: "bi-bag-check", tone: "is-purple" },
        { key: "sales-return", label: "Devoluciones de venta", value: warehouseReportData?.sale_return_count, helper: "Retornos de clientes", icon: "bi-arrow-return-left", tone: "is-amber" },
        { key: "purchase-return", label: "Devoluciones de compra", value: warehouseReportData?.purchase_return_count, helper: "Retornos a proveedores", icon: "bi-arrow-return-right", tone: "is-green" },
    ];

    return (
        <MasterLayout>
            <TopProgressBar />
            <TabTitle title={placeholderText("warehouse.reports.title")} />
            <main className="report-workspace report-workspace--warehouse">
                <header className="report-workspace__header">
                    <div>
                        <span className="report-workspace__eyebrow">VISIÓN OPERATIVA</span>
                        <h1>Informe de almacén</h1>
                        <p>Compara la actividad de ventas, compras, devoluciones y gastos por ubicación.</p>
                    </div>
                    <div className="report-workspace__warehouse-filter">
                        <span>Almacén analizado</span>
                        {newArray && (
                            <ReactSelect
                                data={newArray}
                                onChange={onWarehouseChange}
                                defaultValue={newArray[0] ? { label: newArray[0].attributes.name, value: newArray[0].id } : ""}
                                errors={""}
                                placeholder={placeholderText("purchase.select.warehouse.placeholder.label")}
                            />
                        )}
                    </div>
                </header>

                <section className="report-workspace__kpis" aria-label="Resumen operativo del almacén">
                    {summaryCards.map((card) => (
                        <article
                            key={card.label}
                            role="button"
                            tabIndex={0}
                            className={key === card.key ? "is-current" : ""}
                            title={`Ver ${card.label.toLowerCase()}`}
                            onClick={() => setKey(card.key)}
                            onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                    event.preventDefault();
                                    setKey(card.key);
                                }
                            }}
                        >
                            <span className={`report-workspace-kpi__icon ${card.tone}`}><i className={`bi ${card.icon}`} /></span>
                            <div><small>{card.label}</small><strong>{Number(card.value || 0).toLocaleString()}</strong><p>{card.helper}</p></div>
                        </article>
                    ))}
                </section>
                <section className="report-workspace__panel report-workspace__panel--tabs">
                    <div className="report-workspace__panel-heading">
                        <div>
                            <span>DETALLE OPERATIVO</span>
                            <h2>Movimientos del almacén</h2>
                            <p><i className="bi bi-shop" /> {selectedWarehouseName}</p>
                        </div>
                    </div>
                    <div className="report-segments" role="tablist" aria-label="Tipo de movimiento">
                        {sections.map((section) => (
                            <button
                                key={section.key}
                                type="button"
                                role="tab"
                                aria-selected={key === section.key}
                                className={`report-segments__item ${key === section.key ? "is-active" : ""}`}
                                onClick={() => setKey(section.key)}
                            >
                                <i className={`bi ${section.icon}`} aria-hidden="true" />
                                <span>{section.label}</span>
                                {section.count !== undefined && (
                                    <em className="report-segments__count">{count(section.count)}</em>
                                )}
                            </button>
                        ))}
                    </div>
                    <div className="report-segments__content" role="tabpanel">
                        {key === "sales" && <SalesTab totalsVariant="tiles" allConfigData={allConfigData} warehouseValue={warehouseValue} />}
                        {key === "purchases" && <PurchasesTab allConfigData={allConfigData} warehouseValue={warehouseValue} />}
                        {key === "sales-return" && <SaleReturnTab allConfigData={allConfigData} warehouseValue={warehouseValue} />}
                        {key === "purchase-return" && <PurchaseReturnTab allConfigData={allConfigData} warehouseValue={warehouseValue} />}
                        {key === "expenses" && <ExpensesTab allConfigData={allConfigData} warehouseValue={warehouseValue} />}
                    </div>
                </section>
            </main>
        </MasterLayout>
    );
};

const mapStateToProps = (state) => {
    const { warehouses, warehouseReportData, allConfigData } = state;
    return { warehouses, warehouseReportData, allConfigData };
};

export default connect(mapStateToProps, {
    fetchAllWarehouses,
    fetchWarehouseReport,
})(WarehouseReport);
