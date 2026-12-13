<?php

namespace App\Http\Controllers\API;

use App\Http\Controllers\AppBaseController;
use App\Http\Requests\CreateWarehouseRequest;
use App\Http\Requests\UpdateWarehouseRequest;
use App\Http\Resources\WarehouseCollection;
use App\Http\Resources\WarehouseResource;
use App\Models\ManageStock;
use App\Models\CatalogSetting;
use App\Models\Expense;
use App\Models\POSRegister;
use App\Models\Purchase;
use App\Models\PurchaseReturn;
use App\Models\Sale;
use App\Models\SaleReturn;
use App\Models\Setting;
use App\Models\Warehouse;
use App\Repositories\WarehouseRepository;
use App\Services\SaaS\EntitlementService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Prettus\Validator\Exceptions\ValidatorException;

/**
 * Class WarehouseAPIController
 */
class WarehouseAPIController extends AppBaseController
{
    /**
     * @var WarehouseRepository
     */
    private $warehouseRepository;

    public function __construct(
        WarehouseRepository $warehouseRepository,
        private readonly EntitlementService $entitlements
    )
    {
        $this->warehouseRepository = $warehouseRepository;
    }

    public function index(Request $request): WarehouseCollection
    {
        $perPage = getPageSize($request);
        $warehousesQuery = $this->warehouseRepository;
        if ($storeId = $this->currentStoreId()) {
            $warehousesQuery->where('store_id', $storeId);
        }
        $canManageWarehouses = $request->user()?->can('manage_warehouses') ?? false;
        if ($request->boolean('for_pos') && ($restricted = $this->restrictedWarehouseId()) !== null) {
            $warehousesQuery->where('id', $restricted);
        }
        if (! ($request->boolean('include_inactive') && $canManageWarehouses)) {
            $warehousesQuery->where('is_active', true);
        }
        $warehouses = $warehousesQuery->paginate($perPage);
        WarehouseResource::usingWithCollection();

        return new WarehouseCollection($warehouses);
    }

    /**
     * @throws ValidatorException
     */
    public function store(CreateWarehouseRequest $request): WarehouseResource
    {
        $input = $request->all();
        $input['store_id'] = $this->requireCurrentStoreId();
        $input['is_active'] = $input['is_active'] ?? true;
        $warehouse = $this->entitlements->withinResourceLimit(
            $this->requireCurrentOrganizationId(),
            EntitlementService::RESOURCE_WAREHOUSES,
            fn () => $this->warehouseRepository->create($input)
        );

        return new WarehouseResource($warehouse);
    }

    public function warehouseDetails($id)
    {
        $this->authorizeWarehouseAccess((int) $id);
        $warehouses = ManageStock::where('warehouse_id', $id)->with('product')->get();

        $products = [];

        foreach ($warehouses as $warehouse) {
            $products[] = $warehouse->prepareWarehouseAttributes();
        }

        return $this->sendResponse($products, 'Products Retrived Successfully');
    }

    public function show($id): WarehouseResource
    {
        $warehouse = $this->warehouseRepository->find($id);
        $this->authorizeStoreOwnership($warehouse);

        return new WarehouseResource($warehouse);
    }

    /**
     * @throws ValidatorException
     */
    public function update(UpdateWarehouseRequest $request, $id): WarehouseResource
    {
        $existing = $this->warehouseRepository->find($id);
        $this->authorizeStoreOwnership($existing);
        $input = $request->all();

        $warehouse = DB::transaction(function () use ($existing, $input, $id) {
            $isBeingDisabled = array_key_exists('is_active', $input)
                && ! filter_var($input['is_active'], FILTER_VALIDATE_BOOLEAN);

            if ($isBeingDisabled) {
                if (POSRegister::where('warehouse_id', $existing->id)->whereNull('closed_at')->exists()) {
                    abort(422, 'No puedes desactivar esta bodega mientras tenga turnos de caja abiertos.');
                }

                $otherActive = Warehouse::where('store_id', $existing->store_id)
                    ->active()->where('id', '<>', $existing->id)->orderBy('id')->first();
                if (! $otherActive) {
                    abort(422, 'No se puede desactivar la última bodega activa de la tienda.');
                }

                if ((int) getSettingValue('default_warehouse') === (int) $existing->id) {
                    Setting::updateOrCreate(
                        ['store_id' => $existing->store_id, 'key' => 'default_warehouse'],
                        ['value' => (string) $otherActive->id]
                    );
                }

                CatalogSetting::where('store_id', $existing->store_id)
                    ->where('warehouse_id', $existing->id)
                    ->update(['warehouse_id' => $otherActive->id]);
            }

            return $this->warehouseRepository->update($input, $id);
        });

        return new WarehouseResource($warehouse);
    }

    public function destroy($id): JsonResponse
    {
        $this->authorizeStoreOwnership($this->warehouseRepository->find($id));
        if (getSettingValue('default_warehouse') == $id) {
            return $this->SendError(__('messages.error.default_warehouse_cant_delete'));
        }

        $useWarehouse = $this->warehouseRepository->warehouseCanDelete($id);
        if ($useWarehouse) {
            return $this->sendError(__('messages.error.warehouse_cant_delete'));
        }
        $this->warehouseRepository->delete($id);

        return $this->sendSuccess('Warehouse deleted successfully');
    }

    public function warehouseReport(Request $request)
    {
        // Resumen de las tarjetas del informe: cantidad y monto de cada
        // tipo de movimiento, con el mismo almacén y rango de fechas que
        // usan las tablas de abajo. Acotado a la tienda activa y, para un
        // vendedor, a su bodega.
        $request->validate([
            'start_date' => ['nullable', 'date_format:Y-m-d'],
            'end_date' => ['nullable', 'date_format:Y-m-d'],
        ]);

        $warehouseId = $request->get('warehouse_id');
        $warehouseId = ($warehouseId && $warehouseId !== 'null') ? (int) $warehouseId : null;
        if ($restricted = $this->restrictedWarehouseId()) {
            $warehouseId = $restricted;
        }
        $start = $request->get('start_date');
        $end = $request->get('end_date');

        $scoped = function (string $model) use ($warehouseId, $start, $end) {
            $query = $this->scopeQueryToCurrentStore($model::query());
            if ($warehouseId) {
                $query->where('warehouse_id', $warehouseId);
            }
            if ($start && $end) {
                $query->whereBetween('date', [$start, $end]);
            }

            return $query;
        };

        $report = [];
        foreach ([
            'sale' => [Sale::class, 'grand_total'],
            'purchase' => [Purchase::class, 'grand_total'],
            'sale_return' => [SaleReturn::class, 'grand_total'],
            'purchase_return' => [PurchaseReturn::class, 'grand_total'],
            'expense' => [Expense::class, 'amount'],
        ] as $key => [$model, $column]) {
            $totals = $scoped($model)
                ->selectRaw("COUNT(*) as total_count, COALESCE(SUM({$column}), 0) as total_amount")
                ->first();
            $report["{$key}_count"] = (int) ($totals->total_count ?? 0);
            $report["{$key}_total"] = round((float) ($totals->total_amount ?? 0), 2);
        }

        return $this->sendResponse($report, '');
    }
}
