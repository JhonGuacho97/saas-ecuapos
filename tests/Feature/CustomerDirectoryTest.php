<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\Role;
use App\Models\SaaSPlan;
use App\Models\Sale;
use App\Models\SalesPayment;
use App\Models\Store;
use App\Models\User;
use App\Models\Warehouse;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * Lista de clientes con cifras, ficha del cliente y aviso de repetido.
 */
class CustomerDirectoryTest extends TestCase
{
    use DatabaseTransactions;

    private array $organizations = [];

    public function test_lista_con_cifras_filtros_y_consumidor_final_aparte(): void
    {
        [$store, $warehouse, $user] = $this->context(['manage_customers', 'view_accounts_receivable']);
        Sanctum::actingAs($user, ['*']);
        $walkIn = $this->customer($store, 'Consumidor Final', '9999999999999', ['tipo_identificacion' => '07']);
        $ana = $this->customer($store, 'Ana Torres', '1710034065', ['phone' => '0991234567', 'credit_enabled' => true, 'credit_limit' => 100]);
        $luis = $this->customer($store, 'Luis Mera', '0912345678001');
        $nuevo = $this->customer($store, 'Pedro Nuevo', 'P1234567', ['tipo_identificacion' => '06']);
        Customer::whereKey([$ana->id, $luis->id])->update(['created_at' => now()->subDays(60)]);

        $this->sale($warehouse, $ana, 40, 40, today()->subDays(3)->toDateString());
        $this->sale($warehouse, $ana, 60, 20, today()->subDays(1)->toDateString(), today()->subDay()->toDateString());
        $this->sale($warehouse, $luis, 15, 15, today()->subDays(10)->toDateString());
        $this->sale($warehouse, $walkIn, 5, 5, today()->toDateString());

        $all = $this->api($store)->getJson('/api/customers-directory')->assertOk();
        $this->assertSame([$ana->id, $luis->id, $nuevo->id], array_column($all->json('data'), 'id'));
        $all->assertJsonPath('counts.all', 3)->assertJsonPath('counts.debt', 1)->assertJsonPath('counts.credit', 1)
            ->assertJsonPath('counts.new', 1)->assertJsonPath('counts.inactive', 1)
            ->assertJsonPath('walk_in.id', $walkIn->id)->assertJsonPath('walk_in.sales_30d', 1)
            ->assertJsonPath('can_view_receivable', true);
        $first = $all->json('data.0');
        $this->assertSame(2, $first['sales_count']);
        $this->assertEqualsWithDelta(100, $first['total_spent'], 0.001);
        $this->assertSame(1, $first['days_since_last_sale']);
        $this->assertEqualsWithDelta(40, $first['balance'], 0.001);
        $this->assertEqualsWithDelta(40, $first['overdue'], 0.001);
        $this->assertEqualsWithDelta(40, $all->json('totals.receivable'), 0.001);

        $this->assertSame([$ana->id], array_column($this->api($store)->getJson('/api/customers-directory?filter=debt')->json('data'), 'id'));
        $this->assertSame([$nuevo->id], array_column($this->api($store)->getJson('/api/customers-directory?filter=inactive')->json('data'), 'id'));
        $this->assertSame([$luis->id], array_column($this->api($store)->getJson('/api/customers-directory?search=0912345')->json('data'), 'id'));
        $this->assertSame([$ana->id], array_column($this->api($store)->getJson('/api/customers-directory?search=099123')->json('data'), 'id'));
        $this->assertSame([$ana->id, $luis->id, $nuevo->id], array_column($this->api($store)->getJson('/api/customers-directory?sort=name')->json('data'), 'id'));

        // Otra tienda no ve estos clientes.
        [$other, , $otherUser] = $this->context(['manage_customers']);
        Sanctum::actingAs($otherUser, ['*']);
        $this->api($other)->getJson('/api/customers-directory')->assertOk()->assertJsonPath('counts.all', 0);
        $this->api($other)->getJson("/api/customers-directory/{$ana->id}")->assertForbidden()->assertJsonMissingPath("stats");
    }

