<?php

namespace App\Services;

use App\Models\CashMovement;
use App\Models\FinanceMovement;
use App\Models\POSRegister;
use App\Models\Purchase;
use App\Models\PurchasePayment;
use App\Models\PurchaseReturn;
use App\Models\Supplier;
use Carbon\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * «Por pagar»: lo que se le debe a cada proveedor.
 *
 * Por proveedor: las compras (registradas desde Finanzas) son lo que se
 * debe; los pagos y las devoluciones de compra lo bajan. Un pago hecho
 * desde una compra cubre primero esa compra; el resto, las devoluciones y
 * los pagos sin compra se aplican de la compra más antigua a la más nueva.
 * Si sobra, es saldo a favor y se usa solo en la próxima compra.
 *
 * Pagar a un proveedor no cambia la utilidad: el costo ya cuenta al vender.
 */
class PayablesService
{
    public const PAID = 'PAID';
    public const PARTIAL = 'PARTIAL';
    public const UNPAID = 'UNPAID';
    public const LEGACY = 'LEGACY';
    public const TRACKED = [self::PAID, self::PARTIAL, self::UNPAID];

    public function __construct(
        private readonly CashControlService $cashControl,
        private readonly FinanceService $finance,
    ) {}

    public static function today(): string
    {
        return Carbon::now('America/Guayaquil')->toDateString();
    }

    /** Compras del proveedor que cuentan para «Por pagar», de la más antigua a la más nueva. */
    public function trackedPurchases(int $supplierId): Collection
    {
        return Purchase::query()->where('supplier_id', $supplierId)
            ->whereIn('payment_status', self::TRACKED)
            ->orderBy('date')->orderBy('id')
            ->get(['id', 'date', 'reference_code', 'grand_total', 'paid_amount', 'payment_status', 'payment_due_date', 'supplier_id', 'warehouse_id', 'status']);
    }

    /**
     * Reparte pagos y devoluciones entre las compras del proveedor.
     *
     * @return array{purchases: Collection, covered: array<int, float>, credit: float, owed: float, overdue: float}
     */
    public function allocate(int $supplierId): array
    {
        $purchases = $this->trackedPurchases($supplierId);
        $due = $purchases->mapWithKeys(fn (Purchase $purchase) => [$purchase->id => round(max(0, (float) $purchase->grand_total), 2)])->all();
        $covered = array_fill_keys(array_keys($due), 0.0);

        $pool = (float) PurchaseReturn::query()->where('supplier_id', $supplierId)->where('counts_for_payables', true)->sum('grand_total');
        foreach (PurchasePayment::query()->active()->where('supplier_id', $supplierId)->orderBy('date')->orderBy('id')->get(['purchase_id', 'amount']) as $payment) {
            $amount = (float) $payment->amount;
            if ($payment->purchase_id && isset($due[$payment->purchase_id])) {
                $apply = min($amount, $due[$payment->purchase_id] - $covered[$payment->purchase_id]);
                $covered[$payment->purchase_id] += $apply;
                $amount -= $apply;
            }
            $pool += $amount;
        }
        foreach ($purchases as $purchase) {
            if ($pool <= 0.0001) {
                break;
            }
            $apply = min($pool, $due[$purchase->id] - $covered[$purchase->id]);
            $covered[$purchase->id] += $apply;
            $pool -= $apply;
        }

        $today = self::today();
        $owed = 0.0;
        $overdue = 0.0;
        foreach ($purchases as $purchase) {
            $left = round($due[$purchase->id] - $covered[$purchase->id], 2);
            $owed += $left;
            if ($left > 0 && $purchase->payment_due_date && $purchase->payment_due_date->toDateString() < $today) {
                $overdue += $left;
            }
        }

        return [
            'purchases' => $purchases,
            'covered' => array_map(fn ($value) => round($value, 2), $covered),
            'credit' => round(max(0, $pool), 2),
            'owed' => round($owed, 2),
            'overdue' => round($overdue, 2),
        ];
    }

