<?php

namespace Tests\Feature;

use App\Models\CashMovement;
use App\Models\CashRegister;
use App\Models\Expense;
use App\Models\ExpenseCategory;
use App\Models\FinanceAccount;
use App\Models\FinanceMovement;
use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\POSRegister;
use App\Models\Role;
use App\Models\SaaSPlan;
use App\Models\Store;
use App\Models\User;
use App\Models\Warehouse;
use App\Services\CashControlService;
use App\Services\ProfitLossReportService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * Finanzas: cuentas del negocio, mover dinero y su efecto (o no) en la
 * utilidad.
 */
class FinanceModuleTest extends TestCase
{
    use DatabaseTransactions;

    private array $organizations = [];

    private const PERMISSIONS = ['manage_finances', 'manage_cash_control', 'withdraw_cash', 'reverse_cash_movement', 'manage_expenses', 'manage_expense_categories'];

    public function test_crear_cuentas_y_mover_dinero_entre_ellas_sin_tocar_la_utilidad(): void
    {
        [$store, , $user] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $bank = $this->account($store, ['type' => 'BANK', 'name' => 'Banco Pichincha', 'account_kind' => 'AHORROS', 'last_digits' => '4521', 'opening_balance' => 500]);
        $wallet = $this->account($store, ['type' => 'WALLET', 'name' => 'Caja fuerte', 'opening_balance' => 80]);

        $this->api($store)->postJson('/api/finances/transfers', ['from' => 'account:'.$bank['id'], 'to' => 'account:'.$wallet['id'], 'amount' => 120])->assertOk();
        // No se puede sacar más de lo que hay.
        $this->api($store)->postJson('/api/finances/transfers', ['from' => 'account:'.$wallet['id'], 'to' => 'account:'.$bank['id'], 'amount' => 1000])->assertUnprocessable();

        $overview = $this->api($store)->getJson('/api/finances/overview')->assertOk();
        $balances = collect($overview->json('accounts'))->pluck('balance', 'id');
        $this->assertEqualsWithDelta(380, $balances[$bank['id']], 0.001);
        $this->assertEqualsWithDelta(200, $balances[$wallet['id']], 0.001);
        $this->assertEqualsWithDelta(580 + 100, (float) $overview->json('total'), 0.001); // + caja abierta

        $movements = $this->api($store)->getJson('/api/finances/movements')->assertOk();
        $movements->assertJsonCount(2, 'data')->assertJsonPath('summary.money_in', 0)->assertJsonPath('summary.money_out', 0);
        $this->assertSame('Caja fuerte', collect($movements->json('data'))->firstWhere('type', 'TRANSFER_OUT')['counterpart']);

        // Anular una transferencia anula los dos lados.
        $this->api($store)->postJson('/api/finances/movements/'.$movements->json('data.0.id').'/void', ['reason' => 'me equivoqué'])->assertOk();
        $this->assertSame(0, FinanceMovement::active()->where('store_id', $store->id)->count());
        $this->assertEqualsWithDelta(500, app(\App\Services\FinanceService::class)->balance(FinanceAccount::find($bank['id'])), 0.001);
    }

