<?php

namespace App\Exports;

use App\Models\Expense;
use App\Models\Warehouse;
use App\Exports\Concerns\FiltersByRequestDate;
use Maatwebsite\Excel\Concerns\FromView;

class ExpenseWarehouseReportExport implements FromView
{
    use FiltersByRequestDate;

    public function view(): \Illuminate\Contracts\View\View
    {
        $storeId = currentStoreId();
        $warehouseId = request()->get('warehouse_id');
        if (isset($warehouseId) && $warehouseId != 'null') {
            $expensesQuery = Expense::whereWarehouseId($warehouseId)->with('warehouse', 'expenseCategory');
        } else {
            $expensesQuery = Expense::with('warehouse', 'expenseCategory');
        }
        if ($storeId) {
            $expensesQuery->whereIn('warehouse_id', Warehouse::where('store_id', $storeId)->active()->pluck('id'));
        }
        $this->applyRequestDateRange($expensesQuery);
        $expenses = $expensesQuery->get();

        return view('excel.expense-report-excel', ['expenses' => $expenses]);
    }
}
