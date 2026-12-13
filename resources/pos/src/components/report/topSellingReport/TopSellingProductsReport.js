import React, { useEffect, useState } from "react";
import { connect } from "react-redux";
import {
    currencySymbolHandling,
    getFormattedMessage,
    placeholderText,
} from "../../../shared/sharedMethod";
import { fetchFrontSetting } from "../../../store/action/frontSettingAction";
import { fetchTopSellingReport } from "../../../store/action/topSellingReportAction";
import ReactDataTable from "../../../shared/table/ReactDataTable";
import TabTitle from "../../../shared/tab-title/TabTitle";
import MasterLayout from "../../MasterLayout";
import { downloadExcel } from "../../../store/action/downloadReportAction";
import DateRangePicker from "../../../shared/datepicker/DateRangePicker";
import ReportHeader, { EXCEL_ICON, ExportMenu } from "../../../shared/components/report/ReportHeader";
import "../report-workspace.scss";
import TopProgressBar from "../../../shared/components/loaders/TopProgressBar";

const TopSellingProductsReport = (props) => {
    const {
        isLoading,
        totalRecord,
        fetchTopSellingReport,
        frontSetting,
        fetchFrontSetting,
        topSellingReport,
        downloadExcel,
        allConfigData,
    } = props;
    const currencySymbol =
        frontSetting &&
        frontSetting.value &&
        frontSetting.value.currency_symbol;
    const [dateRange, setDateRange] = useState(null);

    useEffect(() => {
        fetchFrontSetting();
    }, []);

    const itemsValue =
        currencySymbol &&
        topSellingReport.length >= 0 &&
        topSellingReport.map((top) => ({
            code: top.code,
            product: top.name,
            price: top.price,
            quantity: top.total_quantity,
            grand_total: top.grand_total,
            sale_unit: top.sale_unit,
            currency: currencySymbol,
        }));


    const columns = [
        {
            name: getFormattedMessage("dashboard.stockAlert.code.label"),
            sortField: "code",
            sortable: false,
            cell: (row) => {
                return (
                    <span className="report-hub__ref">{row.code}</span>
                );
            },
        },
        {
            name: getFormattedMessage("dashboard.stockAlert.product.label"),
            selector: (row) => row.product,
            sortField: "product",
            sortable: false,
        },
        {
            name: getFormattedMessage("product.table.price.column.label"),
            selector: (row) =>
                currencySymbolHandling(allConfigData, row.currency, row.price),
            sortField: "price",
            sortable: false,
        },
        {
            name: getFormattedMessage("dashboard.stockAlert.quantity.label"),
            selector: (row) => row.quantity + " " + row.sale_unit,
            sortField: "quantity",
            sortable: false,
            cell: (row) => {
                return (
                    <div>
                        <span className="badge bg-light-danger me-2">
                            <span>{row.quantity}</span>
                        </span>
                        <span className="badge bg-light-primary me-2">
                            <span>{row.sale_unit}</span>
                        </span>
                    </div>
                );
            },
        },
        {
            name: getFormattedMessage("purchase.grant-total.label"),
            selector: (row) =>
                currencySymbolHandling(
                    allConfigData,
                    row.currency,
                    row.grand_total
                ),
            sortField: "grand_total",
            sortable: false,
        },
    ];

    const onChange = (dates) => {
        fetchTopSellingReport(dates);
    };

    const onExcelClick = () => {
        const query = dateRange ? `?start_date=${dateRange.start_date}&end_date=${dateRange.end_date}` : "";
        downloadExcel(`top-selling-product-report-excel${query}`, "top_selling_product_excel_url");
    };

    const onDateSelector = (date) => {
        const params = date?.params;
        setDateRange(params?.start_date && params?.end_date ? { start_date: params.start_date, end_date: params.end_date } : null);
    };

    return (
        <MasterLayout>
            <TopProgressBar />
            <TabTitle
                title={placeholderText("top-selling-product.reports.title")}
            />
            <main className="report-hub">
                <ReportHeader current="/app/report/report-top-selling-products">
                    <div className="report-hub__filter report-hub__filter--date">
                        <DateRangePicker onDateSelector={onDateSelector} />
                    </div>
                    <ExportMenu items={[{ label: "Excel", icon: EXCEL_ICON, onClick: onExcelClick }]} />
                </ReportHeader>
                <section className="report-workspace__panel report-hub__panel">
                    <div className="report-hub__panel-head">
                        <h2>Los 10 productos más vendidos</h2>
                    </div>
                    <ReactDataTable
                        columns={columns}
                        items={itemsValue}
                        onChange={onChange}
                        subHeader={false}
                        isShowSearch
                        isLoading={isLoading}
                        totalRows={totalRecord}
                        dateRange={dateRange}
                    />
                </section>
            </main>
        </MasterLayout>
    );
};

const mapStateToProps = (state) => {
    const {
        isLoading,
        totalRecord,
        frontSetting,
        topSellingReport,
        allConfigData,
    } = state;
    return {
        isLoading,
        totalRecord,
        frontSetting,
        topSellingReport,
        allConfigData,
    };
};

export default connect(mapStateToProps, {
    fetchFrontSetting,
    fetchTopSellingReport,
    downloadExcel,
})(TopSellingProductsReport);
