<?php

namespace App\Services;

use App\Models\Purchase;
use App\Models\Supplier;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

/**
 * Proveedores vistos desde el negocio: cuánto se les compra, cuándo fue la
 * última compra, cuánto se les debe y a cuánto vienen los productos.
 */
class SupplierDirectoryService
{
    public const FILTERS = ['all', 'owe', 'recent', 'no_id', 'inactive'];

    public function __construct(private readonly PayablesService $payables) {}

    public static function today(): Carbon
    {
        return Carbon::now('America/Guayaquil')->startOfDay();
    }

    private function base(int $storeId): Builder
    {
        return Supplier::query()->where('suppliers.store_id', $storeId);
    }

    /** Lo que se le debe a cada proveedor (solo los que tienen deuda). */
    public function debts(int $storeId): array
    {
        $debts = [];
        foreach ($this->payables->overview($storeId)['suppliers'] as $row) {
            if ($row['owed'] > 0) {
                $debts[$row['id']] = ['owed' => $row['owed'], 'overdue' => $row['overdue'], 'next_due_date' => $row['next_due_date']];
            }
        }

        return $debts;
    }

    public function directory(int $storeId, array $options): array
    {
        $filter = in_array($options['filter'] ?? 'all', self::FILTERS, true) ? ($options['filter'] ?? 'all') : 'all';
        $sort = in_array($options['sort'] ?? 'recent', ['recent', 'name', 'top'], true) ? ($options['sort'] ?? 'recent') : 'recent';
        $search = trim((string) ($options['search'] ?? ''));
        $perPage = min(100, max(10, (int) ($options['per_page'] ?? 30)));
        $debts = $this->debts($storeId);
        $since = self::today()->subDays(90)->toDateString();

        $purchases = fn () => DB::table('purchases')->whereColumn('purchases.supplier_id', 'suppliers.id');
        $query = $this->base($storeId)
            ->select(['suppliers.id', 'suppliers.name', 'suppliers.trade_name', 'suppliers.identification', 'suppliers.tipo_identificacion',
                'suppliers.contact_name', 'suppliers.phone', 'suppliers.email', 'suppliers.city', 'suppliers.payment_terms_days', 'suppliers.created_at'])
            ->addSelect([
                'purchases_count' => $purchases()->selectRaw('COUNT(*)'),
                'total_bought' => $purchases()->selectRaw('COALESCE(SUM(grand_total), 0)'),
                'last_purchase_date' => $purchases()->selectRaw('MAX(date)'),
            ]);

        if ($search !== '') {
            $like = '%'.str_replace(['%', '_'], ['\%', '\_'], $search).'%';
            $digits = preg_replace('/\D/', '', $search);
            $query->where(function ($inner) use ($like, $digits) {
                $inner->where('suppliers.name', 'like', $like)
                    ->orWhere('suppliers.trade_name', 'like', $like)
                    ->orWhere('suppliers.contact_name', 'like', $like)
                    ->orWhere('suppliers.email', 'like', $like)
                    ->orWhere('suppliers.identification', 'like', $like);
                if (strlen($digits) >= 3) {
                    $inner->orWhere('suppliers.phone', 'like', '%'.$digits.'%');
                }
            });
        }
        $this->applyFilter($query, $filter, array_keys($debts), $since);

        match ($sort) {
            'name' => $query->orderBy('suppliers.name'),
            'top' => $query->orderByDesc('total_bought')->orderBy('suppliers.name'),
            default => $query->orderByRaw('last_purchase_date IS NULL')->orderByDesc('last_purchase_date')->orderByDesc('suppliers.id'),
        };

        $page = $query->paginate($perPage);
        $today = self::today();
        $rows = collect($page->items())->map(function (Supplier $supplier) use ($debts, $today) {
            $last = $supplier->last_purchase_date ? Carbon::parse($supplier->last_purchase_date)->startOfDay() : null;
            $debt = $debts[$supplier->id] ?? null;

            return [
                'id' => $supplier->id,
                'name' => $supplier->name,
                'trade_name' => $supplier->trade_name,
                'identification' => $supplier->identification,
                'tipo_identificacion' => $supplier->tipo_identificacion,
                'contact_name' => $supplier->contact_name,
                'phone' => $supplier->phone,
                'email' => $supplier->email,
                'city' => $supplier->city,
                'payment_terms_days' => $supplier->payment_terms_days,
                'purchases_count' => (int) $supplier->purchases_count,
                'total_bought' => round((float) $supplier->total_bought, 2),
                'last_purchase_date' => $last?->toDateString(),
                'days_since_last_purchase' => $last ? (int) $last->diffInDays($today) : null,
                'owed' => $debt['owed'] ?? 0,
                'overdue' => $debt['overdue'] ?? 0,
                'created_days_ago' => $supplier->created_at ? (int) $supplier->created_at->copy()->startOfDay()->diffInDays($today) : null,
            ];
        });

        $recent = DB::table('purchases')->whereIn('supplier_id', $this->base($storeId)->select('id'))->whereDate('date', '>=', $since)
            ->selectRaw('COUNT(*) AS n, COALESCE(SUM(grand_total), 0) AS total')->first();
        $weekEnd = self::today()->addDays(7)->toDateString();
        $dueSoon = collect($debts)->filter(fn ($debt) => $debt['next_due_date'] && $debt['next_due_date'] <= $weekEnd && $debt['overdue'] <= 0);

        return [
            'data' => $rows,
            'meta' => ['current_page' => $page->currentPage(), 'last_page' => $page->lastPage(), 'total' => $page->total()],
            'counts' => $this->counts($storeId, array_keys($debts), $since),
            'totals' => [
                'owed' => round(array_sum(array_column($debts, 'owed')), 2),
                'overdue' => round(array_sum(array_column($debts, 'overdue')), 2),
                'owed_suppliers' => count($debts),
                'due_soon' => round($dueSoon->sum('owed'), 2),
                'due_soon_suppliers' => $dueSoon->count(),
                'purchases_90d' => (int) $recent->n,
                'bought_90d' => round((float) $recent->total, 2),
            ],
        ];
    }

