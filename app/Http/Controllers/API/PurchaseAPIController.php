<?php

namespace App\Http\Controllers\API;

use App\Http\Controllers\AppBaseController;
use App\Services\PayablesService;
use Illuminate\Validation\Rule;
use App\Http\Requests\CreatePurchaseRequest;
use App\Http\Requests\UpdatePurchaseRequest;
use App\Http\Resources\PurchaseCollection;
use App\Http\Resources\PurchaseResource;
use App\Models\ManageStock;
use App\Models\Purchase;
use App\Models\Setting;
use App\Models\Supplier;
use App\Models\Warehouse;
use App\Repositories\PurchaseRepository;
use App\Services\PurchasePdfService;
use Barryvdh\DomPDF\Facade\Pdf;
use Exception;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;

/**
 * Class PurchaseAPIController
 */
class PurchaseAPIController extends AppBaseController
{
    /** @var PurchaseRepository */
    private $purchaseRepository;

    public function __construct(PurchaseRepository $purchaseRepository)
    {
        $this->purchaseRepository = $purchaseRepository;
    }

    public function index(Request $request): PurchaseCollection
    {
        $perPage = getPageSize($request);
        $search = $request->filter['search'] ?? '';
        $supplier = (Supplier::where('name', 'LIKE', "%$search%")->get()->count() != 0);
        $warehouse = (Warehouse::active()->where('name', 'LIKE', "%$search%")->get()->count() != 0);
        $purchases = $this->purchaseRepository;
        if ($supplier || $warehouse) {
            $purchases->whereHas('supplier', function (Builder $q) use ($search, $supplier) {
                if ($supplier) {
                    $q->where('name', 'LIKE', "%$search%");
                }
            })->whereHas('warehouse', function (Builder $q) use ($search, $warehouse) {
                if ($warehouse) {
                    $q->where('name', 'LIKE', "%$search%");
                }
            });
        }

        if ($request->get('start_date') && $request->get('end_date')) {
            $purchases->whereBetween('date', [$request->get('start_date'), $request->get('end_date')]);
        }

        if ($request->get('warehouse_id')) {
            $purchases->where('warehouse_id', $request->get('warehouse_id'));
        }

        if ($request->get('status')) {
            $purchases->where('status', $request->get('status'));
        }

        if ($restricted = $this->restrictedWarehouseId()) {
            $purchases->where('warehouse_id', $restricted);
        }
        $this->scopeQueryToCurrentStore($purchases);

        // Lo que prepareAttributes() usa por fila se trae en lote para toda
        // la página, en vez de 3 consultas por cada compra.
        $purchases->with(['supplier', 'warehouse', 'purchaseItems']);

        $purchases = $purchases->paginate($perPage);

        PurchaseResource::usingWithCollection();

        return new PurchaseCollection($purchases);
    }

    public function store(CreatePurchaseRequest $request): PurchaseResource
    {
        $this->authorizeWarehouseAccess($request->input('warehouse_id'));
        $this->authorizeStoreModelId(Supplier::class, $request->input('supplier_id'));
        $this->authorizeProductItems($request->input('purchase_items', []));
        $input = $request->all();
        $payment = $this->validatedPayment($request);
        // La compra y su pago se guardan juntos: si el pago falla (sin caja
        // abierta, sin saldo), la compra tampoco queda.
        $purchase = DB::transaction(function () use ($input, $payment) {
            $purchase = $this->purchaseRepository->storePurchase($input);
            app(PayablesService::class)->afterCreate($purchase->fresh(), $payment, (int) Auth::id(), (int) $this->currentStoreId());

            return $purchase;
        });

        return new PurchaseResource($purchase->refresh());
    }

    /** «¿Cómo se pagó?» de una compra nueva. */
    private function validatedPayment(Request $request): ?array
    {
        if (! $request->has('payment')) {
            return null;
        }
        $data = $request->validate([
            'payment.mode' => ['required', Rule::in(['PAID', 'CREDIT'])],
            'payment.source' => ['nullable', 'string', 'max:30', 'regex:/^(cash|other|account:\d+)$/'],
            'payment.due_date' => ['nullable', 'date'],
            'payment.reference' => ['nullable', 'string', 'max:100'],
        ], ['payment.mode.required' => 'Indica si la compra ya está pagada o queda a crédito.']);
        $payment = $data['payment'];
        if (str_starts_with((string) ($payment['source'] ?? ''), 'account:') && ! Auth::user()->can('manage_finances')) {
            abort(403, 'No tienes permiso para pagar desde las cuentas de Finanzas.');
        }

        return $payment;
    }

    public function show($id): PurchaseResource
    {
        $purchase = $this->purchaseRepository->find($id);
        $this->authorizeWarehouseAccess($purchase->warehouse_id);

        return new PurchaseResource($purchase);
    }

    public function edit(Purchase $purchase): PurchaseResource
    {
        $this->authorizeWarehouseAccess($purchase->warehouse_id);
        $purchase = $purchase->load(
            'purchaseItems.product.stocks',
            // La variante (talla, color...) para mostrarla en la fila al editar.
            'purchaseItems.product.variationType',
            'purchaseItems.productPresentation.variationType',
            'warehouse'
        );

        return new PurchaseResource($purchase);
    }

