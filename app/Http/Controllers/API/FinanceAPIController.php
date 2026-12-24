<?php

namespace App\Http\Controllers\API;

use App\Http\Controllers\AppBaseController;
use App\Models\Expense;
use App\Models\ExpenseCategory;
use App\Models\FinanceAccount;
use App\Models\FinanceMovement;
use App\Models\PurchasePayment;
use App\Services\AccountsReceivableService;
use App\Services\PayablesService;
use Illuminate\Support\Facades\DB;
use App\Services\FinanceService;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\Rule;

/**
 * Finanzas: cuentas del negocio (banco, billetera, digitales), sus saldos y
 * movimientos. Protegido por manage_finances.
 */
class FinanceAPIController extends AppBaseController
{
    public function __construct(private readonly FinanceService $finance) {}

    public function overview(): JsonResponse
    {
        $storeId = $this->storeId();
        $usage = Expense::query()->join('warehouses', 'warehouses.id', '=', 'expenses.warehouse_id')
            ->where('warehouses.store_id', $storeId)
            ->selectRaw('expenses.expense_category_id, COUNT(*) as total')
            ->groupBy('expenses.expense_category_id')
            ->pluck('total', 'expense_category_id');

        // Lo que te deben (ventas a crédito) y lo que debes (proveedores).
        $receivables = app(AccountsReceivableService::class);
        $outstanding = $receivables->outstandingQuery();
        $this->scopeQueryToCurrentStore($outstanding);
        $receivable = $receivables->summary($outstanding->with(['customer', 'warehouse'])->get());
        $payable = app(PayablesService::class)->overview($storeId);

        return response()->json($this->finance->overview($storeId) + [
            'receivable' => ['total' => (float) ($receivable['total_receivable'] ?? 0), 'overdue' => (float) ($receivable['overdue'] ?? 0)],
            'payable' => ['total' => $payable['owed'], 'overdue' => $payable['overdue'], 'can_view' => Auth::user()->can('manage_purchase')],
            'can_view_receivable' => Auth::user()->can('view_accounts_receivable') || Auth::user()->can('manage_accounts_receivable') || Auth::user()->can('collect_accounts_receivable'),
            'expense_categories' => ExpenseCategory::where('store_id', $storeId)->orderBy('name')->get(['id', 'name'])
                ->map(fn (ExpenseCategory $category) => ['id' => $category->id, 'name' => $category->name, 'count' => (int) ($usage[$category->id] ?? 0)])->values(),
            'can_create_expense_category' => Auth::user()->can('manage_expense_categories'),
            'today' => FinanceService::today(),
        ]);
    }

