<?php

namespace App\Http\Controllers\API;

use App\Http\Controllers\AppBaseController;
use App\Http\Requests\CreateExpenseRequest;
use App\Http\Requests\UpdateExpenseRequest;
use App\Http\Resources\ExpenseCollection;
use App\Http\Resources\ExpenseResource;
use App\Models\Expense;
use App\Models\ExpenseCategory;
use App\Models\FinanceAccount;
use App\Models\FinanceMovement;
use App\Models\POSRegister;
use App\Models\Warehouse;
use Carbon\Carbon;
use App\Repositories\ExpenseRepository;
use App\Services\CashControlService;
use App\Services\FinanceService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Prettus\Validator\Exceptions\ValidatorException;

/**
 * Class ExpenseAPIController
 */
class ExpenseAPIController extends AppBaseController
{
    /** @var ExpenseRepository */
    private $expenseRepository;

    public function __construct(ExpenseRepository $expenseRepository, private readonly CashControlService $cashControl, private readonly FinanceService $finance)
    {
        $this->expenseRepository = $expenseRepository;
    }

    public function index(Request $request): ExpenseCollection
    {
        $perPage = getPageSize($request);
        $expenses = $this->expenseRepository;
        if ($request->get('warehouse_id')) {
            $expenses->where('warehouse_id', $request->get('warehouse_id'));
        }
        if ($request->get('start_date') && $request->get('end_date')) {
            $expenses->whereBetween('date', [$request->get('start_date'), $request->get('end_date')]);
        }
        // Antes solo buscaba por nombre de almacén: escribir «pago» o el
        // nombre de una categoría no filtraba nada.
        $search = trim((string) ($request->filter['search'] ?? ''));
        if ($search !== '') {
            $expenses->where(fn (Builder $q) => $this->applySearch($q, $search));
        }
        // Sin esto, el listado mezclaba gastos de TODAS las tiendas --
        // expenses no tiene store_id propio, se scopea vía warehouse_id
        // igual que Sale/Purchase (ver AppBaseController).
        if ($restricted = $this->restrictedWarehouseId()) {
            $expenses->where('warehouse_id', $restricted);
        }
        $this->scopeQueryToCurrentStore($expenses);

        $expenses = $expenses->paginate($perPage);
        ExpenseResource::usingWithCollection();

        return new ExpenseCollection($expenses);
    }

    /**
     * Listado de «Gastos»: un período (por defecto el mes actual), con
     * filtro por categoría y búsqueda, más el total del período y cuánto
     * se gastó en cada categoría.
     */
    public function overview(Request $request): JsonResponse
    {
        $request->validate([
            'start_date' => ['nullable', 'date'],
            'end_date' => ['nullable', 'date', 'after_or_equal:start_date'],
            'expense_category_id' => ['nullable', 'integer'],
            'search' => ['nullable', 'string', 'max:100'],
            'page' => ['nullable', 'integer', 'min:1'],
        ]);

        $today = Carbon::now('America/Guayaquil');
        $start = $request->filled('start_date') ? $request->date('start_date')->toDateString() : $today->copy()->startOfMonth()->toDateString();
        $end = $request->filled('end_date') ? $request->date('end_date')->toDateString() : $today->copy()->endOfMonth()->toDateString();

        $period = $this->scopedExpenses()->whereDate('date', '>=', $start)->whereDate('date', '<=', $end);
        $search = trim((string) $request->input('search', ''));
        if ($search !== '') {
            $period->where(fn (Builder $q) => $this->applySearch($q, $search));
        }

        $byCategory = (clone $period)->toBase()
            ->selectRaw('expense_category_id, COUNT(*) as count, SUM(amount) as amount')
            ->groupBy('expense_category_id')
            ->get()
            ->keyBy('expense_category_id');

        $filtered = clone $period;
        if ($request->filled('expense_category_id')) {
            $filtered->where('expense_category_id', $request->integer('expense_category_id'));
        }

        // Los anulados se listan (en gris) pero no suman en ningún total.
        $page = (clone $filtered)->withVoided()->with(['expenseCategory', 'warehouse', 'cashMovement.session:id,closed_at', 'financeMovement.account:id,name,type'])
            ->withExists(['cashMovement as cash_reversed' => fn (Builder $movement) => $movement->whereHas('reversal')])
            ->orderByDesc('date')->orderByDesc('id')
            ->paginate(100);

        $categories = $this->storeCategories()->map(fn (ExpenseCategory $category) => [
            'id' => $category->id,
            'name' => $category->name,
            'count' => (int) ($byCategory[$category->id]->count ?? 0),
            'amount' => round((float) ($byCategory[$category->id]->amount ?? 0), 2),
        ])->values();

        return response()->json([
            'data' => collect($page->items())->map(fn (Expense $expense) => $this->row($expense))->values(),
            'summary' => [
                'start_date' => $start,
                'end_date' => $end,
                'count' => (clone $filtered)->count(),
                'amount' => round((float) (clone $filtered)->sum('amount'), 2),
                'from_cash' => round((float) (clone $filtered)->where('paid_from_cash', true)->sum('amount'), 2),
            ],
            'categories' => $categories,
            'meta' => ['current_page' => $page->currentPage(), 'last_page' => $page->lastPage(), 'total' => $page->total()],
        ]);
    }

