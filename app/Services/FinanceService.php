<?php

namespace App\Services;

use App\Models\CashMovement;
use App\Models\CashRegister;
use App\Models\Expense;
use App\Models\FinanceAccount;
use App\Models\FinanceMovement;
use App\Models\POSRegister;
use App\Models\SalesPayment;
use Carbon\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Finanzas: saldos de las cuentas del negocio y todo movimiento de dinero.
 *
 * Reglas que mantienen la utilidad correcta:
 *  - Mover dinero entre cuentas (o con una caja) nunca afecta Pérdidas y
 *    ganancias.
 *  - Un gasto pagado desde una cuenta siempre queda también en Gastos.
 *  - «Otro ingreso» suma en Pérdidas y ganancias; aportes y retiros del
 *    dueño no.
 */
class FinanceService
{
    public function __construct(private readonly CashControlService $cashControl) {}

    public static function today(): string
    {
        return Carbon::now('America/Guayaquil')->toDateString();
    }

    /** @return array<int, float> saldo por id de cuenta */
    public function balances(Collection $accounts): array
    {
        if ($accounts->isEmpty()) {
            return [];
        }
        foreach ($accounts->pluck('store_id')->unique() as $storeId) {
            $this->syncTransfers((int) $storeId);
        }
        $net = FinanceMovement::query()->active()
            ->whereIn('finance_account_id', $accounts->pluck('id'))
            ->selectRaw("finance_account_id, COALESCE(SUM(CASE WHEN direction = 'IN' THEN amount ELSE -amount END), 0) AS net")
            ->groupBy('finance_account_id')
            ->pluck('net', 'finance_account_id');

        return $accounts->mapWithKeys(fn (FinanceAccount $account) => [
            $account->id => round((float) $account->opening_balance + (float) ($net[$account->id] ?? 0), 2),
        ])->all();
    }

    public function balance(FinanceAccount $account): float
    {
        return $this->balances(collect([$account]))[$account->id] ?? 0.0;
    }

    /** Cuentas con saldo y cajas con el efectivo de su turno abierto. */
    public function overview(int $storeId): array
    {
        $accounts = FinanceAccount::where('store_id', $storeId)->orderByDesc('is_active')->orderBy('type')->orderBy('name')->get();
        $balances = $this->balances($accounts);
        $registers = CashRegister::with(['activeSession.user:id,first_name,last_name', 'warehouse:id,name'])
            ->where('store_id', $storeId)->where('is_active', true)->orderBy('name')->get();

        $cash = $registers->map(function (CashRegister $register) {
            $session = $register->activeSession;

            return [
                'key' => 'cash:'.$register->id,
                'id' => $register->id,
                'name' => $register->name,
                'warehouse' => $register->warehouse?->name,
                'open' => (bool) $session,
                'balance' => $session ? round($this->cashControl->currentBalance($session), 2) : null,
                'cashier' => $session?->user ? trim($session->user->first_name.' '.$session->user->last_name) : null,
            ];
        })->values();

        $rows = $accounts->map(fn (FinanceAccount $account) => $this->accountRow($account, $balances[$account->id] ?? 0.0))->values();
        $total = round($rows->where('is_active', true)->sum('balance') + $cash->sum('balance'), 2);

        return ['accounts' => $rows, 'cash_registers' => $cash, 'total' => $total];
    }

