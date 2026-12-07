<?php

namespace Tests\Feature;

use App\Exports\ReplenishmentOrderExport;
use App\Models\BaseUnit;
use App\Models\Brand;
use App\Models\Customer;
use App\Models\ManageStock;
use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\Product;
use App\Models\ProductCategory;
use App\Models\Purchase;
use App\Models\PurchaseItem;
use App\Models\SaaSPlan;
use App\Models\Sale;
use App\Models\SalesPayment;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\User;
use App\Models\Warehouse;
use App\Services\StockReplenishmentService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * Existencias → Qué pedir: cuánto pedir según el ritmo de venta, repartido
 * por tallas, con los filtros rápidos y el Excel por proveedor.
 */
class StockReplenishmentTest extends TestCase
{
    use DatabaseTransactions;

    public function test_reparte_lo_que_falta_segun_las_tallas_que_mas_se_venden(): void
    {
        // 18 pares en 60 días → 9 para 30 días; tiene 3 en tallas que venden poco.
        $items = [];
        foreach ([[0, 1], [1, 2], [0, 4], [1, 5], [0, 3], [1, 2], [0, 1]] as [$stock, $sold]) {
            $items[] = ['stock' => $stock, 'sold' => $sold];
        }

        $result = StockReplenishmentService::suggest($items, 60, 30);

        $this->assertSame(9, $result['need']);
        $this->assertEqualsWithDelta(0.3, $result['daily'], 0.0001);
        // Metas por talla [1,1,2,2,1,1,1] menos lo que ya hay; las agotadas
        // que se vendieron piden al menos una.
        $this->assertSame([1, 0, 2, 1, 1, 0, 1], $result['suggestions']);
    }

    public function test_sin_ventas_no_pide_salvo_que_tenga_minimo(): void
    {
        $result = StockReplenishmentService::suggest([
            ['stock' => 0, 'sold' => 0],
            ['stock' => 1, 'sold' => 0, 'stock_alert' => 5],
        ], 60, 30);

        $this->assertSame(0, $result['need']);
        $this->assertSame([0, 4], $result['suggestions']);
    }

    public function test_si_alcanza_no_pide_y_el_stock_negativo_cuenta_como_cero(): void
    {
        $covered = StockReplenishmentService::suggest([['stock' => 20, 'sold' => 10]], 60, 30);
        $this->assertSame([0], $covered['suggestions']);

        $negative = StockReplenishmentService::suggest([['stock' => -3, 'sold' => 10]], 60, 30);
        $this->assertSame([5], $negative['suggestions']);
    }

    public function test_la_pantalla_trae_sugeridos_filtros_y_proveedor(): void
    {
        [$store, $warehouse, $user, $headers] = $this->context();
        $supplier = $this->supplier($store, 'Distribuidora Andina');
        $fast = $this->product($store, $warehouse, 'Gaseosa 1 L', stock: 2, cost: 0.8);
        $idle = $this->product($store, $warehouse, 'Linterna', stock: 4, cost: 5);
        $out = $this->product($store, $warehouse, 'Agua 500 ml', stock: 0, cost: 0.3);
        $this->purchase($warehouse, $supplier, $fast, now()->subDays(80)->toDateString());
        $this->sale($warehouse, $store, [[$fast, 40], [$out, 6]], now()->subDays(10)->toDateString());
        $this->sale($warehouse, $store, [[$fast, 100]], now()->subDays(200)->toDateString());

        Sanctum::actingAs($user, ['*']);
        $response = $this->withHeaders($headers)
            ->getJson("/api/stock-replenishment?warehouse_id={$warehouse->id}&days=60&cover=30&filter=all&sort=urgency")
            ->assertOk();

        $this->assertSame(3, $response->json('counts.all'));
        $this->assertSame(2, $response->json('counts.to_order'));
        $this->assertSame(1, $response->json('counts.out_demand'));
        $this->assertSame(1, $response->json('counts.idle'));
        $this->assertSame(20.0, (float) $response->json('summary.idle_cost'));
        // Primero lo agotado que se vende.
        $this->assertSame('Agua 500 ml', $response->json('data.0.name'));
        $this->assertSame(3, $response->json('data.0.suggested'));

        $gaseosa = collect($response->json('data'))->firstWhere('name', 'Gaseosa 1 L');
        // 40 vendidas en 60 días (la venta de hace 200 días no cuenta) → 20 para 30 días, tiene 2.
        $this->assertSame(40.0, (float) $gaseosa['sold']);
        $this->assertSame(18, $gaseosa['suggested']);
        $this->assertEqualsWithDelta(3.0, $gaseosa['coverage_days'], 0.01);
        $this->assertSame('Distribuidora Andina', $gaseosa['supplier']['name']);
        $this->assertTrue($gaseosa['flags']['soon']);
        $this->assertSame([['id' => $supplier->id, 'name' => 'Distribuidora Andina']], $response->json('options.suppliers'));

        $filtered = $this->withHeaders($headers)
            ->getJson("/api/stock-replenishment?warehouse_id={$warehouse->id}&supplier_id={$supplier->id}")
            ->assertOk();
        $this->assertSame(['Gaseosa 1 L'], collect($filtered->json('data'))->pluck('name')->all());
        $this->assertSame(['Distribuidora Andina', 'Sin proveedor'], collect($response->json('order_suppliers'))->pluck('name')->all());
        $this->assertSame(18, $response->json('order_suppliers.0.units'));
        $this->assertNull($response->json('order_suppliers.1.id'));

        // Para la orden de compra: todo lo sugerido del proveedor, sin paginar.
        $order = $this->withHeaders($headers)
            ->getJson("/api/stock-replenishment?warehouse_id={$warehouse->id}&supplier_id={$supplier->id}&order_items=1&page[size]=5")
            ->assertOk();
        $this->assertSame([['product_id' => $fast->id, 'quantity' => 18]], $order->json('order_items'));

        $none = $this->withHeaders($headers)
            ->getJson("/api/stock-replenishment?warehouse_id={$warehouse->id}&supplier_id=none&search=agua")
            ->assertOk();
        $this->assertSame(['Agua 500 ml'], collect($none->json('data'))->pluck('name')->all());
    }