    /**
     * Lo que necesita el formulario para no preguntar de más: almacenes
     * disponibles (y cuál usar por defecto), en cuáles hay una caja abierta
     * del usuario, categorías ordenadas por uso y descripciones recientes.
     */
    public function formContext(): JsonResponse
    {
        $warehouses = Warehouse::query()->active()
            ->when($this->currentStoreId(), fn ($q, $storeId) => $q->where('store_id', $storeId))
            ->when(($restricted = $this->restrictedWarehouseId()) !== null, fn ($q) => $q->whereKey($restricted))
            ->orderBy('name')
            ->get(['id', 'name']);

        $cashControl = $this->cashControl;
        $openCash = POSRegister::where('user_id', Auth::id())
            ->whereIn('warehouse_id', $warehouses->pluck('id'))
            ->whereNull('closed_at')
            ->latest()
            ->get()
            ->unique('warehouse_id')
            ->map(fn (POSRegister $session) => [
                'warehouse_id' => $session->warehouse_id,
                'balance' => round($cashControl->currentBalance($session), 2),
            ])
            ->values();

        $default = $openCash->first()['warehouse_id']
            ?? $this->defaultWarehouseForCurrentStore()?->id
            ?? $warehouses->first()?->id;

        $usage = $this->scopedExpenses()->toBase()
            ->selectRaw('expense_category_id, COUNT(*) as count')
            ->groupBy('expense_category_id')
            ->pluck('count', 'expense_category_id');

        $recentTitles = $this->scopedExpenses()
            ->whereNotNull('title')->where('title', '<>', '')
            ->orderByDesc('id')
            ->limit(300)
            ->get(['title', 'expense_category_id'])
            ->unique(fn (Expense $expense) => mb_strtolower(trim($expense->title)).'|'.$expense->expense_category_id)
            ->take(40)
            ->map(fn (Expense $expense) => ['title' => trim($expense->title), 'expense_category_id' => $expense->expense_category_id])
            ->values();

        // Solo quien maneja Finanzas puede pagar un gasto desde el banco o la billetera.
        $accounts = collect();
        if (Auth::user()->can('manage_finances') && $this->currentStoreId()) {
            $accounts = FinanceAccount::where('store_id', $this->currentStoreId())->where('is_active', true)->orderBy('type')->orderBy('name')->get();
            $balances = $this->finance->balances($accounts);
            $accounts = $accounts->map(fn (FinanceAccount $account) => [
                'id' => $account->id, 'name' => $account->name, 'type' => $account->type, 'balance' => $balances[$account->id] ?? 0,
            ])->values();
        }

        return response()->json([
            'finance_accounts' => $accounts,
            'warehouses' => $warehouses,
            'default_warehouse_id' => $default,
            'open_cash' => $openCash,
            'categories' => $this->storeCategories()->map(fn (ExpenseCategory $category) => [
                'id' => $category->id,
                'name' => $category->name,
                'count' => (int) ($usage[$category->id] ?? 0),
            ])->values(),
            'recent_titles' => $recentTitles,
        ]);
    }

    private function scopedExpenses(): Builder
    {
        $query = Expense::query();
        $this->scopeQueryToCurrentStore($query);
        if (($restricted = $this->restrictedWarehouseId()) !== null) {
            $query->where('warehouse_id', $restricted);
        }

        return $query;
    }

    private function storeCategories()
    {
        return ExpenseCategory::query()
            ->when($this->currentStoreId(), fn ($q, $storeId) => $q->where('store_id', $storeId))
            ->orderBy('name')
            ->get(['id', 'name']);
    }

    private function applySearch(Builder $query, string $search): void
    {
        $like = '%'.$search.'%';
        $query->where('title', 'like', $like)
            ->orWhere('reference_code', 'like', $like)
            ->orWhere('details', 'like', $like)
            ->orWhereHas('expenseCategory', fn (Builder $category) => $category->where('name', 'like', $like))
            ->orWhereHas('warehouse', fn (Builder $warehouse) => $warehouse->where('name', 'like', $like));
    }

