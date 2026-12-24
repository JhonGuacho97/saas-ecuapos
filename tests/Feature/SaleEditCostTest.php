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
use App\Models\SaleItem;
use App\Models\Store;
use App\Models\User;
use App\Models\Warehouse;
use App\Repositories\SaleRepository;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * Al editar una venta, cada línea debe quedar con su costo: si no, en
 * «Pérdidas y ganancias» aparece con margen 100%.
 */
class SaleEditCostTest extends TestCase
{
    use DatabaseTransactions;

    private Organization $organization;
    private Store $store;
    private Warehouse $warehouse;
    private ProductCategory $category;
    private Brand $brand;
    private array $headers;

    public function test_cambiar_el_producto_al_editar_guarda_el_costo_del_nuevo(): void
    {
        [$sale, $shoe, $boot] = $this->saleWithShoe();
        $old = $sale->saleItems()->firstOrFail();

        // Se quita el zapato y se pone la bota (línea nueva).
        app(SaleRepository::class)->updateSale($this->input([$this->line($boot, 1, 10)]), $sale->id);

        $this->assertFalse(SaleItem::whereKey($old->id)->exists());
        $line = SaleItem::where('sale_id', $sale->id)->firstOrFail();
        $this->assertSame($boot->id, (int) $line->product_id);
        $this->assertSame(4.0, (float) $line->unit_cost);
        $this->assertSame(4.0, (float) $line->total_cost);
        $this->assertFalse((bool) $line->cost_is_estimated);
        // El stock también se mueve bien: vuelve el zapato, sale la bota.
        $this->assertSame(5.0, (float) ManageStock::where('product_id', $shoe->id)->value('quantity'));
        $this->assertSame(4.0, (float) ManageStock::where('product_id', $boot->id)->value('quantity'));
    }

    public function test_editar_una_linea_existente_conserva_su_costo_original(): void
    {
        [$sale, $shoe, $boot] = $this->saleWithShoe();
        $old = $sale->saleItems()->firstOrFail();
        // El producto sube de costo después de vendido.
        $shoe->update(['product_cost' => 9]);

        app(SaleRepository::class)->updateSale($this->input([
            array_merge($this->line($shoe, 2, 10), ['sale_item_id' => $old->id]),
            $this->line($boot, 1, 10),
        ]), $sale->id);

        $kept = SaleItem::whereKey($old->id)->firstOrFail();
        $this->assertSame(6.0, (float) $kept->unit_cost);
        $this->assertSame(12.0, (float) $kept->total_cost);
        $added = SaleItem::where('sale_id', $sale->id)->where('product_id', $boot->id)->firstOrFail();
        $this->assertSame(4.0, (float) $added->total_cost);
        $this->assertSame(0, SaleItem::where('sale_id', $sale->id)->whereNull('total_cost')->count());
    }

    private function saleWithShoe(): array
    {
        $this->context();
        $shoe = $this->product('Zapato colegial', false, 5, 6);
        $boot = $this->product('Bota infantil', false, 5, 4);
        Auth::login($this->user(['manage_sale']));

        $sale = app(SaleRepository::class)->storeSale($this->input([$this->line($shoe, 1, 10)]));
        $this->assertSame(6.0, (float) $sale->saleItems()->value('total_cost'));

        return [$sale, $shoe, $boot];
    }

    private function input(array $items): array
    {
        $this->customerModel ??= $this->customer();

        return [
            'customer_id' => $this->customerModel->id,
            'warehouse_id' => $this->warehouse->id,
            'status' => Sale::COMPLETED,
            'sale_items' => array_map(fn ($item) => $item + ['sale_item_id' => null], $items),
            'discount' => 0,
            'tax_rate' => 0,
            'shipping' => 0,
            'payment_status' => Sale::UNPAID,
            'paid_amount' => 0,
            'payment_type' => 1,
            'date' => now()->toDateString(),
        ];
    }

    private ?Customer $customerModel = null;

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

    private function product(string $name, bool $isService, float $stock = 0, float $cost = 0): Product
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
            'product_cost' => $cost,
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