    private function applyFilter(Builder $query, string $filter, array $debtorIds, string $since): void
    {
        match ($filter) {
            'owe' => $query->whereIn('suppliers.id', $debtorIds ?: [0]),
            'recent' => $query->whereExists(fn ($sub) => $sub->selectRaw('1')->from('purchases')->whereColumn('purchases.supplier_id', 'suppliers.id')->whereDate('purchases.date', '>=', $since)),
            'no_id' => $query->where(fn ($inner) => $inner->whereNull('suppliers.identification')->orWhere('suppliers.identification', '')),
            'inactive' => $query->whereNotExists(fn ($sub) => $sub->selectRaw('1')->from('purchases')->whereColumn('purchases.supplier_id', 'suppliers.id')),
            default => null,
        };
    }

    private function counts(int $storeId, array $debtorIds, string $since): array
    {
        $counts = [];
        foreach (self::FILTERS as $filter) {
            $query = $this->base($storeId);
            $this->applyFilter($query, $filter, $debtorIds, $since);
            $counts[$filter] = $query->count();
        }

        return $counts;
    }

    /** La ficha: datos, cifras, deuda y lo que se le compra. */
    public function overview(Supplier $supplier): array
    {
        $purchases = DB::table('purchases')->where('supplier_id', $supplier->id);
        $stats = (clone $purchases)->selectRaw('COUNT(*) AS n, COALESCE(SUM(grand_total), 0) AS total, MIN(date) AS first, MAX(date) AS last')->first();
        $recent = (clone $purchases)->whereDate('date', '>=', self::today()->subDays(90)->toDateString())->selectRaw('COALESCE(SUM(grand_total), 0) AS total')->value('total');
        $count = (int) $stats->n;
        $first = $stats->first ? Carbon::parse($stats->first)->startOfDay() : null;
        $last = $stats->last ? Carbon::parse($stats->last)->startOfDay() : null;
        $statement = $this->payables->statement($supplier);
        $pending = collect($statement['purchases'])->filter(fn ($purchase) => $purchase['left'] > 0)->values();
        $lastPurchase = Purchase::query()->where('supplier_id', $supplier->id)->orderByDesc('date')->orderByDesc('id')->first();

        return [
            'supplier' => $this->serialize($supplier),
            'stats' => [
                'purchases_count' => $count,
                'total_bought' => round((float) $stats->total, 2),
                'total_90d' => round((float) $recent, 2),
                'average' => $count ? round((float) $stats->total / $count, 2) : 0,
                'every_days' => $count > 1 && $first && $last ? round($first->diffInDays($last) / ($count - 1), 2) : null,
                'first_purchase_date' => $first?->toDateString(),
                'last_purchase_date' => $last?->toDateString(),
                'days_since_last_purchase' => $last ? (int) $last->diffInDays(self::today()) : null,
            ],
            'payables' => [
                'owed' => $statement['owed'],
                'overdue' => $statement['overdue'],
                'credit' => $statement['credit'],
                'pending' => $pending,
            ],
            'last_purchase' => $lastPurchase ? [
                'id' => $lastPurchase->id,
                'reference_code' => $lastPurchase->reference_code,
                'date' => Carbon::parse($lastPurchase->date)->toDateString(),
                'total' => round((float) $lastPurchase->grand_total, 2),
                'payment_status' => $lastPurchase->payment_status,
                'due_date' => $lastPurchase->payment_due_date ? Carbon::parse($lastPurchase->payment_due_date)->toDateString() : null,
            ] : null,
            'products' => $this->products($supplier),
            'can_delete' => $this->movementsCount($supplier) === 0,
        ];
    }