    public function test_el_excel_trae_una_hoja_por_proveedor_con_totales(): void
    {
        [$store, $warehouse, $user, $headers] = $this->context();
        $supplier = $this->supplier($store, 'Distribuidora Andina');
        $fast = $this->product($store, $warehouse, 'Gaseosa 1 L', stock: 2, cost: 0.8);
        $out = $this->product($store, $warehouse, 'Agua 500 ml', stock: 0, cost: 0.3);
        $this->purchase($warehouse, $supplier, $fast, now()->subDays(80)->toDateString());
        $this->sale($warehouse, $store, [[$fast, 40], [$out, 6]], now()->subDays(10)->toDateString());

        $analysis = app(StockReplenishmentService::class)->analyze($warehouse->id, $store->id, 60, 30);
        $book = (new ReplenishmentOrderExport($analysis, 'Tienda', 'Jhon Prueba', $warehouse->name))->build();

        $this->assertSame(['Resumen', 'Distribuidora Andina', 'Sin proveedor'], $book->getSheetNames());
        $summary = $book->getSheetByName('Resumen');
        $this->assertSame('Distribuidora Andina', $summary->getCell('A6')->getValue());
        $this->assertEqualsWithDelta(18, $summary->getCell('C6')->getCalculatedValue(), 0.001);
        $this->assertEqualsWithDelta(18 * 0.8 + 3 * 0.3, $summary->getCell('D8')->getCalculatedValue(), 0.001);

        $sheet = $book->getSheetByName('Distribuidora Andina');
        $this->assertSame('Gaseosa 1 L', $sheet->getCell('A6')->getValue());
        $this->assertSame('=G6*H6', $sheet->getCell('I6')->getValue());

        Sanctum::actingAs($user, ['*']);
        $url = $this->withHeaders($headers)
            ->getJson("/api/stock-replenishment-excel?warehouse_id={$warehouse->id}")
            ->assertOk()
            ->json('data.replenishment_excel_url');
        $filename = "pedido-sugerido-{$user->id}.xlsx";
        $this->assertStringEndsWith("/api/tenant-files/excel/{$filename}", $url);
        $path = "tenants/{$store->organization_id}/stores/{$store->id}/excel/{$filename}";
        $this->assertTrue(Storage::disk('tenant_private')->exists($path));
        $this->withHeaders($headers)->get("/api/tenant-files/excel/{$filename}")->assertOk();
        Storage::disk('tenant_private')->delete($path);
    }

    public function test_lo_que_ya_esta_en_camino_no_se_vuelve_a_pedir(): void
    {
        // Necesita 3; ya vienen 3 → no pide, aunque esté agotado.
        $covered = StockReplenishmentService::suggest([['stock' => 0, 'sold' => 6, 'on_way' => 3]], 60, 30);
        $this->assertSame([0], $covered['suggestions']);

        // Necesita 20; tiene 2 y vienen 10 → faltan 8.
        $partial = StockReplenishmentService::suggest([['stock' => 2, 'sold' => 40, 'on_way' => 10]], 60, 30);
        $this->assertSame([8], $partial['suggestions']);
    }

