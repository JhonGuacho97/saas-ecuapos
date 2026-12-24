<?php

namespace Tests\Feature;

use App\Models\CashMovement;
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
use App\Services\ProfitLossReportService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * Caja y Gastos siempre de acuerdo: si la caja dice que un gasto no
 * ocurrió, el gasto no resta en Pérdidas y ganancias.
 */
class CashExpenseConsistencyTest extends TestCase
{
    use DatabaseTransactions;

    /** @var array<int, int> store_id => organization_id */
    private array $organizations = [];

    private const PERMISSIONS = ['manage_cash_control', 'create_cash_expense', 'reverse_cash_movement', 'manage_expenses', 'manage_expense_categories'];

    public function test_revertir_en_caja_el_pago_de_un_gasto_lo_anula_y_sale_de_perdidas_y_ganancias(): void
    {
        [$store, $warehouse, $user, $session, $category] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $this->expenseFromCash($store, $category, 40, 'Depositos Cta Bco');
        $kept = $this->expenseFromCash($store, $category, 5, 'Fundas');
        $deposit = Expense::where('title', 'Depositos Cta Bco')->firstOrFail();

        $this->withHeaders($this->headers($store))
            ->postJson("/api/cash-control/movements/{$deposit->cash_movement_id}/reverse", ['reason' => 'era un depósito'])
            ->assertOk();

        $deposit = Expense::withVoided()->findOrFail($deposit->id);
        $this->assertNotNull($deposit->voided_at);
        $this->assertSame('Revertido en caja: era un depósito', $deposit->void_reason);
        $this->assertSame(0, Expense::whereKey($deposit->id)->count());
        $this->assertEqualsWithDelta(95.0, app(\App\Services\CashControlService::class)->currentBalance($session->fresh()), 0.001);

        $report = app(ProfitLossReportService::class)->generate(today()->subDay()->toDateString(), today()->addDay()->toDateString(), $store->id);
        $this->assertEqualsWithDelta(5.0, (float) $report['expenses'], 0.001);

        // El listado lo muestra anulado, pero fuera del total.
        $overview = $this->withHeaders($this->headers($store))
            ->getJson('/api/expenses/overview?start_date='.today()->subDay()->toDateString().'&end_date='.today()->addDay()->toDateString())
            ->assertOk();
        $overview->assertJsonPath('summary.amount', 5)->assertJsonCount(2, 'data');
        $rows = collect($overview->json('data'))->keyBy('id');
        $this->assertTrue($rows[$deposit->id]['voided']);
        $this->assertFalse($rows[$kept['id']]['voided']);
    }

    public function test_los_cobros_de_ventas_no_se_revierten_desde_caja(): void
    {
        [$store, , $user, $session] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $sale = CashMovement::create([
            'pos_register_id' => $session->id, 'cash_register_id' => $session->cash_register_id,
            'store_id' => $store->id, 'warehouse_id' => $session->warehouse_id, 'user_id' => $user->id,
            'type' => CashMovement::SALE_PAYMENT, 'direction' => CashMovement::IN, 'amount' => 10,
            'balance_after' => 110, 'description' => 'Cobro en efectivo de venta',
        ]);

        $this->withHeaders($this->headers($store))
            ->postJson("/api/cash-control/movements/{$sale->id}/reverse", ['reason' => 'prueba de reversión'])
            ->assertUnprocessable();
        $this->assertFalse(CashMovement::where('reversed_movement_id', $sale->id)->exists());
    }

    public function test_anular_desde_gastos_devuelve_el_dinero_si_la_caja_sigue_abierta_y_si_cerro_solo_anula(): void
    {
        [$store, , $user, $session, $category] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $open = $this->expenseFromCash($store, $category, 30, 'Pago Jessica');
        $closedOne = $this->expenseFromCash($store, $category, 12, 'Almuerzo');

        $this->withHeaders($this->headers($store))->postJson("/api/expenses/{$open['id']}/void", ['reason' => 'se registró dos veces'])->assertOk();
        $movementId = Expense::withVoided()->findOrFail($open['id'])->cash_movement_id;
        $this->assertTrue(CashMovement::where('reversed_movement_id', $movementId)->exists());
        $this->assertEqualsWithDelta(88.0, app(\App\Services\CashControlService::class)->currentBalance($session->fresh()), 0.001);

        $session->update(['closed_at' => now()]);
        $this->withHeaders($this->headers($store))->postJson("/api/expenses/{$closedOne['id']}/void", ['reason' => 'no era gasto'])->assertOk();
        $closed = Expense::withVoided()->findOrFail($closedOne['id']);
        $this->assertNotNull($closed->voided_at);
        $this->assertFalse(CashMovement::where('reversed_movement_id', $closed->cash_movement_id)->exists());

        $this->withHeaders($this->headers($store))->postJson("/api/expenses/{$closedOne['id']}/void", ['reason' => 'otra vez'])
            ->assertUnprocessable();
    }

