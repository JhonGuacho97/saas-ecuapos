<?php

namespace Tests\Feature;

use App\Models\CashMovement;
use App\Models\CashRegister;
use App\Models\Customer;
use App\Models\ElectronicInvoice;
use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\POSRegister;
use App\Models\Role;
use App\Models\SaaSPlan;
use App\Models\Sale;
use App\Models\SalesPayment;
use App\Models\Store;
use App\Models\User;
use App\Models\Warehouse;
use App\Repositories\SaleRepository;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;
use Tests\TestCase;

/**
 * «Mis ventas recientes» del POS y edición de cobros: cada cajero ve solo
 * sus ventas, edita solo las suyas con «Editar mis ventas», y los cobros
 * bloqueados (caja cerrada, factura autorizada) no se tocan.
 */
class PosRecentSalesTest extends TestCase
{
    use DatabaseTransactions;

    private Store $store;
    private Warehouse $warehouse;
    private Customer $customer;
    private array $headers;
    private Organization $organization;

    public function test_cada_cajero_ve_solo_sus_ventas_aunque_sea_admin(): void
    {
        $this->context();
        $admin = $this->user(['manage_sale', 'manage_pos_screen', 'edit_own_sales']);
        $cashier = $this->user(['manage_pos_screen']);
        $mine = $this->sale($admin, 20);
        $this->sale($cashier, 30);

        Sanctum::actingAs($admin, ['*']);
        $response = $this->withHeaders($this->headers)->getJson('/api/pos/my-recent-sales')->assertOk();
        $this->assertSame([$mine->id], array_column($response->json('data'), 'id'));
        $this->assertTrue($response->json('meta.can_edit'));

        Sanctum::actingAs($cashier, ['*']);
        $response = $this->withHeaders($this->headers)->getJson('/api/pos/my-recent-sales?search=zzz-no-existe')->assertOk();
        $this->assertSame([], $response->json('data'));
        $this->assertFalse($response->json('meta.can_edit'));
    }

    public function test_cargar_mas_trae_la_pagina_siguiente(): void
    {
        $this->context();
        $cashier = $this->user(['manage_pos_screen']);
        foreach (range(1, 3) as $i) {
            $this->sale($cashier, 10 + $i);
        }

        Sanctum::actingAs($cashier, ['*']);
        $first = $this->withHeaders($this->headers)->getJson('/api/pos/my-recent-sales?page=1&per_page=2')->assertOk();
        $second = $this->withHeaders($this->headers)->getJson('/api/pos/my-recent-sales?page=2&per_page=2')->assertOk();

        $this->assertSame(1, $first->json('meta.current_page'));
        $this->assertSame(2, $second->json('meta.current_page'));
        $this->assertSame(2, $second->json('meta.last_page'));
        $this->assertCount(2, $first->json('data'));
        $this->assertCount(1, $second->json('data'));
        $this->assertSame([], array_intersect(
            array_column($first->json('data'), 'id'),
            array_column($second->json('data'), 'id')
        ));
    }

    public function test_con_editar_mis_ventas_el_cajero_edita_solo_las_suyas(): void
    {
        $this->context();
        $cashier = $this->user(['manage_pos_screen', 'edit_own_sales']);
        $other = $this->user(['manage_pos_screen']);
        $own = $this->sale($cashier, 20);
        $foreign = $this->sale($other, 20);

        Sanctum::actingAs($cashier, ['*']);
        $this->withHeaders($this->headers)->getJson("/api/sales/{$own->id}/edit")->assertOk();
        $this->withHeaders($this->headers)->getJson("/api/sales/{$own->id}/payment-lines")->assertOk();
        $this->withHeaders($this->headers)->getJson("/api/sale-info/{$own->id}")->assertOk();
        $this->assertRejected($this->withHeaders($this->headers)->getJson("/api/sales/{$foreign->id}/edit"),
            'Solo puedes editar tus propias ventas.');
        $this->assertRejected($this->withHeaders($this->headers)->patchJson("/api/sales/{$foreign->id}", [
            'date' => now()->toDateString(), 'customer_id' => $this->customer->id,
            'warehouse_id' => $this->warehouse->id, 'payment_type' => 1, 'payment_status' => Sale::PAID, 'status' => Sale::COMPLETED, 'sale_items' => [],
        ]), 'Solo puedes editar tus propias ventas.');
        $this->assertRejected($this->withHeaders($this->headers)->getJson("/api/sale-info/{$foreign->id}"),
            'Solo puedes ver el ticket de tus propias ventas.');

        // Sin el permiso nuevo no puede editar ni sus propias ventas.
        Sanctum::actingAs($other, ['*']);
        $this->withHeaders($this->headers)->getJson("/api/sales/{$foreign->id}/edit")->assertForbidden();
    }