    /**
     * Ventas cobradas por transferencia → la cuenta que recibe las
     * transferencias (desde su fecha de apertura; lo anterior ya está en el
     * saldo inicial). Las devoluciones por transferencia salen de ella.
     *
     * Compara lo que hay con lo que debería haber, así se corrige sola si un
     * cobro se edita, se borra o se marca «Observada» (no llegó).
     */
    public function syncTransfers(int $storeId, bool $force = false): void
    {
        // Una vez por request y tienda.
        $key = 'finance_transfers_synced_'.$storeId;
        if (! $force && request()->attributes->get($key)) {
            return;
        }
        request()->attributes->set($key, true);

        $account = FinanceAccount::query()->where('store_id', $storeId)->where('is_active', true)
            ->where('receives_transfers', true)->orderBy('id')->first();
        $existing = FinanceMovement::query()->with('account:id,opening_date')->where('store_id', $storeId)
            ->whereIn('type', FinanceMovement::SYNCED_TYPES)->get();

        $this->syncSource(
            $existing->where('type', FinanceMovement::SALE_TRANSFER)->keyBy('sales_payment_id'),
            $account,
            fn ($ids) => DB::table('sales_payments as p')
                ->join('sales as s', 's.id', '=', 'p.sale_id')
                ->join('warehouses as w', 'w.id', '=', 's.warehouse_id')
                ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
                ->where('w.store_id', $storeId)
                ->where(function ($query) use ($account, $ids) {
                    if ($account) {
                        $query->orWhere(fn ($eligible) => $eligible->where('p.payment_type', SalesPayment::BANK_TRANSFER)
                            ->whereDate('p.payment_date', '>=', $account->opening_date->toDateString()));
                    }
                    if ($ids) {
                        $query->orWhereIn('p.id', $ids);
                    }
                })
                ->get(['p.id', 'p.amount', 'p.payment_date as date', 'p.payment_type', 'p.reconciliation_status', 'p.reference', 's.reference_code', 'c.name as customer']),
            fn ($row) => (int) $row->payment_type === SalesPayment::BANK_TRANSFER && $row->reconciliation_status !== SalesPayment::RECONCILIATION_OBSERVED,
            fn ($row) => $row->reconciliation_status === SalesPayment::RECONCILIATION_OBSERVED ? 'Transferencia observada: no llegó' : 'El cobro ya no es por transferencia',
            fn ($row) => [
                'type' => FinanceMovement::SALE_TRANSFER,
                'sales_payment_id' => $row->id,
                'description' => 'Venta '.$row->reference_code.($row->customer ? ' · '.$row->customer : ''),
                'reference' => $row->reference,
            ],
            'Cobro eliminado'
        );

        $this->syncSource(
            $existing->where('type', FinanceMovement::SALE_REFUND)->keyBy('sale_return_id'),
            $account,
            fn ($ids) => DB::table('sales_return as r')
                ->join('warehouses as w', 'w.id', '=', 'r.warehouse_id')
                ->leftJoin('customers as c', 'c.id', '=', 'r.customer_id')
                ->where('w.store_id', $storeId)
                ->where(function ($query) use ($account, $ids) {
                    if ($account) {
                        $query->orWhere(fn ($eligible) => $eligible->where('r.payment_type', SalesPayment::BANK_TRANSFER)
                            ->whereDate('r.date', '>=', $account->opening_date->toDateString()));
                    }
                    if ($ids) {
                        $query->orWhereIn('r.id', $ids);
                    }
                })
                ->get(['r.id', 'r.grand_total as amount', 'r.date', 'r.payment_type', 'r.reference_code', 'c.name as customer']),
            fn ($row) => (int) $row->payment_type === SalesPayment::BANK_TRANSFER,
            fn () => 'La devolución ya no es por transferencia',
            fn ($row) => [
                'type' => FinanceMovement::SALE_REFUND,
                'sale_return_id' => $row->id,
                'description' => 'Devolución '.$row->reference_code.($row->customer ? ' · '.$row->customer : ''),
                'reference' => null,
            ],
            'Devolución eliminada'
        );
    }

