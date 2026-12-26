<?php

namespace App\Http\Controllers\API;

use App\Http\Controllers\AppBaseController;
use App\Http\Requests\CreateSupplierRequest;
use App\Http\Requests\UpdateSupplierRequest;
use App\Http\Resources\SupplierCollection;
use App\Http\Resources\SupplierResource;
use App\Imports\SupplierImport;
use App\Repositories\SupplierRepository;
use App\Services\SupplierDirectoryService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Maatwebsite\Excel\Facades\Excel;
use Prettus\Validator\Exceptions\ValidatorException;

/**
 * Class SupplierAPIController
 */
class SupplierAPIController extends AppBaseController
{
    /** @var SupplierRepository */
    private $supplierRepository;

    public function __construct(SupplierRepository $supplierRepository)
    {
        $this->supplierRepository = $supplierRepository;
    }

    public function index(Request $request): SupplierCollection
    {
        $perPage = getPageSize($request);
        $suppliersQuery = $this->supplierRepository;
        if ($storeId = $this->currentStoreId()) {
            $suppliersQuery->where('store_id', $storeId);
        }
        $suppliers = $suppliersQuery->paginate($perPage);
        SupplierResource::usingWithCollection();

        return new SupplierCollection($suppliers);
    }

    /**
     * @throws ValidatorException
     */
    public function store(CreateSupplierRequest $request): SupplierResource
    {
        $input = $request->all();
        $input['store_id'] = $input['store_id'] ?? $this->requireCurrentStoreId();
        $supplier = $this->supplierRepository->create($input);

        return new SupplierResource($supplier);
    }

    public function show($id): SupplierResource
    {
        $supplier = $this->supplierRepository->find($id);
        $this->authorizeStoreOwnership($supplier);

        return new SupplierResource($supplier);
    }

    /**
     * @throws ValidatorException
     */
    public function update(UpdateSupplierRequest $request, $id): SupplierResource
    {
        $this->authorizeStoreOwnership($this->supplierRepository->find($id));
        $input = $request->all();
        $supplier = $this->supplierRepository->update($input, $id);

        return new SupplierResource($supplier);
    }

    public function destroy($id): JsonResponse
    {
        $supplier = $this->supplierRepository->find($id);
        $this->authorizeStoreOwnership($supplier);
        // Borrar un proveedor borra en cascada sus compras y devoluciones:
        // si tiene alguna (o pagos), no se elimina.
        if (($movements = app(SupplierDirectoryService::class)->movementsCount($supplier)) > 0) {
            return $this->sendError("{$supplier->name} tiene {$movements} compra(s), devolución(es) o pago(s) registrados; no se puede eliminar para no perder ese historial.");
        }
        $this->supplierRepository->delete($id);

        return $this->sendSuccess('Supplier deleted successfully');
    }

    public function importSuppliers(Request $request): JsonResponse
    {
        Excel::import(new SupplierImport(), request()->file('file'));

        return $this->sendSuccess('Suppliers imported successfully');
    }
}
