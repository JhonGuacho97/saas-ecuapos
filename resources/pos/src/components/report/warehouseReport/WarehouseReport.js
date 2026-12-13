import React, { useEffect, useState } from "react";
import { connect } from "react-redux";
import MasterLayout from "../../MasterLayout";
import TabTitle from "../../../shared/tab-title/TabTitle";
import {
    currencySymbolHandling,
    placeholderText,
} from "../../../shared/sharedMethod";
import ReactSelect from "../../../shared/select/reactSelect";
import DateRangePicker from "../../../shared/datepicker/DateRangePicker";
import ReportHeader, { ExportMenu } from "../../../shared/components/report/ReportHeader";
import SalesTotalsBar from "../../../shared/components/report/SalesTotalsBar";
import { fetchAllWarehouses } from "../../../store/action/warehouseAction";
import { fetchWarehouseReport } from "../../../store/action/warehouseReportAction";
import { downloadExcel, downloadPdf } from "../../../store/action/downloadReportAction";
import SaleReturnTab from "./SaleReturnTab";
import SalesTab from "./SalesTab";
import PurchaseReturnTab from "./PurchaseReturnTab";
import ExpensesTab from "./ExpensesTab";
import PurchasesTab from "./PurchasesTab";
import TopProgressBar from "../../../shared/components/loaders/TopProgressBar";
import "../report-workspace.scss";
import "../report-hub.scss";

const ALL_WAREHOUSES = "Todos los almacenes";

// Cada tarjeta es también la pestaña de su tabla. `noun` acompaña a la
// cantidad ("730 ventas"); `exports` son las descargas de esa tabla.
const SECTIONS = [
    {
        key: "sales", label: "Ventas", short: "Ventas", noun: ["venta", "ventas"], prefix: "sale",
        exports: [
            { label: "Excel", icon: "bi-file-earmark-spreadsheet", kind: "excel", endpoint: "sales-report-excel", responseKey: "sale_excel_url" },
            { label: "PDF", icon: "bi-file-earmark-pdf", kind: "pdf", endpoint: "sales-report-pdf", responseKey: "sale_report_pdf_url" },
        ],
    },
    {
        key: "purchases", label: "Compras", short: "Compras", noun: ["compra", "compras"], prefix: "purchase",
        exports: [{ label: "Excel", icon: "bi-file-earmark-spreadsheet", kind: "excel", endpoint: "purchases-report-excel", responseKey: "purchase_excel_url" }],
    },
    {
        key: "sales-return", label: "Devoluciones de venta", short: "Dev. venta", noun: ["registro", "registros"], prefix: "sale_return",
        exports: [{ label: "Excel", icon: "bi-file-earmark-spreadsheet", kind: "excel", endpoint: "sales-return-report-excel", responseKey: "sale_return_excel_url" }],
    },
    {
        key: "purchase-return", label: "Devoluciones de compra", short: "Dev. compra", noun: ["registro", "registros"], prefix: "purchase_return",
        exports: [{ label: "Excel", icon: "bi-file-earmark-spreadsheet", kind: "excel", endpoint: "purchases-return-report-excel", responseKey: "purchase_return_excel_url" }],
    },
    {
        key: "expenses", label: "Gastos", short: "Gastos", noun: ["gasto", "gastos"], prefix: "expense",
        exports: [{ label: "Excel", icon: "bi-file-earmark-spreadsheet", kind: "excel", endpoint: "expense-report-excel", responseKey: "expense_excel_url" }],
    },
];

