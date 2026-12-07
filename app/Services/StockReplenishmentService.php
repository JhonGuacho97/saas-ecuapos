<?php

namespace App\Services;

use App\Models\BaseUnit;
use App\Models\Purchase;
use Carbon\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Cuánto pedir de cada producto según su ritmo de venta.
 *
 * La demanda se calcula por MODELO (main_product): en una zapatería cada
 * talla vende 1 o 2 pares cada tanto, y calcular talla por talla da números
 * sueltos. Se suma lo vendido de todas las tallas, se saca cuánto hace
 * falta para cubrir los días pedidos y eso se reparte según qué tallas se
 * venden más (la "curva de tallas"). Un producto sin tallas es un modelo
 * de una sola fila, así que el mismo cálculo sirve para cualquier negocio.
 *
 * Lo que ya está pedido (compras «Ordenada» o «Pendiente») cuenta como si
 * estuviera en stock para no volver a pedirlo.
 */
class StockReplenishmentService
{
    /** Días de stock por debajo de los cuales un producto "se acaba pronto". */
    public const SOON_DAYS = 7;

    /** Peso que se le da a cada talla aunque no haya vendido en el período. */
    private const SMOOTHING = 0.5;

    /**
     * @param  array{search?:string,category_id?:int,brand_id?:int,supplier_id?:int|string}  $filters
     * @return array{groups: array<int, array>, counts: array<string,int>, summary: array<string,float|int>, period: array, options: array}
     */
    public function analyze(int $warehouseId, ?int $storeId, int $days, int $cover, array $filters = []): array
    {
        $end = Carbon::now('America/Guayaquil')->startOfDay();
        $start = $end->copy()->subDays($days - 1);

        $stocks = DB::table('manage_stocks')
            ->join('products', 'products.id', '=', 'manage_stocks.product_id')
            ->leftJoin('main_products', 'main_products.id', '=', 'products.main_product_id')
            ->leftJoin('product_categories', 'product_categories.id', '=', 'products.product_category_id')
            ->leftJoin('brands', 'brands.id', '=', 'products.brand_id')
            ->where('manage_stocks.warehouse_id', $warehouseId)
            ->when($storeId, fn ($query) => $query->where('products.store_id', $storeId))
            ->where(fn ($query) => $query->whereNull('products.is_kit')->orWhere('products.is_kit', false))
            ->when(! empty($filters['category_id']), fn ($query) => $query->where('products.product_category_id', (int) $filters['category_id']))
            ->when(! empty($filters['brand_id']), fn ($query) => $query->where('products.brand_id', (int) $filters['brand_id']))
            ->select([
                'products.id as product_id',
                'products.main_product_id',
                'products.name',
                'products.code',
                'products.product_code',
                'products.product_cost',
                'products.stock_alert',
                'products.product_unit',
                'main_products.name as model_name',
                'product_categories.name as category_name',
                'brands.name as brand_name',
                'manage_stocks.quantity as stock',
            ])
            ->get();

        $productIds = $stocks->pluck('product_id')->all();
        $sold = $this->netSold($productIds, $warehouseId, $start, $end);
        $onWay = $this->onWay($productIds, $warehouseId);
        $suppliers = $this->lastSuppliers($productIds);
        $labels = $this->variationLabels($productIds);
        $units = BaseUnit::query()->pluck('name', 'id');

        $groups = [];
        foreach ($stocks->groupBy(fn ($row) => $row->main_product_id ?: 'p'.$row->product_id) as $key => $rows) {
            $groups[] = $this->buildGroup((string) $key, $rows, $sold, $onWay, $suppliers, $labels, $units, $days, $cover);
        }

        // Opciones de los filtros: proveedores que aparecen en esta lista
        // y marcas que usa la tienda.
        $options = [
            'suppliers' => collect($groups)->pluck('supplier')->filter()->unique('id')->sortBy('name', SORT_NATURAL | SORT_FLAG_CASE)->values()->all(),
            'brands' => DB::table('products')
                ->join('brands', 'brands.id', '=', 'products.brand_id')
                ->when($storeId, fn ($query) => $query->where('products.store_id', $storeId))
                ->distinct()
                ->orderBy('brands.name')
                ->get(['brands.id', 'brands.name'])
                ->map(fn ($brand) => ['id' => (int) $brand->id, 'name' => (string) $brand->name])
                ->all(),
        ];

        $search = mb_strtolower(trim((string) ($filters['search'] ?? '')));
        $supplierFilter = $filters['supplier_id'] ?? null;
        $groups = array_values(array_filter($groups, function (array $group) use ($search, $supplierFilter) {
            if ($supplierFilter === 'none' && $group['supplier'] !== null) {
                return false;
            }
            if ($supplierFilter && $supplierFilter !== 'none' && (int) ($group['supplier']['id'] ?? 0) !== (int) $supplierFilter) {
                return false;
            }
            if ($search === '') {
                return true;
            }
            foreach ($group['items'] as $item) {
                $haystack = mb_strtolower($group['name'].' '.$item['name'].' '.$item['code'].' '.$item['product_code'].' '.$item['label']);
                if (str_contains($haystack, $search)) {
                    return true;
                }
            }

            return false;
        }));

        return [
            'groups' => $groups,
            'counts' => $this->counts($groups),
            'summary' => $this->summary($groups),
            'order_suppliers' => self::orderSuppliers($groups),
            'period' => ['start_date' => $start->toDateString(), 'end_date' => $end->toDateString(), 'days' => $days, 'cover' => $cover],
            'options' => $options,
        ];
    }

