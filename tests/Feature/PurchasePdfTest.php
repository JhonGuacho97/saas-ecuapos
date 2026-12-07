<?php

namespace Tests\Feature;

use App\Models\BaseUnit;
use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\Brand;
use App\Models\Product;
use App\Models\ProductCategory;
use App\Models\Purchase;
use App\Models\SaaSPlan;
use App\Models\PurchaseItem;
use App\Models\Setting;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\User;
use App\Models\Warehouse;
use App\Services\PurchasePdfService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * PDF de compras con el estilo del RIDE: talla en la descripción, estado
 * en español, totales por tarifa y enlace que no se puede adivinar.
 */
class PurchasePdfTest extends TestCase
{
    use DatabaseTransactions;

    public function test_muestra_la_talla_el_estado_y_los_totales_por_tarifa(): void
    {
        [$store, $warehouse] = $this->context();
        $purchase = $this->purchase($store, $warehouse, Purchase::ORDERED);

        $data = app(PurchasePdfService::class)->data($purchase, 'Jhon Prueba');

        $this->assertSame('Orden de compra', $data['title']);
        $this->assertSame('Ordenada', $data['status']['label']);
        $this->assertSame('05/12/2026', $data['date']);
        $this->assertSame('Llanera Venus Negra · Talla 38', $data['rows'][0]['description']);
        $this->assertSame('Linterna', $data['rows'][1]['description']);
        // 2 × 10 con 15 % de IVA y 1 × 5 sin IVA.
        $this->assertSame([['label' => 'Subtotal 15%', 'value' => 20.0], ['label' => 'Subtotal 0%', 'value' => 5.0]], $data['totals']['subtotals']);
        $this->assertSame(25.0, $data['totals']['subtotal']);
        $this->assertSame([['label' => 'IVA 15%', 'value' => 3.0]], $data['totals']['taxes']);
        $this->assertSame(28.0, $data['totals']['total']);
        $this->assertSame(10.0, $data['rows'][0]['unit_cost']);
        $this->assertNull($data['totals']['paid']);

        $html = view('pdf.purchase-pdf', $data)->render();
        $this->assertStringContainsString('Orden de compra', $html);
        $this->assertStringContainsString('Llanera Venus Negra · Talla 38', $html);
        $this->assertStringContainsString('IVA 15%', $html);
        $this->assertStringNotContainsString('Ordered', $html);
    }

    public function test_una_compra_recibida_se_titula_compra(): void
    {
        [$store, $warehouse] = $this->context();
        $data = app(PurchasePdfService::class)->data($this->purchase($store, $warehouse, Purchase::RECEIVED));

        $this->assertSame('Compra', $data['title']);
        $this->assertSame('Recibida', $data['status']['label']);
    }

    public function test_el_pdf_queda_en_la_carpeta_privada_de_la_tienda(): void
    {
        [$store, $warehouse, $user, $headers] = $this->context();
        $purchase = $this->purchase($store, $warehouse, Purchase::RECEIVED);
        Sanctum::actingAs($user, ['*']);

        $url = $this->withHeaders($headers)
            ->getJson("/api/purchase-pdf-download/{$purchase->id}")
            ->assertOk()
            ->json('data.purchase_pdf_url');

        $filename = "Purchase-{$purchase->reference_code}.pdf";
        $this->assertStringContainsString($filename, $url);
        $path = "tenants/{$store->organization_id}/stores/{$store->id}/pdf/{$filename}";
        $this->assertTrue(Storage::disk('tenant_private')->exists($path));
        $this->assertStringStartsWith('%PDF', Storage::disk('tenant_private')->get($path));
        Storage::disk('tenant_private')->delete($path);
    }

    public function test_el_ticket_trae_los_datos_del_sri_de_la_tienda(): void
    {
        [$store, $warehouse, $user, $headers] = $this->context();
        $purchase = $this->purchase($store, $warehouse, Purchase::RECEIVED);
        foreach (['sri_ruc' => '1799999999001', 'sri_nombre_comercial' => 'Tienda Ticket', 'sri_dir_matriz' => 'Av. Principal'] as $key => $value) {
            Setting::updateOrCreate(['store_id' => $store->id, 'key' => $key], ['value' => $value]);
        }
        Sanctum::actingAs($user, ['*']);

        $data = $this->withHeaders($headers)
            ->getJson("/api/purchase-info/{$purchase->id}")
            ->assertOk()
            ->json('data');

        $this->assertSame('1799999999001', $data['company_info']['sri_ruc']);
        $this->assertSame('Tienda Ticket', $data['company_info']['sri_nombre_comercial']);
        $this->assertSame('Av. Principal', $data['company_info']['sri_dir_matriz']);
        $this->assertSame('Plasticaucho Industrial S.A', $data['supplier']['name']);
        $this->assertCount(2, $data['purchase_items']);
    }