    private function syncSource(Collection $movements, ?FinanceAccount $account, callable $rows, callable $eligible, callable $whyNot, callable $values, string $whyGone): void
    {
        $ids = $movements->keys()->filter()->values()->all();
        if (! $account && ! $ids) {
            return;
        }
        $seen = [];
        foreach ($rows($ids) as $row) {
            $seen[$row->id] = true;
            $date = Carbon::parse($row->date)->toDateString();
            $amount = round((float) $row->amount, 2);
            $movement = $movements[$row->id] ?? null;
            $ok = $eligible($row) && $amount > 0;

            if ($movement) {
                if (! $ok) {
                    if (! $movement->voided_at) {
                        $movement->update(['voided_at' => now(), 'void_reason' => $whyNot($row)]);
                    }
                    continue;
                }
                $changes = [];
                if ($movement->voided_at) {
                    $changes += ['voided_at' => null, 'voided_by' => null, 'void_reason' => null];
                }
                if (abs((float) $movement->amount - $amount) > 0.004) {
                    $changes['amount'] = $amount;
                }
                if ($movement->date?->toDateString() !== $date) {
                    $changes['date'] = $date;
                }
                if ($changes) {
                    $movement->update($changes);
                }
            } elseif ($ok && $account && $date >= $account->opening_date->toDateString()) {
                $data = $values($row);
                FinanceMovement::create($data + [
                    'store_id' => $account->store_id,
                    'finance_account_id' => $account->id,
                    'direction' => FinanceMovement::directionFor($data['type']),
                    'amount' => $amount,
                    'date' => $date,
                ]);
            }
        }
        foreach ($movements as $id => $movement) {
            if (! isset($seen[$id]) && ! $movement->voided_at) {
                $movement->update(['voided_at' => now(), 'void_reason' => $whyGone]);
            }
        }
    }

    public function accountRow(FinanceAccount $account, ?float $balance = null): array
    {
        return [
            'key' => 'account:'.$account->id,
            'id' => $account->id,
            'type' => $account->type,
            'name' => $account->name,
            'bank_name' => $account->bank_name,
            'account_kind' => $account->account_kind,
            'last_digits' => $account->last_digits,
            'opening_balance' => (float) $account->opening_balance,
            'opening_date' => $account->opening_date?->toDateString(),
            'is_active' => $account->is_active,
            'receives_transfers' => (bool) $account->receives_transfers,
            'balance' => $balance ?? $this->balance($account),
        ];
    }

    public function account(int $id, int $storeId, bool $activeOnly = true): FinanceAccount
    {
        $account = FinanceAccount::where('store_id', $storeId)->whereKey($id)->first();
        if (! $account || ($activeOnly && ! $account->is_active)) {
            throw ValidationException::withMessages(['account' => 'Esa cuenta no existe o está desactivada.']);
        }

        return $account;
    }

    public function saveAccount(?FinanceAccount $account, array $data, int $storeId): FinanceAccount
    {
        $values = [
            'type' => $data['type'],
            'name' => trim($data['name']),
            'bank_name' => $data['type'] === FinanceAccount::BANK ? (trim((string) ($data['bank_name'] ?? '')) ?: null) : null,
            'account_kind' => $data['type'] === FinanceAccount::BANK ? ($data['account_kind'] ?? null) : null,
            'last_digits' => trim((string) ($data['last_digits'] ?? '')) ?: null,
            'opening_balance' => round((float) ($data['opening_balance'] ?? 0), 2),
            'opening_date' => $data['opening_date'] ?? self::today(),
            'is_active' => array_key_exists('is_active', $data) ? (bool) $data['is_active'] : true,
            'receives_transfers' => ! empty($data['receives_transfers']),
        ];

        return DB::transaction(function () use ($account, $values, $storeId) {
            // Solo una cuenta recibe las transferencias de ventas.
            if ($values['receives_transfers']) {
                FinanceAccount::query()->where('store_id', $storeId)->when($account, fn ($query) => $query->whereKeyNot($account->id))
                    ->update(['receives_transfers' => false]);
            }
            if ($account) {
                $account->update($values);
                $saved = $account->fresh();
            } else {
                $saved = FinanceAccount::create($values + ['store_id' => $storeId]);
            }
            $this->syncTransfers($storeId, true);

            return $saved;
        });
    }