    /**
     * Reparte lo que hace falta del modelo entre sus tallas.
     *
     * @param  array<int, array{stock: float, sold: float, stock_alert?: float, on_way?: float}>  $items
     * @return array{need: int, daily: float, suggestions: array<int, int>}
     */
    public static function suggest(array $items, int $days, int $cover): array
    {
        $totalSold = array_sum(array_map(fn ($item) => max(0, (float) $item['sold']), $items));
        $daily = $days > 0 ? $totalSold / $days : 0.0;
        $need = (int) ceil(round($daily * $cover, 6));

        // Metas por talla que suman exactamente "need" (resto mayor).
        $weights = [];
        foreach ($items as $index => $item) {
            $weights[$index] = max(0, (float) $item['sold']) + self::SMOOTHING;
        }
        $weightSum = array_sum($weights) ?: 1;
        $targets = [];
        $remainders = [];
        foreach ($weights as $index => $weight) {
            $exact = $need * $weight / $weightSum;
            $targets[$index] = (int) floor($exact);
            $remainders[$index] = $exact - $targets[$index];
        }
        $missing = $need - array_sum($targets);
        arsort($remainders);
        foreach (array_keys($remainders) as $index) {
            if ($missing-- <= 0) {
                break;
            }
            $targets[$index]++;
        }

        $suggestions = [];
        foreach ($items as $index => $item) {
            $onWay = max(0, (float) ($item['on_way'] ?? 0));
            $stock = max(0, (float) $item['stock']) + $onWay;
            $suggestion = $need > 0 ? max(0, (int) ceil(round($targets[$index] - $stock, 6))) : 0;
            if ($stock <= 0 && (float) $item['sold'] > 0) {
                // Una talla agotada que sí se vende: al menos una, para no
                // perder al cliente que la pide.
                $suggestion = max($suggestion, 1);
            }
            $minimum = (float) ($item['stock_alert'] ?? 0);
            if ($minimum > 0 && $stock <= $minimum) {
                // El mínimo que puso el negocio también se respeta.
                $suggestion = max($suggestion, (int) ceil(round($minimum - $stock, 6)));
            }
            $suggestions[$index] = $suggestion;
        }

        return ['need' => $need, 'daily' => $daily, 'suggestions' => $suggestions];
    }

