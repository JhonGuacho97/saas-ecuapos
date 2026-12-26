<?php

namespace App\Services;

use App\Models\Customer;
use App\Models\ElectronicInvoice;
use App\Models\Sale;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Clientes vistos desde el negocio: cuánto compran, cuándo fue la última
 * vez y cuánto deben. Lo usa la lista de clientes y la ficha de cada uno.
 */
class CustomerDirectoryService
{
    public const FILTERS = ['all', 'debt', 'credit', 'new', 'inactive'];

    public function __construct(private readonly AccountsReceivableService $receivables) {}

    public static function today(): Carbon
    {
        return Carbon::now('America/Guayaquil')->startOfDay();
    }

    /** Consumidor Final es un cliente del sistema: va aparte. */
    private function people(int $storeId): Builder
    {
        return Customer::query()->where('customers.store_id', $storeId)
            ->where(fn ($query) => $query->where('es_consumidor_final', false)->orWhereNull('es_consumidor_final'))
            ->where(fn ($query) => $query->where('tipo_identificacion', '!=', '07')->orWhereNull('tipo_identificacion'));
    }

    /** Saldo pendiente y vencido por cliente (solo los que deben algo). */
    public function debts(int $storeId, ?array $customerIds = null): array
    {
        $query = $this->receivables->outstandingQuery()
            ->whereIn('customer_id', Customer::query()->where('store_id', $storeId)->select('id'))
            ->with('customer:id,name,identification,phone,email');
        if ($customerIds !== null) {
            $query->whereIn('customer_id', $customerIds ?: [0]);
        }
        $debts = [];
        foreach ($query->get() as $sale) {
            $row = $this->receivables->serialize($sale);
            if ($row['balance'] <= 0) {
                continue;
            }
            $id = (int) $sale->customer_id;
            $debts[$id] ??= ['balance' => 0.0, 'overdue' => 0.0];
            $debts[$id]['balance'] += $row['balance'];
            if ($row['collection_status'] === 'overdue') {
                $debts[$id]['overdue'] += $row['balance'];
            }
        }

        return array_map(fn ($debt) => ['balance' => round($debt['balance'], 2), 'overdue' => round($debt['overdue'], 2)], $debts);
    }

    public function directory(int $storeId, array $options): array
    {
        $filter = in_array($options['filter'] ?? 'all', self::FILTERS, true) ? ($options['filter'] ?? 'all') : 'all';
        $search = trim((string) ($options['search'] ?? ''));
        $sort = in_array($options['sort'] ?? 'recent', ['recent', 'name', 'top'], true) ? ($options['sort'] ?? 'recent') : 'recent';
        $perPage = min(100, max(10, (int) ($options['per_page'] ?? 30)));
        $newSince = self::today()->subDays(30);
        $debts = $this->debts($storeId);

        $sales = fn () => DB::table('sales')->whereColumn('sales.customer_id', 'customers.id');
        $query = $this->people($storeId)
            ->select(['customers.id', 'customers.name', 'customers.identification', 'customers.tipo_identificacion', 'customers.phone',
                'customers.email', 'customers.city', 'customers.credit_enabled', 'customers.credit_limit', 'customers.created_at'])
            ->addSelect([
                'sales_count' => $sales()->selectRaw('COUNT(*)'),
                'total_spent' => $sales()->selectRaw('COALESCE(SUM(grand_total), 0)'),
                'last_sale_date' => $sales()->selectRaw('MAX(date)'),
            ])
            ->with('account:id,customer_id,is_active');

        if ($search !== '') {
            $like = '%'.str_replace(['%', '_'], ['\%', '\_'], $search).'%';
            $digits = preg_replace('/\D/', '', $search);
            $query->where(function ($inner) use ($like, $digits) {
                $inner->where('customers.name', 'like', $like)
                    ->orWhere('customers.identification', 'like', $like)
                    ->orWhere('customers.email', 'like', $like);
                if (strlen($digits) >= 3) {
                    $inner->orWhere('customers.phone', 'like', '%'.$digits.'%');
                }
            });
        }
        $this->applyFilter($query, $filter, array_keys($debts), $newSince);

        match ($sort) {
            'name' => $query->orderBy('customers.name'),
            'top' => $query->orderByDesc('total_spent')->orderBy('customers.name'),
            default => $query->orderByRaw('last_sale_date IS NULL')->orderByDesc('last_sale_date')->orderByDesc('customers.id'),
        };

        $page = $query->paginate($perPage);
        $today = self::today();
        $rows = collect($page->items())->map(function (Customer $customer) use ($debts, $today, $newSince) {
            $debt = $debts[$customer->id] ?? null;
            $last = $customer->last_sale_date ? Carbon::parse($customer->last_sale_date)->startOfDay() : null;

            return [
                'id' => $customer->id,
                'name' => $customer->name,
                'identification' => $customer->identification,
                'tipo_identificacion' => $customer->tipo_identificacion,
                'phone' => $customer->phone,
                'email' => $customer->email,
                'city' => $customer->city,
                'credit_enabled' => (bool) $customer->credit_enabled,
                'credit_limit' => round((float) $customer->credit_limit, 2),
                'sales_count' => (int) $customer->sales_count,
                'total_spent' => round((float) $customer->total_spent, 2),
                'last_sale_date' => $last?->toDateString(),
                'days_since_last_sale' => $last ? (int) $last->diffInDays($today) : null,
                'balance' => $debt['balance'] ?? 0,
                'overdue' => $debt['overdue'] ?? 0,
                'is_new' => $customer->created_at && $customer->created_at->gte($newSince),
                'has_catalog_account' => $customer->account !== null,
            ];
        });

        return [
            'data' => $rows,
            'meta' => ['current_page' => $page->currentPage(), 'last_page' => $page->lastPage(), 'total' => $page->total()],
            'counts' => $this->counts($storeId, array_keys($debts), $newSince),
            'totals' => [
                'receivable' => round(array_sum(array_column($debts, 'balance')), 2),
                'overdue' => round(array_sum(array_column($debts, 'overdue')), 2),
            ],
            'walk_in' => $this->walkIn($storeId),
        ];
    }

