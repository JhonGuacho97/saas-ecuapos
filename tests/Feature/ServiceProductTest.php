<?php

namespace Tests\Feature;

use App\Models\BaseUnit;
use App\Models\Brand;
use App\Models\Customer;
use App\Models\ManageStock;
use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\Product;
use App\Models\ProductCategory;
use App\Models\Purchase;
use App\Models\Role;
use App\Models\SaaSPlan;
use App\Models\Sale;
use App\Models\Store;
use App\Models\User;
use App\Models\Warehouse;
use App\Repositories\SaleRepository;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * Servicios (corte, reparación, sesión de tatuaje): se venden y facturan
 * como un producto, pero nunca tienen ni mueven inventario.
 */
class ServiceProductTest extends TestCase
{
    use DatabaseTransactions;

    private Organization $organization;
    private Store $store;
    private Warehouse $warehouse;
    private ProductCategory $category;
    private Brand $brand;
    private array $headers;

    public function test_un_servicio_se_crea_sin_existencia_inicial_y_con_unidad_servicio(): void
    {
        $this->context();
        Sanctum::actingAs($this->user(['manage_products']), ['*']);

        $this->withHeaders($this->headers)->post('/api/main-products', [
            'name' => 'Corte de cabello',
            'product_code' => 'CORTE01',
            'code' => 'CORTE01',
            'product_type' => 1,
            'is_service' => '1',
            'open_price' => '1',
            'product_category_id' => $this->category->id,
            'brand_id' => $this->brand->id,
            'product_price' => 5,
            'order_tax' => 15,
            'tax_type' => 1,
            'barcode_symbol' => Product::CODE128,
        ], ['Accept' => 'application/json'])->assertSuccessful();

        $service = Product::where('code', 'CORTE01')->firstOrFail();
        $this->assertTrue($service->is_service);
        $this->assertTrue($service->open_price);
        $this->assertSame(0.0, (float) $service->product_cost);
        $this->assertSame('Servicio', BaseUnit::find($service->product_unit)?->name);
        $this->assertSame(0, ManageStock::where('product_id', $service->id)->count());
        $this->assertSame(0, Purchase::whereHas('purchaseItems', fn ($q) => $q->where('product_id', $service->id))->count());
    }

    public function test_el_pos_recibe_los_servicios_solo_cuando_los_pide(): void
    {
        $this->context();
        $service = $this->product('Reparación pantalla', true);
        $item = $this->product('Protector de vidrio', false, 4);
        Sanctum::actingAs($this->user(['manage_pos_screen']), ['*']);

        $url = "/api/products?page[size]=0&warehouse_id={$this->warehouse->id}";
        $pos = $this->withHeaders($this->headers)->getJson($url.'&with_services=1')->assertOk();
        $ids = array_column($pos->json('data'), 'id');
        $this->assertContains($service->id, $ids);
        $this->assertContains($item->id, $ids);

        $row = collect($pos->json('data'))->firstWhere('id', $service->id);
        $this->assertTrue($row['attributes']['is_service']);
        $this->assertSame(Product::SERVICE_AVAILABLE_QUANTITY, $row['attributes']['stock']['quantity']);

        // Compras, transferencias y ajustes no piden servicios.
        $purchase = $this->withHeaders($this->headers)->getJson($url)->assertOk();
        $this->assertNotContains($service->id, array_column($purchase->json('data'), 'id'));
    }

