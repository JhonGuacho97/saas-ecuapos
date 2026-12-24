<?php

namespace App\Http\Controllers\API;

use App\Http\Controllers\AppBaseController;
use App\Models\FinanceAccount;
use App\Models\POSRegister;
use App\Models\Purchase;
use App\Models\PurchasePayment;
use App\Services\CashControlService;
use App\Services\FinanceService;
use App\Services\PayablesService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

/**
 * «Por pagar»: lo que se le debe a cada proveedor y sus pagos.
 */
class PayablesAPIController extends AppBaseController
{
    public function __construct(private readonly PayablesService $payables) {}

    public function overview(): JsonResponse
    {
        return response()->json($this->payables->overview($this->storeId()) + ['today' => PayablesService::today()]);
    }

    public function supplier($id): JsonResponse
    {
        return response()->json($this->payables->statement($this->payables->supplier((int) $id, $this->storeId())));
    }

    /** De dónde puede salir el pago: la caja abierta del usuario y, con permiso, las cuentas. */
    public function paymentContext(): JsonResponse
    {
        $storeId = $this->storeId();
        $session = POSRegister::with('cashRegister:id,name')->where('user_id', Auth::id())->whereNull('closed_at')
            ->whereHas('warehouse', fn ($query) => $query->where('store_id', $storeId))
            ->latest()->first();
        $accounts = collect();
        if (Auth::user()->can('manage_finances')) {
            $accounts = FinanceAccount::query()->where('store_id', $storeId)->where('is_active', true)->orderBy('type')->orderBy('name')->get();
            $balances = app(FinanceService::class)->balances($accounts);
            $accounts = $accounts->map(fn (FinanceAccount $account) => [
                'id' => $account->id, 'name' => $account->name, 'type' => $account->type, 'balance' => $balances[$account->id] ?? 0,
            ])->values();
        }

        return response()->json([
            'open_cash' => $session ? [
                'name' => $session->cashRegister?->name ?? 'Caja',
                'balance' => round(app(CashControlService::class)->currentBalance($session), 2),
            ] : null,
            'accounts' => $accounts,
            'today' => PayablesService::today(),
        ]);
    }

    public function storePayment(Request $request): JsonResponse
    {
        $data = $request->validate([
            'supplier_id' => ['required', 'integer'],
            'purchase_id' => ['nullable', 'integer'],
            'amount' => ['required', 'numeric', 'gt:0', 'max:999999999.99'],
            'date' => ['nullable', 'date'],
            'source' => ['required', 'string', 'max:30', 'regex:/^(cash|other|account:\d+)$/'],
            'reference' => ['nullable', 'string', 'max:100'],
            'note' => ['nullable', 'string', 'max:255'],
        ], ['amount.required' => 'Escribe el monto.', 'amount.gt' => 'El monto debe ser mayor a cero.', 'source.required' => 'Elige de dónde sale el dinero.']);
        if (str_starts_with($data['source'], 'account:') && ! Auth::user()->can('manage_finances')) {
            abort(403, 'No tienes permiso para pagar desde las cuentas de Finanzas.');
        }
        $payment = $this->payables->pay($data, (int) Auth::id(), $this->storeId());

        return $this->sendResponse(['id' => $payment->id], 'Pago registrado.');
    }

    public function voidPayment(Request $request, $id): JsonResponse
    {
        $data = $request->validate(['reason' => ['required', 'string', 'min:3', 'max:255']], [
            'reason.required' => 'Escribe por qué se anula el pago.',
            'reason.min' => 'Escribe por qué se anula el pago.',
        ]);
        $payment = PurchasePayment::query()->where('store_id', $this->storeId())->findOrFail($id);
        if ($payment->source === PurchasePayment::ACCOUNT && ! Auth::user()->can('manage_finances')) {
            abort(403, 'Este pago salió de una cuenta de Finanzas; anúlalo desde Finanzas o pide ayuda al administrador.');
        }
        $this->payables->voidPayment($payment, $data['reason'], (int) Auth::id(), $this->storeId());

        return $this->sendSuccess('Pago anulado.');
    }

    public function purchase($id): JsonResponse
    {
        $purchase = $this->purchaseInStore((int) $id);

        return response()->json($this->payables->purchaseInfo($purchase));
    }

    public function markPayable(Request $request, $id): JsonResponse
    {
        $data = $request->validate(['due_date' => ['nullable', 'date']]);
        $purchase = $this->purchaseInStore((int) $id);
        $this->payables->markAsPayable($purchase, $data['due_date'] ?? null);

        return $this->sendSuccess('La compra quedó por pagar.');
    }

    private function purchaseInStore(int $id): Purchase
    {
        $purchase = Purchase::with('supplier:id,name,store_id')->findOrFail($id);
        $this->authorizeWarehouseAccess($purchase->warehouse_id);
        if ((int) $purchase->supplier?->store_id !== $this->storeId()) {
            abort(404);
        }

        return $purchase;
    }

    private function storeId(): int
    {
        return (int) $this->currentStoreId();
    }
}