    private function buildGroup(string $key, Collection $rows, array $sold, array $onWay, array $suppliers, array $labels, $units, int $days, int $cover): array
    {
        $items = $rows->map(fn ($row) => [
            'product_id' => (int) $row->product_id,
            'name' => (string) $row->name,
            'code' => (string) $row->code,
            'product_code' => (string) $row->product_code,
            'label' => $labels[$row->product_id] ?? '',
            'stock' => round((float) $row->stock, 4),
            'sold' => round((float) ($sold[$row->product_id] ?? 0), 4),
            'on_way' => round((float) ($onWay[$row->product_id] ?? 0), 4),
            'stock_alert' => round((float) ($row->stock_alert ?? 0), 4),
            'cost' => (float) $row->product_cost,
        ])->sortBy('label', SORT_NATURAL | SORT_FLAG_CASE)->values()->all();

        $result = self::suggest($items, $days, $cover);
        foreach ($items as $index => &$item) {
            $item['suggested'] = $result['suggestions'][$index];
            $item['out'] = $item['stock'] <= 0;
        }
        unset($item);

        $stock = array_sum(array_map(fn ($item) => max(0, $item['stock']), $items));
        $soldTotal = array_sum(array_column($items, 'sold'));
        $onWayTotal = array_sum(array_column($items, 'on_way'));
        $suggested = array_sum(array_column($items, 'suggested'));
        $coverage = $result['daily'] > 0 ? round($stock / $result['daily'], 1) : null;

        // El proveedor del modelo es el de su compra más reciente.
        $supplier = collect($items)
            ->map(fn ($item) => $suppliers[$item['product_id']] ?? null)
            ->filter()
            ->sortByDesc('sort_key')
            ->first();

        $first = $rows->first();
        $hasVariants = count(array_filter($items, fn ($item) => $item['label'] !== '')) > 0;

        return [
            'key' => $key,
            'name' => (string) ($first->model_name ?: $first->name),
            'category' => $first->category_name ?: 'Sin categoría',
            'brand' => $first->brand_name,
            'unit_name' => $units->get($first->product_unit, ''),
            'supplier' => $supplier ? ['id' => $supplier['id'], 'name' => $supplier['name']] : null,
            'has_variants' => $hasVariants,
            'stock' => round($stock, 4),
            'sold' => round($soldTotal, 4),
            'on_way' => round($onWayTotal, 4),
            'daily' => round($result['daily'], 4),
            'need' => $result['need'],
            'coverage_days' => $coverage,
            'suggested' => $suggested,
            'suggested_cost' => round(array_sum(array_map(fn ($item) => $item['suggested'] * $item['cost'], $items)), 2),
            'stock_cost' => round(array_sum(array_map(fn ($item) => max(0, $item['stock']) * $item['cost'], $items)), 2),
            'flags' => [
                'to_order' => $suggested > 0,
                'out_demand' => count(array_filter($items, fn ($item) => $item['stock'] <= 0 && $item['sold'] > 0)) > 0,
                'soon' => $coverage !== null && $stock > 0 && $coverage < self::SOON_DAYS,
                'below_min' => count(array_filter($items, fn ($item) => $item['stock_alert'] > 0 && $item['stock'] <= $item['stock_alert'])) > 0,
                'idle' => $soldTotal <= 0 && $stock > 0,
                'on_way' => $onWayTotal > 0,
            ],
            'items' => $items,
        ];
    }

    /** Unidades vendidas menos devueltas en el período, por producto. */
    private function netSold(array $productIds, int $warehouseId, Carbon $start, Carbon $end): array
    {
        if (! $productIds) {
            return [];
        }
        $sales = DB::table('sale_items')
            ->join('sales', 'sales.id', '=', 'sale_items.sale_id')
            ->where('sales.warehouse_id', $warehouseId)
            ->whereBetween('sales.date', [$start->toDateString(), $end->toDateString()])
            ->whereIn('sale_items.product_id', $productIds)
            ->groupBy('sale_items.product_id')
            ->selectRaw('sale_items.product_id, SUM(sale_items.quantity) as quantity')
            ->pluck('quantity', 'product_id');
        $returns = DB::table('sale_return_items')
            ->join('sales_return', 'sales_return.id', '=', 'sale_return_items.sale_return_id')
            ->where('sales_return.warehouse_id', $warehouseId)
            ->whereBetween('sales_return.date', [$start->toDateString(), $end->toDateString()])
            ->whereIn('sale_return_items.product_id', $productIds)
            ->groupBy('sale_return_items.product_id')
            ->selectRaw('sale_return_items.product_id, SUM(sale_return_items.quantity) as quantity')
            ->pluck('quantity', 'product_id');

        $net = [];
        foreach ($sales as $productId => $quantity) {
            $net[$productId] = max(0, (float) $quantity - (float) ($returns[$productId] ?? 0));
        }

        return $net;
    }

    /** Unidades de compras «Ordenada» o «Pendiente» de la bodega, por producto. */
    private function onWay(array $productIds, int $warehouseId): array
    {
        if (! $productIds) {
            return [];
        }

        return DB::table('purchase_items')
            ->join('purchases', 'purchases.id', '=', 'purchase_items.purchase_id')
            ->where('purchases.warehouse_id', $warehouseId)
            ->whereIn('purchases.status', [Purchase::PENDING, Purchase::ORDERED])
            ->whereIn('purchase_items.product_id', $productIds)
            ->groupBy('purchase_items.product_id')
            ->selectRaw('purchase_items.product_id, SUM(purchase_items.quantity) as quantity')
            ->pluck('quantity', 'product_id')
            ->map(fn ($quantity) => (float) $quantity)
            ->all();
    }