    public function test_gasto_desde_caja_queda_en_gastos_y_el_resumen_del_turno_cuadra(): void
    {
        [$store, , $user, $session, $category] = $this->context();
        Sanctum::actingAs($user, ['*']);
        CashMovement::create([
            'pos_register_id' => $session->id, 'cash_register_id' => $session->cash_register_id,
            'store_id' => $store->id, 'warehouse_id' => $session->warehouse_id, 'user_id' => $user->id,
            'type' => CashMovement::SALE_PAYMENT, 'direction' => CashMovement::IN, 'amount' => 25,
            'balance_after' => 125, 'description' => 'Cobro en efectivo de venta',
        ]);

        $created = $this->expenseFromCash($store, $category, 7.5, '');
        $expense = Expense::findOrFail($created['id']);
        $this->assertSame('Servicios', $expense->title);
        $this->assertTrue($expense->paid_from_cash);
        $this->assertSame(CashMovement::EXPENSE_PAYMENT, CashMovement::find($expense->cash_movement_id)->type);
        $wrong = $this->expenseFromCash($store, $category, 3, 'Error');
        $this->withHeaders($this->headers($store))
            ->postJson('/api/cash-control/movements/'.Expense::find($wrong['id'])->cash_movement_id.'/reverse', ['reason' => 'me equivoqué'])
            ->assertOk();

        $summary = $this->withHeaders($this->headers($store))->getJson('/api/cash-control/movements')->assertOk()->json('summary');
        $this->assertEquals(100, $summary['opening_cash']);
        $this->assertEquals(25, $summary['cash_sales']);
        $this->assertEquals(0, $summary['other_income']);
        $this->assertEquals(7.5, $summary['total_out']);
        $this->assertEquals(117.5, $summary['expected_cash']);
        $this->assertSame(1, $summary['reversed_count']);
        $this->assertEqualsWithDelta($summary['expected_cash'], $summary['opening_cash'] + $summary['cash_sales'] + $summary['other_income'] - $summary['total_out'], 0.001);

        $this->withHeaders($this->headers($store))->postJson('/api/cash-control/expenses', [
            'amount' => 500, 'expense_category_id' => $category->id,
        ])->assertUnprocessable();
    }

