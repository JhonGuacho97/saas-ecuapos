import React, { useEffect, useState } from "react";
import dayjs from "dayjs";
import { connect } from "react-redux";
import ReactDataTable from "../../../shared/table/ReactDataTable";
import {
    currencySymbolHandling,
    getFormattedMessage,
} from "../../../shared/sharedMethod";
import { fetchPurchases } from "../../../store/action/purchaseAction";
import { fetchFrontSetting } from "../../../store/action/frontSettingAction";
import { downloadExcel } from "../../../store/action/downloadReportAction";

// Compras del almacén elegido (la API ya filtra por almacén, fecha y búsqueda).
const STATUS_BADGES = {
    1: { className: "bg-light-success", label: "status.filter.received.label" },
    2: { className: "bg-light-primary", label: "status.filter.pending.label" },
    3: { className: "bg-light-warning", label: "status.filter.ordered.label" },
};

const PurchasesTab = (props) => {
    const {
        isLoading,
        totalRecord,
        fetchPurchases,
        purchases,
        frontSetting,
        fetchFrontSetting,
        warehouseValue,
        downloadExcel,
        allConfigData,
    } = props;
    const currencySymbol = frontSetting?.value?.currency_symbol;
    const [isExcelRequested, setIsExcelRequested] = useState(false);

    useEffect(() => {
        fetchFrontSetting();
    }, []);

    useEffect(() => {
        if (!isExcelRequested) return;
        const query = warehouseValue?.value ? `?warehouse_id=${warehouseValue.value}` : "";
        downloadExcel(`purchases-report-excel${query}`, "purchase_excel_url", () => setIsExcelRequested(false));
    }, [isExcelRequested]);

    const itemsValue =
        currencySymbol &&
        // Antes de cargar (o tras abrir una compra) el estado no es una lista.
        (Array.isArray(purchases) ? purchases : []).map((purchase) => ({
            date: purchase.attributes.date,
            time: dayjs(purchase.attributes.created_at).format("LT"),
            reference_code: purchase.attributes.reference_code,
            supplier_name: purchase.attributes.supplier_name,
            warehouse_name: purchase.attributes.warehouse_name,
            status: purchase.attributes.status,
            grand_total: purchase.attributes.grand_total,
            id: purchase.id,
            currency: currencySymbol,
        }));

    const columns = [
        {
            name: getFormattedMessage("dashboard.recentSales.reference.label"),
            sortField: "reference_code",
            sortable: false,
            cell: (row) => (
                <span className="badge bg-light-danger">
                    <span>{row.reference_code}</span>
                </span>
            ),
        },
        {
            name: "Fecha",
            selector: (row) => (row.date ? dayjs(row.date).format("DD/MM/YYYY") : ""),
            sortField: "date",
            sortable: false,
        },
        {
            name: getFormattedMessage("supplier.title"),
            selector: (row) => row.supplier_name,
            sortField: "supplier_name",
            sortable: false,
        },
        {
            name: getFormattedMessage("warehouse.title"),
            selector: (row) => row.warehouse_name,
            sortField: "warehouse_name",
            sortable: false,
        },
        {
            name: getFormattedMessage("purchase.select.status.label"),
            sortField: "status",
            sortable: false,
            cell: (row) => {
                const badge = STATUS_BADGES[row.status];
                return badge ? (
                    <span className={`badge ${badge.className}`}>
                        <span>{getFormattedMessage(badge.label)}</span>
                    </span>
                ) : null;
            },
        },
        {
            name: getFormattedMessage("purchase.grant-total.label"),
            selector: (row) => currencySymbolHandling(allConfigData, row.currency, row.grand_total),
            sortField: "grand_total",
            sortable: true,
        },
    ];

    const onChange = (filter) => {
        fetchPurchases(filter, true);
    };

    return (
        <div>
            <ReactDataTable
                columns={columns}
                items={itemsValue}
                onChange={onChange}
                warehouseValue={warehouseValue}
                isLoading={isLoading}
                totalRows={totalRecord}
                isEXCEL
                onExcelClick={() => setIsExcelRequested(true)}
                isShowDateRangeField
            />
        </div>
    );
};

const mapStateToProps = (state) => {
    const { isLoading, totalRecord, purchases, frontSetting } = state;
    return { isLoading, totalRecord, purchases, frontSetting };
};

export default connect(mapStateToProps, {
    fetchFrontSetting,
    fetchPurchases,
    downloadExcel,
})(PurchasesTab);