    public function test_deposito_desde_caja_llega_al_banco_y_revertirlo_en_caja_lo_quita(): void
    {
        [$store, , $user, $session] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $bank = $this->account($store, ['type' => 'BANK', 'name' => 'Banco Guayaquil', 'opening_balance' => 0]);

        // Desde Caja › «Retiro / depósito al banco» eligiendo la cuenta.
        $this->api($store)->postJson('/api/cash-control/movements', ['type' => 'WITHDRAWAL', 'amount' => 60, 'finance_account_id' => $bank['id']])->assertOk();
        $withdrawal = CashMovement::where('pos_register_id', $session->id)->where('type', CashMovement::WITHDRAWAL)->firstOrFail();
        $this->assertSame('Depósito a Banco Guayaquil', $withdrawal->description);
        $deposit = FinanceMovement::where('cash_movement_id', $withdrawal->id)->firstOrFail();
        $this->assertSame(FinanceMovement::FROM_CASH, $deposit->type);
        $this->assertEqualsWithDelta(40, app(CashControlService::class)->currentBalance($session->fresh()), 0.001);
        $this->assertEqualsWithDelta(60, $this->balance($bank['id']), 0.001);

        // El libro de caja muestra a dónde fue.
        $row = collect($this->api($store)->getJson('/api/cash-control/movements')->assertOk()->json('data'))->firstWhere('id', $withdrawal->id);
        $this->assertSame('Banco Guayaquil', $row['finance_account']);

        $this->api($store)->postJson("/api/cash-control/movements/{$withdrawal->id}/reverse", ['reason' => 'no se depositó'])->assertOk();
        $this->assertNotNull($deposit->fresh()->voided_at);
        $this->assertEqualsWithDelta(0, $this->balance($bank['id']), 0.001);
        $this->assertEqualsWithDelta(100, app(CashControlService::class)->currentBalance($session->fresh()), 0.001);

        // «Mover dinero» del banco a la caja abierta también queda en el libro de caja.
        $this->account($store, ['type' => 'WALLET', 'name' => 'Billetera', 'opening_balance' => 30]);
        $wallet = FinanceAccount::where('store_id', $store->id)->where('name', 'Billetera')->firstOrFail();
        $this->api($store)->postJson('/api/finances/transfers', ['from' => 'account:'.$wallet->id, 'to' => 'cash:'.$session->cash_register_id, 'amount' => 10])->assertOk();
        $this->assertEqualsWithDelta(110, app(CashControlService::class)->currentBalance($session->fresh()), 0.001);
        $this->assertEqualsWithDelta(20, $this->balance($wallet->id), 0.001);
    }

    public function test_gasto_pagado_desde_el_banco_queda_en_gastos_y_en_la_cuenta(): void
    {
        [$store, $warehouse, $user, , $category] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $bank = $this->account($store, ['type' => 'BANK', 'name' => 'Produbanco', 'opening_balance' => 200]);

        // Desde Finanzas › Registrar › Gasto.
        $created = $this->api($store)->postJson('/api/finances/movements', [
            'type' => 'EXPENSE', 'finance_account_id' => $bank['id'], 'amount' => 45.5, 'expense_category_id' => $category->id,
        ])->assertOk()->json('data');
        $expense = Expense::findOrFail($created['expense_id']);
        $this->assertSame('Servicios', $expense->title);
        $this->assertFalse($expense->paid_from_cash);
        $this->assertEqualsWithDelta(154.5, $this->balance($bank['id']), 0.001);

        // Desde Gastos eligiendo la cuenta; editarlo actualiza la cuenta y borrarlo la devuelve.
        $fromExpenses = $this->api($store)->postJson('/api/expenses', [
            'date' => today()->toDateString(), 'warehouse_id' => $warehouse->id, 'expense_category_id' => $category->id,
            'amount' => 20, 'title' => 'Internet', 'finance_account_id' => $bank['id'],
        ])->assertCreated()->json('data');
        $this->assertEqualsWithDelta(134.5, $this->balance($bank['id']), 0.001);
        $this->api($store)->putJson("/api/expenses/{$fromExpenses['id']}", [
            'date' => today()->toDateString(), 'warehouse_id' => $warehouse->id, 'expense_category_id' => $category->id,
            'amount' => 25, 'title' => 'Internet',
        ])->assertOk();
        $this->assertEqualsWithDelta(129.5, $this->balance($bank['id']), 0.001);
        $row = collect($this->api($store)->getJson('/api/expenses/overview')->assertOk()->json('data'))->firstWhere('id', $fromExpenses['id']);
        $this->assertSame('Produbanco', $row['paid_from_account']['name']);
        $this->api($store)->deleteJson("/api/expenses/{$fromExpenses['id']}")->assertOk();
        $this->assertEqualsWithDelta(154.5, $this->balance($bank['id']), 0.001);

        // Anular el gasto desde Finanzas lo anula en Gastos.
        $movement = FinanceMovement::active()->where('expense_id', $expense->id)->firstOrFail();
        $this->api($store)->postJson("/api/finances/movements/{$movement->id}/void", ['reason' => 'duplicado'])->assertOk();
        $this->assertNotNull(Expense::withVoided()->find($expense->id)->voided_at);
        $this->assertEqualsWithDelta(200, $this->balance($bank['id']), 0.001);
    }

