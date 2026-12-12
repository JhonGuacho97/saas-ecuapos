<?php

namespace Tests\Feature;

use App\Models\Brand;
use App\Models\Customer;
use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\SaaSPlan;
use App\Models\Product;
use App\Models\ProductCategory;
use App\Models\Role;
use App\Models\Sale;
use App\Models\SaleItem;
use App\Models\Store;
use App\Models\Unit;
use App\Models\User;
use App\Models\Warehouse;
use App\Repositories\CreditNoteRepository;
use App\Models\BaseUnit;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;
use Tests\TestCase;

/**
 * Nota de crédito: el buscador de facturas, lo disponible por línea y la
 * regla de devolución cuando un producto viene en varias líneas.
 */
class CreditNoteFlowTest extends TestCase
{
    use DatabaseTransactions;

    private Organization $organization;
    private Store $store;
    private Warehouse $warehouse;
    private Customer $customer;
    private Product $product;

    public function test_la_factura_muestra_lo_disponible_por_linea_y_por_monto(): void
    {
        $this->context();
        $sale = $this->sale($this->customer, [[2, 10], [3, 10]]);
        $repo = app(CreditNoteRepository::class);

        // Una devolución previa de 3 unidades: llena la primera línea (2)
        // y toma 1 de la segunda.
        $repo->storeCreditNote($this->nota($sale, [[3, 10]]));

        $factura = $repo->facturaParaNota($sale->id);
        $lineas = $factura['sale_items']->all();

        $this->assertSame([2.0, 2.0, 0.0], [(float) $lineas[0]['vendido'], (float) $lineas[0]['devuelto'], (float) $lineas[0]['disponible']]);
        $this->assertSame([3.0, 1.0, 2.0], [(float) $lineas[1]['vendido'], (float) $lineas[1]['devuelto'], (float) $lineas[1]['disponible']]);
        $this->assertSame(30.0, (float) $factura['ya_acreditado']);
        $this->assertSame(20.0, (float) $factura['disponible_acreditar']);
        $this->assertFalse($factura['consumidor_final']);
    }

    public function test_dos_lineas_del_mismo_producto_no_pasan_lo_disponible(): void
    {
        $this->context();
        $sale = $this->sale($this->customer, [[2, 10], [3, 10]]);

        // 3 + 3 = 6 unidades, pero la factura vendió 5. Cada línea sola
        // cabe; juntas no. (Precio bajo para que el monto no frene antes.)
        $this->expectException(UnprocessableEntityHttpException::class);
        $this->expectExceptionMessage('No se puede devolver 6 unidades');

        app(CreditNoteRepository::class)->storeCreditNote($this->nota($sale, [[3, 1], [3, 1]]));
    }

    public function test_el_buscador_encuentra_por_cliente_y_marca_consumidor_final(): void
    {
        $this->context();
        $suffix = Str::upper(Str::random(6));
        $conCedula = $this->customer;
        $conCedula->update(['name' => "Cliente Buscable {$suffix}"]);
        $final = Customer::create([
            'store_id' => $this->store->id,
            'name' => "Consumidor Final {$suffix}",
            'email' => "final-{$suffix}@example.test",
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'address' => 'Centro',
            'identification' => '9999999999999',
        ]);
        $venta = $this->sale($conCedula, [[1, 10]]);
        $ventaFinal = $this->sale($final, [[1, 10]]);
        $repo = app(CreditNoteRepository::class);

        $porNombre = $repo->buscarFacturas("Buscable {$suffix}", 10, 1)['data'];
        $this->assertSame([$venta->id], $porNombre->pluck('sale_id')->all());
        $this->assertFalse($porNombre[0]['consumidor_final']);

        $porCedula = $repo->buscarFacturas('1312345678', 50, 1, fn ($q) => $q->where('warehouse_id', $this->warehouse->id))['data'];
        $this->assertSame([$venta->id], $porCedula->pluck('sale_id')->all());

        $final = $repo->buscarFacturas("Consumidor Final {$suffix}", 10, 1)['data'];
        $this->assertSame([$ventaFinal->id], $final->pluck('sale_id')->all());
        $this->assertTrue($final[0]['consumidor_final']);
    }

    public function test_el_buscador_solo_muestra_ventas_de_la_tienda_actual(): void
    {
        $this->context();
        $propia = $this->sale($this->customer, [[1, 10]]);
        $tiendaActual = $this->store;
        $organizacion = $this->organization;

        $this->context();
        $ajena = $this->sale($this->customer, [[1, 10]]);

        $user = $this->user($tiendaActual, ['manage_sale_return']);
        $organizacion->users()->attach($user->id, ['role' => Organization::ROLE_MEMBER, 'status' => Organization::STATUS_ACTIVE]);
        Sanctum::actingAs($user, ['*']);
        $headers = ['X-Organization-Id' => (string) $organizacion->id, 'X-Store-Id' => (string) $tiendaActual->id];

        $ids = collect($this->withHeaders($headers)
            ->getJson('/api/credit-notes/facturas?per_page=30')
            ->assertOk()
            ->json('data'))->pluck('sale_id');

        $this->assertTrue($ids->contains($propia->id));
        $this->assertFalse($ids->contains($ajena->id));

        $this->withHeaders($headers)
            ->getJson("/api/credit-notes/buscar-factura?sale_id={$propia->id}")
            ->assertOk()
            ->assertJsonPath('data.sale_id', $propia->id);
    }

