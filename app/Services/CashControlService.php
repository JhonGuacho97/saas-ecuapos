<?php

namespace App\Services;

use App\Models\CashMovement;
use App\Models\POSRegister;
use App\Models\SaleReturn;
use App\Models\SalesPayment;
use App\Models\Expense;
use App\Models\FinanceMovement;
use App\Models\PurchasePayment;
use App\Models\Setting;
use App\Models\Warehouse;
use Carbon\Carbon;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class CashControlService
{
    public function createMovement(POSRegister $session, array $data, int $userId, int $storeId): CashMovement
    {
        return DB::transaction(function () use ($session, $data, $userId, $storeId) {
            $lockedSession = POSRegister::query()->lockForUpdate()->findOrFail($session->id);
            if ($lockedSession->closed_at) {
                throw ValidationException::withMessages(['session' => 'La caja ya se encuentra cerrada.']);
            }
            if ((int) $lockedSession->warehouse?->store_id !== $storeId) {
                throw ValidationException::withMessages(['session' => 'La caja no pertenece a la tienda activa.']);
            }

            $direction = in_array($data['type'], [CashMovement::MANUAL_EXPENSE, CashMovement::WITHDRAWAL, CashMovement::SUPPLIER_PAYMENT], true)
                ? CashMovement::OUT : CashMovement::IN;
            $amount = round((float) $data['amount'], 4);
            $balance = $this->currentBalance($lockedSession);

            if ($direction === CashMovement::OUT && $amount > $balance) {
                throw ValidationException::withMessages(['amount' => 'El egreso supera el efectivo disponible en caja.']);
            }

            return CashMovement::create([
                'pos_register_id' => $lockedSession->id,
                'cash_register_id' => $lockedSession->cash_register_id,
                'store_id' => $storeId,
                'warehouse_id' => $lockedSession->warehouse_id,
                'user_id' => $userId,
                'type' => $data['type'],
                'direction' => $direction,
                'amount' => $amount,
                'balance_after' => $direction === CashMovement::IN ? $balance + $amount : $balance - $amount,
                'reference' => $data['reference'] ?? null,
                'description' => $data['description'],
            ]);
        });
    }

    public function currentBalance(POSRegister $session): float
    {
        // La caja se contabiliza por el turno que recibió o entregó el dinero,
        // no por la fecha de creación de la venta. OPENING se excluye porque
        // cash_in_hand ya contiene ese mismo valor.
        $movementNet = (float) $session->movements()
            ->where('type', '!=', CashMovement::OPENING)
            ->selectRaw("COALESCE(SUM(CASE WHEN direction = 'IN' THEN amount ELSE -amount END), 0) AS net")
            ->value('net');

        return round((float) $session->cash_in_hand + $movementNet, 4);
    }

    public function manualNet(POSRegister $session): float
    {
        return round((float) $session->movements()
            ->whereIn('type', [
                CashMovement::MANUAL_INCOME,
                CashMovement::MANUAL_EXPENSE,
                CashMovement::WITHDRAWAL,
                CashMovement::EXPENSE_PAYMENT,
                CashMovement::SUPPLIER_PAYMENT,
                CashMovement::REVERSAL,
                CashMovement::TRANSFER_IN,
                CashMovement::TRANSFER_OUT,
            ])
            ->selectRaw("COALESCE(SUM(CASE WHEN direction = 'IN' THEN amount ELSE -amount END), 0) AS net")
            ->value('net'), 4);
    }

    public function recordSalePayment(SalesPayment $payment): ?CashMovement
    {
        $sale = $payment->sale;
        if (! $sale?->user_id || ! $sale?->warehouse_id) {
            return null;
        }

        $session = $this->resolveOpenSession(
            $sale->warehouse_id,
            $payment->pos_register_id,
            Auth::id() ?: $sale->user_id
        );

        // Los métodos no monetarios también quedan atribuidos al turno para
        // que el cierre sume lo realmente cobrado por cada medio.
        if (! $session) {
            if ((int) $payment->payment_type === SalesPayment::CASH) {
                throw ValidationException::withMessages([
                    'payment_type' => 'El cobro en efectivo requiere una caja abierta en esta sucursal.',
                ]);
            }
            return null;
        }

        if ((int) $payment->pos_register_id !== (int) $session->id) {
            $payment->updateQuietly(['pos_register_id' => $session->id]);
        }

        if ((int) $payment->payment_type !== SalesPayment::CASH) {
            return null;
        }

        $existing = CashMovement::where('source_type', SalesPayment::class)
            ->where('source_id', $payment->id)
            ->where('type', CashMovement::SALE_PAYMENT)
            ->whereDoesntHave('reversal')
            ->latest('id')
            ->first();
        if ($existing) {
            return $existing;
        }

        $storeId = (int) Warehouse::whereKey($sale->warehouse_id)->value('store_id');
        $balance = $this->currentBalance($session);

        return CashMovement::create([
            'source_type' => SalesPayment::class,
            'source_id' => $payment->id,
            'type' => CashMovement::SALE_PAYMENT,
            'pos_register_id' => $session->id,
            'cash_register_id' => $session->cash_register_id,
            'store_id' => $storeId,
            'warehouse_id' => $sale->warehouse_id,
            'user_id' => Auth::id() ?: $sale->user_id,
            'direction' => CashMovement::IN,
            'amount' => $payment->amount,
            'balance_after' => $balance + (float) $payment->amount,
            'reference' => $sale->reference_code,
            'description' => 'Cobro en efectivo de venta',
        ]);
    }

    public function replaceSalePaymentMovement(SalesPayment $payment): void
    {
        $session = $this->paymentSession($payment);
        if ($session?->closed_at) {
            throw ValidationException::withMessages([
                'payment' => 'No se puede modificar un pago perteneciente a una caja cerrada.',
            ]);
        }

        $this->reverseActivePaymentMovements($payment, 'Corrección de pago');
        $this->recordSalePayment($payment);
    }

    public function removeSalePaymentMovement(SalesPayment $payment): void
    {
        $session = $this->paymentSession($payment);
        if ($session?->closed_at) {
            throw ValidationException::withMessages([
                'payment' => 'No se puede eliminar un pago perteneciente a una caja cerrada.',
            ]);
        }

        $this->reverseActivePaymentMovements($payment, 'Eliminación de pago');
    }

    public function recordExpense(Expense $expense, int $userId, int $storeId): CashMovement
    {
        $session = POSRegister::where('user_id', $userId)
            ->where('warehouse_id', $expense->warehouse_id)
            ->whereNull('closed_at')->latest()->first();
        if (! $session) {
            throw ValidationException::withMessages(['paid_from_cash' => 'Debes abrir la caja de esta sucursal antes de pagar el gasto en efectivo.']);
        }
        $balance = $this->currentBalance($session);
        if ((float) $expense->amount > $balance) {
            throw ValidationException::withMessages(['amount' => 'El gasto supera el efectivo esperado en caja.']);
        }

        $movement = CashMovement::firstOrCreate([
            'source_type' => Expense::class,
            'source_id' => $expense->id,
            'type' => CashMovement::EXPENSE_PAYMENT,
        ], [
            'pos_register_id' => $session->id,
            'cash_register_id' => $session->cash_register_id,
            'store_id' => $storeId,
            'warehouse_id' => $expense->warehouse_id,
            'user_id' => $userId,
            'direction' => CashMovement::OUT,
            'amount' => $expense->amount,
            'balance_after' => $balance - (float) $expense->amount,
            'reference' => $expense->reference_code,
            'description' => $expense->title,
        ]);
        $expense->update(['cash_movement_id' => $movement->id]);

        return $movement;
    }

    public function recordSaleReturn(SaleReturn $saleReturn): ?CashMovement
    {
        $sale = $saleReturn->sale;
        if (! $sale?->user_id || ! $saleReturn->warehouse_id) {
            return null;
        }

        $session = $this->resolveOpenSession(
            $saleReturn->warehouse_id,
            $saleReturn->pos_register_id,
            Auth::id() ?: $sale->user_id
        );
        if (! $session) {
            if ((int) $saleReturn->payment_type === SaleReturn::CASH) {
                throw ValidationException::withMessages([
                    'payment_type' => 'La devolución en efectivo requiere una caja abierta en esta sucursal.',
                ]);
            }
            return null;
        }

        if ((int) $saleReturn->pos_register_id !== (int) $session->id) {
            $saleReturn->updateQuietly(['pos_register_id' => $session->id]);
        }

        if ((int) $saleReturn->payment_type !== SaleReturn::CASH) {
            return null;
        }

        $storeId = (int) Warehouse::whereKey($saleReturn->warehouse_id)->value('store_id');
        $balance = $this->currentBalance($session);
        $movement = CashMovement::firstOrCreate([
            'source_type' => SaleReturn::class,
            'source_id' => $saleReturn->id,
            'type' => CashMovement::CASH_REFUND,
        ], [
            'pos_register_id' => $session->id,
            'cash_register_id' => $session->cash_register_id,
            'store_id' => $storeId,
            'warehouse_id' => $saleReturn->warehouse_id,
            'user_id' => Auth::id() ?: $sale->user_id,
            'direction' => CashMovement::OUT,
            'amount' => $saleReturn->grand_total,
            'balance_after' => $balance - (float) $saleReturn->grand_total,
            'reference' => $saleReturn->reference_code,
            'description' => 'Devolución de venta pagada en efectivo',
        ]);
        $saleReturn->updateQuietly(['cash_movement_id' => $movement->id]);

        return $movement;
    }

    private function resolveOpenSession(int $warehouseId, ?int $preferredSessionId, int $userId): ?POSRegister
    {
        if ($preferredSessionId) {
            $preferred = POSRegister::whereKey($preferredSessionId)->first();
            if ($preferred && ! $preferred->closed_at && (int) $preferred->warehouse_id === $warehouseId) {
                return $preferred;
            }
        }

        return POSRegister::where('user_id', $userId)
            ->where('warehouse_id', $warehouseId)
            ->whereNull('closed_at')
            ->latest('created_at')
            ->first();
    }

    private function paymentSession(SalesPayment $payment): ?POSRegister
    {
        return $payment->pos_register_id
            ? POSRegister::whereKey($payment->pos_register_id)->first()
            : null;
    }

    private function reverseActivePaymentMovements(SalesPayment $payment, string $reason): void
    {
        $movements = CashMovement::where('source_type', SalesPayment::class)
            ->where('source_id', $payment->id)
            ->where('type', CashMovement::SALE_PAYMENT)
            ->whereDoesntHave('reversal')
            ->lockForUpdate()
            ->get();

        foreach ($movements as $movement) {
            $session = POSRegister::whereKey($movement->pos_register_id)->lockForUpdate()->firstOrFail();
            if ($session->closed_at) {
                throw ValidationException::withMessages([
                    'payment' => 'No se puede corregir un movimiento de una caja cerrada.',
                ]);
            }

            $balance = $this->currentBalance($session);
            CashMovement::create([
                'pos_register_id' => $session->id,
                'cash_register_id' => $session->cash_register_id,
                'store_id' => $movement->store_id,
                'warehouse_id' => $movement->warehouse_id,
                'user_id' => Auth::id() ?: $movement->user_id,
                'type' => CashMovement::REVERSAL,
                'direction' => CashMovement::OUT,
                'amount' => $movement->amount,
                'balance_after' => $balance - (float) $movement->amount,
                'reference' => $movement->reference,
                'description' => $reason,
                'source_type' => SalesPayment::class,
                'source_id' => $payment->id,
                'reversed_movement_id' => $movement->id,
                'reversal_reason' => $reason,
                'metadata' => ['original_amount' => (float) $movement->amount],
            ]);
        }
    }

    public function reverseMovement(CashMovement $movement, string $reason, int $approverId, int $storeId): CashMovement
    {
        return DB::transaction(function () use ($movement, $reason, $approverId, $storeId) {
            $original = CashMovement::query()->lockForUpdate()->findOrFail($movement->id);
            $session = POSRegister::query()->lockForUpdate()->findOrFail($original->pos_register_id);

            if ((int) $original->store_id !== $storeId || $session->closed_at) {
                throw ValidationException::withMessages(['movement' => 'El movimiento no pertenece a una caja activa de esta tienda.']);
            }
            if (in_array($original->type, [CashMovement::OPENING, CashMovement::REVERSAL, CashMovement::TRANSFER_IN, CashMovement::TRANSFER_OUT], true)) {
                throw ValidationException::withMessages(['movement' => 'Este movimiento no admite reversión.']);
            }
            // Revertir aquí dejaría la venta como cobrada en efectivo aunque la
            // caja diga lo contrario. Corrigiendo desde la venta, la caja se
            // ajusta sola y ambas quedan iguales.
            if (in_array($original->type, [CashMovement::SALE_PAYMENT, CashMovement::CASH_REFUND], true)) {
                throw ValidationException::withMessages(['movement' => 'Los cobros y devoluciones de ventas se corrigen desde la venta (editar el pago o registrar una devolución); así la venta y la caja quedan iguales.']);
            }
            if (CashMovement::where('reversed_movement_id', $original->id)->exists()) {
                throw ValidationException::withMessages(['movement' => 'Este movimiento ya fue revertido.']);
            }

            $direction = $original->direction === CashMovement::IN ? CashMovement::OUT : CashMovement::IN;
            $balance = $this->currentBalance($session);
            if ($direction === CashMovement::OUT && (float) $original->amount > $balance) {
                throw ValidationException::withMessages(['movement' => 'No hay efectivo suficiente para revertir este ingreso.']);
            }

            $reversal = CashMovement::create([
                'pos_register_id' => $session->id,
                'cash_register_id' => $session->cash_register_id,
                'store_id' => $storeId,
                'warehouse_id' => $session->warehouse_id,
                'user_id' => $approverId,
                'approved_by' => $approverId,
                'type' => CashMovement::REVERSAL,
                'direction' => $direction,
                'amount' => $original->amount,
                'balance_after' => $direction === CashMovement::IN ? $balance + (float) $original->amount : $balance - (float) $original->amount,
                'reference' => $original->reference,
                'description' => 'Reversión: '.($original->description ?: $original->type),
                'reversed_movement_id' => $original->id,
                'reversal_reason' => $reason,
                'metadata' => ['original_type' => $original->type],
            ]);

            // Si esa salida pagó un gasto, el gasto ya no existe: queda anulado
            // y deja de restar en Pérdidas y ganancias.
            Expense::withVoided()->where('cash_movement_id', $original->id)->whereNull('voided_at')
                ->update([
                    'voided_at' => now(),
                    'voided_by' => $approverId,
                    'void_reason' => mb_substr('Revertido en caja: '.$reason, 0, 255),
                ]);
            // Si era un depósito al banco (o dinero traído de una cuenta), ese
            // movimiento de Finanzas tampoco existió.
            FinanceMovement::query()->active()->where('cash_movement_id', $original->id)
                ->update([
                    'voided_at' => now(),
                    'voided_by' => $approverId,
                    'void_reason' => mb_substr('Revertido en caja: '.$reason, 0, 255),
                ]);
            // Si pagó a un proveedor, ese pago tampoco ocurrió: vuelve a «Por pagar».
            if ($original->type === CashMovement::SUPPLIER_PAYMENT) {
                PayablesService::voidFromMoney(
                    PurchasePayment::query()->active()->where('cash_movement_id', $original->id)->pluck('id')->all(),
                    'Revertido en caja: '.$reason,
                    $approverId
                );
            }

            return $reversal;
        });
    }

    /**
     * Anula un gasto desde Gastos. Si se pagó desde una caja que sigue
     * abierta, el dinero vuelve a esa caja; si la caja ya cerró, solo se
     * anula el gasto (el cierre ya contado no cambia).
     */
    public function voidExpense(Expense $expense, string $reason, int $userId, int $storeId): Expense
    {
        return DB::transaction(function () use ($expense, $reason, $userId, $storeId) {
            $locked = Expense::withVoided()->lockForUpdate()->findOrFail($expense->id);
            if ($locked->isVoided()) {
                throw ValidationException::withMessages(['expense' => 'Este gasto ya está anulado.']);
            }

            $movement = $locked->cash_movement_id ? CashMovement::with('session')->find($locked->cash_movement_id) : null;
            $alreadyReversed = $movement && CashMovement::where('reversed_movement_id', $movement->id)->exists();
            if ($movement && ! $alreadyReversed && $movement->session && ! $movement->session->closed_at) {
                $this->reverseMovement($movement, 'Gasto anulado: '.$reason, $userId, $storeId);

                return $locked->fresh();
            }

            $values = [
                'voided_at' => now(),
                'voided_by' => $userId,
                'void_reason' => mb_substr($reason, 0, 255),
            ];
            $locked->update($values);
            // Pagado desde una cuenta de Finanzas: el dinero vuelve a la cuenta.
            FinanceMovement::query()->active()->where('expense_id', $locked->id)->update($values);

            return $locked;
        });
    }

    /**
     * «Gasto» desde Caja: crea el gasto (para que cuente en Pérdidas y
     * ganancias) y descuenta el efectivo de la sesión abierta.
     */
    public function recordCashExpense(POSRegister $session, array $data, int $userId, int $storeId): Expense
    {
        return DB::transaction(function () use ($session, $data, $userId, $storeId) {
            $lockedSession = POSRegister::query()->lockForUpdate()->findOrFail($session->id);
            if ($lockedSession->closed_at || (int) $lockedSession->user_id !== $userId) {
                throw ValidationException::withMessages(['session' => 'Debes tener la caja abierta para registrar un gasto.']);
            }

            $expense = Expense::create([
                'date' => Carbon::now('America/Guayaquil')->toDateString(),
                'warehouse_id' => $lockedSession->warehouse_id,
                'expense_category_id' => $data['expense_category_id'],
                'amount' => round((float) $data['amount'], 2),
                'title' => $data['title'],
                'details' => $data['details'] ?? null,
                'paid_from_cash' => true,
            ]);
            $expense->update(['reference_code' => self::expenseCode($storeId).'_11'.$expense->id]);
            $this->recordExpense($expense, $userId, $storeId);

            return $expense->fresh();
        });
    }

    /** Prefijo de código de gasto de la tienda (GA, EX...), también sin request. */
    public static function expenseCode(?int $storeId): string
    {
        $value = Setting::where('key', 'expense_code')
            ->where(fn ($query) => $query->whereNull('store_id')->when($storeId, fn ($q) => $q->orWhere('store_id', $storeId)))
            ->orderByDesc('store_id')
            ->value('value');

        return $value ?: 'GA';
    }

    public function transfer(POSRegister $source, int $targetSessionId, float $amount, string $description, ?string $reference, int $userId, int $storeId): array
    {
        return DB::transaction(function () use ($source, $targetSessionId, $amount, $description, $reference, $userId, $storeId) {
            if ((int) $source->id === $targetSessionId) {
                throw ValidationException::withMessages(['target_pos_register_id' => 'Selecciona una caja de destino diferente.']);
            }

            $ids = collect([$source->id, $targetSessionId])->sort()->values();
            $sessions = POSRegister::with('warehouse')->whereIn('id', $ids)->lockForUpdate()->get()->keyBy('id');
            $lockedSource = $sessions->get($source->id);
            $target = $sessions->get($targetSessionId);
            if (! $lockedSource || ! $target || $lockedSource->closed_at || $target->closed_at) {
                throw ValidationException::withMessages(['target_pos_register_id' => 'Ambas cajas deben permanecer abiertas.']);
            }
            if ((int) $lockedSource->warehouse?->store_id !== $storeId || (int) $target->warehouse?->store_id !== $storeId) {
                throw ValidationException::withMessages(['target_pos_register_id' => 'La caja de destino no pertenece a la tienda activa.']);
            }

            $amount = round($amount, 4);
            $sourceBalance = $this->currentBalance($lockedSource);
            if ($amount > $sourceBalance) {
                throw ValidationException::withMessages(['amount' => 'La transferencia supera el efectivo disponible.']);
            }
            $targetBalance = $this->currentBalance($target);
            $uuid = (string) Str::uuid();

            $out = CashMovement::create([
                'pos_register_id' => $lockedSource->id, 'cash_register_id' => $lockedSource->cash_register_id,
                'store_id' => $storeId, 'warehouse_id' => $lockedSource->warehouse_id, 'user_id' => $userId,
                'type' => CashMovement::TRANSFER_OUT, 'direction' => CashMovement::OUT, 'amount' => $amount,
                'balance_after' => $sourceBalance - $amount, 'reference' => $reference, 'description' => $description,
                'transfer_uuid' => $uuid, 'metadata' => ['target_session_id' => $target->id],
            ]);
            $in = CashMovement::create([
                'pos_register_id' => $target->id, 'cash_register_id' => $target->cash_register_id,
                'store_id' => $storeId, 'warehouse_id' => $target->warehouse_id, 'user_id' => $userId,
                'type' => CashMovement::TRANSFER_IN, 'direction' => CashMovement::IN, 'amount' => $amount,
                'balance_after' => $targetBalance + $amount, 'reference' => $reference, 'description' => $description,
                'transfer_uuid' => $uuid, 'metadata' => ['source_session_id' => $lockedSource->id],
            ]);

            return [$out, $in];
        });
    }
}