    /** Recalcula y guarda el estado de pago de cada compra del proveedor. */
    public function recompute(int $supplierId): array
    {
        $allocation = $this->allocate($supplierId);
        foreach ($allocation['purchases'] as $purchase) {
            $total = round(max(0, (float) $purchase->grand_total), 2);
            $paid = $allocation['covered'][$purchase->id] ?? 0.0;
            $status = $paid >= $total - 0.005 ? self::PAID : ($paid > 0.005 ? self::PARTIAL : self::UNPAID);
            if ($status !== $purchase->payment_status || $purchase->paid_amount === null || abs((float) $purchase->paid_amount - $paid) > 0.004) {
                Purchase::query()->whereKey($purchase->id)->update(['payment_status' => $status, 'paid_amount' => $paid]);
            }
        }

        return $allocation;
    }

    public function supplier(int $supplierId, int $storeId): Supplier
    {
        $supplier = Supplier::query()->where('store_id', $storeId)->whereKey($supplierId)->first();
        if (! $supplier) {
            throw ValidationException::withMessages(['supplier_id' => 'Ese proveedor no es de esta tienda.']);
        }

        return $supplier;
    }

    /**
     * Registra un pago al proveedor. Fuente: «cash» (la caja abierta del
     * usuario), «account:ID» (Finanzas) u «other» (fuera del sistema).
     */
    public function pay(array $data, int $userId, int $storeId, bool $allowOverpay = false): PurchasePayment
    {
        return DB::transaction(function () use ($data, $userId, $storeId, $allowOverpay) {
            $supplier = Supplier::query()->where('store_id', $storeId)->lockForUpdate()->find($data['supplier_id']);
            if (! $supplier) {
                throw ValidationException::withMessages(['supplier_id' => 'Ese proveedor no es de esta tienda.']);
            }
            $purchaseId = $data['purchase_id'] ?? null;
            if ($purchaseId && ! Purchase::query()->whereKey($purchaseId)->where('supplier_id', $supplier->id)->whereIn('payment_status', self::TRACKED)->exists()) {
                throw ValidationException::withMessages(['purchase_id' => 'Esa compra no está «por pagar».']);
            }
            $amount = round((float) $data['amount'], 2);
            if ($amount <= 0) {
                throw ValidationException::withMessages(['amount' => 'El monto debe ser mayor a cero.']);
            }
            if (! $allowOverpay) {
                $owed = $this->allocate($supplier->id)['owed'];
                if ($amount > $owed + 0.005) {
                    throw ValidationException::withMessages(['amount' => sprintf('A %s se le debe $%s; no puedes pagar más.', $supplier->name, number_format($owed, 2))]);
                }
            }

            [$source, $accountId] = $this->source((string) ($data['source'] ?? 'other'));
            $account = $accountId ? $this->finance->account($accountId, $storeId) : null;
            $date = $source === PurchasePayment::CASH ? self::today() : ($data['date'] ?? self::today());
            $reference = isset($data['reference']) ? (mb_substr(trim((string) $data['reference']), 0, 100) ?: null) : null;
            $purchaseRef = $purchaseId ? Purchase::query()->whereKey($purchaseId)->value('reference_code') : null;
            $description = 'Pago a '.$supplier->name.($purchaseRef ? ' · '.$purchaseRef : '');

            $payment = PurchasePayment::create([
                'store_id' => $storeId,
                'supplier_id' => $supplier->id,
                'purchase_id' => $purchaseId,
                'date' => $date,
                'amount' => $amount,
                'source' => $source,
                'finance_account_id' => $account?->id,
                'reference' => $reference,
                'note' => isset($data['note']) ? (mb_substr(trim((string) $data['note']), 0, 255) ?: null) : null,
                'user_id' => $userId,
            ]);

            if ($source === PurchasePayment::CASH) {
                $session = POSRegister::query()->where('user_id', $userId)->whereNull('closed_at')
                    ->whereHas('warehouse', fn ($query) => $query->where('store_id', $storeId))
                    ->latest()->first();
                if (! $session) {
                    throw ValidationException::withMessages(['source' => 'No tienes una caja abierta. Elige otra forma de pago.']);
                }
                $movement = $this->cashControl->createMovement($session, [
                    'type' => CashMovement::SUPPLIER_PAYMENT,
                    'amount' => $amount,
                    'description' => $description,
                    'reference' => $reference ?? $purchaseRef,
                ], $userId, $storeId);
                $movement->forceFill(['source_type' => PurchasePayment::class, 'source_id' => $payment->id])->save();
                $payment->update(['cash_movement_id' => $movement->id]);
            } elseif ($account) {
                $this->finance->record($account, FinanceMovement::SUPPLIER_PAYMENT, [
                    'amount' => $amount,
                    'date' => $date,
                    'description' => $description,
                    'reference' => $reference ?? $purchaseRef,
                    'purchase_payment_id' => $payment->id,
                ], $userId);
            }

            $this->recompute($supplier->id);

            return $payment->fresh();
        });
    }