    public function test_una_orden_no_suma_stock_hasta_recibirla(): void
    {
        [$store, $warehouse, $user, $headers] = $this->context();
        $supplier = $this->supplier($store, 'Distribuidora Andina');
        $fast = $this->product($store, $warehouse, 'Gaseosa 1 L', stock: 2, cost: 0.8);
        $this->sale($warehouse, $store, [[$fast, 40]], now()->subDays(10)->toDateString());
        Sanctum::actingAs($user, ['*']);
        setPermissionsTeamId($store->id);
        $user->givePermissionTo(Permission::firstOrCreate(['name' => 'manage_purchase', 'guard_name' => 'web']));

        $id = $this->withHeaders($headers)
            ->postJson('/api/purchases', $this->purchasePayload($warehouse, $supplier, $fast, 10, Purchase::ORDERED))
            ->assertCreated()
            ->json('data.id');
        $this->assertSame(2.0, $this->stockOf($warehouse, $fast));

        // En «Qué pedir» cuenta como en camino: 20 necesarias − 2 − 10.
        $gaseosa = $this->withHeaders($headers)
            ->getJson("/api/stock-replenishment?warehouse_id={$warehouse->id}&filter=on_way")
            ->assertOk()
            ->json('data.0');
        $this->assertSame(10.0, (float) $gaseosa['on_way']);
        $this->assertSame(8, $gaseosa['suggested']);

        $this->withHeaders($headers)->postJson("/api/purchases/{$id}/receive")->assertOk();
        $this->assertSame(12.0, $this->stockOf($warehouse, $fast));
        $this->assertSame(Purchase::RECEIVED, (int) Purchase::find($id)->status);
        $this->withHeaders($headers)->postJson("/api/purchases/{$id}/receive")->assertUnprocessable();
    }

    public function test_cambiar_el_estado_al_editar_mueve_el_stock(): void
    {
        [$store, $warehouse, $user, $headers] = $this->context();
        $supplier = $this->supplier($store, 'Distribuidora Andina');
        $product = $this->product($store, $warehouse, 'Gaseosa 1 L', stock: 2, cost: 0.8);
        Sanctum::actingAs($user, ['*']);
        setPermissionsTeamId($store->id);
        $user->givePermissionTo(Permission::firstOrCreate(['name' => 'manage_purchase', 'guard_name' => 'web']));

        $id = $this->withHeaders($headers)
            ->postJson('/api/purchases', $this->purchasePayload($warehouse, $supplier, $product, 10, Purchase::ORDERED))
            ->assertCreated()
            ->json('data.id');
        $itemId = Purchase::find($id)->purchaseItems()->value('id');
        $edit = fn (float $quantity, int $status) => $this->withHeaders($headers)
            ->putJson("/api/purchases/{$id}", $this->purchasePayload($warehouse, $supplier, $product, $quantity, $status, $itemId));

        // Sigue en camino aunque cambie la cantidad.
        $edit(12, Purchase::ORDERED)->assertOk();
        $this->assertSame(2.0, $this->stockOf($warehouse, $product));
        // Llega: entra lo de la compra.
        $edit(12, Purchase::RECEIVED)->assertOk();
        $this->assertSame(14.0, $this->stockOf($warehouse, $product));
        // Recibida y con otra cantidad: ajusta la diferencia, como siempre.
        $edit(15, Purchase::RECEIVED)->assertOk();
        $this->assertSame(17.0, $this->stockOf($warehouse, $product));
        // Vuelve a «Ordenada»: sale lo que había sumado.
        $edit(15, Purchase::ORDERED)->assertOk();
        $this->assertSame(2.0, $this->stockOf($warehouse, $product));

        // Recibida y ya vendida en parte: no se puede volver a «Ordenada».
        $edit(15, Purchase::RECEIVED)->assertOk();
        ManageStock::where('warehouse_id', $warehouse->id)->where('product_id', $product->id)->update(['quantity' => 5]);
        $edit(15, Purchase::ORDERED)->assertUnprocessable();
        $this->assertSame(5.0, $this->stockOf($warehouse, $product));
        $this->assertSame(Purchase::RECEIVED, (int) Purchase::find($id)->status);
    }