    /** Ingreso o salida en una cuenta; una salida no puede dejarla en negativo. */
    public function record(FinanceAccount $account, string $type, array $data, int $userId): FinanceMovement
    {
        return DB::transaction(function () use ($account, $type, $data, $userId) {
            $locked = FinanceAccount::query()->lockForUpdate()->findOrFail($account->id);
            $direction = $data['direction'] ?? FinanceMovement::directionFor($type);
            $amount = round((float) $data['amount'], 2);
            if ($amount <= 0) {
                throw ValidationException::withMessages(['amount' => 'El monto debe ser mayor a cero.']);
            }
            if ($direction === FinanceMovement::OUT && empty($data['allow_negative'])) {
                $balance = $this->balance($locked);
                if ($amount > $balance + 0.0001) {
                    throw ValidationException::withMessages(['amount' => sprintf(
                        'No hay saldo suficiente en %s (saldo $%s). Si el saldo real es otro, usa «Ajustar saldo».',
                        $locked->name, number_format($balance, 2)
                    )]);
                }
            }

            return FinanceMovement::create([
                'store_id' => $locked->store_id,
                'finance_account_id' => $locked->id,
                'type' => $type,
                'direction' => $direction,
                'amount' => $amount,
                'date' => $data['date'] ?? self::today(),
                'description' => isset($data['description']) ? mb_substr(trim((string) $data['description']), 0, 255) ?: null : null,
                'reference' => isset($data['reference']) ? mb_substr(trim((string) $data['reference']), 0, 100) ?: null : null,
                'transfer_uuid' => $data['transfer_uuid'] ?? null,
                'cash_movement_id' => $data['cash_movement_id'] ?? null,
                'cash_register_id' => $data['cash_register_id'] ?? null,
                'expense_id' => $data['expense_id'] ?? null,
                'purchase_payment_id' => $data['purchase_payment_id'] ?? null,
                'user_id' => $userId,
            ]);
        });
    }

    /**
     * «Mover dinero»: entre cuentas, o entre una cuenta y una caja con turno
     * abierto (el lado de la caja queda en el libro de caja).
     * Los extremos se escriben «account:ID» o «cash:ID».
     */
    public function transfer(string $from, string $to, array $data, int $userId, int $storeId): array
    {
        [$fromKind, $fromId] = $this->endpoint($from);
        [$toKind, $toId] = $this->endpoint($to);
        if ($from === $to) {
            throw ValidationException::withMessages(['to' => 'Elige una cuenta de destino diferente.']);
        }
        if ($fromKind === 'cash' && $toKind === 'cash') {
            throw ValidationException::withMessages(['to' => 'Entre cajas se transfiere desde Caja › Transferir.']);
        }

        return DB::transaction(function () use ($fromKind, $fromId, $toKind, $toId, $data, $userId, $storeId) {
            $amount = round((float) $data['amount'], 2);
            $description = trim((string) ($data['description'] ?? ''));
            $base = ['amount' => $amount, 'date' => $data['date'] ?? self::today(), 'reference' => $data['reference'] ?? null];

            if ($fromKind === 'account' && $toKind === 'account') {
                $source = $this->account($fromId, $storeId);
                $target = $this->account($toId, $storeId);
                $uuid = (string) Str::uuid();
                $out = $this->record($source, FinanceMovement::TRANSFER_OUT, $base + ['transfer_uuid' => $uuid, 'description' => $description ?: 'A '.$target->name], $userId);
                $in = $this->record($target, FinanceMovement::TRANSFER_IN, $base + ['transfer_uuid' => $uuid, 'description' => $description ?: 'Desde '.$source->name], $userId);

                return [$out, $in];
            }

            if ($fromKind === 'cash') {
                [$register, $session] = $this->openRegister($fromId, $storeId);
                $target = $this->account($toId, $storeId);
                $cashMovement = $this->cashControl->createMovement($session, [
                    'type' => CashMovement::WITHDRAWAL,
                    'amount' => $amount,
                    'description' => $description ?: 'Depósito a '.$target->name,
                    'reference' => $data['reference'] ?? null,
                ], $userId, $storeId);

                return [$this->record($target, FinanceMovement::FROM_CASH, $base + [
                    'description' => $description ?: 'Desde '.$register->name,
                    'cash_movement_id' => $cashMovement->id,
                    'cash_register_id' => $register->id,
                ], $userId)];
            }

            $source = $this->account($fromId, $storeId);
            [$register, $session] = $this->openRegister($toId, $storeId);
            $movement = $this->record($source, FinanceMovement::TO_CASH, $base + [
                'description' => $description ?: 'A '.$register->name,
                'cash_register_id' => $register->id,
            ], $userId);
            $cashMovement = $this->cashControl->createMovement($session, [
                'type' => CashMovement::MANUAL_INCOME,
                'amount' => $amount,
                'description' => $description ?: 'Desde '.$source->name,
                'reference' => $data['reference'] ?? null,
            ], $userId, $storeId);
            $movement->update(['cash_movement_id' => $cashMovement->id]);

            return [$movement->fresh()];
        });
    }