    public function test_otro_ingreso_suma_en_la_utilidad_y_aportes_o_retiros_del_dueno_no(): void
    {
        [$store, , $user] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $bank = $this->account($store, ['type' => 'BANK', 'name' => 'Banco', 'opening_balance' => 100]);
        $report = fn () => app(ProfitLossReportService::class)->generate(today()->subDay()->toDateString(), today()->addDay()->toDateString(), $store->id);
        $before = (float) $report()['net_profit'];

        foreach ([['OTHER_INCOME', 3.25], ['OWNER_CONTRIBUTION', 500], ['OWNER_WITHDRAWAL', 50]] as [$type, $amount]) {
            $this->api($store)->postJson('/api/finances/movements', ['type' => $type, 'finance_account_id' => $bank['id'], 'amount' => $amount])->assertOk();
        }

        $after = $report();
        $this->assertEqualsWithDelta(3.25, (float) $after['other_income'], 0.001);
        $this->assertEqualsWithDelta($before + 3.25, (float) $after['net_profit'], 0.001);
        $this->assertEqualsWithDelta(553.25, $this->balance($bank['id']), 0.001);

        // Ajustar al saldo real registra solo la diferencia.
        $this->api($store)->postJson("/api/finances/accounts/{$bank['id']}/adjust", ['real_balance' => 550])->assertOk();
        $this->assertEqualsWithDelta(550, $this->balance($bank['id']), 0.001);
        $this->assertSame(FinanceMovement::OUT, FinanceMovement::where('type', FinanceMovement::ADJUSTMENT)->where('finance_account_id', $bank['id'])->value('direction'));
    }

    public function test_sin_permiso_no_se_ve_finanzas_ni_se_paga_desde_una_cuenta(): void
    {
        [$store, $warehouse, $user, , $category] = $this->context();
        $bank = FinanceAccount::create(['store_id' => $store->id, 'type' => 'BANK', 'name' => 'Banco', 'opening_balance' => 100, 'opening_date' => today()]);
        setPermissionsTeamId($store->id);
        $user->roles()->first()->revokePermissionTo('manage_finances');
        app(\Spatie\Permission\PermissionRegistrar::class)->forgetCachedPermissions();
        Sanctum::actingAs($user->fresh(), ['*']);

        $this->api($store)->getJson('/api/finances/overview')->assertForbidden();
        $this->api($store)->getJson('/api/expenses/form-context')->assertOk()->assertJsonCount(0, 'finance_accounts');
        $this->api($store)->postJson('/api/expenses', [
            'date' => today()->toDateString(), 'warehouse_id' => $warehouse->id, 'expense_category_id' => $category->id,
            'amount' => 20, 'title' => 'Internet', 'finance_account_id' => $bank->id,
        ])->assertCreated();
        $this->assertSame(0, FinanceMovement::where('finance_account_id', $bank->id)->count());

        // Otra tienda no puede usar la cuenta.
        [$other, , $otherUser] = $this->context();
        Sanctum::actingAs($otherUser, ['*']);
        $this->api($other)->postJson('/api/finances/movements', ['type' => 'OTHER_INCOME', 'finance_account_id' => $bank->id, 'amount' => 5])->assertUnprocessable();
    }

    private function account(Store $store, array $data): array
    {
        return $this->api($store)->postJson('/api/finances/accounts', $data)->assertOk()->json('data');
    }

    private function balance(int $accountId): float
    {
        return app(\App\Services\FinanceService::class)->balance(FinanceAccount::findOrFail($accountId));
    }

    private function api(Store $store)
    {
        return $this->withHeaders(['X-Organization-Id' => (string) $this->organizations[$store->id], 'X-Store-Id' => (string) $store->id]);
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
        $store = Store::create(['organization_id' => $organization->id, 'name' => "Finanzas {$suffix}", 'slug' => "finanzas-{$suffix}", 'is_active' => true]);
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