    /** Proveedor de la última compra de cada producto. */
    private function lastSuppliers(array $productIds): array
    {
        if (! $productIds) {
            return [];
        }
        $rows = DB::table('purchase_items')
            ->join('purchases', 'purchases.id', '=', 'purchase_items.purchase_id')
            ->join('suppliers', 'suppliers.id', '=', 'purchases.supplier_id')
            ->whereIn('purchase_items.product_id', $productIds)
            ->orderByDesc('purchases.date')
            ->orderByDesc('purchases.id')
            ->get(['purchase_items.product_id', 'suppliers.id', 'suppliers.name', 'purchases.date', 'purchases.id as purchase_id']);

        $result = [];
        foreach ($rows as $row) {
            $result[$row->product_id] ??= [
                'id' => (int) $row->id,
                'name' => (string) $row->name,
                'sort_key' => $row->date.'#'.str_pad((string) $row->purchase_id, 12, '0', STR_PAD_LEFT),
            ];
        }

        return $result;
    }

    /** Talla/variante de cada producto ("Talla 38"). */
    private function variationLabels(array $productIds): array
    {
        if (! $productIds) {
            return [];
        }

        return DB::table('variation_products')
            ->join('variation_types', 'variation_types.id', '=', 'variation_products.variation_type_id')
            ->whereIn('variation_products.product_id', $productIds)
            ->pluck('variation_types.name', 'variation_products.product_id')
            ->all();
    }

    private function counts(array $groups): array
    {
        $counts = ['all' => count($groups), 'to_order' => 0, 'out_demand' => 0, 'soon' => 0, 'below_min' => 0, 'idle' => 0, 'on_way' => 0];
        foreach ($groups as $group) {
            foreach ($group['flags'] as $flag => $active) {
                if ($active) {
                    $counts[$flag]++;
                }
            }
        }

        return $counts;
    }

    private function summary(array $groups): array
    {
        $toOrder = array_filter($groups, fn ($group) => $group['flags']['to_order']);
        $idle = array_filter($groups, fn ($group) => $group['flags']['idle']);

        return [
            'to_order_units' => array_sum(array_column($toOrder, 'suggested')),
            'to_order_cost' => round(array_sum(array_column($toOrder, 'suggested_cost')), 2),
            'idle_cost' => round(array_sum(array_column($idle, 'stock_cost')), 2),
            'idle_units' => array_sum(array_column($idle, 'stock')),
            'on_way_units' => array_sum(array_column($groups, 'on_way')),
        ];
    }

    /** Lo que hay que pedir agrupado por proveedor («Sin proveedor» al final). */
    public static function orderSuppliers(array $groups): array
    {
        $result = [];
        foreach ($groups as $group) {
            if ($group['suggested'] <= 0) {
                continue;
            }
            $key = $group['supplier']['id'] ?? 'none';
            $result[$key] ??= ['id' => $group['supplier']['id'] ?? null, 'name' => $group['supplier']['name'] ?? 'Sin proveedor', 'models' => 0, 'units' => 0, 'cost' => 0.0];
            $result[$key]['models']++;
            $result[$key]['units'] += $group['suggested'];
            $result[$key]['cost'] = round($result[$key]['cost'] + $group['suggested_cost'], 2);
        }
        uasort($result, fn ($a, $b) => ($a['id'] === null) <=> ($b['id'] === null) ?: $b['cost'] <=> $a['cost']);

        return array_values($result);
    }

    /** Productos y cantidades para armar la orden de compra. */
    public static function orderItems(array $groups): array
    {
        $items = [];
        foreach ($groups as $group) {
            foreach ($group['items'] as $item) {
                if ($item['suggested'] > 0) {
                    $items[] = ['product_id' => $item['product_id'], 'quantity' => $item['suggested']];
                }
            }
        }

        return $items;
    }

    /** Lista para la pantalla: filtro rápido y orden. */
    public static function filterAndSort(array $groups, string $filter, string $sort): array
    {
        if ($filter !== 'all') {
            $groups = array_values(array_filter($groups, fn ($group) => ! empty($group['flags'][$filter])));
        }

        usort($groups, function (array $a, array $b) use ($sort) {
            return match ($sort) {
                'sold' => [$b['sold'], $a['name']] <=> [$a['sold'], $b['name']],
                'suggested' => [$b['suggested'], $a['name']] <=> [$a['suggested'], $b['name']],
                'name' => strnatcasecmp($a['name'], $b['name']),
                'stock_cost' => [$b['stock_cost'], $a['name']] <=> [$a['stock_cost'], $b['name']],
                default => self::urgency($a) <=> self::urgency($b) ?: strnatcasecmp($a['name'], $b['name']),
            };
        });

        return $groups;
    }

    /** Primero lo agotado que se vende, luego lo que dura menos días. */
    private static function urgency(array $group): array
    {
        return [
            $group['flags']['out_demand'] ? 0 : 1,
            $group['coverage_days'] ?? PHP_INT_MAX,
            -$group['suggested'],
            -$group['sold'],
        ];
    }
}