    private function applyFilter(Builder $query, string $filter, array $debtorIds, Carbon $newSince): void
    {
        match ($filter) {
            'debt' => $query->whereIn('customers.id', $debtorIds ?: [0]),
            'credit' => $query->where('customers.credit_enabled', true),
            'new' => $query->where('customers.created_at', '>=', $newSince->copy()->utc()),
            'inactive' => $query->whereNotExists(fn ($sub) => $sub->selectRaw('1')->from('sales')->whereColumn('sales.customer_id', 'customers.id')),
            default => null,
        };
    }

    private function counts(int $storeId, array $debtorIds, Carbon $newSince): array
    {
        $counts = [];
        foreach (self::FILTERS as $filter) {
            $query = $this->people($storeId);
            $this->applyFilter($query, $filter, $debtorIds, $newSince);
            $counts[$filter] = $query->count();
        }

        return $counts;
    }

    /** Lo vendido a Consumidor Final en los últimos 30 días. */
    private function walkIn(int $storeId): ?array
    {
        $ids = Customer::query()->where('store_id', $storeId)
            ->where(fn ($query) => $query->where('es_consumidor_final', true)->orWhere('tipo_identificacion', '07'))
            ->pluck('id');
        if ($ids->isEmpty()) {
            return null;
        }
        $since = self::today()->subDays(30)->toDateString();
        $row = DB::table('sales')->whereIn('customer_id', $ids)->whereDate('date', '>=', $since)
            ->selectRaw('COUNT(*) AS n, COALESCE(SUM(grand_total), 0) AS total')->first();

        return ['id' => (int) $ids->first(), 'sales_30d' => (int) $row->n, 'total_30d' => round((float) $row->total, 2)];
    }

    public function isWalkIn(Customer $customer): bool
    {
        return (bool) $customer->es_consumidor_final || $customer->tipo_identificacion === '07';
    }

