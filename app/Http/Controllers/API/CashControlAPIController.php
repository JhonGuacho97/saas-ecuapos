<?php

namespace App\Http\Controllers\API;

use App\Http\Controllers\AppBaseController;
use App\Models\CashMovement;
use App\Models\CashRegister;
use App\Models\Expense;
use App\Models\FinanceAccount;
use App\Models\FinanceMovement;
use App\Services\FinanceService;
use App\Models\ExpenseCategory;
use App\Models\POSRegister;
use App\Models\SaleReturn;
use App\Models\SalesPayment;
use App\Models\Warehouse;
use App\Services\CashControlService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\Rule;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class CashControlAPIController extends AppBaseController
{
    public function __construct(private readonly CashControlService $cashControl) {}

    public function overview()
    {
        $storeId = (int) $this->currentStoreId();
        $user = Auth::user();
        $legacyManagement = $user->can('manage_cash_control');
        $canIncome = $legacyManagement || $user->can('create_cash_income');
        $canExpense = $legacyManagement || $user->can('create_cash_expense');
        $canWithdraw = $legacyManagement || $user->can('withdraw_cash');
        $canTransfer = $user->can('transfer_cash');
        $canReverse = $user->can('reverse_cash_movement');
        $canViewOwn = $legacyManagement || $user->can('view_own_cash_session')
            || $canIncome || $canExpense || $canWithdraw || $canTransfer || $canReverse;
        $canSupervise = $legacyManagement || $user->can('view_cash_supervision');
        $canManageRegisters = $legacyManagement || $user->can('manage_cash_registers');
        $canReview = $user->can('review_cash_closure');
        $canViewClosures = $legacyManagement || $user->can('view_cash_closures') || $canReview;

        $session = $canViewOwn
            ? POSRegister::with(['cashRegister', 'warehouse'])
                ->where('user_id', Auth::id())->whereNull('closed_at')
                ->whereHas('warehouse', fn ($query) => $query->where('store_id', $storeId)->active())
                ->latest()->first()
            : null;

        $registers = $canManageRegisters
            ? CashRegister::with(['warehouse:id,name', 'activeSession.user:id,first_name,last_name'])
                ->withCount('sessions')->where('store_id', $storeId)->orderBy('name')->get()
            : collect();
        $activeSessions = $canTransfer
            ? POSRegister::with(['cashRegister:id,name', 'warehouse:id,name,store_id', 'user:id,first_name,last_name'])
                ->whereNull('closed_at')
                ->whereHas('warehouse', fn ($query) => $query->where('store_id', $storeId)->active())
                ->when($session, fn ($query) => $query->whereKeyNot($session->id))
                ->latest()->get()->map(fn (POSRegister $item) => [
                    'id' => $item->id,
                    'cash_register' => $item->cashRegister,
                    'warehouse' => $item->warehouse,
                    'user' => $item->user,
                ])
            : collect();
        $supervisionSessions = $canSupervise
            ? POSRegister::with(['cashRegister:id,name', 'warehouse:id,name,store_id', 'user:id,first_name,last_name'])
                ->withCount('movements')
                ->whereNull('closed_at')->whereHas('warehouse', fn ($query) => $query->where('store_id', $storeId)->active())
                ->oldest()->get()->map(fn (POSRegister $item) => [
                    'id' => $item->id,
                    'opened_at' => $item->created_at,
                    'opening_cash' => (float) $item->cash_in_hand,
                    'expected_cash' => $this->cashControl->currentBalance($item),
                    'movements_count' => $item->movements_count,
                    'cash_register' => $item->cashRegister,
                    'warehouse' => $item->warehouse,
                    'user' => $item->user,
                ])
            : collect();

        return $this->sendResponse([
            // Estas capacidades se calculan en el mismo request y con la
            // misma tienda activa que usan los middleware de las acciones.
            // Así el frontend no muestra botones a partir de la unión global
            // de permisos de otras tiendas del usuario.
            'capabilities' => [
                'view_own_cash_session' => $canViewOwn,
                'create_cash_income' => $canIncome,
                'create_cash_expense' => $canExpense,
                'withdraw_cash' => $canWithdraw,
                'view_cash_supervision' => $canSupervise,
                'view_cash_closures' => $canViewClosures,
                'manage_cash_registers' => $canManageRegisters,
                'transfer_cash' => $canTransfer,
                'reverse_cash_movement' => $canReverse,
                'review_cash_closure' => $canReview,
            ],
            'session' => $session ? [
                'id' => $session->id,
                'opened_at' => $session->created_at,
                'opening_cash' => (float) $session->cash_in_hand,
                'expected_cash' => $this->cashControl->currentBalance($session),
                'cash_register' => $session->cashRegister,
                'warehouse' => $session->warehouse,
            ] : null,
            'registers' => $registers,
            'active_sessions' => $activeSessions,
            'supervision_sessions' => $supervisionSessions,
            'warehouses' => $canManageRegisters
                ? Warehouse::where('store_id', $storeId)->active()->orderBy('name')->get(['id', 'name'])
                : [],
            // «Gasto» desde Caja: categorías ordenadas por uso.
            'expense_categories' => $canExpense ? $this->expenseCategories($storeId) : [],
            'can_create_expense_category' => $canExpense && $user->can('manage_expense_categories'),
            // «Retiro / depósito al banco»: a qué cuenta de Finanzas llega el dinero.
            'finance_accounts' => $canWithdraw
                ? FinanceAccount::where('store_id', $storeId)->where('is_active', true)->orderBy('type')->orderBy('name')->get(['id', 'name', 'type'])
                : [],
        ], 'Cash control retrieved successfully.');
    }

    public function movements(Request $request)
    {
        $session = $this->currentSession();
        $perPage = max(1, min((int) $request->input('per_page', 10), 100));
        $movements = $session->movements()->with(['user:id,first_name,last_name', 'approvedBy:id,first_name,last_name'])
            ->withExists('reversal')
            ->latest()->paginate($perPage);

        $payload = $movements->toArray();
        $payload['data'] = $this->withLinks(collect($payload['data']));
        $payload['summary'] = $this->turnSummary($session);

        return response()->json($payload);
    }

    /**
     * Gasto pagado con el efectivo del turno: queda en Gastos (y en
     * Pérdidas y ganancias) y descuenta la caja, en un solo paso.
     */
    public function storeExpense(Request $request)
    {
        $user = Auth::user();
        if (! $user->can('manage_cash_control') && ! $user->can('create_cash_expense')) {
            abort(403, 'No tienes permiso para registrar gastos desde caja.');
        }
        $storeId = (int) $this->currentStoreId();
        $data = $request->validate([
            'amount' => ['required', 'numeric', 'gt:0', 'max:999999999.99'],
            'expense_category_id' => ['required', 'integer', Rule::exists('expense_categories', 'id')->where('store_id', $storeId)],
            'title' => ['nullable', 'string', 'max:255'],
        ], [
            'amount.gt' => 'El monto debe ser mayor a cero.',
            'expense_category_id.required' => 'Elige en qué se gastó.',
            'expense_category_id.exists' => 'Esa categoría no es de esta tienda.',
        ]);
        $title = trim((string) ($data['title'] ?? ''));
        $data['title'] = $title !== '' ? $title : ExpenseCategory::whereKey($data['expense_category_id'])->value('name');

        $expense = $this->cashControl->recordCashExpense($this->currentSession(), $data, Auth::id(), $storeId);

        return $this->sendResponse([
            'id' => $expense->id,
            'reference_code' => $expense->reference_code,
            'amount' => (float) $expense->amount,
        ], 'Gasto registrado y descontado de la caja.');
    }

    /**
     * Resumen del turno que cuadra a la vista:
     * fondo + ventas en efectivo + otros ingresos − salidas = esperado.
     * Un movimiento revertido y su reversión se cancelan entre sí, así que
     * no inflan ni las entradas ni las salidas.
     */
    private function turnSummary(POSRegister $session): array
    {
        $movements = $session->movements()->where('type', '!=', CashMovement::OPENING)
            ->get(['id', 'type', 'direction', 'amount', 'reversed_movement_id']);
        $ids = $movements->pluck('id')->flip();
        $paired = $movements->where('type', CashMovement::REVERSAL)->pluck('reversed_movement_id')
            ->filter(fn ($id) => isset($ids[$id]))->flip();

        $sales = $income = $out = 0.0;
        $reversed = 0;
        foreach ($movements as $movement) {
            if (isset($paired[$movement->id])) {
                $reversed++;
                continue;
            }
            if ($movement->type === CashMovement::REVERSAL && isset($ids[$movement->reversed_movement_id])) {
                continue;
            }
            $amount = (float) $movement->amount;
            if ($movement->direction === CashMovement::OUT) {
                $out += $amount;
            } elseif ($movement->type === CashMovement::SALE_PAYMENT) {
                $sales += $amount;
            } else {
                $income += $amount;
            }
        }

        return [
            'opening_cash' => round((float) $session->cash_in_hand, 2),
            'cash_sales' => round($sales, 2),
            'other_income' => round($income, 2),
            'total_out' => round($out, 2),
            'expected_cash' => round($this->cashControl->currentBalance($session), 2),
            'reversed_count' => $reversed,
        ];
    }

    /** A qué venta o gasto pertenece cada movimiento, para enlazarlo. */
    private function withLinks($rows)
    {
        $paymentIds = $rows->where('type', CashMovement::SALE_PAYMENT)->where('source_type', SalesPayment::class)->pluck('source_id')->filter();
        $returnIds = $rows->where('type', CashMovement::CASH_REFUND)->where('source_type', SaleReturn::class)->pluck('source_id')->filter();
        $paymentSales = $paymentIds->isEmpty() ? collect() : SalesPayment::whereIn('id', $paymentIds)->pluck('sale_id', 'id');
        $returnSales = $returnIds->isEmpty() ? collect() : SaleReturn::whereIn('id', $returnIds)->pluck('sale_id', 'id');
        $expenses = Expense::withVoided()->whereIn('cash_movement_id', $rows->pluck('id'))
            ->get(['id', 'cash_movement_id', 'reference_code', 'voided_at'])->keyBy('cash_movement_id');
        $finance = FinanceMovement::with('account:id,name')->whereIn('cash_movement_id', $rows->pluck('id'))
            ->get(['id', 'cash_movement_id', 'finance_account_id', 'direction'])->keyBy('cash_movement_id');

        return $rows->map(function (array $row) use ($paymentSales, $returnSales, $expenses, $finance) {
            $link = $finance[$row['id']] ?? null;
            $row['finance_account'] = $link?->account?->name;
            $row['sale_id'] = match ($row['type']) {
                CashMovement::SALE_PAYMENT => $paymentSales[$row['source_id']] ?? null,
                CashMovement::CASH_REFUND => $returnSales[$row['source_id']] ?? null,
                default => null,
            };
            $expense = $expenses[$row['id']] ?? null;
            $row['expense'] = $expense ? [
                'id' => $expense->id,
                'reference_code' => $expense->reference_code,
                'voided' => $expense->voided_at !== null,
            ] : null;

            return $row;
        })->values();
    }

    private function expenseCategories(int $storeId)
    {
        $usage = Expense::query()->join('warehouses', 'warehouses.id', '=', 'expenses.warehouse_id')
            ->where('warehouses.store_id', $storeId)
            ->selectRaw('expenses.expense_category_id, COUNT(*) as total')
            ->groupBy('expenses.expense_category_id')
            ->pluck('total', 'expense_category_id');

        return ExpenseCategory::where('store_id', $storeId)->orderBy('name')->get(['id', 'name'])
            ->map(fn (ExpenseCategory $category) => [
                'id' => $category->id,
                'name' => $category->name,
                'count' => (int) ($usage[$category->id] ?? 0),
            ])->values();
    }

    public function supervisedMovements(Request $request, POSRegister $session)
    {
        $storeId = (int) $this->currentStoreId();
        $session->loadMissing([
            'cashRegister:id,name,code',
            'warehouse:id,name,store_id,is_active',
            'user:id,first_name,last_name',
        ]);

        // La supervisión es deliberadamente de solo lectura y únicamente
        // sobre turnos abiertos de la tienda activa. Devolver 404 evita
        // revelar la existencia de sesiones pertenecientes a otra tienda.
        if ($session->closed_at
            || (int) $session->warehouse?->store_id !== $storeId
            || ! $session->warehouse?->is_active) {
            return response()->json([
                'success' => false,
                'message' => 'El turno solicitado no está disponible.',
            ], 404);
        }

        $validated = $request->validate([
            'type' => ['nullable', Rule::in([
                CashMovement::OPENING,
                CashMovement::MANUAL_INCOME,
                CashMovement::MANUAL_EXPENSE,
                CashMovement::WITHDRAWAL,
                CashMovement::SALE_PAYMENT,
                CashMovement::EXPENSE_PAYMENT,
                CashMovement::SUPPLIER_PAYMENT,
                CashMovement::CASH_REFUND,
                CashMovement::REVERSAL,
                CashMovement::TRANSFER_IN,
                CashMovement::TRANSFER_OUT,
            ])],
            'search' => ['nullable', 'string', 'max:100'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:100'],
        ]);

        $baseQuery = $session->movements();
        $summary = [
            'opening_cash' => (float) $session->cash_in_hand,
            'expected_cash' => $this->cashControl->currentBalance($session),
            'cash_sales' => (float) (clone $baseQuery)->where('type', CashMovement::SALE_PAYMENT)->where('direction', CashMovement::IN)->sum('amount'),
            'manual_income' => (float) (clone $baseQuery)->where('type', CashMovement::MANUAL_INCOME)->where('direction', CashMovement::IN)->sum('amount'),
            'total_out' => (float) (clone $baseQuery)->where('direction', CashMovement::OUT)->sum('amount'),
            'transfers_in' => (float) (clone $baseQuery)->where('type', CashMovement::TRANSFER_IN)->sum('amount'),
            'transfers_out' => (float) (clone $baseQuery)->where('type', CashMovement::TRANSFER_OUT)->sum('amount'),
            'refunds' => (float) (clone $baseQuery)->where('type', CashMovement::CASH_REFUND)->sum('amount'),
        ];

        $search = trim((string) ($validated['search'] ?? ''));
        $query = $session->movements()
            ->when($validated['type'] ?? null, fn ($builder, $type) => $builder->where('type', $type))
            ->when($search !== '', function ($builder) use ($search) {
                $builder->where(function ($nested) use ($search) {
                    $nested->where('description', 'like', "%{$search}%")
                        ->orWhere('reference', 'like', "%{$search}%");
                });
            });

        $movements = $query
            ->with(['user:id,first_name,last_name', 'approvedBy:id,first_name,last_name'])
            ->withExists('reversal')
            ->latest()
            ->paginate((int) ($validated['per_page'] ?? 10));

        $payload = $movements->toArray();
        $payload['summary'] = $summary;
        $payload['session'] = [
            'id' => $session->id,
            'opened_at' => $session->created_at,
            'cash_register' => $session->cashRegister,
            'warehouse' => $session->warehouse,
            'user' => $session->user,
        ];

        return response()->json($payload);
    }

    public function reverse(Request $request, CashMovement $cashMovement)
    {
        $data = $request->validate(['reason' => ['required', 'string', 'min:5', 'max:1000']]);
        $movement = $this->cashControl->reverseMovement(
            $cashMovement, $data['reason'], Auth::id(), (int) $this->currentStoreId()
        );

        return $this->sendResponse($movement, 'Movimiento revertido correctamente.');
    }

    public function transfer(Request $request)
    {
        $data = $request->validate([
            'target_pos_register_id' => ['required', 'integer', 'exists:pos_register,id'],
            'amount' => ['required', 'numeric', 'min:0.01', 'max:999999999.9999'],
            'description' => ['required', 'string', 'max:1000'],
            'reference' => ['nullable', 'string', 'max:100'],
        ]);
        [$out, $in] = $this->cashControl->transfer(
            $this->currentSession(), (int) $data['target_pos_register_id'], (float) $data['amount'],
            $data['description'], $data['reference'] ?? null, Auth::id(), (int) $this->currentStoreId()
        );

        return $this->sendResponse(['out' => $out, 'in' => $in], 'Transferencia registrada correctamente.');
    }

    public function storeRegister(Request $request)
    {
        $storeId = (int) $this->currentStoreId();
        $data = $request->validate([
            'warehouse_id' => ['required', 'integer', Rule::exists('warehouses', 'id')->where('store_id', $storeId)],
            'name' => ['required', 'string', 'max:100'],
            'code' => ['required', 'string', 'max:40', Rule::unique('cash_registers', 'code')->where('store_id', $storeId)],
        ]);
        $register = CashRegister::create([
            ...$data, 'store_id' => $storeId, 'code' => strtoupper(trim($data['code'])), 'is_active' => true,
        ]);

        return $this->sendResponse($register->load('warehouse:id,name'), 'Caja creada correctamente.');
    }

    public function updateRegister(Request $request, CashRegister $cashRegister)
    {
        $storeId = (int) $this->currentStoreId();
        if ((int) $cashRegister->store_id !== $storeId) {
            abort(404);
        }
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:100'],
            'code' => ['sometimes', 'required', 'string', 'max:40', Rule::unique('cash_registers', 'code')->where('store_id', $storeId)->ignore($cashRegister->id)],
            'is_active' => ['sometimes', 'boolean'],
        ]);
        if (array_key_exists('is_active', $data) && ! $data['is_active'] && $cashRegister->activeSession()->exists()) {
            throw ValidationException::withMessages(['is_active' => 'No puedes desactivar una caja que tiene una sesión abierta.']);
        }
        if (isset($data['code'])) {
            $data['code'] = strtoupper(trim($data['code']));
        }
        $cashRegister->update($data);

        return $this->sendResponse($cashRegister->fresh(['warehouse:id,name', 'activeSession.user:id,first_name,last_name']), 'Caja actualizada correctamente.');
    }

    public function sessions(Request $request)
    {
        $storeId = (int) $this->currentStoreId();
        $status = $request->input('status', 'all');
        $perPage = min(max((int) $request->input('per_page', 10), 1), 100);
        $sessions = POSRegister::with([
            'cashRegister:id,name,code', 'warehouse:id,name,store_id', 'user:id,first_name,last_name',
            'reviewedBy:id,first_name,last_name',
            ])->whereHas('warehouse', fn ($query) => $query->where('store_id', $storeId)->active())
            ->when($status === 'open', fn ($query) => $query->whereNull('closed_at'))
            ->when($status === 'closed', fn ($query) => $query->whereNotNull('closed_at'))
            ->latest()->paginate($perPage);

        return response()->json($sessions);
    }

    public function reviewClosure(Request $request, POSRegister $session)
    {
        $data = $request->validate([
            'decision' => ['required', Rule::in(['APPROVED', 'REJECTED'])],
            'note' => ['nullable', 'string', 'max:1000', Rule::requiredIf($request->input('decision') === 'REJECTED')],
        ]);
        $storeId = (int) $this->currentStoreId();

        $updated = DB::transaction(function () use ($session, $data, $storeId) {
            $locked = POSRegister::with('warehouse')->lockForUpdate()->findOrFail($session->id);
            if ((int) $locked->warehouse?->store_id !== $storeId || ! $locked->closed_at) {
                throw ValidationException::withMessages(['session' => 'El cierre no pertenece a esta tienda o todavía está abierto.']);
            }
            if ($locked->reconciliation_status === 'BALANCED') {
                throw ValidationException::withMessages(['session' => 'Una caja cuadrada no requiere revisión.']);
            }
            $locked->update([
                'reconciliation_status' => $data['decision'],
                'reviewed_by' => Auth::id(),
                'reviewed_at' => now(),
                'review_note' => $data['note'] ?? null,
            ]);

            return $locked;
        });

        return $this->sendResponse($updated->load('reviewedBy:id,first_name,last_name'), 'Cierre revisado correctamente.');
    }

    public function storeMovement(Request $request)
    {
        $data = $request->validate([
            'type' => ['required', Rule::in([CashMovement::MANUAL_INCOME, CashMovement::MANUAL_EXPENSE, CashMovement::WITHDRAWAL])],
            'amount' => ['required', 'numeric', 'min:0.01', 'max:999999999.9999'],
            'description' => [Rule::requiredIf(fn () => $request->input('type') !== CashMovement::WITHDRAWAL || ! $request->filled('finance_account_id')), 'nullable', 'string', 'max:1000'],
            'reference' => ['nullable', 'string', 'max:100'],
            'finance_account_id' => ['nullable', 'integer'],
        ], ['description.required' => 'Escribe el motivo.']);

        $permissionByType = [
            CashMovement::MANUAL_INCOME => 'create_cash_income',
            CashMovement::MANUAL_EXPENSE => 'create_cash_expense',
            CashMovement::WITHDRAWAL => 'withdraw_cash',
        ];
        $user = Auth::user();
        if (! $user->can('manage_cash_control') && ! $user->can($permissionByType[$data['type']])) {
            abort(403, 'No tienes permiso para registrar este tipo de movimiento de caja.');
        }

        $storeId = (int) $this->currentStoreId();
        $account = null;
        if ($data['type'] === CashMovement::WITHDRAWAL && ! empty($data['finance_account_id'])) {
            $account = app(FinanceService::class)->account((int) $data['finance_account_id'], $storeId);
            $data['description'] = trim((string) ($data['description'] ?? '')) ?: 'Depósito a '.$account->name;
        }
        $movement = DB::transaction(function () use ($data, $storeId, $account) {
            $movement = $this->cashControl->createMovement($this->currentSession(), $data, Auth::id(), $storeId);
            // El dinero que sale de la caja llega a la cuenta elegida.
            if ($account) {
                app(FinanceService::class)->recordCashDeposit($movement, $account, Auth::id());
            }

            return $movement;
        });

        return $this->sendResponse($movement->load('user:id,first_name,last_name'), 'Movimiento registrado correctamente.');
    }

    private function currentSession(): POSRegister
    {
        $storeId = (int) $this->currentStoreId();

        return POSRegister::where('user_id', Auth::id())->whereNull('closed_at')
            ->whereHas('warehouse', fn ($query) => $query->where('store_id', $storeId)->active())
            ->latest()->firstOrFail();
    }
}
