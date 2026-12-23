<?php

namespace App\Http\Controllers\API;

use App\Http\Controllers\AppBaseController;
use App\Models\SalesPayment;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class BankTransferPaymentAPIController extends AppBaseController
{
    /**
     * Una referencia cuenta como "posible duplicada" solo si es lo bastante
     * larga para identificar un comprobante real, coincide el monto y está
     * cerca en el tiempo. Así los "01", "02"... que algunos cajeros escriben
     * cada día dejan de levantar falsas alarmas.
     */
    private const DUPLICATE_MIN_LENGTH = 4;

    private const DUPLICATE_WINDOW_DAYS = 30;

    public function index(Request $request): JsonResponse
    {
        $request->validate([
            'status' => ['nullable', Rule::in(['PENDING', 'VERIFIED', 'OBSERVED'])],
            'warehouse_id' => ['nullable', 'integer'],
            'user_id' => ['nullable', 'integer'],
            'start_date' => ['nullable', 'date'],
            'end_date' => ['nullable', 'date', 'after_or_equal:start_date'],
            'mixed' => ['nullable', Rule::in(['0', '1'])],
            'reference_state' => ['nullable', Rule::in(['missing', 'duplicate'])],
            'date' => ['nullable', 'date'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        // Sin estado: sirve para contar cada pestaña con los mismos filtros.
        $withoutStatus = $this->filteredQuery($request, false);
        $query = $this->filteredQuery($request);

        $tabs = (clone $withoutStatus)->toBase()
            ->selectRaw("COALESCE(reconciliation_status, 'PENDING') as status, COUNT(*) as total")
            ->groupBy('status')
            ->pluck('total', 'status');

        $pending = $this->wherePending($this->scopedQuery($request));
        $monthStart = Carbon::now('America/Guayaquil')->startOfMonth()->toDateString();

        $summary = [
            'count' => (clone $query)->count(),
            'amount' => round((float) (clone $query)->sum('amount'), 2),
            'pending' => (int) ($tabs['PENDING'] ?? 0),
            'verified' => (int) ($tabs['VERIFIED'] ?? 0),
            'observed' => (int) ($tabs['OBSERVED'] ?? 0),
            'all' => (int) $tabs->sum(),
            'pending_total' => (clone $pending)->count(),
            'pending_amount' => round((float) (clone $pending)->sum('amount'), 2),
            'verified_month' => $this->scopedQuery($request)
                ->where('reconciliation_status', SalesPayment::RECONCILIATION_VERIFIED)
                ->whereDate('payment_date', '>=', $monthStart)
                ->count(),
            'missing_reference' => (clone $pending)
                ->where(fn (Builder $q) => $q->whereNull('reference')->orWhere('reference', ''))
                ->count(),
            'mixed' => (clone $query)->whereHas('sale.payments', fn (Builder $payments) => $payments
                ->selectRaw('sale_id')->groupBy('sale_id')->havingRaw('COUNT(*) > 1'))->count(),
        ];

        // Totales por día de lo que falta revisar: es lo que el dueño compara
        // con los movimientos de la app del banco. No dependen de la búsqueda
        // ni de los chips, para que el total coincida siempre con el banco.
        $days = (clone $pending)->toBase()
            ->selectRaw('payment_date as date, COUNT(*) as count, SUM(amount) as amount')
            ->groupBy('payment_date')
            ->orderByDesc('payment_date')
            ->limit(120)
            ->get()
            ->map(fn ($day) => [
                'date' => Carbon::parse($day->date)->toDateString(),
                'count' => (int) $day->count,
                'amount' => round((float) $day->amount, 2),
            ])
            ->values();

        $perPage = (int) ($request->input('per_page') ?: 25);
        $payments = $query->latest('payment_date')->latest('created_at')->latest('id')->paginate($perPage);
        $data = collect($payments->items())->map(fn (SalesPayment $payment) => $this->transform($payment));

        return response()->json([
            'data' => $data,
            'summary' => $summary,
            'days' => $days,
            'meta' => [
                'current_page' => $payments->currentPage(),
                'last_page' => $payments->lastPage(),
                'per_page' => $payments->perPage(),
                'from' => $payments->firstItem(),
                'to' => $payments->lastItem(),
                'total' => $payments->total(),
            ],
        ]);
    }

    public function show(SalesPayment $salesPayment): JsonResponse
    {
        $this->authorizePayment($salesPayment);
        abort_unless((int) $salesPayment->payment_type === SalesPayment::BANK_TRANSFER, 404);

        $salesPayment->load($this->relations());

        return response()->json(['data' => $this->transform($salesPayment)]);
    }

    public function reconcile(Request $request, SalesPayment $salesPayment): JsonResponse
    {
        $this->authorizePayment($salesPayment);
        abort_unless((int) $salesPayment->payment_type === SalesPayment::BANK_TRANSFER, 404);

        $validated = $request->validate([
            'status' => ['required', Rule::in([
                SalesPayment::RECONCILIATION_PENDING,
                SalesPayment::RECONCILIATION_VERIFIED,
                SalesPayment::RECONCILIATION_OBSERVED,
            ])],
            'note' => ['nullable', 'string', 'max:1000'],
        ]);

        if ($validated['status'] === SalesPayment::RECONCILIATION_OBSERVED && trim((string) ($validated['note'] ?? '')) === '') {
            return response()->json(['message' => 'Indica el motivo de la observación.', 'errors' => ['note' => ['Indica el motivo de la observación.']]], 422);
        }

        $this->applyStatus($salesPayment, $validated['status'], $validated['note'] ?? null);

        $messages = [
            SalesPayment::RECONCILIATION_VERIFIED => 'Transferencia verificada.',
            SalesPayment::RECONCILIATION_OBSERVED => 'Transferencia observada.',
            SalesPayment::RECONCILIATION_PENDING => 'La transferencia volvió a «Por revisar».',
        ];

        return response()->json([
            'message' => $messages[$validated['status']],
            'data' => $this->transform($salesPayment->fresh()->load($this->relations())),
        ]);
    }

    /**
     * Verifica (o devuelve a "Por revisar") varias transferencias de una vez:
     * las marcadas en la lista (`ids`) o todas las pendientes de un día
     * (`date`). Para el día se exige el conteo y el total que el usuario vio,
     * así una transferencia que llegó mientras revisaba no se aprueba sin que
     * la haya visto.
     */
    public function reconcileMany(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'status' => ['required', Rule::in([SalesPayment::RECONCILIATION_VERIFIED, SalesPayment::RECONCILIATION_PENDING])],
            'ids' => ['required_without:date', 'array', 'max:500'],
            'ids.*' => ['integer'],
            'date' => ['required_without:ids', 'date'],
            'expected_count' => ['required_with:date', 'integer', 'min:1'],
            'expected_amount' => ['required_with:date', 'numeric'],
        ]);

        $query = $this->scopedQuery($request)->with('sale');

        if (! empty($validated['ids'])) {
            $ids = array_values(array_unique(array_map('intval', $validated['ids'])));
            $payments = $query->whereIn('id', $ids)->get();
            if ($payments->count() !== count($ids)) {
                return response()->json(['message' => 'Algunas transferencias ya no están disponibles. Actualiza la lista.'], 422);
            }
        } else {
            $payments = $this->wherePending($query->whereDate('payment_date', $validated['date']))->get();
            $sameCount = $payments->count() === (int) $validated['expected_count'];
            $sameAmount = abs(round((float) $payments->sum('amount'), 2) - round((float) $validated['expected_amount'], 2)) < 0.005;
            if (! $sameCount || ! $sameAmount) {
                return response()->json(['message' => 'Ese día cambió mientras lo revisabas. Actualiza la lista y vuelve a comparar con el banco.'], 409);
            }
        }

        foreach ($payments as $payment) {
            $this->authorizePayment($payment);
        }

        DB::transaction(function () use ($payments, $validated) {
            foreach ($payments as $payment) {
                $this->applyStatus($payment, $validated['status'], null);
            }
        });

        $count = $payments->count();
        $message = $validated['status'] === SalesPayment::RECONCILIATION_VERIFIED
            ? ($count === 1 ? '1 transferencia verificada.' : "{$count} transferencias verificadas.")
            : ($count === 1 ? '1 transferencia volvió a «Por revisar».' : "{$count} transferencias volvieron a «Por revisar».");

        return response()->json([
            'message' => $message,
            'ids' => $payments->pluck('id')->values(),
        ]);
    }

    private function applyStatus(SalesPayment $payment, string $status, ?string $note): void
    {
        $isReviewed = $status !== SalesPayment::RECONCILIATION_PENDING;
        $payment->update([
            'reconciliation_status' => $status,
            'reconciliation_note' => trim((string) $note) ?: null,
            'reconciled_at' => $isReviewed ? now() : null,
            'reconciled_by' => $isReviewed ? Auth::id() : null,
        ]);
    }

    /**
     * Transferencias de la tienda activa (y de la bodega del usuario si
     * está restringido), sin ningún otro filtro.
     */
    private function scopedQuery(Request $request): Builder
    {
        $query = SalesPayment::query()->where('payment_type', SalesPayment::BANK_TRANSFER);
        $this->scopeSalesPaymentsToCurrentStore($query);

        if ($restrictedWarehouse = $this->restrictedWarehouseId()) {
            $query->whereHas('sale', fn (Builder $sale) => $sale->where('warehouse_id', $restrictedWarehouse));
        }
        if ($request->filled('warehouse_id')) {
            $this->authorizeWarehouseAccess($request->integer('warehouse_id'));
            $query->whereHas('sale', fn (Builder $sale) => $sale->where('warehouse_id', $request->integer('warehouse_id')));
        }

        return $query;
    }

    private function wherePending(Builder $query): Builder
    {
        return $query->where(fn (Builder $q) => $q
            ->where('reconciliation_status', SalesPayment::RECONCILIATION_PENDING)
            ->orWhereNull('reconciliation_status'));
    }

    private function filteredQuery(Request $request, bool $withStatus = true): Builder
    {
        $query = $this->scopedQuery($request)->with($this->relations());

        if ($request->filled('user_id')) {
            $query->whereHas('sale', fn (Builder $sale) => $sale->where('user_id', $request->integer('user_id')));
        }
        if ($withStatus && $request->filled('status')) {
            $status = (string) $request->string('status');
            $status === SalesPayment::RECONCILIATION_PENDING
                ? $this->wherePending($query)
                : $query->where('reconciliation_status', $status);
        }
        if ($request->filled('date')) {
            $query->whereDate('payment_date', $request->date('date'));
        }
        if ($request->filled('start_date')) {
            $query->whereDate('payment_date', '>=', $request->date('start_date'));
        }
        if ($request->filled('end_date')) {
            $query->whereDate('payment_date', '<=', $request->date('end_date'));
        }
        if ($request->filled('search')) {
            $search = trim((string) $request->input('search'));
            $query->where(function (Builder $q) use ($search) {
                $q->where('reference', 'like', "%{$search}%")
                    ->orWhereHas('sale', function (Builder $sale) use ($search) {
                        $sale->where('reference_code', 'like', "%{$search}%")
                            ->orWhereHas('customer', fn (Builder $customer) => $customer
                                ->where('name', 'like', "%{$search}%")
                                ->orWhere('identification', 'like', "%{$search}%"))
                            ->orWhereHas('electronicInvoice', fn (Builder $invoice) => $invoice
                                ->where('secuencial', 'like', "%{$search}%")
                                ->orWhere('clave_acceso', 'like', "%{$search}%")
                                ->orWhere('numero_autorizacion', 'like', "%{$search}%"));
                    });
            });
        }
        if ($request->input('mixed') === '1') {
            $query->whereHas('sale.payments', fn (Builder $payments) => $payments
                ->selectRaw('sale_id')->groupBy('sale_id')->havingRaw('COUNT(*) > 1'));
        }
        if ($request->input('mixed') === '0') {
            $query->whereHas('sale.payments', fn (Builder $payments) => $payments
                ->selectRaw('sale_id')->groupBy('sale_id')->havingRaw('COUNT(*) = 1'));
        }
        if ($request->input('reference_state') === 'missing') {
            $query->where(fn (Builder $q) => $q->whereNull('reference')->orWhere('reference', ''));
        }
        if ($request->input('reference_state') === 'duplicate') {
            $storeId = $this->requireCurrentStoreId();
            $restrictedWarehouse = $this->restrictedWarehouseId();
            $query->whereNotNull('reference')
                ->whereRaw('CHAR_LENGTH(TRIM(sales_payments.reference)) >= ?', [self::DUPLICATE_MIN_LENGTH])
                ->whereExists(function ($duplicate) use ($storeId, $restrictedWarehouse) {
                    $duplicate->selectRaw('1')->from('sales_payments as duplicate_payment')
                        ->join('sales as duplicate_sale', 'duplicate_sale.id', '=', 'duplicate_payment.sale_id')
                        ->join('warehouses as duplicate_warehouse', 'duplicate_warehouse.id', '=', 'duplicate_sale.warehouse_id')
                        ->whereColumn('duplicate_payment.reference', 'sales_payments.reference')
                        ->whereColumn('duplicate_payment.amount', 'sales_payments.amount')
                        ->whereRaw('ABS(DATEDIFF(duplicate_payment.payment_date, sales_payments.payment_date)) <= ?', [self::DUPLICATE_WINDOW_DAYS])
                        ->where('duplicate_payment.payment_type', SalesPayment::BANK_TRANSFER)
                        ->whereColumn('duplicate_payment.id', '<>', 'sales_payments.id')
                        ->when($storeId, fn ($q, $id) => $q->where('duplicate_warehouse.store_id', $id))
                        ->when($restrictedWarehouse, fn ($q, $id) => $q->where('duplicate_sale.warehouse_id', $id));
                });
        }

        return $query;
    }

    private function authorizePayment(SalesPayment $payment): void
    {
        $payment->loadMissing('sale');
        $this->authorizeWarehouseAccess($payment->sale?->warehouse_id);
    }

    private function relations(): array
    {
        return ['sale.customer', 'sale.warehouse', 'sale.user', 'sale.payments', 'sale.electronicInvoice', 'reconciledBy'];
    }

    /**
     * Cuántas transferencias (contando esta) comparten comprobante: misma
     * referencia "real" (4+ caracteres), mismo monto y a menos de 30 días.
     * 0 si la referencia es vacía o demasiado corta; más de 1 = duplicada.
     */
    private function duplicateCount(SalesPayment $payment): int
    {
        $reference = trim((string) $payment->reference);
        if (mb_strlen($reference) < self::DUPLICATE_MIN_LENGTH) {
            return 0;
        }

        $date = Carbon::parse($payment->payment_date);
        $duplicates = SalesPayment::query()
            ->where('payment_type', SalesPayment::BANK_TRANSFER)
            ->where('reference', $payment->reference)
            ->where('amount', $payment->amount)
            ->whereBetween('payment_date', [
                $date->copy()->subDays(self::DUPLICATE_WINDOW_DAYS)->toDateString(),
                $date->copy()->addDays(self::DUPLICATE_WINDOW_DAYS)->toDateString(),
            ]);
        $this->scopeSalesPaymentsToCurrentStore($duplicates);
        if ($warehouse = $this->restrictedWarehouseId()) {
            $duplicates->whereHas('sale', fn (Builder $sale) => $sale->where('warehouse_id', $warehouse));
        }
        return $duplicates->count();
    }

    private function transform(SalesPayment $payment): array
    {
        $sale = $payment->sale;

        return [
            'id' => $payment->id,
            'payment_date' => Carbon::parse($payment->payment_date)->toDateString(),
            'created_at' => $payment->created_at,
            'amount' => (float) $payment->amount,
            'reference' => $payment->reference,
            'missing_reference' => trim((string) $payment->reference) === '',
            'duplicate_count' => $this->duplicateCount($payment),
            'reconciliation_status' => $payment->reconciliation_status ?: SalesPayment::RECONCILIATION_PENDING,
            'reconciliation_note' => $payment->reconciliation_note,
            'reconciled_at' => $payment->reconciled_at,
            'reconciled_by' => $payment->reconciledBy ? trim($payment->reconciledBy->first_name . ' ' . $payment->reconciledBy->last_name) : null,
            'sale' => [
                'id' => $sale?->id,
                'reference_code' => $sale?->reference_code,
                'grand_total' => (float) ($sale?->grand_total ?? 0),
                'customer' => $sale?->customer ? ['name' => $sale->customer->name, 'identification' => $sale->customer->identification] : null,
                'warehouse' => $sale?->warehouse ? ['id' => $sale->warehouse->id, 'name' => $sale->warehouse->name] : null,
                'cashier' => $sale?->user ? trim($sale->user->first_name . ' ' . $sale->user->last_name) : null,
                'electronic_document' => $sale?->electronicInvoice?->numeroComprobante(),
                'is_mixed' => ($sale?->payments?->count() ?? 0) > 1,
                'payments' => $sale?->payments?->map(fn (SalesPayment $row) => [
                    'payment_type' => (int) $row->payment_type,
                    'amount' => (float) $row->amount,
                    'reference' => $row->reference,
                ])->values() ?? [],
            ],
        ];
    }
}