    public function test_vender_un_servicio_no_mueve_stock_y_el_producto_si(): void
    {
        $this->context();
        $service = $this->product('Tatuaje pequeño', true);
        $service->update(['open_price' => true]);
        $item = $this->product('Crema cicatrizante', false, 5);
        Auth::login($this->user(['manage_sale']));

        $sale = app(SaleRepository::class)->storeSale([
            'customer_id' => $this->customer()->id,
            'warehouse_id' => $this->warehouse->id,
            'status' => Sale::COMPLETED,
            // El servicio con precio al cobrar acepta $40 sin permiso de
            // cambio de precio; el producto va a su precio de catálogo.
            'sale_items' => [$this->line($service, 3, 40), $this->line($item, 2, 10)],
            'discount' => 0,
            'tax_rate' => 0,
            'shipping' => 0,
            'payment_status' => Sale::UNPAID,
            'paid_amount' => 0,
            'payment_type' => 1,
        ]);

        $this->assertSame(2, $sale->saleItems()->count());
        $serviceLine = $sale->saleItems()->where('product_id', $service->id)->firstOrFail();
        $this->assertSame(40.0, (float) $serviceLine->product_price);
        $this->assertNull($serviceLine->price_overridden_by);
        $this->assertSame(0, ManageStock::where('product_id', $service->id)->count());
        $this->assertSame(3.0, (float) ManageStock::where('product_id', $item->id)->value('quantity'));

        // Restaurar al anular la venta tampoco crea stock para el servicio.
        manageStock($this->warehouse->id, $service->id, 3);
        $this->assertSame(0, ManageStock::where('product_id', $service->id)->count());
    }

    public function test_al_editar_no_se_cambia_de_servicio_a_producto(): void
    {
        $this->context();
        $service = $this->product('Barba', true);
        Sanctum::actingAs($this->user(['manage_products']), ['*']);

        $this->withHeaders($this->headers)->post("/api/products/{$service->id}", [
            'name' => 'Barba completa',
            'code' => $service->code,
            'product_code' => $service->product_code,
            'product_category_id' => $this->category->id,
            'brand_id' => $this->brand->id,
            'product_cost' => 0,
            'product_price' => 4,
            'product_unit' => $service->product_unit,
            'barcode_symbol' => Product::CODE128,
            'is_service' => '0',
            'open_price' => '1',
        ], ['Accept' => 'application/json'])->assertSuccessful();

        $service->refresh();
        $this->assertTrue($service->is_service);
        $this->assertTrue($service->open_price);
        $this->assertSame('Barba completa', $service->name);
    }

    public function test_un_servicio_sin_precio_abierto_sigue_pidiendo_permiso_para_cambiar_el_precio(): void
    {
        $this->context();
        $service = $this->product('Corte', true);
        Auth::login($this->user(['manage_sale']));
        $sale = Sale::create([
            'date' => now()->toDateString(),
            'customer_id' => $this->customer()->id,
            'warehouse_id' => $this->warehouse->id,
            'status' => Sale::COMPLETED,
            'payment_status' => Sale::UNPAID,
            'payment_type' => 1,
        ]);

        $this->expectExceptionMessage('No tienes autorización para modificar el precio de venta.');
        app(SaleRepository::class)->storeSaleItems($sale, [
            'warehouse_id' => $this->warehouse->id,
            'sale_items' => [$this->line($service, 1, 25)],
            'discount' => 0,
            'tax_rate' => 0,
            'shipping' => 0,
            'payment_status' => Sale::UNPAID,
            'paid_amount' => 0,
            'payment_type' => 1,
        ]);
    }

    public function test_sin_marca_elegida_queda_sin_marca_y_no_se_duplica(): void
    {
        $this->context();
        Sanctum::actingAs($this->user(['manage_products']), ['*']);

        foreach (['CORTE02', 'BARBA02'] as $code) {
            $this->withHeaders($this->headers)->post('/api/main-products', [
                'name' => "Servicio {$code}",
                'product_code' => $code,
                'code' => $code,
                'product_type' => 1,
                'is_service' => '1',
                'product_category_id' => $this->category->id,
                'product_price' => 5,
                'order_tax' => 0,
                'tax_type' => 1,
                'barcode_symbol' => Product::CODE128,
            ], ['Accept' => 'application/json'])->assertSuccessful();
        }

        $sinMarca = Brand::where('store_id', $this->store->id)->where('name', Brand::DEFAULT_NAME)->get();
        $this->assertCount(1, $sinMarca);
        $this->assertSame(2, Product::whereIn('code', ['CORTE02', 'BARBA02'])->where('brand_id', $sinMarca->first()->id)->count());

        // Con marca elegida se respeta la marca.
        $this->assertSame($this->brand->id, (int) Brand::idOrDefault($this->brand->id, $this->store->id));
        $this->assertSame($sinMarca->first()->id, Brand::idOrDefault('undefined', $this->store->id));
    }