    private function context(): void
    {
        $suffix = Str::upper(Str::random(8));
        $this->organization = Organization::create(['name' => "Org {$suffix}", 'slug' => 'org-'.Str::lower($suffix), 'is_active' => true]);
        $this->subscribe(Str::lower($suffix));
        $this->store = Store::create(['organization_id' => $this->organization->id, 'name' => "Notas {$suffix}", 'slug' => 'notas-'.Str::lower($suffix), 'is_active' => true]);
        $this->warehouse = Warehouse::create([
            'store_id' => $this->store->id,
            'name' => "Bodega {$suffix}",
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'email' => 'bodega-'.Str::lower($suffix).'@example.test',
        ]);
        $this->customer = Customer::create([
            'store_id' => $this->store->id,
            'name' => "Cliente Nota {$suffix}",
            'email' => 'cliente-'.Str::lower($suffix).'@example.test',
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'address' => 'Centro',
            'identification' => '1312345678',
        ]);
        $category = ProductCategory::create(['store_id' => $this->store->id, 'name' => "Calzado {$suffix}"]);
        $brand = Brand::create(['store_id' => $this->store->id, 'name' => "Marca {$suffix}"]);
        $unit = BaseUnit::firstOrCreate(['name' => "Unidad {$suffix}"]);
        $this->product = Product::create([
            'store_id' => $this->store->id,
            'name' => "Zapato {$suffix}",
            'code' => "ZAP{$suffix}",
            'product_code' => "BAR{$suffix}",
            'product_category_id' => $category->id,
            'brand_id' => $brand->id,
            'product_cost' => 5,
            'product_price' => 10,
            'product_unit' => (string) $unit->id,
            'stock_alert' => 0,
            'order_tax' => 0,
            'tax_type' => Sale::EXCLUSIVE,
            'barcode_symbol' => Product::CODE128,
        ]);
    }

    /** Venta con líneas [cantidad, precio] del mismo producto, sin IVA. */
    private function sale(Customer $customer, array $lineas): Sale
    {
        $total = array_sum(array_map(fn ($l) => $l[0] * $l[1], $lineas));
        $sale = Sale::create([
            'date' => now()->toDateString(),
            'customer_id' => $customer->id,
            'warehouse_id' => $this->warehouse->id,
            'tax_rate' => 0,
            'tax_amount' => 0,
            'discount' => 0,
            'shipping' => 0,
            'grand_total' => $total,
            'paid_amount' => $total,
            'received_amount' => $total,
            'payment_type' => Sale::CASH,
            'status' => Sale::COMPLETED,
            'payment_status' => Sale::PAID,
            'reference_code' => 'SA_'.Str::upper(Str::random(8)),
        ]);
        foreach ($lineas as [$qty, $price]) {
            $sale->saleItems()->create([
                'product_id' => $this->product->id,
                'product_price' => $price,
                'net_unit_price' => $price,
                'tax_type' => Sale::EXCLUSIVE,
                'tax_value' => 0,
                'tax_amount' => 0,
                'discount_type' => Sale::FIXED,
                'discount_value' => 0,
                'discount_amount' => 0,
                'sale_unit' => Unit::query()->value('id'),
                'quantity' => $qty,
                'sub_total' => $qty * $price,
            ]);
        }

        return $sale->fresh();
    }

    private function nota(Sale $sale, array $lineas): array
    {
        return [
            'date' => now()->toDateString(),
            'sale_id' => $sale->id,
            'customer_id' => $sale->customer_id,
            'warehouse_id' => $sale->warehouse_id,
            'generar_como' => 'SALDO',
            'concepto' => 'POR_DEVOLUCION',
            'motivo' => 'Prueba',
            'tax_rate' => 0,
            'discount' => 0,
            'shipping' => 0,
            'credit_note_items' => array_map(fn ($l) => [
                'product_id' => $this->product->id,
                'quantity' => $l[0],
                'product_price' => $l[1],
                'discount_type' => Sale::FIXED,
                'discount_value' => 0,
                'tax_type' => Sale::EXCLUSIVE,
                'tax_value' => 0,
                'sale_unit' => Unit::query()->value('id'),
            ], $lineas),
        ];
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

    private function user(Store $store, array $permissions): User
    {
        $suffix = Str::lower(Str::random(8));
        $user = User::create([
            'first_name' => 'Cajero',
            'last_name' => $suffix,
            'email' => "nota-{$suffix}@example.test",
            'phone' => '0988888888',
            'password' => bcrypt('secret123'),
            'status' => true,
        ]);
        $user->stores()->attach($store->id);
        setPermissionsTeamId($store->id);
        $role = Role::create(['store_id' => $store->id, 'name' => "rol-{$suffix}", 'display_name' => 'Rol', 'guard_name' => 'web']);
        $role->syncPermissions(array_map(
            fn ($name) => Permission::firstOrCreate(['name' => $name, 'guard_name' => 'web']),
            $permissions
        ));
        $user->assignRole($role);

        return $user;
    }
}