    /** La ficha: datos, cifras, crédito y lo que más compra. */
    public function overview(Customer $customer): array
    {
        $sales = DB::table('sales')->where('customer_id', $customer->id);
        $stats = (clone $sales)->selectRaw('COUNT(*) AS n, COALESCE(SUM(grand_total), 0) AS total, MIN(date) AS first, MAX(date) AS last')->first();
        $since = self::today()->subDays(90)->toDateString();
        $recent = (clone $sales)->whereDate('date', '>=', $since)->selectRaw('COUNT(*) AS n, COALESCE(SUM(grand_total), 0) AS total')->first();
        $returns = (float) DB::table('sales_return')->where('customer_id', $customer->id)->sum('grand_total');
        $count = (int) $stats->n;
        $last = $stats->last ? Carbon::parse($stats->last)->startOfDay() : null;

        $topProducts = DB::table('sale_items')
            ->join('sales', 'sales.id', '=', 'sale_items.sale_id')
            ->leftJoin('products', 'products.id', '=', 'sale_items.product_id')
            ->where('sales.customer_id', $customer->id)
            ->groupBy('sale_items.product_id', 'products.name', 'products.code')
            ->selectRaw('sale_items.product_id, products.name, products.code, SUM(sale_items.quantity) AS qty, SUM(sale_items.sub_total) AS total, COUNT(DISTINCT sale_items.sale_id) AS times, MAX(sales.date) AS last_date')
            ->orderByDesc('times')->orderByDesc('qty')->limit(8)->get()
            ->map(fn ($row) => [
                'product_id' => (int) $row->product_id,
                'name' => $row->name ?? 'Producto eliminado',
                'code' => $row->code,
                'quantity' => round((float) $row->qty, 2),
                'total' => round((float) $row->total, 2),
                'times' => (int) $row->times,
                'last_date' => $row->last_date ? Carbon::parse($row->last_date)->toDateString() : null,
            ]);

        $customer->loadMissing('account:id,customer_id,is_active');

        return [
            'customer' => [
                'id' => $customer->id,
                'name' => $customer->name,
                'identification' => $customer->identification,
                'tipo_identificacion' => $customer->tipo_identificacion,
                'phone' => $customer->phone,
                'email' => $customer->email,
                'address' => $customer->address,
                'city' => $customer->city,
                'country' => $customer->country,
                'created_at' => $customer->created_at?->toDateString(),
                'is_walk_in' => $this->isWalkIn($customer),
                'has_catalog_account' => $customer->account !== null,
            ],
            'stats' => [
                'sales_count' => $count,
                'total_spent' => round((float) $stats->total, 2),
                'average_ticket' => $count ? round((float) $stats->total / $count, 2) : 0,
                'first_sale_date' => $stats->first ? Carbon::parse($stats->first)->toDateString() : null,
                'last_sale_date' => $last?->toDateString(),
                'days_since_last_sale' => $last ? (int) $last->diffInDays(self::today()) : null,
                'sales_90d' => (int) $recent->n,
                'total_90d' => round((float) $recent->total, 2),
                'returns_total' => round($returns, 2),
            ],
            'credit' => $this->receivables->customerProfile($customer),
            'top_products' => $topProducts,
            'can_delete' => ! $this->isWalkIn($customer) && $this->movementsCount($customer) === 0,
        ];
    }

    /** Las compras del cliente, de la más reciente a la más antigua. */
    public function purchases(Customer $customer, int $page, int $perPage = 15): array
    {
        $paginator = Sale::query()->where('customer_id', $customer->id)
            ->with('electronicInvoice')
            ->withCount('saleItems')
            ->orderByDesc('date')->orderByDesc('id')
            ->paginate($perPage, ['*'], 'page', $page);
        $ids = collect($paginator->items())->pluck('id');
        $balances = $this->receivables->outstandingQuery()->whereIn('sales.id', $ids->all() ?: [0])->get()
            ->mapWithKeys(fn (Sale $sale) => [$sale->id => $this->receivables->serialize($sale)['balance']]);

        return [
            'data' => collect($paginator->items())->map(function (Sale $sale) use ($balances) {
                $invoice = $sale->electronicInvoice;
                $authorized = $invoice && $invoice->estado === ElectronicInvoice::AUTORIZADA;

                return [
                    'id' => $sale->id,
                    'reference_code' => $sale->reference_code,
                    'document' => $invoice ? $invoice->numeroComprobante() : null,
                    'invoice_status' => $invoice ? ($authorized ? 'AUTORIZADA' : $invoice->estado) : null,
                    'date' => $sale->date ? Carbon::parse($sale->date)->toDateString() : null,
                    'grand_total' => round((float) $sale->grand_total, 2),
                    'items' => (int) $sale->sale_items_count,
                    'payment_status' => (int) $sale->payment_status,
                    'balance' => round((float) ($balances[$sale->id] ?? 0), 2),
                ];
            }),
            'meta' => ['current_page' => $paginator->currentPage(), 'last_page' => $paginator->lastPage(), 'total' => $paginator->total()],
        ];
    }

    /** Ventas, devoluciones, notas de crédito y proformas que se borrarían con el cliente. */
    public function movementsCount(Customer $customer): int
    {
        return DB::table('sales')->where('customer_id', $customer->id)->count()
            + DB::table('sales_return')->where('customer_id', $customer->id)->count()
            + DB::table('credit_notes')->where('customer_id', $customer->id)->count()
            + DB::table('quotations')->where('customer_id', $customer->id)->count();
    }

    public function findByIdentification(int $storeId, string $identification, ?int $exceptId = null): ?Customer
    {
        $identification = trim($identification);
        if ($identification === '') {
            return null;
        }

        return Customer::query()->where('store_id', $storeId)->where('identification', $identification)
            ->when($exceptId, fn ($query) => $query->whereKeyNot($exceptId))
            ->first(['id', 'name', 'identification']);
    }
}