    public function test_el_comando_anula_los_revertidos_y_pasa_los_egresos_manuales_a_gastos(): void
    {
        [$store, , $user, $session, $category] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $reverted = $this->expenseFromCash($store, $category, 40, 'Deposito');
        $movementId = Expense::find($reverted['id'])->cash_movement_id;
        // Reversión antigua: se hizo antes de que la caja anulara el gasto.
        CashMovement::create([
            'pos_register_id' => $session->id, 'cash_register_id' => $session->cash_register_id,
            'store_id' => $store->id, 'warehouse_id' => $session->warehouse_id, 'user_id' => $user->id, 'approved_by' => $user->id,
            'type' => CashMovement::REVERSAL, 'direction' => CashMovement::IN, 'amount' => 40, 'balance_after' => 100,
            'description' => 'Reversión: Deposito', 'reversed_movement_id' => $movementId, 'reversal_reason' => 'edicion',
        ]);
        $egreso = CashMovement::create([
            'pos_register_id' => $session->id, 'cash_register_id' => $session->cash_register_id,
            'store_id' => $store->id, 'warehouse_id' => $session->warehouse_id, 'user_id' => $user->id,
            'type' => CashMovement::MANUAL_EXPENSE, 'direction' => CashMovement::OUT, 'amount' => 7.5,
            'balance_after' => 92.5, 'description' => 'Pago de luz',
        ]);
        // 23:14 UTC del 18 = 18:14 en Ecuador: el gasto va con la fecha local.
        $egreso->forceFill(['created_at' => '2026-12-18 23:14:00'])->saveQuietly();

        $loan = CashMovement::create([
            'pos_register_id' => $session->id, 'cash_register_id' => $session->cash_register_id,
            'store_id' => $store->id, 'warehouse_id' => $session->warehouse_id, 'user_id' => $user->id,
            'type' => CashMovement::MANUAL_EXPENSE, 'direction' => CashMovement::OUT, 'amount' => 3,
            'balance_after' => 89.5, 'description' => 'prestamo a vecino',
        ]);

        $this->artisan('cash:reconcile-expenses')->assertSuccessful();
        $this->assertNull(Expense::withVoided()->find($reverted['id'])->voided_at);
        $this->assertFalse(Expense::withVoided()->where('cash_movement_id', $egreso->id)->exists());

        $this->artisan('cash:reconcile-expenses', ['--apply' => true, '--skip' => (string) $loan->id])->assertSuccessful();
        $this->assertFalse(Expense::withVoided()->where('cash_movement_id', $loan->id)->exists());
        $voided = Expense::withVoided()->find($reverted['id']);
        $this->assertNotNull($voided->voided_at);
        $this->assertSame('Revertido en caja: edicion', $voided->void_reason);
        $fromCash = Expense::where('cash_movement_id', $egreso->id)->firstOrFail();
        $this->assertSame('Pago de luz', $fromCash->title);
        $this->assertSame('2026-12-18', $fromCash->date->toDateString());
        $this->assertSame('Gastos de caja', $fromCash->expenseCategory->name);
        $this->assertEquals(7.5, (float) $fromCash->amount);

        // Correrlo otra vez no duplica nada.
        $this->artisan('cash:reconcile-expenses', ['--apply' => true, '--skip' => (string) $loan->id])->assertSuccessful();
        $this->assertSame(1, Expense::withVoided()->where('cash_movement_id', $egreso->id)->count());
    }

    private function expenseFromCash(Store $store, ExpenseCategory $category, float $amount, string $title): array
    {
        return $this->withHeaders($this->headers($store))->postJson('/api/cash-control/expenses', [
            'amount' => $amount, 'expense_category_id' => $category->id, 'title' => $title,
        ])->assertOk()->json('data');
    }

    private function headers(Store $store): array
    {
        return ['X-Organization-Id' => (string) $this->organizations[$store->id], 'X-Store-Id' => (string) $store->id];
    }

    private function context(): array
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
        $store = Store::create(['organization_id' => $organization->id, 'name' => "Caja gastos {$suffix}", 'slug' => "caja-gastos-{$suffix}", 'is_active' => true]);
        $this->organizations[$store->id] = $organization->id;
        $warehouse = Warehouse::create([
            'store_id' => $store->id, 'name' => "Sucursal {$suffix}", 'phone' => '0999999999',
            'country' => 'Ecuador', 'city' => 'Manta', 'email' => "sucursal-{$suffix}@example.test", 'is_active' => true,
        ]);
        $user = User::create([
            'first_name' => 'Cajero', 'last_name' => 'Prueba', 'email' => "cajero-{$suffix}@example.test",
            'phone' => '0987654321', 'password' => bcrypt('secret123'), 'status' => true,
        ]);
        $user->stores()->attach($store->id);
        $organization->users()->attach($user->id, ['role' => Organization::ROLE_MEMBER, 'status' => Organization::STATUS_ACTIVE]);
        setPermissionsTeamId($store->id);
        $role = Role::create(['store_id' => $store->id, 'name' => "rol-{$suffix}", 'display_name' => 'Rol', 'guard_name' => 'web']);
        $role->syncPermissions(array_map(
            fn ($name) => Permission::firstOrCreate(['name' => $name, 'guard_name' => 'web']),
            self::PERMISSIONS
        ));
        $user->assignRole($role);
        $register = CashRegister::create([
            'store_id' => $store->id, 'warehouse_id' => $warehouse->id, 'name' => 'Caja 1',
            'code' => 'CJ-'.Str::upper(Str::random(8)), 'is_active' => true,
        ]);
        $session = POSRegister::create(['cash_in_hand' => 100, 'user_id' => $user->id, 'warehouse_id' => $warehouse->id, 'cash_register_id' => $register->id]);
        $category = ExpenseCategory::create(['store_id' => $store->id, 'name' => 'Servicios']);

        return [$store, $warehouse, $user, $session, $category];
    }
}
