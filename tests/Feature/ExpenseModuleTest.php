<?php

namespace Tests\Feature;

use App\Models\CashRegister;
use App\Models\Expense;
use App\Models\ExpenseCategory;
use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\POSRegister;
use App\Models\Role;
use App\Models\SaaSPlan;
use App\Models\Store;
use App\Models\User;
use App\Models\Warehouse;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

class ExpenseModuleTest extends TestCase
{
    use DatabaseTransactions;

    /** @var array<int, int> store_id => organization_id */
    private array $organizations = [];

    public function test_sin_descripcion_el_gasto_toma_el_nombre_de_la_categoria(): void
    {
        [$store, $user, $warehouse] = $this->context('titulo');
        $category = ExpenseCategory::create(['store_id' => $store->id, 'name' => 'Pago Jessica']);
        Sanctum::actingAs($user, ['*']);

        $this->withHeaders($this->headers($store))->postJson('/api/expenses', [
            'date' => '2026-12-20', 'warehouse_id' => $warehouse->id,
            'expense_category_id' => $category->id, 'amount' => 30, 'title' => '',
        ])->assertCreated();

        $this->assertDatabaseHas('expenses', ['expense_category_id' => $category->id, 'title' => 'Pago Jessica', 'amount' => 30]);
        $this->assertSame('2026-12-20', Expense::where('expense_category_id', $category->id)->first()->date->toDateString());
    }

    public function test_monto_cero_y_categoria_de_otra_tienda_se_rechazan(): void
    {
        [$store, $user, $warehouse] = $this->context('validar');
        [$otherStore] = $this->context('ajena');
        $mine = ExpenseCategory::create(['store_id' => $store->id, 'name' => 'Local']);
        $foreign = ExpenseCategory::create(['store_id' => $otherStore->id, 'name' => 'Ajena']);
        Sanctum::actingAs($user, ['*']);
        $headers = $this->headers($store);

        $this->withHeaders($headers)->postJson('/api/expenses', [
            'date' => '2026-12-20', 'warehouse_id' => $warehouse->id, 'expense_category_id' => $mine->id, 'amount' => 0,
        ])->assertUnprocessable()->assertJsonPath('message', 'El monto debe ser mayor a cero.');

        $this->withHeaders($headers)->postJson('/api/expenses', [
            'date' => '2026-12-20', 'warehouse_id' => $warehouse->id, 'expense_category_id' => $foreign->id, 'amount' => 5,
        ])->assertUnprocessable()->assertJsonPath('message', 'Esa categoría no es de esta tienda.');

        $this->assertSame(0, Expense::where('warehouse_id', $warehouse->id)->count());
    }

    public function test_el_listado_del_mes_suma_filtra_y_busca_por_descripcion_o_categoria(): void
    {
        [$store, $user, $warehouse] = $this->context('listado');
        [, , $foreignWarehouse] = $this->context('otra');
        $pay = ExpenseCategory::create(['store_id' => $store->id, 'name' => 'Pago Jessica']);
        $rent = ExpenseCategory::create(['store_id' => $store->id, 'name' => 'Local']);
        $this->expense($warehouse, $pay, 30, '2026-12-20', 'SABADO Y DOMINGO', true);
        $this->expense($warehouse, $pay, 15, '2026-12-09', 'Pagos');
        $this->expense($warehouse, $rent, 3.25, '2026-12-02', 'Funda de basura');
        $this->expense($warehouse, $rent, 99, '2026-11-30', 'Mes anterior');
        $this->expense($foreignWarehouse, $pay, 500, '2026-12-10', 'Otra tienda');
        Sanctum::actingAs($user, ['*']);
        $get = fn (string $query) => $this->withHeaders($this->headers($store))
            ->getJson('/api/expenses/overview?start_date=2026-12-01&end_date=2026-12-31'.$query)->assertOk();

        $all = $get('');
        $all->assertJsonCount(3, 'data')
            ->assertJsonPath('summary.count', 3)
            ->assertJsonPath('summary.amount', 48.25)
            ->assertJsonPath('summary.from_cash', 30)
            ->assertJsonPath('data.0.title', 'SABADO Y DOMINGO')
            ->assertJsonPath('data.0.paid_from_cash', true);
        $categories = collect($all->json('categories'))->keyBy('name');
        $this->assertSame(2, $categories['Pago Jessica']['count']);
        $this->assertSame(45, (int) $categories['Pago Jessica']['amount']);

        $get('&expense_category_id='.$rent->id)->assertJsonCount(1, 'data')->assertJsonPath('summary.amount', 3.25);
        $get('&search=sabado')->assertJsonCount(1, 'data')->assertJsonPath('data.0.amount', 30);
        $get('&search=jessica')->assertJsonCount(2, 'data');

        // El listado antiguo también busca por descripción.
        $this->withHeaders($this->headers($store))->getJson('/api/expenses?filter[search]=basura')
            ->assertOk()->assertJsonCount(1, 'data');
    }

