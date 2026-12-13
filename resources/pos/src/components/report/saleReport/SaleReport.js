import React, { useEffect, useState } from "react";
import { connect } from "react-redux";
import MasterLayout from "../../MasterLayout";
import TabTitle from "../../../shared/tab-title/TabTitle";
import {
    currencySymbolHandling,
    getFormattedMessage,
    placeholderText,
} from "../../../shared/sharedMethod";
import ReactDataTable from "../../../shared/table/ReactDataTable";
import { fetchFrontSetting } from "../../../store/action/frontSettingAction";
import { fetchSales } from "../../../store/action/salesAction";
import { downloadExcel, downloadPdf } from "../../../store/action/downloadReportAction";
import TopProgressBar from "../../../shared/components/loaders/TopProgressBar";
import SalesTotalsBar from "../../../shared/components/report/SalesTotalsBar";
import { fetchUsers } from "../../../store/action/userAction";
import ReactSelect from "../../../shared/select/reactSelect";
import DateRangePicker from "../../../shared/datepicker/DateRangePicker";
import ReportHeader, { EXCEL_ICON, ExportMenu, PDF_ICON } from "../../../shared/components/report/ReportHeader";
import "../report-workspace.scss";

const SaleReport = (props) => {
    const {
        isLoading,
        totalRecord,
        fetchFrontSetting,
        fetchSales,
        sales,
        frontSetting,
        downloadExcel,
        downloadPdf,
        allConfigData,
        users,
        fetchUsers,
    } = props;
    // null = todas las fechas; lo usan la tabla y las descargas.
    const [dateRange, setDateRange] = useState(null);
    const [activeFilter, setActiveFilter] = useState({});
    const [userValue, setUserValue] = useState(null);
    const [usersOptions, setUsersOptions] = useState([]);
    const currencySymbol =
        frontSetting &&
        frontSetting.value &&
        frontSetting.value.currency_symbol;

    useEffect(() => {
        fetchFrontSetting();
    }, []);

    useEffect(() => {
        fetchUsers({}, true, "?page[size]=0&returnAll=true");
    }, []);

    useEffect(() => {
        if (users?.length > 0) {
            setUsersOptions(
                users.map((user) => ({
                    value: user.id,
                    label: `${user.attributes?.first_name || ""} ${user.attributes?.last_name || ""
                        }`.trim(),
                }))
            );
        }
    }, [users]);


    const itemsValue =
        currencySymbol &&
        sales.length >= 0 &&
        sales.map((sale) => ({
            reference_code: sale.attributes.reference_code,
            customer_name: sale.attributes.customer_name,
            warehouse_name: sale.attributes.warehouse_name,
            status: sale.attributes.status,
            payment_status: sale.attributes.payment_status,
            grand_total: sale.attributes.grand_total,
            paid_amount: sale.attributes.paid_amount
                ? sale.attributes.paid_amount
                : (0.0).toFixed(2),
            currency: currencySymbol,
            id: sale.id,
        }));

    const columns = [
        {
            name: getFormattedMessage("dashboard.recentSales.reference.label"),
            sortField: "reference_code",
            sortable: false,
            cell: (row) => {
                return (
                    <span className="report-hub__ref">{row.reference_code}</span>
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
            name: getFormattedMessage("purchase.select.status.label"),
            sortField: "status",
            sortable: false,
            cell: (row) => {
                return (
                    (row.status === 1 && (
                        <span className="badge bg-light-success">
                            <span>
                                {getFormattedMessage(
                                    "status.filter.complated.label"
                                )}
                            </span>
                        </span>
                    )) ||
                    (row.status === 2 && (
                        <span className="badge bg-light-primary">
                            <span>
                                {getFormattedMessage(
                                    "status.filter.pending.label"
                                )}
                            </span>
                        </span>
                    )) ||
                    (row.status === 3 && (
                        <span className="badge bg-light-warning">
                            <span>
                                {getFormattedMessage(
                                    "status.filter.ordered.label"
                                )}
                            </span>
                        </span>
                    ))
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
            sortable: true,
        },
        {
            name: getFormattedMessage("dashboard.recentSales.paid.label"),
            selector: (row) =>
                currencySymbolHandling(
                    allConfigData,
                    row.currency,
                    row.paid_amount
                ),
            sortField: "paid_amount",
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
    ];

    const onChange = (filter) => {
        const mergedFilter = { ...filter, user_id: userValue?.value };
        setActiveFilter(mergedFilter);
        fetchSales(mergedFilter, true);
    };

    const onUserChange = (obj) => {
        setUserValue(obj);
        fetchSales({ ...activeFilter, user_id: obj?.value }, true);
    };

    const downloadParams = () => {
        const params = new URLSearchParams();
        if (dateRange) {
            params.set("start_date", dateRange.start_date);
            params.set("end_date", dateRange.end_date);
        }
        if (userValue?.value) {
            params.set("user_id", userValue.value);
        }
        return params.toString();
    };

    const onExcelClick = () => {
        downloadExcel(`total-sale-report-excel?${downloadParams()}`, "total_sale_excel_url");
    };

    const onDateSelector = (date) => {
        const params = date?.params;
        setDateRange(params?.start_date && params?.end_date ? { start_date: params.start_date, end_date: params.end_date } : null);
    };

    const onReportPdfClick = () => {
        downloadPdf(`sales-report-pdf?${downloadParams()}`, "sale_report_pdf_url");
    };

    return (
        <MasterLayout>
            <TopProgressBar />
            <TabTitle title={placeholderText("sale.reports.title")} />
            <main className="report-hub">
                <ReportHeader current="/app/report/report-sale">
                    <div className="report-hub__filter report-hub__filter--warehouse" title="Usuario">
                        <i className="bi bi-person report-hub__filter-icon" aria-hidden="true" />
                        <ReactSelect
                            placeholder="Todos los usuarios"
                            data={usersOptions}
                            value={userValue}
                            onChange={onUserChange}
                            isRequired
                        />
                    </div>
                    <div className="report-hub__filter report-hub__filter--date">
                        <DateRangePicker onDateSelector={onDateSelector} />
                    </div>
                    <ExportMenu
                        items={[
                            { label: "Excel", icon: EXCEL_ICON, onClick: onExcelClick },
                            { label: "PDF", icon: PDF_ICON, onClick: onReportPdfClick },
                        ]}
                    />
                </ReportHeader>
                <section className="report-workspace__panel report-hub__panel">
                    <div className="report-hub__panel-head">
                        <h2>Ventas</h2>
                        <SalesTotalsBar variant="inline" />
                    </div>
                    <ReactDataTable
                        columns={columns}
                        items={itemsValue}
                        onChange={onChange}
                        isLoading={isLoading}
                        totalRows={totalRecord}
                        dateRange={dateRange}
                        isShowFilterField
                        isStatus
                        isPaymentStatus
                    />
                </section>
            </main>
        </MasterLayout>
    );
};
const mapStateToProps = (state) => {
    const {
        sales,
        frontSetting,
        isLoading,
        totalRecord,
        allConfigData,
        users,
    } = state;
    return {
        sales,
        frontSetting,
        isLoading,
        totalRecord,
        allConfigData,
        users,
    };
};

export default connect(mapStateToProps, {
    fetchFrontSetting,
    fetchSales,
    downloadExcel,
    downloadPdf,
    fetchUsers,
})(SaleReport);