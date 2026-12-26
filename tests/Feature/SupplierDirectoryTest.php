<?php

namespace Tests\Feature;

use App\Models\BaseUnit;
use App\Models\Brand;
use App\Models\ManageStock;
use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\Product;
use App\Models\ProductCategory;
use App\Models\Purchase;
use App\Models\Role;
use App\Models\SaaSPlan;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\User;
use App\Models\Warehouse;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * Proveedores: formulario con solo el nombre obligatorio y RUC único, lista
 * con cifras, ficha con costos y que no se borre uno con compras.
 */
class SupplierDirectoryTest extends TestCase
{
    use DatabaseTransactions;

    private const PERMISSIONS = ['manage_suppliers', 'manage_purchase'];

    private array $organizations = [];

    public function test_formulario_solo_nombre_obligatorio_y_ruc_unico(): void
    {
        [$store, , $user] = $this->context();
        Sanctum::actingAs($user, ['*']);

        // Solo el nombre: todo lo demás queda vacío.
        $id = $this->api($store)->postJson('/api/suppliers', ['name' => 'Distribuidora Solo Nombre', 'email' => '', 'phone' => ''])->assertSuccessful()->json('data.id');
        $plain = Supplier::find($id);
        $this->assertNull($plain->email);
        $this->assertNull($plain->identification);
        $this->assertNull($plain->tipo_identificacion);
        $this->api($store)->postJson('/api/suppliers', ['name' => 'Otro sin correo'])->assertSuccessful();
        $this->api($store)->postJson('/api/suppliers', [])->assertStatus(422)->assertJsonPath('message', 'Escribe el nombre del proveedor.');

        // Con RUC (con espacios y guiones), plazo y banco.
        $full = $this->api($store)->postJson('/api/suppliers', [
            'name' => 'Pacífico Calzado S.A.', 'identification' => ' 1790-012345-001 ', 'trade_name' => 'Pacífico Shoes',
            'contact_name' => 'Marco Vera', 'email' => 'Ventas@Pacifico.EC', 'phone' => '0991234567', 'payment_terms_days' => 30,
            'bank_name' => 'Banco Pichincha', 'bank_account_type' => 'CORRIENTE', 'bank_account_number' => '2200123456',
        ])->assertSuccessful()->json('data.id');
        $supplier = Supplier::find($full);
        $this->assertSame('1790012345001', $supplier->identification);
        $this->assertSame(Supplier::TIPO_RUC, $supplier->tipo_identificacion);
        $this->assertSame('ventas@pacifico.ec', $supplier->email);
        $this->assertSame(30, $supplier->payment_terms_days);
        $this->assertSame('CORRIENTE', $supplier->bank_account_type);

        // Repetido, incompleto, mal escrito.
        $this->api($store)->postJson('/api/suppliers', ['name' => 'Copia', 'identification' => '1790012345001'])->assertStatus(422)->assertJsonPath('message', 'Ya tienes un proveedor con esa identificación.');
        $this->api($store)->postJson('/api/suppliers', ['name' => 'Corto', 'identification' => '12345'])->assertStatus(422)->assertJsonPath('success', false);
        $this->api($store)->postJson('/api/suppliers', ['name' => 'Correo', 'email' => 'no-es-correo'])->assertStatus(422)->assertJsonPath('message', 'El correo no parece válido.');
        $this->api($store)->postJson('/api/suppliers', ['name' => 'Correo repetido', 'email' => 'ventas@pacifico.ec'])->assertStatus(422)->assertJsonPath('message', 'Ese correo ya lo usa otro proveedor.');
        $this->api($store)->postJson('/api/suppliers', ['name' => 'Plazo', 'payment_terms_days' => 400])->assertStatus(422)->assertJsonPath('success', false);
        // Cédula (10 dígitos) y del exterior (alfanumérico).
        $this->assertSame(Supplier::TIPO_CEDULA, Supplier::find($this->api($store)->postJson('/api/suppliers', ['name' => 'Persona', 'identification' => '1710034065'])->assertSuccessful()->json('data.id'))->tipo_identificacion);
        $foreign = $this->api($store)->postJson('/api/suppliers', ['name' => 'Lima SAC', 'tipo_identificacion' => '08', 'identification' => '20512345678-x'])->assertSuccessful()->json('data.id');
        $this->assertSame('20512345678-X', Supplier::find($foreign)->identification);

        // Editar sin cambiar el RUC no choca consigo mismo; quitarlo lo deja vacío.
        $this->api($store)->patchJson("/api/suppliers/{$full}", ['name' => 'Pacífico Calzado', 'identification' => '1790012345001', 'email' => 'ventas@pacifico.ec'])->assertSuccessful();
        $this->api($store)->patchJson("/api/suppliers/{$plain->id}", ['name' => 'Distribuidora', 'identification' => '1790012345001'])->assertStatus(422)->assertJsonPath('success', false);

        // Aviso de repetido del formulario.
        $this->api($store)->getJson('/api/suppliers-directory/lookup?identification=1790012345001')->assertOk()
            ->assertJsonPath('exists', true)->assertJsonPath('supplier.id', $full);
        $this->api($store)->getJson("/api/suppliers-directory/lookup?identification=1790012345001&except={$full}")->assertOk()->assertJsonPath('exists', false);

        // El mismo RUC sí puede existir en otra tienda.
        [$other, , $otherUser] = $this->context();
        Sanctum::actingAs($otherUser, ['*']);
        $this->api($other)->postJson('/api/suppliers', ['name' => 'Pacífico', 'identification' => '1790012345001', 'email' => 'ventas@pacifico.ec'])->assertSuccessful();
        $this->api($other)->getJson('/api/suppliers-directory/lookup?identification=1790012345001')->assertJsonPath('supplier.name', 'Pacífico');
    }