    public function test_cambiar_efectivo_por_transferencia_recalcula_lo_cobrado(): void
    {
        $this->context();
        $cashier = $this->user(['manage_pos_screen', 'edit_own_sales']);
        $register = $this->openRegister($cashier);
        Auth::login($cashier);
        $sale = $this->sale($cashier, 20);
        $cash = $this->pay($sale, SalesPayment::CASH, 20);
        $this->assertSame($register->id, $cash->fresh()->pos_register_id);

        $this->sync($sale, [
            ['id' => $cash->id, 'payment_type' => SalesPayment::BANK_TRANSFER, 'amount' => 12, 'reference' => 'TRX-1'],
            ['payment_type' => SalesPayment::CASH, 'amount' => 5],
        ]);

        $sale->refresh();
        $this->assertSame(17.0, (float) $sale->paid_amount);
        $this->assertSame(Sale::PARTIAL_PAID, (int) $sale->payment_status);
        $this->assertSame(SalesPayment::BANK_TRANSFER, (int) $sale->payment_type);
        $transfer = $cash->fresh();
        $this->assertSame(SalesPayment::BANK_TRANSFER, (int) $transfer->payment_type);
        $this->assertSame('TRX-1', $transfer->reference);
        $this->assertSame(SalesPayment::RECONCILIATION_PENDING, $transfer->reconciliation_status);
        // El efectivo de la caja queda en lo nuevo: 10 de apertura + 5.
        $this->assertSame(15.0, app(\App\Services\CashControlService::class)->currentBalance($register->fresh()));
    }

    public function test_sin_tocar_cobros_el_monto_pagado_no_vuelve_a_cero(): void
    {
        $this->context();
        $cashier = $this->user(['manage_pos_screen', 'edit_own_sales']);
        $this->openRegister($cashier);
        Auth::login($cashier);
        $sale = $this->sale($cashier, 20);
        $this->pay($sale, SalesPayment::BANK_TRANSFER, 20);
        $sale->forceFill(['paid_amount' => 0, 'payment_status' => Sale::UNPAID])->save();

        $this->refreshSummary($sale, false);

        $sale->refresh();
        $this->assertSame(20.0, (float) $sale->paid_amount);
        $this->assertSame(Sale::PAID, (int) $sale->payment_status);
    }

    public function test_no_se_cambia_un_cobro_de_caja_cerrada_ni_con_factura_autorizada(): void
    {
        $this->context();
        $cashier = $this->user(['manage_pos_screen', 'edit_own_sales']);
        $register = $this->openRegister($cashier);
        Auth::login($cashier);
        $sale = $this->sale($cashier, 20);
        $transfer = $this->pay($sale, SalesPayment::BANK_TRANSFER, 20);
        $register->forceFill(['closed_at' => now()])->save();

        $lines = app(SaleRepository::class)->paymentLines($sale->fresh());
        $this->assertSame('La caja donde se cobró este pago ya está cerrada.', $lines['lines'][0]['locked_reason']);
        try {
            $this->sync($sale, [['id' => $transfer->id, 'payment_type' => SalesPayment::CASH, 'amount' => 20]]);
            $this->fail('Debió bloquear el cobro de una caja cerrada.');
        } catch (UnprocessableEntityHttpException $e) {
            $this->assertStringContainsString('caja donde se cobró', $e->getMessage());
        }
        // Mandar los cobros sin cambios no es un error.
        $this->sync($sale, [['id' => $transfer->id, 'payment_type' => SalesPayment::BANK_TRANSFER, 'amount' => 20]]);

        $register->forceFill(['closed_at' => null])->save();
        ElectronicInvoice::create(['sale_id' => $sale->id, 'estado' => 'AUTORIZADA']);
        $this->expectException(UnprocessableEntityHttpException::class);
        $this->expectExceptionMessage('autorizada por el SRI');
        $this->sync($sale->fresh(), [['id' => $transfer->id, 'payment_type' => SalesPayment::CASH, 'amount' => 20]]);
    }