    /**
     * Anular un pago. Si salió de una caja que sigue abierta, la caja se
     * revierte; de una cuenta, el dinero vuelve a la cuenta.
     */
    public function voidPayment(PurchasePayment $payment, string $reason, int $userId, int $storeId): void
    {
        DB::transaction(function () use ($payment, $reason, $userId, $storeId) {
            $locked = PurchasePayment::query()->lockForUpdate()->findOrFail($payment->id);
            if ((int) $locked->store_id !== $storeId) {
                abort(404);
            }
            if ($locked->voided_at) {
                throw ValidationException::withMessages(['payment' => 'Este pago ya está anulado.']);
            }

            if ($locked->cash_movement_id) {
                $movement = CashMovement::with('session')->find($locked->cash_movement_id);
                $reversed = $movement && CashMovement::where('reversed_movement_id', $movement->id)->exists();
                if ($movement && ! $reversed && $movement->session && ! $movement->session->closed_at) {
                    // La reversión de caja anula el pago y recalcula.
                    $this->cashControl->reverseMovement($movement, $reason, $userId, $storeId);

                    return;
                }
            }

            $values = ['voided_at' => now(), 'voided_by' => $userId, 'void_reason' => mb_substr($reason, 0, 255)];
            $locked->update($values);
            FinanceMovement::query()->active()->where('purchase_payment_id', $locked->id)->update($values);
            $this->recompute((int) $locked->supplier_id);
        });
    }

    /** Lo usan Caja y Finanzas cuando anulan el dinero de un pago. */
    public static function voidFromMoney(array $paymentIds, string $reason, int $userId): void
    {
        $payments = PurchasePayment::query()->active()->whereIn('id', $paymentIds)->get(['id', 'supplier_id']);
        if ($payments->isEmpty()) {
            return;
        }
        PurchasePayment::query()->whereIn('id', $payments->pluck('id'))->update([
            'voided_at' => now(), 'voided_by' => $userId, 'void_reason' => mb_substr($reason, 0, 255),
        ]);
        foreach ($payments->pluck('supplier_id')->unique() as $supplierId) {
            app(self::class)->recompute((int) $supplierId);
        }
    }

    /**
     * Tras guardar una compra nueva: «Ya está pagada» (con su fuente) o
     * «A crédito» (con fecha límite opcional). Sin respuesta, la compra no
     * entra a «Por pagar».
     */
    public function afterCreate(Purchase $purchase, ?array $payment, int $userId, int $storeId): void
    {
        if (! $payment || empty($payment['mode'])) {
            return;
        }
        $purchase->forceFill([
            'payment_status' => self::UNPAID,
            'payment_due_date' => $payment['mode'] === 'CREDIT' ? ($payment['due_date'] ?? null) : null,
        ])->save();

        if ($payment['mode'] === 'PAID' && (float) $purchase->grand_total > 0) {
            $this->pay([
                'supplier_id' => $purchase->supplier_id,
                'purchase_id' => $purchase->id,
                'amount' => (float) $purchase->grand_total,
                'date' => $purchase->date?->toDateString(),
                'source' => $payment['source'] ?? 'other',
                'reference' => $payment['reference'] ?? null,
            ], $userId, $storeId, true);
        } else {
            $this->recompute((int) $purchase->supplier_id);
        }
    }