    private function row(Expense $expense): array
    {
        return [
            'id' => $expense->id,
            'date' => $expense->date?->toDateString(),
            'created_at' => $expense->created_at,
            'title' => $expense->title,
            'details' => $expense->details,
            'amount' => round((float) $expense->amount, 2),
            'reference_code' => $expense->reference_code,
            'paid_from_cash' => (bool) $expense->paid_from_cash,
            'locked' => (bool) $expense->cash_movement_id,
            'paid_from_account' => $expense->financeMovement?->account ? ['id' => $expense->financeMovement->account->id, 'name' => $expense->financeMovement->account->name, 'type' => $expense->financeMovement->account->type] : null,
            'voided' => $expense->isVoided(),
            'voided_at' => $expense->voided_at,
            'void_reason' => $expense->void_reason,
            // Al anular, ¿el dinero vuelve a una caja abierta o la caja ya cerró?
            'cash_session_open' => $expense->cash_movement_id
                && ! ($expense->cash_reversed ?? false)
                && $expense->cashMovement?->session
                && ! $expense->cashMovement->session->closed_at,
            'category' => $expense->expenseCategory ? ['id' => $expense->expenseCategory->id, 'name' => $expense->expenseCategory->name] : null,
            'warehouse' => $expense->warehouse ? ['id' => $expense->warehouse->id, 'name' => $expense->warehouse->name] : null,
        ];
    }

    public function store(CreateExpenseRequest $request): ExpenseResource
    {
        $this->authorizeWarehouseAccess($request->input('warehouse_id'));
        $input = $request->all();
        $expense = DB::transaction(function () use ($input) {
            $expense = $this->expenseRepository->storeExpense($input);
            if (! empty($input['paid_from_cash'])) {
                $this->cashControl->recordExpense($expense, Auth::id(), (int) $this->currentStoreId());
            } elseif (! empty($input['finance_account_id']) && Auth::user()->can('manage_finances')) {
                $account = $this->finance->account((int) $input['finance_account_id'], (int) $this->currentStoreId());
                $this->finance->payExpense($expense->fresh(), $account, Auth::id());
            }
            return $expense;
        });

        return new ExpenseResource($expense);
    }

    public function show($id): ExpenseResource
    {
        $expense = Expense::withVoided()->findOrFail($id);
        $this->authorizeWarehouseAccess($expense->warehouse_id);

        return new ExpenseResource($expense);
    }

    /**
     * @throws ValidatorException
     */
    public function update(UpdateExpenseRequest $request, $id): ExpenseResource
    {
        $existingExpense = Expense::findOrFail($id);
        $this->authorizeWarehouseAccess($existingExpense->warehouse_id);
        if ($existingExpense->cash_movement_id) {
            throw ValidationException::withMessages(['expense' => 'Un gasto pagado desde caja no puede editarse; debe registrarse una reversión.']);
        }
        // Editar nunca cambia de dónde salió el dinero ni el vínculo con caja.
        $input = $request->except(['paid_from_cash', 'cash_movement_id', 'reference_code']);
        $expense = DB::transaction(function () use ($input, $id) {
            $expense = $this->expenseRepository->update($input, $id);
            // Si se pagó desde una cuenta de Finanzas, el movimiento sigue al gasto.
            $this->finance->syncExpense($expense->fresh());

            return $expense;
        });

        return new ExpenseResource($expense);
    }

    /**
     * Anular un gasto pagado desde caja: si la caja sigue abierta el dinero
     * vuelve a ella; si ya cerró, solo se anula el gasto.
     */
    public function voidExpense(Request $request, $id): JsonResponse
    {
        $data = $request->validate(['reason' => ['required', 'string', 'min:3', 'max:255']], [
            'reason.required' => 'Escribe por qué se anula el gasto.',
            'reason.min' => 'Escribe por qué se anula el gasto.',
        ]);
        $expense = Expense::withVoided()->findOrFail($id);
        $this->authorizeWarehouseAccess($expense->warehouse_id);
        $storeId = (int) Warehouse::whereKey($expense->warehouse_id)->value('store_id');
        if ($this->currentStoreId() && $storeId !== (int) $this->currentStoreId()) {
            abort(404);
        }

        $expense = $this->cashControl->voidExpense($expense, $data['reason'], Auth::id(), $storeId);

        return $this->sendResponse(['id' => $expense->id, 'voided_at' => $expense->voided_at], 'Gasto anulado.');
    }

    public function destroy($id): JsonResponse
    {
        $expense = Expense::findOrFail($id);
        $this->authorizeWarehouseAccess($expense->warehouse_id);
        if ($expense->cash_movement_id) {
            throw ValidationException::withMessages(['expense' => 'Un gasto pagado desde caja no puede eliminarse; debe registrarse una reversión.']);
        }
        DB::transaction(function () use ($id) {
            $this->finance->voidForExpense((int) $id, 'Gasto eliminado', (int) Auth::id());
            $this->expenseRepository->delete($id);
        });

        return $this->sendSuccess('Expense deleted successfully');
    }
}