    private function context(): array
    {
        $suffix = Str::lower(Str::random(10));
        $organization = Organization::create(['name' => "Org {$suffix}", 'slug' => "org-{$suffix}", 'is_active' => true]);
        $store = Store::create(['organization_id' => $organization->id, 'name' => "Compras {$suffix}", 'slug' => "compras-{$suffix}", 'is_active' => true]);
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
            'email' => "compras-{$suffix}@example.test",
            'phone' => '0988888888',
            'password' => bcrypt('secret123'),
            'status' => true,
        ]);
        $organization->users()->attach($user->id, ['role' => Organization::ROLE_OWNER, 'status' => Organization::STATUS_ACTIVE]);
        $user->stores()->attach($store->id);
        setPermissionsTeamId($store->id);
        $user->givePermissionTo(Permission::firstOrCreate(['name' => 'manage_purchase', 'guard_name' => 'web']));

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

    private function purchase(Store $store, Warehouse $warehouse, int $status): Purchase
    {
        $supplier = Supplier::create([
            'store_id' => $store->id,
            'name' => 'Plasticaucho Industrial S.A',
            'email' => Str::uuid().'@example.test',
            'phone' => '0993930902',
            'country' => 'Ecuador',
            'city' => 'Pedernales',
            'address' => 'Plaza Acosta',
        ]);
        $boot = $this->product($store, 'Llanera Venus Negra');
        $variation = DB::table('variations')->insertGetId(['store_id' => $store->id, 'name' => 'Talla', 'created_at' => now(), 'updated_at' => now()]);
        $type = DB::table('variation_types')->insertGetId(['store_id' => $store->id, 'variation_id' => $variation, 'name' => 'Talla 38', 'created_at' => now(), 'updated_at' => now()]);
        DB::table('variation_products')->insert(['product_id' => $boot->id, 'variation_id' => $variation, 'variation_type_id' => $type, 'created_at' => now(), 'updated_at' => now()]);
        $light = $this->product($store, 'Linterna');

        $purchase = Purchase::create([
            'date' => '2026-12-05',
            'supplier_id' => $supplier->id,
            'warehouse_id' => $warehouse->id,
            'tax_rate' => 0,
            'tax_amount' => 0,
            'discount' => 0,
            'shipping' => 0,
            'grand_total' => 28,
            'received_amount' => 0,
            'paid_amount' => 0,
            'payment_type' => Purchase::CASH,
            'status' => $status,
            'reference_code' => 'CO_'.Str::upper(Str::random(8)),
        ]);
        foreach ([[$boot, 2, 10, 15, 3], [$light, 1, 5, 0, 0]] as [$product, $quantity, $cost, $rate, $tax]) {
            PurchaseItem::create([
                'purchase_id' => $purchase->id,
                'product_id' => $product->id,
                'product_cost' => $cost,
                'net_unit_cost' => $cost,
                'tax_type' => Purchase::EXCLUSIVE,
                'tax_value' => $rate,
                'tax_amount' => $tax,
                'discount_type' => Purchase::FIXED,
                'discount_value' => 0,
                'discount_amount' => 0,
                'purchase_unit' => 1,
                'quantity' => $quantity,
                'sub_total' => $quantity * $cost + $tax,
            ]);
        }

        return $purchase;
    }

    private function product(Store $store, string $name): Product
    {
        $suffix = Str::upper(Str::random(8));

        return Product::create([
            'store_id' => $store->id,
            'name' => $name,
            'code' => "SKU{$suffix}",
            'product_code' => "BAR{$suffix}",
            'product_category_id' => ProductCategory::create(['store_id' => $store->id, 'name' => "Categoría {$suffix}"])->id,
            'brand_id' => Brand::create(['store_id' => $store->id, 'name' => "Marca {$suffix}"])->id,
            'product_cost' => 1,
            'product_price' => 2,
            'product_unit' => (string) BaseUnit::firstOrCreate(['name' => "Unidad {$suffix}"])->id,
            'stock_alert' => 0,
            'barcode_symbol' => Product::CODE128,
        ]);
    }
}