    public function movements(Request $request): JsonResponse
    {
        $data = $request->validate([
            'account_id' => ['nullable', 'integer'],
            'start_date' => ['nullable', 'date'],
            'end_date' => ['nullable', 'date', 'after_or_equal:start_date'],
            'page' => ['nullable', 'integer', 'min:1'],
        ]);
        $storeId = $this->storeId();
        $this->finance->syncTransfers($storeId);
        $today = Carbon::now('America/Guayaquil');
        $start = $data['start_date'] ?? $today->copy()->startOfMonth()->toDateString();
        $end = $data['end_date'] ?? $today->copy()->endOfMonth()->toDateString();

        $query = FinanceMovement::query()->where('store_id', $storeId)
            ->whereBetween('date', [$start, $end])
            ->when($data['account_id'] ?? null, fn ($q, $id) => $q->where('finance_account_id', $id));
        $active = (clone $query)->active();
        // Las transferencias entre cuentas propias no son entradas ni salidas del negocio.
        $external = (clone $active)->whereNotIn('type', [FinanceMovement::TRANSFER_IN, FinanceMovement::TRANSFER_OUT, FinanceMovement::FROM_CASH, FinanceMovement::TO_CASH]);
        $summary = [
            'start_date' => $start,
            'end_date' => $end,
            'money_in' => round((float) (clone $external)->where('direction', FinanceMovement::IN)->sum('amount'), 2),
            'money_out' => round((float) (clone $external)->where('direction', FinanceMovement::OUT)->sum('amount'), 2),
        ];

        $page = $query->with(['account:id,name,type', 'cashRegister:id,name', 'expense' => fn ($q) => $q->withVoided()->with('expenseCategory:id,name')])
            ->orderByDesc('date')->orderByDesc('id')->paginate(100);
        $uuids = collect($page->items())->pluck('transfer_uuid')->filter()->unique();
        $pairs = $uuids->isEmpty() ? collect() : FinanceMovement::with('account:id,name')->whereIn('transfer_uuid', $uuids)->get()->groupBy('transfer_uuid');
        // A qué venta o compra pertenece cada movimiento, para enlazarlo.
        $items = collect($page->items());
        $paymentSales = DB::table('sales_payments')->whereIn('id', $items->pluck('sales_payment_id')->filter())->pluck('sale_id', 'id');
        $returnSales = DB::table('sales_return')->whereIn('id', $items->pluck('sale_return_id')->filter())->pluck('sale_id', 'id');
        $purchasePayments = PurchasePayment::with(['supplier:id,name', 'purchase:id,reference_code'])
            ->whereIn('id', $items->pluck('purchase_payment_id')->filter())->get()->keyBy('id');

        $rows = $items->map(function (FinanceMovement $movement) use ($pairs, $paymentSales, $returnSales, $purchasePayments) {
            $counterpart = null;
            $purchasePayment = $movement->purchase_payment_id ? ($purchasePayments[$movement->purchase_payment_id] ?? null) : null;
            if ($purchasePayment) {
                $counterpart = $purchasePayment->supplier?->name;
            } elseif ($movement->transfer_uuid) {
                $counterpart = $pairs[$movement->transfer_uuid]?->firstWhere('id', '!=', $movement->id)?->account?->name;
            } elseif ($movement->cashRegister) {
                $counterpart = $movement->cashRegister->name;
            }

            return [
                'id' => $movement->id,
                'date' => $movement->date?->toDateString(),
                'created_at' => $movement->created_at,
                'type' => $movement->type,
                'direction' => $movement->direction,
                'amount' => (float) $movement->amount,
                'description' => $movement->description,
                'reference' => $movement->reference,
                'account' => $movement->account ? ['id' => $movement->account->id, 'name' => $movement->account->name, 'type' => $movement->account->type] : null,
                'counterpart' => $counterpart,
                'touches_cash' => (bool) $movement->cash_movement_id,
                'synced' => in_array($movement->type, FinanceMovement::SYNCED_TYPES, true),
                'sale_id' => $movement->sales_payment_id ? ($paymentSales[$movement->sales_payment_id] ?? null) : ($movement->sale_return_id ? ($returnSales[$movement->sale_return_id] ?? null) : null),
                'purchase' => $purchasePayment?->purchase ? ['id' => $purchasePayment->purchase->id, 'reference_code' => $purchasePayment->purchase->reference_code] : null,
                'supplier' => $purchasePayment?->supplier ? ['id' => $purchasePayment->supplier->id, 'name' => $purchasePayment->supplier->name] : null,
                'expense' => $movement->expense ? [
                    'id' => $movement->expense->id,
                    'reference_code' => $movement->expense->reference_code,
                    'category' => $movement->expense->expenseCategory?->name,
                ] : null,
                'voided' => $movement->voided_at !== null,
                'void_reason' => $movement->void_reason,
            ];
        })->values();

        return response()->json([
            'data' => $rows,
            'summary' => $summary,
            'meta' => ['current_page' => $page->currentPage(), 'last_page' => $page->lastPage(), 'total' => $page->total()],
        ]);
    }

    public function storeAccount(Request $request): JsonResponse
    {
        $account = $this->finance->saveAccount(null, $this->validateAccount($request), $this->storeId());

        return $this->sendResponse($this->finance->accountRow($account), 'Cuenta creada.');
    }

    public function updateAccount(Request $request, $id): JsonResponse
    {
        $account = $this->finance->account((int) $id, $this->storeId(), false);
        $account = $this->finance->saveAccount($account, $this->validateAccount($request), $this->storeId());

        return $this->sendResponse($this->finance->accountRow($account), 'Cuenta actualizada.');
    }

    public function transfer(Request $request): JsonResponse
    {
        $data = $request->validate([
            'from' => ['required', 'string', 'max:30'],
            'to' => ['required', 'string', 'max:30'],
            'amount' => ['required', 'numeric', 'gt:0', 'max:999999999.99'],
            'date' => ['nullable', 'date'],
            'description' => ['nullable', 'string', 'max:255'],
            'reference' => ['nullable', 'string', 'max:100'],
        ], $this->messages());
        $this->finance->transfer($data['from'], $data['to'], $data, Auth::id(), $this->storeId());

        return $this->sendSuccess('Dinero movido.');
    }