    public function test_borrar_una_orden_en_camino_no_toca_el_stock(): void
    {
        [$store, $warehouse, $user, $headers] = $this->context();
        $supplier = $this->supplier($store, 'Distribuidora Andina');
        $product = $this->product($store, $warehouse, 'Gaseosa 1 L', stock: 2, cost: 0.8);
        Sanctum::actingAs($user, ['*']);
        setPermissionsTeamId($store->id);
        $user->givePermissionTo(Permission::firstOrCreate(['name' => 'manage_purchase', 'guard_name' => 'web']));

        $ordered = $this->withHeaders($headers)
            ->postJson('/api/purchases', $this->purchasePayload($warehouse, $supplier, $product, 10, Purchase::PENDING))
            ->assertCreated()
            ->json('data.id');
        $this->withHeaders($headers)->deleteJson("/api/purchases/{$ordered}")->assertOk();
        $this->assertSame(2.0, $this->stockOf($warehouse, $product));

        $received = $this->withHeaders($headers)
            ->postJson('/api/purchases', $this->purchasePayload($warehouse, $supplier, $product, 10, Purchase::RECEIVED))
            ->assertCreated()
            ->json('data.id');
        $this->assertSame(12.0, $this->stockOf($warehouse, $product));
        $this->withHeaders($headers)->deleteJson("/api/purchases/{$received}")->assertOk();
        $this->assertSame(2.0, $this->stockOf($warehouse, $product));
    }

    public function test_no_deja_ver_una_bodega_de_otra_tienda(): void
    {
        [$store, , $user, $headers] = $this->context();
        [, $foreign] = $this->context();
        Sanctum::actingAs($user, ['*']);
        setPermissionsTeamId($store->id);

        $this->withHeaders($headers)
            ->getJson("/api/stock-replenishment?warehouse_id={$foreign->id}")
            ->assertForbidden();
    }

    private function context(): array
    {
        $suffix = Str::lower(Str::random(10));
        $organization = Organization::create(['name' => "Org {$suffix}", 'slug' => "org-{$suffix}", 'is_active' => true]);
        $store = Store::create(['organization_id' => $organization->id, 'name' => "Pedidos {$suffix}", 'slug' => "pedidos-{$suffix}", 'is_active' => true]);
        $warehouse = Warehouse::create([
            'store_id' => $store->id,
            'name' => "Bodega {$suffix}",
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'email' => "warehouse-{$suffix}@example.test",
        ]);
        $user = User::create([
            'first_name' => 'Jhon',
            'last_name' => 'Prueba',
            'email' => "pedidos-{$suffix}@example.test",
            'phone' => '0988888888',
            'password' => bcrypt('secret123'),
            'status' => true,
        ]);
        $organization->users()->attach($user->id, ['role' => Organization::ROLE_OWNER, 'status' => Organization::STATUS_ACTIVE]);
        $user->stores()->attach($store->id);
        setPermissionsTeamId($store->id);
        $user->givePermissionTo(Permission::firstOrCreate(['name' => 'manage_reports', 'guard_name' => 'web']));

        $plan = SaaSPlan::create([
            'code' => "plan-{$suffix}",
            'name' => "Plan {$suffix}",
            'price' => 10,
            'currency' => 'USD',
            'billing_interval' => 'monthly',
            'billing_interval_count' => 1,
            'trial_days' => 0,
            'grace_days' => 0,
            'features' => ['*'],
            'is_active' => true,
        ]);
        OrganizationSubscription::create([
            'organization_id' => $organization->id,
            'saas_plan_id' => $plan->id,
            'status' => OrganizationSubscription::STATUS_ACTIVE,
            'starts_at' => now()->subDay(),
            'current_period_starts_at' => now()->subDay(),
            'current_period_ends_at' => now()->addMonth(),
            'auto_renew' => true,
        ]);

        return [$store, $warehouse, $user, ['X-Organization-Id' => (string) $organization->id, 'X-Store-Id' => (string) $store->id]];
    }

    private function product(Store $store, Warehouse $warehouse, string $name, float $stock, float $cost): Product
    {
        $suffix = Str::upper(Str::random(8));
        $product = Product::create([
            'store_id' => $store->id,
            'name' => $name,
            'code' => "SKU{$suffix}",
            'product_code' => "BAR{$suffix}",
            'product_category_id' => ProductCategory::create(['store_id' => $store->id, 'name' => "Categoría {$suffix}"])->id,
            'brand_id' => Brand::create(['store_id' => $store->id, 'name' => "Marca {$suffix}"])->id,
            'product_cost' => $cost,
            'product_price' => $cost * 2,
            'product_unit' => (string) BaseUnit::firstOrCreate(['name' => "Unidad {$suffix}"])->id,
            'warehouse_id' => $warehouse->id,
            'stock_alert' => 0,
            'barcode_symbol' => Product::CODE128,
        ]);
        ManageStock::create(['warehouse_id' => $warehouse->id, 'product_id' => $product->id, 'quantity' => $stock]);

        return $product;
    }