    public function serialize(Supplier $supplier): array
    {
        return [
            'id' => $supplier->id,
            'name' => $supplier->name,
            'trade_name' => $supplier->trade_name,
            'identification' => $supplier->identification,
            'tipo_identificacion' => $supplier->tipo_identificacion,
            'contact_name' => $supplier->contact_name,
            'phone' => $supplier->phone,
            'email' => $supplier->email,
            'address' => $supplier->address,
            'city' => $supplier->city,
            'country' => $supplier->country,
            'payment_terms_days' => $supplier->payment_terms_days,
            'bank_name' => $supplier->bank_name,
            'bank_account_type' => $supplier->bank_account_type,
            'bank_account_number' => $supplier->bank_account_number,
            'created_at' => $supplier->created_at?->toDateString(),
        ];
    }

    /**
     * Productos que se le compran, con el último costo por unidad y cuánto
     * cambió contra la compra anterior de ese mismo producto.
     */
    public function products(Supplier $supplier, int $limit = 30): array
    {
        $rows = DB::table('purchase_items')
            ->join('purchases', 'purchases.id', '=', 'purchase_items.purchase_id')
            ->leftJoin('products', 'products.id', '=', 'purchase_items.product_id')
            ->leftJoin('variation_products', 'variation_products.product_id', '=', 'purchase_items.product_id')
            ->leftJoin('variation_types', 'variation_types.id', '=', 'variation_products.variation_type_id')
            ->where('purchases.supplier_id', $supplier->id)
            ->orderByDesc('purchases.date')->orderByDesc('purchases.id')
            ->limit(3000)
            ->get(['purchase_items.product_id', 'products.name', 'products.code', 'variation_types.name AS variant', 'purchase_items.quantity', 'purchase_items.sub_total', 'purchases.id AS purchase_id', 'purchases.date']);

        $products = [];
        foreach ($rows as $row) {
            $id = (int) $row->product_id;
            $quantity = (float) $row->quantity;
            $unit = $quantity > 0 ? round((float) $row->sub_total / $quantity, 4) : null;
            if (! isset($products[$id])) {
                $products[$id] = [
                    'product_id' => $id, 'name' => $row->name ?? 'Producto eliminado', 'code' => $row->code, 'variant' => $row->variant,
                    'last_cost' => $unit, 'previous_cost' => null, 'last_date' => Carbon::parse($row->date)->toDateString(),
                    'quantity' => 0.0, 'total' => 0.0, 'purchases' => [],
                ];
            } elseif ($products[$id]['previous_cost'] === null && ! isset($products[$id]['purchases'][$row->purchase_id])) {
                $products[$id]['previous_cost'] = $unit;
            }
            $products[$id]['quantity'] += $quantity;
            $products[$id]['total'] += (float) $row->sub_total;
            $products[$id]['purchases'][$row->purchase_id] = true;
        }

        return collect($products)->map(function ($product) {
            $change = $product['last_cost'] !== null && $product['previous_cost'] !== null ? round($product['last_cost'] - $product['previous_cost'], 2) : null;

            return [
                'product_id' => $product['product_id'],
                'name' => $product['name'],
                'code' => $product['code'],
                'variant' => $product['variant'],
                'last_cost' => $product['last_cost'] === null ? null : round($product['last_cost'], 2),
                'change' => $change,
                'change_percent' => $change !== null && $product['previous_cost'] > 0 ? round($change / $product['previous_cost'] * 100, 1) : null,
                'times' => count($product['purchases']),
                'quantity' => round($product['quantity'], 2),
                'total' => round($product['total'], 2),
                'last_date' => $product['last_date'],
            ];
        })->sortByDesc(fn ($product) => [$product['times'], $product['total']])->values()->take($limit)->all();
    }