    /** Tras editar una compra: el total o el proveedor pudieron cambiar. */
    public function afterUpdate(Purchase $purchase, ?int $previousSupplierId): void
    {
        if (! in_array($purchase->payment_status, self::TRACKED, true)) {
            return;
        }
        if ($previousSupplierId && $previousSupplierId !== (int) $purchase->supplier_id) {
            PurchasePayment::query()->where('purchase_id', $purchase->id)->update(['supplier_id' => $purchase->supplier_id]);
            $this->recompute($previousSupplierId);
        }
        $this->recompute((int) $purchase->supplier_id);
    }

    /** Al borrar una compra, sus pagos quedan como saldo a favor del proveedor. */
    public function afterDelete(int $purchaseId, int $supplierId): void
    {
        PurchasePayment::query()->where('purchase_id', $purchaseId)->update(['purchase_id' => null]);
        $this->recompute($supplierId);
    }

    /** Una compra anterior a Finanzas que en realidad no se pagó. */
    public function markAsPayable(Purchase $purchase, ?string $dueDate): void
    {
        if (in_array($purchase->payment_status, self::TRACKED, true)) {
            throw ValidationException::withMessages(['purchase' => 'Esta compra ya está en «Por pagar».']);
        }
        $purchase->forceFill(['payment_status' => self::UNPAID, 'payment_due_date' => $dueDate])->save();
        $this->recompute((int) $purchase->supplier_id);
    }

    /** Totales de la tienda y una fila por proveedor con deuda o saldo a favor. */
    public function overview(int $storeId): array
    {
        $supplierIds = Purchase::query()->whereIn('payment_status', self::TRACKED)
            ->whereIn('supplier_id', Supplier::query()->where('store_id', $storeId)->select('id'))
            ->distinct()->pluck('supplier_id')
            ->merge(PurchasePayment::query()->active()->where('store_id', $storeId)->distinct()->pluck('supplier_id'))
            ->merge(PurchaseReturn::query()->where('counts_for_payables', true)->whereIn('supplier_id', Supplier::query()->where('store_id', $storeId)->select('id'))->distinct()->pluck('supplier_id'))
            ->unique()->values();
        $suppliers = Supplier::query()->whereIn('id', $supplierIds)->get(['id', 'name', 'phone'])->keyBy('id');
        $today = self::today();

        $rows = $supplierIds->map(function ($supplierId) use ($suppliers, $today) {
            $allocation = $this->allocate((int) $supplierId);
            $pending = $allocation['purchases']->filter(fn (Purchase $purchase) => round(max(0, (float) $purchase->grand_total) - ($allocation['covered'][$purchase->id] ?? 0), 2) > 0);
            $nextDue = $pending->pluck('payment_due_date')->filter()->sort()->first();

            return [
                'id' => (int) $supplierId,
                'name' => $suppliers[$supplierId]->name ?? 'Proveedor',
                'phone' => $suppliers[$supplierId]->phone ?? null,
                'owed' => $allocation['owed'],
                'overdue' => $allocation['overdue'],
                'credit' => $allocation['credit'],
                'pending_count' => $pending->count(),
                'oldest_date' => $pending->first()?->date?->toDateString(),
                'next_due_date' => $nextDue?->toDateString(),
                'is_overdue' => $allocation['overdue'] > 0,
                'due_today' => $nextDue && $nextDue->toDateString() === $today,
            ];
        })->filter(fn ($row) => $row['owed'] > 0 || $row['credit'] > 0)
            ->sortByDesc(fn ($row) => [$row['overdue'], $row['owed']])->values();

        return [
            'owed' => round($rows->sum('owed'), 2),
            'overdue' => round($rows->sum('overdue'), 2),
            'credit' => round($rows->sum('credit'), 2),
            'suppliers' => $rows,
        ];
    }