    private function context(): void
    {
        $suffix = Str::lower(Str::random(8));
        $this->organization = Organization::create(['name' => "Org {$suffix}", 'slug' => "org-{$suffix}", 'is_active' => true]);
        $this->subscribe($suffix);
        $this->store = Store::create(['organization_id' => $this->organization->id, 'name' => "Servicios {$suffix}", 'slug' => "servicios-{$suffix}", 'is_active' => true]);
        $this->headers = ['X-Organization-Id' => (string) $this->organization->id, 'X-Store-Id' => (string) $this->store->id];
        $this->warehouse = Warehouse::create([
            'store_id' => $this->store->id,
            'name' => "Local {$suffix}",
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'email' => "local-{$suffix}@example.test",
            'is_active' => true,
        ]);
        $this->category = ProductCategory::create(['store_id' => $this->store->id, 'name' => "Servicios {$suffix}"]);
        $this->brand = Brand::create(['store_id' => $this->store->id, 'name' => "Marca {$suffix}"]);
    }

    private function product(string $name, bool $isService, float $stock = 0): Product
    {
        $code = 'P'.Str::upper(Str::random(8));
        $pieces = BaseUnit::firstOrCreate(['name' => 'piezas'])->id;
        $units = $isService ? Product::serviceUnitIds() : ['product_unit' => $pieces, 'sale_unit' => $pieces];
        $product = Product::create(array_merge($units, [
            'store_id' => $this->store->id,
            'name' => $name,
            'code' => $code,
            'product_code' => $code,
            'product_category_id' => $this->category->id,
            'brand_id' => $this->brand->id,
            'product_cost' => 0,
            'product_price' => 10,
            'barcode_symbol' => Product::CODE128,
            'is_service' => $isService,
        ]));
        if (!$isService) {
            ManageStock::create(['warehouse_id' => $this->warehouse->id, 'product_id' => $product->id, 'quantity' => $stock]);
        }

        return $product;
    }

    private function line(Product $product, float $quantity, float $price): array
    {
        return [
            'product_id' => $product->id,
            'product_price' => $price,
            'net_unit_price' => $price,
            'quantity' => $quantity,
            'discount_type' => Purchase::FIXED,
            'discount_value' => 0,
            'tax_type' => Purchase::EXCLUSIVE,
            'tax_value' => 0,
            'sale_unit' => (int) $product->sale_unit ?: null,
        ];
    }

    private function customer(): Customer
    {
        $suffix = Str::lower(Str::random(8));

        return Customer::create([
            'store_id' => $this->store->id,
            'name' => "Cliente {$suffix}",
            'email' => "cliente-{$suffix}@example.test",
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'address' => 'Centro',
            'identification' => '1712345678',
            'es_consumidor_final' => false,
        ]);
    }

    private function subscribe(string $suffix): void
    {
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
            'organization_id' => $this->organization->id,
            'saas_plan_id' => $plan->id,
            'status' => OrganizationSubscription::STATUS_ACTIVE,
            'starts_at' => now()->subDay(),
            'current_period_starts_at' => now()->subDay(),
            'current_period_ends_at' => now()->addMonth(),
            'auto_renew' => true,
        ]);
    }

    private function user(array $permissions): User
    {
        $suffix = Str::lower(Str::random(8));
        $user = User::create([
            'first_name' => 'Barbero',
            'last_name' => $suffix,
            'email' => "barbero-{$suffix}@example.test",
            'phone' => '0988888888',
            'password' => bcrypt('secret123'),
            'status' => true,
        ]);
        $user->stores()->attach($this->store->id);
        $this->organization->users()->attach($user->id, ['role' => Organization::ROLE_MEMBER, 'status' => Organization::STATUS_ACTIVE]);
        setPermissionsTeamId($this->store->id);
        $role = Role::create(['store_id' => $this->store->id, 'name' => "rol-{$suffix}", 'display_name' => 'Rol', 'guard_name' => 'web']);
        $role->syncPermissions(array_map(
            fn ($name) => Permission::firstOrCreate(['name' => $name, 'guard_name' => 'web']),
            $permissions
        ));
        $user->assignRole($role);

        return $user;
    }
}