    public function test_ficha_compras_y_aviso_de_repetido(): void
    {
        [$store, $warehouse, $user] = $this->context(['manage_customers', 'view_accounts_receivable', 'collect_accounts_receivable']);
        Sanctum::actingAs($user, ['*']);
        $ana = $this->customer($store, 'Ana Torres', '1710034065', ['credit_enabled' => true, 'credit_limit' => 100, 'default_payment_terms_days' => 15]);
        $this->sale($warehouse, $ana, 40, 40, today()->subDays(3)->toDateString());
        $pending = $this->sale($warehouse, $ana, 60, 20, today()->toDateString(), today()->addDays(15)->toDateString());

        $overview = $this->api($store)->getJson("/api/customers-directory/{$ana->id}")->assertOk();
        $overview->assertJsonPath('stats.sales_count', 2)->assertJsonPath('stats.average_ticket', 50)
            ->assertJsonPath('credit.outstanding_balance', 40)->assertJsonPath('credit.available_credit', 60)
            ->assertJsonPath('permissions.collect', true)->assertJsonPath('customer.is_walk_in', false)
            ->assertJsonPath('can_delete', false);

        $purchases = $this->api($store)->getJson("/api/customers-directory/{$ana->id}/purchases")->assertOk();
        $this->assertSame($pending->id, $purchases->json('data.0.id'));
        $this->assertEqualsWithDelta(40, $purchases->json('data.0.balance'), 0.001);
        $this->assertEqualsWithDelta(0, $purchases->json('data.1.balance'), 0.001);

        $this->api($store)->getJson('/api/customers-directory/lookup?identification=1710034065')->assertOk()
            ->assertJsonPath('exists', true)->assertJsonPath('customer.id', $ana->id);
        $this->api($store)->getJson("/api/customers-directory/lookup?identification=1710034065&except={$ana->id}")->assertJsonPath('exists', false);
        $this->api($store)->getJson('/api/customers-directory/lookup?identification=0102030405')->assertJsonPath('exists', false);
        // Consumidor Final no aparece en la ficha como cliente normal.
        $walkIn = $this->customer($store, 'Consumidor Final', '9999999999999', ['tipo_identificacion' => '07']);
        $this->api($store)->getJson("/api/customers-directory/{$walkIn->id}")->assertJsonPath('customer.is_walk_in', true)->assertJsonPath('can_delete', false);
    }

    public function test_no_se_elimina_un_cliente_con_ventas(): void
    {
        [$store, $warehouse, $user] = $this->context(['manage_customers']);
        Sanctum::actingAs($user, ['*']);
        $ana = $this->customer($store, 'Ana Torres', '1710034065');
        $empty = $this->customer($store, 'Sin compras', '0102030405');
        $this->sale($warehouse, $ana, 40, 40, today()->toDateString());

        $this->api($store)->deleteJson("/api/customers/{$ana->id}")->assertStatus(422);
        $this->assertNotNull(Customer::find($ana->id));
        $this->assertSame(1, Sale::where('customer_id', $ana->id)->count());

        $this->api($store)->getJson("/api/customers-directory/{$empty->id}")->assertJsonPath('can_delete', true);
        $this->api($store)->deleteJson("/api/customers/{$empty->id}")->assertOk();
        $this->assertNull(Customer::find($empty->id));
    }

    public function test_sin_permiso_de_clientes_no_entra(): void
    {
        [$store, , $user] = $this->context(['manage_sale']);
        Sanctum::actingAs($user, ['*']);
        $this->api($store)->getJson('/api/customers-directory')->assertStatus(403);
    }

    private function api(Store $store)
    {
        return $this->withHeaders(['X-Organization-Id' => (string) $this->organizations[$store->id], 'X-Store-Id' => (string) $store->id]);
    }

    private function customer(Store $store, string $name, ?string $identification, array $extra = []): Customer
    {
        return Customer::create(array_merge([
            'store_id' => $store->id, 'name' => $name, 'identification' => $identification,
            'tipo_identificacion' => $identification && strlen($identification) === 13 ? '04' : '05',
            'address' => 'Centro', 'country' => 'Ecuador', 'city' => 'Manta',
        ], $extra));
    }

    private function sale(Warehouse $warehouse, Customer $customer, float $total, float $paid, string $date, ?string $due = null): Sale
    {
        $sale = Sale::create([
            'date' => $date, 'customer_id' => $customer->id, 'warehouse_id' => $warehouse->id, 'grand_total' => $total,
            'paid_amount' => $paid, 'payment_type' => 1, 'status' => Sale::COMPLETED,
            'payment_status' => $paid >= $total ? Sale::PAID : ($paid > 0 ? Sale::PARTIAL_PAID : Sale::UNPAID),
            'payment_due_date' => $due, 'reference_code' => 'SA_'.Str::upper(Str::random(8)),
        ]);
        if ($paid > 0) {
            SalesPayment::create(['sale_id' => $sale->id, 'payment_date' => $date, 'payment_type' => 1, 'amount' => $paid]);
        }

        return $sale;
    }

    private function context(array $permissions): array
    {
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
        $store = Store::create(['organization_id' => $organization->id, 'name' => "Clientes {$suffix}", 'slug' => "clientes-{$suffix}", 'is_active' => true]);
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
        $role->syncPermissions(array_map(fn ($name) => Permission::firstOrCreate(['name' => $name, 'guard_name' => 'web']), $permissions));
        $user->assignRole($role);

        return [$store, $warehouse, $user];
    }
}