    public function test_lista_ficha_con_deuda_y_costos(): void
    {
        [$store, $warehouse, $user, $product, $second] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $pacifico = $this->supplier($store, 'Pacífico Calzado', '1790012345001', ['contact_name' => 'Marco Vera', 'phone' => '0991234567', 'payment_terms_days' => 30]);
        $textil = $this->supplier($store, 'Textiles Andinos', null);
        $nuevo = $this->supplier($store, 'Proveedor Nuevo', '1710034065');

        // A Pacífico: una pagada (10 c/u) y una a crédito vencida (12 c/u: subió).
        $this->purchase($store, $warehouse, $pacifico, [[$product, 10, 10], [$second, 5, 4]], ['mode' => 'PAID', 'source' => 'other'], today()->subDays(20)->toDateString());
        $credit = $this->purchase($store, $warehouse, $pacifico, [[$product, 5, 12]], ['mode' => 'CREDIT'], today()->subDays(5)->toDateString());
        Purchase::whereKey($credit)->update(['payment_due_date' => today()->subDay()->toDateString()]);
        $this->purchase($store, $warehouse, $textil, [[$second, 2, 15]], ['mode' => 'PAID', 'source' => 'other'], today()->subDays(120)->toDateString());

        $list = $this->api($store)->getJson('/api/suppliers-directory')->assertOk();
        $this->assertSame([$pacifico->id, $textil->id, $nuevo->id], array_column($list->json('data'), 'id'));
        $list->assertJsonPath('counts.all', 3)->assertJsonPath('counts.owe', 1)->assertJsonPath('counts.recent', 1)
            ->assertJsonPath('counts.no_id', 1)->assertJsonPath('counts.inactive', 1)
            ->assertJsonPath('totals.purchases_90d', 2)->assertJsonPath('permissions.purchase', true);
        $this->assertEqualsWithDelta(60, $list->json('totals.owed'), 0.001);
        $this->assertEqualsWithDelta(60, $list->json('totals.overdue'), 0.001);
        $this->assertEqualsWithDelta(180, $list->json('totals.bought_90d'), 0.001);
        $row = $list->json('data.0');
        $this->assertSame(2, $row['purchases_count']);
        $this->assertSame(5, $row['days_since_last_purchase']);
        $this->assertEqualsWithDelta(180, $row['total_bought'], 0.001);
        $this->assertEqualsWithDelta(60, $row['owed'], 0.001);

        $ids = fn (string $query) => array_column($this->api($store)->getJson("/api/suppliers-directory?{$query}")->json('data'), 'id');
        $this->assertSame([$pacifico->id], $ids('filter=owe'));
        $this->assertSame([$textil->id], $ids('filter=no_id'));
        $this->assertSame([$nuevo->id], $ids('filter=inactive'));
        $this->assertSame([$pacifico->id], $ids('search=17900123'));
        $this->assertSame([$pacifico->id], $ids('search=marco'));
        $this->assertSame([$pacifico->id], $ids('search=099123'));
        $this->assertSame([$pacifico->id, $nuevo->id, $textil->id], $ids('sort=name'));

        // Ficha: cifras, lo que se le debe y el costo que subió.
        $overview = $this->api($store)->getJson("/api/suppliers-directory/{$pacifico->id}")->assertOk();
        $overview->assertJsonPath('stats.purchases_count', 2)
            ->assertJsonPath('supplier.payment_terms_days', 30)->assertJsonPath('can_delete', false)
            ->assertJsonPath('last_purchase.id', $credit)->assertJsonCount(1, 'payables.pending');
        $this->assertEqualsWithDelta(90, $overview->json('stats.average'), 0.001);
        $this->assertEqualsWithDelta(15, $overview->json('stats.every_days'), 0.001);
        $this->assertEqualsWithDelta(60, $overview->json('payables.owed'), 0.001);
        $products = collect($overview->json('products'))->keyBy('product_id');
        $this->assertEqualsWithDelta(12, $products[$product->id]['last_cost'], 0.001);
        $this->assertEqualsWithDelta(2, $products[$product->id]['change'], 0.001);
        $this->assertEqualsWithDelta(20, $products[$product->id]['change_percent'], 0.001);
        $this->assertSame(2, $products[$product->id]['times']);
        $this->assertEqualsWithDelta(15, $products[$product->id]['quantity'], 0.001);
        $this->assertNull($products[$second->id]['change']);
        $this->api($store)->getJson("/api/suppliers-directory/{$nuevo->id}")->assertOk()->assertJsonPath('can_delete', true)->assertJsonPath('stats.purchases_count', 0);

        $purchases = $this->api($store)->getJson("/api/suppliers-directory/{$pacifico->id}/purchases")->assertOk();
        $this->assertSame([$credit], [$purchases->json('data.0.id')]);
        $purchases->assertJsonPath('meta.total', 2)->assertJsonPath('data.1.items', 2);

        // Otra tienda no ve nada de esto.
        [$other, , $otherUser] = $this->context();
        Sanctum::actingAs($otherUser, ['*']);
        $this->api($other)->getJson('/api/suppliers-directory')->assertOk()->assertJsonPath('counts.all', 0);
        $this->api($other)->getJson("/api/suppliers-directory/{$pacifico->id}")->assertStatus(403)->assertJsonMissingPath('stats');
    }