    public function test_los_cobros_no_pueden_superar_el_total(): void
    {
        $this->context();
        $cashier = $this->user(['manage_pos_screen', 'edit_own_sales']);
        $this->openRegister($cashier);
        Auth::login($cashier);
        $sale = $this->sale($cashier, 20);

        $this->expectException(UnprocessableEntityHttpException::class);
        $this->expectExceptionMessage('superan el saldo de la venta');
        $this->sync($sale, [['payment_type' => SalesPayment::BANK_TRANSFER, 'amount' => 25]]);
    }

    /** El rechazo llega como 403 o 422 según la instalación, con su mensaje. */
    private function assertRejected($response, string $message): void
    {
        $this->assertContains($response->status(), [403, 422]);
        $response->assertJsonFragment(['message' => $message]);
    }

    private function sync(Sale $sale, array $lines): void
    {
        $method = new \ReflectionMethod(SaleRepository::class, 'syncSalePayments');
        $method->setAccessible(true);
        $method->invoke(app(SaleRepository::class), $sale, $lines);
        $this->refreshSummary($sale, true);
    }

    private function refreshSummary(Sale $sale, bool $edited): void
    {
        $method = new \ReflectionMethod(SaleRepository::class, 'refreshPaymentSummary');
        $method->setAccessible(true);
        $method->invoke(app(SaleRepository::class), $sale, $edited);
    }

    private function context(): void
    {
        $suffix = Str::lower(Str::random(8));
        $this->organization = Organization::create(['name' => "Org {$suffix}", 'slug' => "org-{$suffix}", 'is_active' => true]);
        $this->subscribe($suffix);
        $this->store = Store::create(['organization_id' => $this->organization->id, 'name' => "Recientes {$suffix}", 'slug' => "recientes-{$suffix}", 'is_active' => true]);
        $this->headers = ['X-Organization-Id' => (string) $this->organization->id, 'X-Store-Id' => (string) $this->store->id];
        $this->warehouse = Warehouse::create([
            'store_id' => $this->store->id,
            'name' => "Bodega {$suffix}",
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'email' => "bodega-{$suffix}@example.test",
        ]);
        $this->customer = Customer::create([
            'store_id' => $this->store->id,
            'name' => 'Cliente Reciente',
            'email' => "cliente-{$suffix}@example.test",
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'address' => 'Centro',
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
            'first_name' => 'Cajero',
            'last_name' => $suffix,
            'email' => "cajero-{$suffix}@example.test",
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

    private function sale(User $user, float $total): Sale
    {
        return Sale::create([
            'date' => now()->toDateString(),
            'customer_id' => $this->customer->id,
            'warehouse_id' => $this->warehouse->id,
            'grand_total' => $total,
            'paid_amount' => 0,
            'payment_type' => SalesPayment::CASH,
            'status' => Sale::COMPLETED,
            'payment_status' => Sale::UNPAID,
            'reference_code' => 'SA_'.Str::upper(Str::random(8)),
            'user_id' => $user->id,
        ]);
    }

    private function pay(Sale $sale, int $type, float $amount): SalesPayment
    {
        return SalesPayment::create([
            'sale_id' => $sale->id,
            'payment_date' => now()->toDateString(),
            'payment_type' => $type,
            'amount' => $amount,
            'received_amount' => $amount,
        ]);
    }

    private function openRegister(User $user): POSRegister
    {
        $cashRegister = CashRegister::create([
            'store_id' => $this->store->id,
            'warehouse_id' => $this->warehouse->id,
            'name' => 'Caja '.$user->id,
            'code' => 'C-'.Str::upper(Str::random(6)),
            'is_active' => true,
        ]);
        $register = POSRegister::create([
            'cash_in_hand' => 10,
            'user_id' => $user->id,
            'warehouse_id' => $this->warehouse->id,
            'cash_register_id' => $cashRegister->id,
        ]);
        CashMovement::create([
            'pos_register_id' => $register->id,
            'cash_register_id' => $cashRegister->id,
            'store_id' => $this->store->id,
            'warehouse_id' => $this->warehouse->id,
            'user_id' => $user->id,
            'type' => CashMovement::OPENING,
            'direction' => CashMovement::IN,
            'amount' => 10,
            'balance_after' => 10,
        ]);

        return $register;
    }
}