    /** Estado de cuenta de un proveedor: compras, pagos y devoluciones. */
    public function statement(Supplier $supplier): array
    {
        $allocation = $this->allocate($supplier->id);
        $today = self::today();
        $purchases = $allocation['purchases']->sortByDesc(fn (Purchase $purchase) => [$purchase->date?->toDateString(), $purchase->id])->values()
            ->map(fn (Purchase $purchase) => $this->purchaseRow($purchase, $allocation['covered'][$purchase->id] ?? 0.0, $today));
        $payments = PurchasePayment::with(['account:id,name', 'purchase:id,reference_code', 'user:id,first_name,last_name'])
            ->where('supplier_id', $supplier->id)->orderByDesc('date')->orderByDesc('id')->limit(100)->get()
            ->map(fn (PurchasePayment $payment) => $this->paymentRow($payment));
        $returns = PurchaseReturn::query()->where('supplier_id', $supplier->id)->where('counts_for_payables', true)
            ->orderByDesc('date')->get(['id', 'date', 'reference_code', 'grand_total'])
            ->map(fn (PurchaseReturn $return) => ['id' => $return->id, 'date' => Carbon::parse($return->date)->toDateString(), 'reference_code' => $return->reference_code, 'amount' => round((float) $return->grand_total, 2)]);

        return [
            'supplier' => ['id' => $supplier->id, 'name' => $supplier->name, 'phone' => $supplier->phone],
            'owed' => $allocation['owed'],
            'overdue' => $allocation['overdue'],
            'credit' => $allocation['credit'],
            'purchases' => $purchases,
            'payments' => $payments,
            'returns' => $returns,
        ];
    }

    /** El estado de pago de una compra, para su detalle. */
    public function purchaseInfo(Purchase $purchase): array
    {
        $tracked = in_array($purchase->payment_status, self::TRACKED, true);
        $allocation = $tracked ? $this->allocate((int) $purchase->supplier_id) : null;
        $row = $tracked
            ? $this->purchaseRow($purchase, $allocation['covered'][$purchase->id] ?? 0.0, self::today())
            : ['id' => $purchase->id, 'status' => $purchase->payment_status, 'total' => round((float) $purchase->grand_total, 2), 'paid' => null, 'left' => null, 'due_date' => null, 'is_overdue' => false];

        return $row + [
            'tracked' => $tracked,
            'supplier' => ['id' => $purchase->supplier_id, 'name' => $purchase->supplier?->name],
            'supplier_owed' => $allocation['owed'] ?? null,
            'supplier_credit' => $allocation['credit'] ?? null,
            'payments' => PurchasePayment::with(['account:id,name', 'user:id,first_name,last_name'])
                ->where('purchase_id', $purchase->id)->orderByDesc('date')->orderByDesc('id')->get()
                ->map(fn (PurchasePayment $payment) => $this->paymentRow($payment)),
        ];
    }

    private function purchaseRow(Purchase $purchase, float $covered, string $today): array
    {
        $total = round(max(0, (float) $purchase->grand_total), 2);
        $left = round($total - $covered, 2);
        $due = $purchase->payment_due_date?->toDateString();

        return [
            'id' => $purchase->id,
            'reference_code' => $purchase->reference_code,
            'date' => $purchase->date?->toDateString(),
            'status' => $left <= 0 ? self::PAID : ($covered > 0 ? self::PARTIAL : self::UNPAID),
            'total' => $total,
            'paid' => round($covered, 2),
            'left' => max(0, $left),
            'due_date' => $due,
            'is_overdue' => $left > 0 && $due && $due < $today,
        ];
    }

    private function paymentRow(PurchasePayment $payment): array
    {
        return [
            'id' => $payment->id,
            'date' => $payment->date?->toDateString(),
            'amount' => round((float) $payment->amount, 2),
            'source' => $payment->source,
            'source_label' => match ($payment->source) {
                PurchasePayment::CASH => 'Caja',
                PurchasePayment::ACCOUNT => $payment->account?->name ?? 'Cuenta',
                default => 'Otro medio',
            },
            'purchase' => $payment->purchase ? ['id' => $payment->purchase->id, 'reference_code' => $payment->purchase->reference_code] : null,
            'reference' => $payment->reference,
            'note' => $payment->note,
            'user' => $payment->user ? trim($payment->user->first_name.' '.$payment->user->last_name) : null,
            'voided' => $payment->voided_at !== null,
            'void_reason' => $payment->void_reason,
        ];
    }

    private function source(string $value): array
    {
        if ($value === 'cash') {
            return [PurchasePayment::CASH, null];
        }
        if (preg_match('/^account:(\d+)$/', $value, $match)) {
            return [PurchasePayment::ACCOUNT, (int) $match[1]];
        }

        return [PurchasePayment::OTHER, null];
    }
}