    public function test_no_se_borra_un_proveedor_con_compras(): void
    {
        [$store, $warehouse, $user, $product] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $withPurchases = $this->supplier($store, 'Con compras', '1790012345001');
        $empty = $this->supplier($store, 'Sin compras', null);
        $purchase = $this->purchase($store, $warehouse, $withPurchases, [[$product, 1, 10]], ['mode' => 'PAID', 'source' => 'other'], today()->toDateString());

        $this->api($store)->deleteJson("/api/suppliers/{$withPurchases->id}")->assertStatus(422)->assertJsonPath('success', false);
        $this->assertNotNull(Supplier::find($withPurchases->id));
        $this->assertNotNull(Purchase::find($purchase));

        $this->api($store)->deleteJson("/api/suppliers/{$empty->id}")->assertSuccessful();
        $this->assertNull(Supplier::find($empty->id));
    }

    private function api(Store $store)
    {
        return $this->withHeaders(['X-Organization-Id' => (string) $this->organizations[$store->id], 'X-Store-Id' => (string) $store->id]);
    }

    private function supplier(Store $store, string $name, ?string $identification, array $extra = []): Supplier
    {
        return Supplier::create(array_merge([
            'store_id' => $store->id, 'name' => $name, 'identification' => $identification,
            'tipo_identificacion' => $identification ? (strlen($identification) === 13 ? Supplier::TIPO_RUC : Supplier::TIPO_CEDULA) : null,
        ], $extra));
    }