const WarehouseReport = (props) => {
    const {
        warehouses,
        fetchAllWarehouses,
        fetchWarehouseReport,
        warehouseReportData,
        allConfigData,
        frontSetting,
        downloadExcel,
        downloadPdf,
    } = props;
    const [warehouseValue, setWarehouseValue] = useState({ label: ALL_WAREHOUSES, value: null });
    // null = todas las fechas. Lo comparten las tarjetas, la tabla y las descargas.
    const [dateRange, setDateRange] = useState(null);
    const [key, setKey] = useState("sales");
    const currencySymbol = frontSetting?.value?.currency_symbol;

    useEffect(() => {
        fetchAllWarehouses();
    }, []);

    useEffect(() => {
        fetchWarehouseReport(warehouseValue.value, dateRange);
    }, [warehouseValue, dateRange]);


    const warehouseOptions = [{ attributes: { name: ALL_WAREHOUSES }, id: null }].concat(warehouses || []);
    const activeSection = SECTIONS.find((section) => section.key === key) || SECTIONS[0];
    const money = (value) => currencySymbolHandling(allConfigData, currencySymbol, value || 0);
    const countLabel = (section) => {
        const count = Number(warehouseReportData?.[`${section.prefix}_count`] || 0);
        return `${count.toLocaleString()} ${count === 1 ? section.noun[0] : section.noun[1]}`;
    };

    const onDateSelector = (date) => {
        const params = date?.params;
        setDateRange(params?.start_date && params?.end_date ? { start_date: params.start_date, end_date: params.end_date } : null);
    };

    const onExport = (item) => {
        const params = new URLSearchParams();
        if (warehouseValue?.value) params.set("warehouse_id", warehouseValue.value);
        if (dateRange) {
            params.set("start_date", dateRange.start_date);
            params.set("end_date", dateRange.end_date);
        }
        const query = params.toString();
        const url = `${item.endpoint}${query ? `?${query}` : ""}`;
        if (item.kind === "pdf") {
            downloadPdf(url, item.responseKey);
        } else {
            downloadExcel(url, item.responseKey);
        }
    };

    const tabProps = { allConfigData, warehouseValue, dateRange };

    return (
        <MasterLayout>
            <TopProgressBar />
            <TabTitle title={placeholderText("warehouse.reports.title")} />
            <main className="report-hub">
                <ReportHeader current="/app/report/report-warehouse">
                    <div className="report-hub__filter report-hub__filter--warehouse" title="Almacén">
                        <i className="bi bi-shop report-hub__filter-icon" aria-hidden="true" />
                        <ReactSelect
                            data={warehouseOptions}
                            onChange={setWarehouseValue}
                            defaultValue={{ label: ALL_WAREHOUSES, value: null }}
                            errors=""
                            isRequired
                            placeholder={placeholderText("purchase.select.warehouse.placeholder.label")}
                        />
                    </div>
                    <div className="report-hub__filter report-hub__filter--date">
                        <DateRangePicker onDateSelector={onDateSelector} />
                    </div>
                    <ExportMenu
                        title={activeSection.label}
                        items={activeSection.exports.map((item) => ({ label: item.label, icon: item.icon, onClick: () => onExport(item) }))}
                    />
                </ReportHeader>

                <section className="report-hub__kpis" role="tablist" aria-label="Tipo de movimiento">
                    {SECTIONS.map((section) => (
                        <button
                            key={section.key}
                            type="button"
                            role="tab"
                            aria-selected={key === section.key}
                            className={`report-hub__kpi ${key === section.key ? "is-active" : ""}`}
                            title={`Ver ${section.label.toLowerCase()}`}
                            onClick={() => setKey(section.key)}
                        >
                            <small>{section.short}</small>
                            <strong>{money(warehouseReportData?.[`${section.prefix}_total`])}</strong>
                            <span>{countLabel(section)}</span>
                        </button>
                    ))}
                </section>

                <section className="report-workspace__panel report-hub__panel" role="tabpanel" aria-label={activeSection.label}>
                    <div className="report-hub__panel-head">
                        <h2>{activeSection.label}</h2>
                        {key === "sales" && <SalesTotalsBar variant="inline" />}
                    </div>
                    {key === "sales" && <SalesTab {...tabProps} />}
                    {key === "purchases" && <PurchasesTab {...tabProps} />}
                    {key === "sales-return" && <SaleReturnTab {...tabProps} />}
                    {key === "purchase-return" && <PurchaseReturnTab {...tabProps} />}
                    {key === "expenses" && <ExpensesTab {...tabProps} />}
                </section>
            </main>
        </MasterLayout>
    );
};

const mapStateToProps = (state) => {
    const { warehouses, warehouseReportData, allConfigData, frontSetting } = state;
    return { warehouses, warehouseReportData, allConfigData, frontSetting };
};

export default connect(mapStateToProps, {
    fetchAllWarehouses,
    fetchWarehouseReport,
    downloadExcel,
    downloadPdf,
})(WarehouseReport);