    public function test_el_formulario_sugiere_el_almacen_con_caja_abierta_y_descripciones_recientes(): void
    {
        [$store, $user, $warehouse] = $this->context('contexto');
        $second = $this->warehouse($store, 'Bodega 2');
        $pay = ExpenseCategory::create(['store_id' => $store->id, 'name' => 'Pago Jessica']);
        ExpenseCategory::create(['store_id' => $store->id, 'name' => 'Transporte']);
        $this->expense($warehouse, $pay, 30, '2026-12-20', 'SABADO Y DOMINGO');
        $this->expense($warehouse, $pay, 30, '2026-12-13', 'sabado y domingo ');
        $register = CashRegister::create([
            'store_id' => $store->id, 'warehouse_id' => $second->id, 'name' => 'Caja 2',
            'code' => 'CJ-'.Str::upper(Str::random(8)), 'is_active' => true,
        ]);
        POSRegister::create(['cash_in_hand' => 40, 'user_id' => $user->id, 'warehouse_id' => $second->id, 'cash_register_id' => $register->id]);
        Sanctum::actingAs($user, ['*']);

        $response = $this->withHeaders($this->headers($store))->getJson('/api/expenses/form-context')->assertOk();

        $response->assertJsonPath('default_warehouse_id', $second->id)
            ->assertJsonPath('open_cash.0.warehouse_id', $second->id)
            ->assertJsonPath('open_cash.0.balance', 40)
            ->assertJsonCount(2, 'warehouses')
            ->assertJsonCount(1, 'recent_titles');
        $this->assertSame(2, collect($response->json('categories'))->firstWhere('name', 'Pago Jessica')['count']);
    }

    private function expense(Warehouse $warehouse, ExpenseCategory $category, float $amount, string $date, string $title, bool $fromCash = false): Expense
    {
        return Expense::create([
            'date' => $date, 'warehouse_id' => $warehouse->id, 'expense_category_id' => $category->id,
            'amount' => $amount, 'title' => $title, 'paid_from_cash' => $fromCash,
            'reference_code' => 'GA_'.Str::upper(Str::random(5)),
        ]);
    }

    private function warehouse(Store $store, string $name): Warehouse
    {
        $suffix = Str::lower(Str::random(6));

        return Warehouse::create([
            'store_id' => $store->id, 'name' => "{$name} {$suffix}", 'phone' => '0999999999',
            'country' => 'Ecuador', 'city' => 'Manta', 'email' => "w-{$suffix}@example.test", 'is_active' => true,
        ]);
    }

    private function headers(Store $store): array
    {
        return ['X-Organization-Id' => (string) $this->organizations[$store->id], 'X-Store-Id' => (string) $store->id];
    }

    private function context(string $label): array
    {
        $suffix = Str::lower(Str::random(8));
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
        $store = Store::create(['organization_id' => $organization->id, 'name' => "Gastos {$label}", 'slug' => "gastos-{$label}-{$suffix}", 'is_active' => true]);
        $this->organizations[$store->id] = $organization->id;
        $user = User::create([
            'first_name' => 'Gastos', 'last_name' => 'Tester',
            'email' => "gastos-{$label}-{$suffix}@example.test", 'phone' => '0999999999',
            'password' => bcrypt('secret123'), 'status' => true,
        ]);
        $user->stores()->attach($store->id);
        $organization->users()->attach($user->id, ['role' => Organization::ROLE_MEMBER, 'status' => Organization::STATUS_ACTIVE]);
        setPermissionsTeamId($store->id);
        $role = Role::create(['store_id' => $store->id, 'name' => "rol-{$suffix}", 'display_name' => 'Rol', 'guard_name' => 'web']);
        $role->syncPermissions(array_map(
            fn ($name) => Permission::firstOrCreate(['name' => $name, 'guard_name' => 'web']),
            ['manage_expenses', 'manage_expense_categories']
        ));
        $user->assignRole($role);

        return [$store, $user, $this->warehouse($store, 'Local')];
    }
}