    public function update(UpdatePurchaseRequest $request, $id): PurchaseResource
    {
        $existing = Purchase::findOrFail($id);
        $this->authorizeWarehouseAccess($existing->warehouse_id);
        $this->authorizeWarehouseAccess($request->input('warehouse_id'));
        $this->authorizeStoreModelId(Supplier::class, $request->input('supplier_id'));
        $this->authorizeProductItems($request->input('purchase_items', []));
        $input = $request->all();
        $purchase = $this->purchaseRepository->updatePurchase($input, $id);
        app(PayablesService::class)->afterUpdate($purchase->fresh(), (int) $existing->supplier_id);

        return new PurchaseResource($purchase->fresh());
    }

    public function destroy($id): JsonResponse
    {
        try {
            DB::beginTransaction();
            //manage stock
            $purchase = $this->purchaseRepository->with('purchaseItems')->where('id', $id)->first();
            $this->authorizeWarehouseAccess($purchase->warehouse_id);
            // Una compra en camino nunca sumó stock: no hay nada que quitar.
            foreach ($purchase->isReceived() ? $purchase->purchaseItems : [] as $purchaseItem) {
                $product = ManageStock::whereWarehouseId($purchase->warehouse_id)
                    ->whereProductId($purchaseItem['product_id'])
                    ->first();
                if ($product) {
                    if ($product->quantity >= $purchaseItem['quantity']) {
                        $totalQuantity = $product->quantity - $purchaseItem['quantity'];
                        $product->update([
                            'quantity' => $totalQuantity,
                        ]);
                    } else {
                        throw new UnprocessableEntityHttpException(__('messages.error.available_quantity'));
                    }
                }
            }
            $this->purchaseRepository->delete($id);
            app(PayablesService::class)->afterDelete((int) $purchase->id, (int) $purchase->supplier_id);
            DB::commit();

            return $this->sendSuccess('Purchase Deleted successfully');
        } catch (Exception $e) {
            DB::rollBack();
            throw new UnprocessableEntityHttpException($e->getMessage());
        }
    }

    /**
     * @throws \Spatie\MediaLibrary\MediaCollections\Exceptions\FileDoesNotExist
     * @throws \Spatie\MediaLibrary\MediaCollections\Exceptions\FileIsTooBig
     */
    public function pdfDownload(Purchase $purchase): JsonResponse
    {
        $this->authorizeWarehouseAccess($purchase->warehouse_id);
        $user = Auth::user();
        $pdf = app(PurchasePdfService::class)->render(
            $purchase,
            trim(($user?->first_name ?? '').' '.($user?->last_name ?? ''))
        );

        $data = [];
        $path = tenantMediaPath('pdf/Purchase-'.$purchase->reference_code.'.pdf');
        $disk = Storage::disk('tenant_private');
        $disk->delete($path);
        $disk->put($path, $pdf);
        $data['purchase_pdf_url'] = tenantPrivateDownloadUrl('pdf/'.basename($path));

        return $this->sendResponse($data, 'pdf retrieved Successfully');
    }

    /** «Marcar como recibida»: la mercadería en camino entra al stock. */
    public function receive(Purchase $purchase): PurchaseResource
    {
        $this->authorizeWarehouseAccess($purchase->warehouse_id);

        return new PurchaseResource($this->purchaseRepository->receive($purchase));
    }

    public function purchaseInfo(Purchase $purchase): JsonResponse
    {
        $this->authorizeWarehouseAccess($purchase->warehouse_id);
        $purchase = $purchase->load([
            'purchaseItems.product.variationType',
            'purchaseItems.productPresentation.variationType',
            'warehouse',
            'supplier',
        ]);
        // Datos de la tienda actual para el ticket de compra (incluye los
        // del SRI, como el ticket de ventas).
        $keyName = [
            'email', 'company_name', 'phone', 'address',
            'sri_ruc', 'sri_razon_social', 'sri_nombre_comercial', 'sri_dir_matriz',
        ];
        $purchase['company_info'] = collect($keyName)->mapWithKeys(fn ($key) => [$key => getSettingValue($key)])->all();

        return $this->sendResponse($purchase, 'Purchase information retrieved successfully');
    }

    public function getPurchaseProductReport(Request $request): PurchaseCollection
    {
        $perPage = getPageSize($request);
        $productId = $request->get('product_id');
        $purchases = $this->purchaseRepository->whereHas('purchaseItems', function ($q) use ($productId) {
            $q->where('product_id', '=', $productId);
        })->with(['purchaseItems.product.variationType', 'supplier']);

        if ($restricted = $this->restrictedWarehouseId()) {
            $purchases->where('warehouse_id', $restricted);
        }
        $this->scopeQueryToCurrentStore($purchases);

        $purchases = $purchases->paginate($perPage);

        PurchaseResource::usingWithCollection();

        return new PurchaseCollection($purchases);
    }
}