    /** «Retiro / depósito al banco» registrado en Caja: el dinero llega a la cuenta. */
    public function recordCashDeposit(CashMovement $cashMovement, FinanceAccount $account, int $userId): FinanceMovement
    {
        return $this->record($account, FinanceMovement::FROM_CASH, [
            'amount' => (float) $cashMovement->amount,
            'date' => Carbon::parse($cashMovement->created_at)->timezone('America/Guayaquil')->toDateString(),
            'description' => $cashMovement->description,
            'reference' => $cashMovement->reference,
            'cash_movement_id' => $cashMovement->id,
            'cash_register_id' => $cashMovement->cash_register_id,
        ], $userId);
    }

    /** Gasto pagado desde una cuenta: queda en Gastos y descuenta la cuenta. */
    public function recordExpense(FinanceAccount $account, array $data, int $userId, int $storeId): Expense
    {
        return DB::transaction(function () use ($account, $data, $userId, $storeId) {
            $expense = Expense::create([
                'date' => $data['date'] ?? self::today(),
                'warehouse_id' => $data['warehouse_id'],
                'expense_category_id' => $data['expense_category_id'],
                'amount' => round((float) $data['amount'], 2),
                'title' => $data['title'],
                'paid_from_cash' => false,
            ]);
            $expense->update(['reference_code' => CashControlService::expenseCode($storeId).'_11'.$expense->id]);
            $this->payExpense($expense->fresh(), $account, $userId);

            return $expense->fresh();
        });
    }

    public function payExpense(Expense $expense, FinanceAccount $account, int $userId): FinanceMovement
    {
        return $this->record($account, FinanceMovement::EXPENSE, [
            'amount' => (float) $expense->amount,
            'date' => $expense->date?->toDateString() ?? self::today(),
            'description' => $expense->title,
            'reference' => $expense->reference_code,
            'expense_id' => $expense->id,
        ], $userId);
    }

    /** Al editar un gasto pagado desde una cuenta, el movimiento lo sigue. */
    public function syncExpense(Expense $expense): void
    {
        FinanceMovement::query()->active()->where('expense_id', $expense->id)->update([
            'amount' => round((float) $expense->amount, 2),
            'date' => $expense->date?->toDateString(),
            'description' => mb_substr((string) $expense->title, 0, 255),
        ]);
    }

    public function voidForExpense(int $expenseId, string $reason, int $userId): void
    {
        FinanceMovement::query()->active()->where('expense_id', $expenseId)->update([
            'voided_at' => now(), 'voided_by' => $userId, 'void_reason' => mb_substr($reason, 0, 255),
        ]);
    }

