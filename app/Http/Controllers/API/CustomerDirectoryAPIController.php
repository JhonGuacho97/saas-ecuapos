<?php

namespace App\Http\Controllers\API;

use App\Http\Controllers\AppBaseController;
use App\Models\Customer;
use App\Services\CustomerDirectoryService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

/**
 * La lista de clientes con sus cifras, la ficha de cada uno y el aviso
 * de cliente repetido del formulario.
 */
class CustomerDirectoryAPIController extends AppBaseController
{
    public function __construct(private readonly CustomerDirectoryService $directory) {}

    public function index(Request $request): JsonResponse
    {
        $options = $request->validate([
            'search' => ['nullable', 'string', 'max:100'],
            'filter' => ['nullable', 'string', 'max:20'],
            'sort' => ['nullable', 'string', 'max:20'],
            'page' => ['nullable', 'integer', 'min:1'],
            'per_page' => ['nullable', 'integer', 'min:10', 'max:100'],
        ]);

        return response()->json($this->directory->directory($this->storeId(), $options) + [
            'can_view_receivable' => $this->canViewReceivable(),
        ]);
    }

    public function show(Customer $customer): JsonResponse
    {
        $this->authorizeStoreOwnership($customer);
        $user = Auth::user();

        return response()->json($this->directory->overview($customer) + [
            'permissions' => [
                'view_receivable' => $this->canViewReceivable(),
                'collect' => $user->can('collect_accounts_receivable'),
                'change_password' => $user->can('change_customer_passwords'),
            ],
        ]);
    }

    public function purchases(Request $request, Customer $customer): JsonResponse
    {
        $this->authorizeStoreOwnership($customer);

        return response()->json($this->directory->purchases($customer, max(1, (int) $request->input('page', 1))));
    }

    public function lookup(Request $request): JsonResponse
    {
        $data = $request->validate([
            'identification' => ['required', 'string', 'max:20'],
            'except' => ['nullable', 'integer'],
        ]);
        $customer = $this->directory->findByIdentification($this->storeId(), $data['identification'], $data['except'] ?? null);

        return response()->json(['exists' => (bool) $customer, 'customer' => $customer ? ['id' => $customer->id, 'name' => $customer->name] : null]);
    }

    private function canViewReceivable(): bool
    {
        $user = Auth::user();

        return $user->can('view_accounts_receivable') || $user->can('collect_accounts_receivable') || $user->can('manage_accounts_receivable');
    }

    private function storeId(): int
    {
        return (int) $this->requireCurrentStoreId();
    }
}