    /** Compras del proveedor, de la más reciente a la más antigua. */
    public function purchases(Supplier $supplier, int $page, int $perPage = 15): array
    {
        $paginator = Purchase::query()->where('supplier_id', $supplier->id)->withCount('purchaseItems')
            ->orderByDesc('date')->orderByDesc('id')->paginate($perPage, ['*'], 'page', $page);

        return [
            'data' => collect($paginator->items())->map(fn (Purchase $purchase) => [
                'id' => $purchase->id,
                'reference_code' => $purchase->reference_code,
                'date' => Carbon::parse($purchase->date)->toDateString(),
                'total' => round((float) $purchase->grand_total, 2),
                'items' => (int) $purchase->purchase_items_count,
                'payment_status' => $purchase->payment_status,
                'paid_amount' => $purchase->paid_amount === null ? null : round((float) $purchase->paid_amount, 2),
                'due_date' => $purchase->payment_due_date ? Carbon::parse($purchase->payment_due_date)->toDateString() : null,
            ]),
            'meta' => ['current_page' => $paginator->currentPage(), 'last_page' => $paginator->lastPage(), 'total' => $paginator->total()],
        ];
    }

    /** Compras, devoluciones y pagos que se perderían con el proveedor. */
    public function movementsCount(Supplier $supplier): int
    {
        return DB::table('purchases')->where('supplier_id', $supplier->id)->count()
            + DB::table('purchases_return')->where('supplier_id', $supplier->id)->count()
            + DB::table('purchase_payments')->where('supplier_id', $supplier->id)->count();
    }

    public function findByIdentification(int $storeId, string $identification, ?int $exceptId = null): ?Supplier
    {
        $identification = trim($identification);
        if ($identification === '') {
            return null;
        }

        return Supplier::query()->where('store_id', $storeId)->where('identification', $identification)
            ->when($exceptId, fn ($query) => $query->whereKeyNot($exceptId))
            ->first(['id', 'name', 'identification']);
    }
}