    private function purchasePayload(Warehouse $warehouse, Supplier $supplier, Product $product, float $quantity, int $status, ?int $itemId = null): array
    {
        return [
            'supplier_id' => $supplier->id,
            'warehouse_id' => $warehouse->id,
            'date' => now()->toDateString(),
            'tax_rate' => 0,
            'tax_amount' => 0,
            'discount' => 0,
            'shipping' => 0,
            'grand_total' => $quantity,
            'received_amount' => 0,
            'paid_amount' => 0,
            'payment_type' => Purchase::CASH,
            'notes' => null,
            'status' => $status,
            'purchase_items' => [[
                'purchase_item_id' => $itemId,
                'product_id' => $product->id,
                'product_cost' => 1,
                'net_unit_cost' => 1,
                'tax_type' => Purchase::EXCLUSIVE,
                'tax_value' => 0,
                'tax_amount' => 0,
                'discount_type' => Purchase::FIXED,
                'discount_value' => 0,
                'discount_amount' => 0,
                'purchase_unit' => (int) $product->product_unit,
                'quantity' => $quantity,
                'sub_total' => $quantity,
            ]],
        ];
    }

    private function stockOf(Warehouse $warehouse, Product $product): float
    {
        return (float) ManageStock::where('warehouse_id', $warehouse->id)->where('product_id', $product->id)->value('quantity');
    }

    private function supplier(Store $store, string $name): Supplier
    {
        return Supplier::create([
            'store_id' => $store->id,
            'name' => $name,
            'email' => Str::uuid().'@example.test',
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'address' => 'Centro',
        ]);
    }

    private function purchase(Warehouse $warehouse, Supplier $supplier, Product $product, string $date): void
    {
        $purchase = Purchase::create([
            'date' => $date,
            'supplier_id' => $supplier->id,
            'warehouse_id' => $warehouse->id,
            'tax_rate' => 0,
            'tax_amount' => 0,
            'discount' => 0,
            'shipping' => 0,
            'grand_total' => 10,
            'received_amount' => 0,
            'paid_amount' => 0,
            'payment_type' => Purchase::CASH,
            'status' => Purchase::RECEIVED,
            'reference_code' => 'CO_'.Str::upper(Str::random(8)),
        ]);
        PurchaseItem::create([
            'purchase_id' => $purchase->id,
            'product_id' => $product->id,
            'product_cost' => 1,
            'net_unit_cost' => 1,
            'tax_type' => 1,
            'tax_value' => 0,
            'tax_amount' => 0,
            'discount_type' => 1,
            'discount_value' => 0,
            'discount_amount' => 0,
            'purchase_unit' => 1,
            'quantity' => 10,
            'sub_total' => 10,
        ]);
    }

    /** Venta guardada directo en la base (sin mover stock). */
    private function sale(Warehouse $warehouse, Store $store, array $lines, string $date): void
    {
        $suffix = Str::lower(Str::random(8));
        $customer = Customer::firstOrCreate(
            ['store_id' => $store->id, 'identification' => '1312345678'],
            [
                'name' => 'Cliente',
                'email' => "cliente-{$suffix}@example.test",
                'phone' => '0999999999',
                'country' => 'Ecuador',
                'city' => 'Manta',
                'address' => 'Centro',
                'tipo_identificacion' => Customer::TIPO_CEDULA,
            ]
        );
        $sale = Sale::create([
            'date' => $date,
            'customer_id' => $customer->id,
            'warehouse_id' => $warehouse->id,
            'grand_total' => 10,
            'paid_amount' => 10,
            'payment_type' => SalesPayment::CASH,
            'status' => Sale::COMPLETED,
            'payment_status' => Sale::PAID,
            'reference_code' => 'SA_'.$suffix,
        ]);
        foreach ($lines as [$product, $quantity]) {
            DB::table('sale_items')->insert([
                'sale_id' => $sale->id,
                'product_id' => $product->id,
                'product_price' => 1,
                'net_unit_price' => 1,
                'tax_type' => 1,
                'tax_value' => 0,
                'tax_amount' => 0,
                'discount_type' => 1,
                'discount_value' => 0,
                'discount_amount' => 0,
                'sale_unit' => 1,
                'quantity' => $quantity,
                'sub_total' => $quantity,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }
}