    /** Lleva la cuenta al saldo real (estado de cuenta o conteo). */
    public function adjust(FinanceAccount $account, float $realBalance, ?string $date, ?string $note, int $userId): ?FinanceMovement
    {
        $difference = round($realBalance - $this->balance($account), 2);
        if (abs($difference) < 0.005) {
            return null;
        }

        return $this->record($account, FinanceMovement::ADJUSTMENT, [
            'amount' => abs($difference),
            'direction' => $difference > 0 ? FinanceMovement::IN : FinanceMovement::OUT,
            'date' => $date ?: self::today(),
            'description' => trim((string) $note) ?: 'Ajuste al saldo real',
            'allow_negative' => true,
        ], $userId);
    }

    /**
     * Anular un movimiento. Una transferencia se anula completa; si tocó una
     * caja, la caja se revierte (solo con el turno abierto); si pagó un
     * gasto, el gasto también queda anulado.
     */
    public function void(FinanceMovement $movement, string $reason, int $userId, int $storeId): void
    {
        DB::transaction(function () use ($movement, $reason, $userId, $storeId) {
            $locked = FinanceMovement::query()->lockForUpdate()->findOrFail($movement->id);
            if ((int) $locked->store_id !== $storeId) {
                abort(404);
            }
            if ($locked->voided_at) {
                throw ValidationException::withMessages(['movement' => 'Este movimiento ya está anulado.']);
            }
            if (in_array($locked->type, FinanceMovement::SYNCED_TYPES, true)) {
                throw ValidationException::withMessages(['movement' => 'Los cobros por transferencia se corrigen desde la venta, o marcándolos «Observada» en Transferencias si no llegaron.']);
            }

            if ($locked->cash_movement_id) {
                $cashMovement = CashMovement::with('session')->find($locked->cash_movement_id);
                $reversed = $cashMovement && CashMovement::where('reversed_movement_id', $cashMovement->id)->exists();
                if ($cashMovement && ! $reversed) {
                    if (! $cashMovement->session || $cashMovement->session->closed_at) {
                        throw ValidationException::withMessages(['movement' => 'El turno de caja de este movimiento ya cerró. Registra el movimiento contrario con «Mover dinero».']);
                    }
                    // La reversión de caja anula también este movimiento.
                    $this->cashControl->reverseMovement($cashMovement, 'Anulado en Finanzas: '.$reason, $userId, $storeId);

                    return;
                }
            }

            $values = ['voided_at' => now(), 'voided_by' => $userId, 'void_reason' => mb_substr($reason, 0, 255)];
            $query = FinanceMovement::query()->active();
            $locked->transfer_uuid ? $query->where('transfer_uuid', $locked->transfer_uuid) : $query->whereKey($locked->id);
            $query->update($values);

            if ($locked->expense_id) {
                Expense::withVoided()->whereKey($locked->expense_id)->whereNull('voided_at')->update($values);
            }
            // Pago a proveedor: la compra vuelve a quedar por pagar.
            if ($locked->purchase_payment_id) {
                PayablesService::voidFromMoney([$locked->purchase_payment_id], 'Anulado en Finanzas: '.$reason, $userId);
            }
        });
    }

    private function endpoint(string $value): array
    {
        if (! preg_match('/^(account|cash):(\d+)$/', $value, $match)) {
            throw ValidationException::withMessages(['from' => 'Cuenta no válida.']);
        }

        return [$match[1], (int) $match[2]];
    }

    private function openRegister(int $registerId, int $storeId): array
    {
        $register = CashRegister::where('store_id', $storeId)->whereKey($registerId)->first();
        $session = $register ? POSRegister::where('cash_register_id', $register->id)->whereNull('closed_at')->latest()->first() : null;
        if (! $register || ! $session) {
            throw ValidationException::withMessages(['from' => 'Esa caja no tiene un turno abierto. El efectivo de una caja cerrada se registra con su próximo turno.']);
        }

        return [$register, $session];
    }
}