    public function storeMovement(Request $request): JsonResponse
    {
        $storeId = $this->storeId();
        $data = $request->validate([
            'finance_account_id' => ['required', 'integer'],
            'type' => ['required', Rule::in(FinanceMovement::MANUAL_TYPES)],
            'amount' => ['required', 'numeric', 'gt:0', 'max:999999999.99'],
            'date' => ['nullable', 'date'],
            'description' => ['nullable', 'string', 'max:255'],
            'reference' => ['nullable', 'string', 'max:100'],
            'expense_category_id' => ['required_if:type,'.FinanceMovement::EXPENSE, 'nullable', 'integer', Rule::exists('expense_categories', 'id')->where('store_id', $storeId)],
        ], $this->messages() + [
            'expense_category_id.required_if' => 'Elige en qué se gastó.',
            'expense_category_id.exists' => 'Esa categoría no es de esta tienda.',
        ]);
        $account = $this->finance->account((int) $data['finance_account_id'], $storeId);

        if ($data['type'] === FinanceMovement::EXPENSE) {
            $warehouseId = $this->defaultWarehouseForCurrentStore()?->id;
            if (! $warehouseId) {
                return $this->sendError('No hay un almacén activo para registrar el gasto.', 422);
            }
            $title = trim((string) ($data['description'] ?? '')) ?: ExpenseCategory::whereKey($data['expense_category_id'])->value('name');
            $expense = $this->finance->recordExpense($account, [
                'amount' => $data['amount'], 'date' => $data['date'] ?? null, 'title' => $title,
                'expense_category_id' => $data['expense_category_id'], 'warehouse_id' => $warehouseId,
            ], Auth::id(), $storeId);

            return $this->sendResponse(['expense_id' => $expense->id, 'reference_code' => $expense->reference_code], 'Gasto registrado.');
        }

        $this->finance->record($account, $data['type'], $data, Auth::id());

        return $this->sendSuccess('Movimiento registrado.');
    }

    public function adjust(Request $request, $id): JsonResponse
    {
        $data = $request->validate([
            'real_balance' => ['required', 'numeric', 'min:-999999999.99', 'max:999999999.99'],
            'date' => ['nullable', 'date'],
            'note' => ['nullable', 'string', 'max:255'],
        ], ['real_balance.required' => 'Escribe el saldo real de la cuenta.']);
        $account = $this->finance->account((int) $id, $this->storeId());
        $movement = $this->finance->adjust($account, (float) $data['real_balance'], $data['date'] ?? null, $data['note'] ?? null, Auth::id());

        return $this->sendSuccess($movement ? 'Saldo ajustado.' : 'El saldo ya coincidía.');
    }

    public function voidMovement(Request $request, $id): JsonResponse
    {
        $data = $request->validate(['reason' => ['required', 'string', 'min:3', 'max:255']], [
            'reason.required' => 'Escribe por qué se anula.',
            'reason.min' => 'Escribe por qué se anula.',
        ]);
        $movement = FinanceMovement::where('store_id', $this->storeId())->findOrFail($id);
        $this->finance->void($movement, $data['reason'], Auth::id(), $this->storeId());

        return $this->sendSuccess('Movimiento anulado.');
    }

    private function validateAccount(Request $request): array
    {
        return $request->validate([
            'type' => ['required', Rule::in(FinanceAccount::TYPES)],
            'name' => ['required', 'string', 'max:100'],
            'bank_name' => ['nullable', 'string', 'max:100'],
            'account_kind' => ['nullable', Rule::in(['AHORROS', 'CORRIENTE'])],
            'last_digits' => ['nullable', 'string', 'max:8'],
            'opening_balance' => ['nullable', 'numeric', 'min:-999999999.99', 'max:999999999.99'],
            'opening_date' => ['nullable', 'date'],
            'is_active' => ['nullable', 'boolean'],
            'receives_transfers' => ['nullable', 'boolean'],
        ], ['name.required' => 'Ponle un nombre a la cuenta.']);
    }

    private function messages(): array
    {
        return ['amount.required' => 'Escribe el monto.', 'amount.gt' => 'El monto debe ser mayor a cero.'];
    }

    private function storeId(): int
    {
        return (int) $this->currentStoreId();
    }
}