    /** @param array<int, array{0: Product, 1: float, 2: float}> $lines producto, cantidad, costo */
    private function purchase(Store $store, Warehouse $warehouse, Supplier $supplier, array $lines, array $payment, string $date): int
    {
        $items = [];
        $total = 0;
        foreach ($lines as [$product, $quantity, $cost]) {
            $items[] = [
                'product_id' => $product->id, 'product_cost' => $cost, 'net_unit_cost' => $cost, 'tax_type' => Purchase::EXCLUSIVE,
                'tax_value' => 0, 'tax_amount' => 0, 'discount_type' => Purchase::FIXED, 'discount_value' => 0, 'discount_amount' => 0,
                'purchase_unit' => (int) $product->product_unit, 'quantity' => $quantity, 'sub_total' => $quantity * $cost,
            ];
            $total += $quantity * $cost;
        }

        return $this->api($store)->postJson('/api/purchases', [
            'supplier_id' => $supplier->id, 'warehouse_id' => $warehouse->id, 'date' => $date,
            'tax_rate' => 0, 'tax_amount' => 0, 'discount' => 0, 'shipping' => 0, 'grand_total' => $total,
            'received_amount' => 0, 'paid_amount' => 0, 'payment_type' => Purchase::CASH, 'notes' => null, 'status' => Purchase::RECEIVED,
            'purchase_items' => $items, 'payment' => $payment,
        ])->assertCreated()->json('data.id');
    }

    private function context(): array
    {
        // La tienda activa de la petición anterior no debe aplicar a la nueva.
        request()->attributes->remove('current_store_id');
        $suffix = Str::lower(Str::random(10));
        $organization = Organization::create(['name' => "Org {$suffix}", 'slug' => "org-{$suffix}", 'is_active' => true]);
        $plan = SaaSPlan::create([
            'code' => "plan-{$suffix}", 'name' => "Plan {$suffix}", 'price' => 10, 'currency' => 'USD',
            'billing_interval' => 'monthly', 'billing_interval_count' => 1, 'trial_days' => 0, 'grace_days' => 0,
            'features' => ['*'], 'is_active' => true,
        ]);
        OrganizationSubscription::create([
            'organization_id' => $organization->id, 'saas_plan_id' => $plan->id,
            'status' => OrganizationSubscription::STATUS_ACTIVE, 'starts_at' => now()->subDay(),
            'current_period_starts_at' => now()->subDay(), 'current_period_ends_at' => now()->addMonth(), 'auto_renew' => true,
        ]);
        $store = Store::create(['organization_id' => $organization->id, 'name' => "Proveedores {$suffix}", 'slug' => "proveedores-{$suffix}", 'is_active' => true]);
        $this->organizations[$store->id] = $organization->id;
        $warehouse = Warehouse::create([
            'store_id' => $store->id, 'name' => "Sucursal {$suffix}", 'phone' => '0999999999',
            'country' => 'Ecuador', 'city' => 'Manta', 'email' => "sucursal-{$suffix}@example.test", 'is_active' => true,
        ]);
        $user = User::create([
            'first_name' => 'Dueño', 'last_name' => 'Prueba', 'email' => "dueno-{$suffix}@example.test",
            'phone' => '0987654321', 'password' => bcrypt('secret123'), 'status' => true,
        ]);
        $user->stores()->attach($store->id);
        $organization->users()->attach($user->id, ['role' => Organization::ROLE_MEMBER, 'status' => Organization::STATUS_ACTIVE]);
        setPermissionsTeamId($store->id);
        $role = Role::create(['store_id' => $store->id, 'name' => "rol-{$suffix}", 'display_name' => 'Rol', 'guard_name' => 'web']);
        $role->syncPermissions(array_map(fn ($name) => Permission::firstOrCreate(['name' => $name, 'guard_name' => 'web']), self::PERMISSIONS));
        $user->assignRole($role);
        $category = ProductCategory::create(['store_id' => $store->id, 'name' => "Categoría {$suffix}"])->id;
        $brand = Brand::create(['store_id' => $store->id, 'name' => "Marca {$suffix}"])->id;
        $unit = (string) BaseUnit::firstOrCreate(['name' => "Unidad {$suffix}"])->id;
        $products = [];
        foreach (['Zapatilla', 'Sandalia'] as $index => $name) {
            $product = Product::create([
                'store_id' => $store->id, 'name' => $name, 'code' => "SKU{$index}".Str::upper($suffix), 'product_code' => "BAR{$index}".Str::upper($suffix),
                'product_category_id' => $category, 'brand_id' => $brand, 'product_cost' => 10, 'product_price' => 20, 'product_unit' => $unit,
                'warehouse_id' => $warehouse->id, 'stock_alert' => 0, 'barcode_symbol' => Product::CODE128,
            ]);
            ManageStock::create(['warehouse_id' => $warehouse->id, 'product_id' => $product->id, 'quantity' => 0]);
            $products[] = $product;
        }

        return [$store, $warehouse, $user, ...$products];
    }
}
