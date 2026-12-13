import React, { useEffect } from "react";
import MasterLayout from "../../MasterLayout";
import TabTitle from "../../../shared/tab-title/TabTitle";
import {
    currencySymbolHandling,
    getFormattedMessage,
    placeholderText,
} from "../../../shared/sharedMethod";
import ReactDataTable from "../../../shared/table/ReactDataTable";
import ReportHeader, { ExportMenu, PDF_ICON } from "../../../shared/components/report/ReportHeader";
import "../report-workspace.scss";
import { connect } from "react-redux";
import { fetchFrontSetting } from "../../../store/action/frontSettingAction";
import TopProgressBar from "../../../shared/components/loaders/TopProgressBar";
import {
    bestCustomerReportAction,
    bestCustomerPdfAction,
} from "../../../store/action/bestCustomerReport";

const BestCustomerReport = (props) => {
    const {
        isLoading,
        totalRecord,
        fetchFrontSetting,
        frontSetting,
        bestCustomerReportAction,
        bestCustomer,
        bestCustomerPdfAction,
        allConfigData,
    } = props;

    useEffect(() => {
        fetchFrontSetting();
    }, []);

    const currencySymbol =
        frontSetting &&
        frontSetting.value &&
        frontSetting.value.currency_symbol;

    const itemsValue =
        bestCustomer?.top_customers &&
        bestCustomer?.top_customers?.length >= 0 &&
        bestCustomer?.top_customers?.map((report) => ({
            name: report && report.name,
            phone: report && report.phone,
            email: report && report.email,
            grand_total: report && report.grand_total,
            sales_count: report && report.sales_count,
            currency: currencySymbol,
        }));

    const onChange = (filter) => {
        bestCustomerReportAction(filter, true);
    };

    // onClick pdf function
    const onReportPdfClick = () => {
        bestCustomerPdfAction();
    };

    const columns = [
        {
            name: getFormattedMessage("supplier.table.name.column.title"),
            sortField: "name",
            sortable: false,
            cell: (row) => {
                return (
                    <span className="report-hub__ref">{row.name}</span>
                );
            },
        },
        {
            name: getFormattedMessage("pos-sale.detail.Phone.info"),
            selector: (row) => row.phone,
            sortField: "phone",
            sortable: false,
        },
        {
            name: getFormattedMessage("user.input.email.label"),
            selector: (row) => row.email,
            sortField: "email",
            sortable: false,
        },
        {
            name: getFormattedMessage("total.sales.title"),
            sortField: "sales",
            sortable: false,
            selector: (row) => row.sales_count,
        },
        {
            name: getFormattedMessage("pos-total-amount.title"),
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

    return (
        <MasterLayout>
            <TopProgressBar />
            <TabTitle title={placeholderText("best-customer.report.title")} />
            <main className="report-hub">
                <ReportHeader current="/app/report/best-customers">
                    <ExportMenu items={[{ label: "PDF", icon: PDF_ICON, onClick: onReportPdfClick }]} />
                </ReportHeader>
                <section className="report-workspace__panel report-hub__panel">
                    <div className="report-hub__panel-head">
                        <h2>Clientes que más compran</h2>
                    </div>
                    <ReactDataTable
                        subHeader={false}
                        isShowSearch={true}
                        items={itemsValue}
                        columns={columns}
                        onChange={onChange}
                        isLoading={isLoading}
                        totalRows={totalRecord}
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
        bestCustomer,
        allConfigData,
    } = state;
    return {
        isLoading,
        totalRecord,
        frontSetting,
        bestCustomer,
        allConfigData,
    };
};

export default connect(mapStateToProps, {
    fetchFrontSetting,
    bestCustomerReportAction,
    bestCustomerPdfAction,
})(BestCustomerReport);
