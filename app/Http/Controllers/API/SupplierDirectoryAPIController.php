<?php

namespace App\Http\Controllers\API;

use App\Http\Controllers\AppBaseController;
use App\Models\Supplier;
use App\Services\SupplierDirectoryService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

/**
 * La lista de proveedores con sus cifras, la ficha de cada uno y el aviso
 * de proveedor repetido del formulario.
 */
class SupplierDirectoryAPIController extends AppBaseController
{
    public function __construct(private readonly SupplierDirectoryService $directory) {}

    public function index(Request $request): JsonResponse
    {
        $options = $request->validate([
            'search' => ['nullable', 'string', 'max:100'],
            'filter' => ['nullable', 'string', 'max:20'],
            'sort' => ['nullable', 'string', 'max:20'],
            'page' => ['nullable', 'integer', 'min:1'],
            'per_page' => ['nullable', 'integer', 'min:10', 'max:100'],
        ]);

        return response()->json($this->directory->directory($this->storeId(), $options) + ['permissions' => $this->permissions()]);
    }

    public function show(Supplier $supplier): JsonResponse
    {
        $this->authorizeStoreOwnership($supplier);

        return response()->json($this->directory->overview($supplier) + ['permissions' => $this->permissions()]);
    }

    public function purchases(Request $request, Supplier $supplier): JsonResponse
    {
        $this->authorizeStoreOwnership($supplier);

        return response()->json($this->directory->purchases($supplier, max(1, (int) $request->input('page', 1))));
    }

    public function lookup(Request $request): JsonResponse
    {
        $data = $request->validate([
            'identification' => ['required', 'string', 'max:20'],
            'except' => ['nullable', 'integer'],
        ]);
        $supplier = $this->directory->findByIdentification($this->storeId(), $data['identification'], $data['except'] ?? null);

        return response()->json(['exists' => (bool) $supplier, 'supplier' => $supplier ? ['id' => $supplier->id, 'name' => $supplier->name] : null]);
    }

    private function permissions(): array
    {
        $user = Auth::user();

        return ['purchase' => $user->can('manage_purchase')];
    }

    private function storeId(): int
    {
        return (int) $this->requireCurrentStoreId();
    }
}
