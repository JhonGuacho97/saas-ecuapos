<?php

namespace Tests\Feature;

use App\Models\BaseUnit;
use App\Models\Brand;
use App\Models\CashMovement;
use App\Models\CashRegister;
use App\Models\Customer;
use App\Models\FinanceAccount;
use App\Models\FinanceMovement;
use App\Models\ManageStock;
use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\POSRegister;
use App\Models\Product;
use App\Models\ProductCategory;
use App\Models\Purchase;
use App\Models\PurchasePayment;
use App\Models\PurchaseReturn;
use App\Models\Role;
use App\Models\SaaSPlan;
use App\Models\Sale;
use App\Models\SaleReturn;
use App\Models\SalesPayment;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\User;
use App\Models\Warehouse;
use App\Services\CashControlService;
use App\Services\FinanceService;
use App\Services\PayablesService;
use App\Services\ProfitLossReportService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * Finanzas fase 2: pagos a proveedores («Por pagar») y ventas por
 * transferencia que entran solas al banco.
 */
class PayablesAndTransfersTest extends TestCase
{
    use DatabaseTransactions;

    private array $organizations = [];

    private const PERMISSIONS = ['manage_finances', 'manage_purchase', 'manage_purchase_return', 'manage_cash_control', 'reverse_cash_movement'];

    public function test_compra_pagada_desde_caja_o_banco_y_compra_a_credito(): void
    {
        [$store, $warehouse, $user, $session, $supplier, $product] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $bank = $this->bank($store, 500);

        // Pagada desde la caja abierta: sale el efectivo y queda «Pago a proveedor» en Caja.
        $fromCash = $this->createPurchase($store, $warehouse, $supplier, $product, 30, ['mode' => 'PAID', 'source' => 'cash'])->assertCreated()->json('data.id');
        $this->assertSame(PayablesService::PAID, Purchase::find($fromCash)->payment_status);
        $this->assertEqualsWithDelta(70, app(CashControlService::class)->currentBalance($session->fresh()), 0.001);
        $this->assertSame(CashMovement::SUPPLIER_PAYMENT, CashMovement::find(PurchasePayment::where('purchase_id', $fromCash)->value('cash_movement_id'))->type);

        // Pagada desde el banco.
        $fromBank = $this->createPurchase($store, $warehouse, $supplier, $product, 120, ['mode' => 'PAID', 'source' => 'account:'.$bank->id])->assertCreated()->json('data.id');
        $this->assertSame(PayablesService::PAID, Purchase::find($fromBank)->payment_status);
        $this->assertEqualsWithDelta(380, $this->balance($bank), 0.001);

        // Sin saldo suficiente en la caja: ni la compra ni el pago quedan.
        $before = Purchase::count();
        $this->createPurchase($store, $warehouse, $supplier, $product, 900, ['mode' => 'PAID', 'source' => 'cash'])->assertUnprocessable();
        $this->assertSame($before, Purchase::count());

        // A crédito con fecha límite vencida.
        $credit = $this->createPurchase($store, $warehouse, $supplier, $product, 200, ['mode' => 'CREDIT', 'due_date' => today()->subDay()->toDateString()])->assertCreated()->json('data.id');
        $this->assertSame(PayablesService::UNPAID, Purchase::find($credit)->payment_status);
        $overview = $this->api($store)->getJson('/api/payables/overview')->assertOk();
        $overview->assertJsonPath('owed', 200)->assertJsonPath('overdue', 200);
        $this->assertSame($supplier->id, $overview->json('suppliers.0.id'));

        // El pago a proveedor no cambia la utilidad.
        $report = app(ProfitLossReportService::class)->generate(today()->subDay()->toDateString(), today()->addDay()->toDateString(), $store->id);
        $this->assertEqualsWithDelta(0, (float) $report['expenses'], 0.001);
    }

    public function test_pagos_parciales_devoluciones_y_saldo_a_favor(): void
    {
        [$store, $warehouse, $user, , $supplier, $product] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $bank = $this->bank($store, 1000);
        $first = $this->createPurchase($store, $warehouse, $supplier, $product, 100, ['mode' => 'CREDIT'])->json('data.id');
        $second = $this->createPurchase($store, $warehouse, $supplier, $product, 50, ['mode' => 'CREDIT'])->json('data.id');

        // Un pago sin compra cubre primero la más antigua.
        $this->api($store)->postJson('/api/payables/payments', ['supplier_id' => $supplier->id, 'amount' => 120, 'source' => 'account:'.$bank->id])->assertOk();
        $this->assertSame(PayablesService::PAID, Purchase::find($first)->payment_status);
        $this->assertSame(PayablesService::PARTIAL, Purchase::find($second)->payment_status);
        $this->assertEqualsWithDelta(880, $this->balance($bank), 0.001);
        // No se puede pagar más de lo que se debe.
        $this->api($store)->postJson('/api/payables/payments', ['supplier_id' => $supplier->id, 'amount' => 31, 'source' => 'other'])->assertUnprocessable();

        // Una devolución de compra baja la deuda; si sobra, queda saldo a favor.
        PurchaseReturn::create([
            'date' => today()->toDateString(), 'supplier_id' => $supplier->id, 'warehouse_id' => $warehouse->id,
            'grand_total' => 40, 'status' => 1, 'reference_code' => 'PR_'.Str::upper(Str::random(6)),
        ]);
        $statement = app(PayablesService::class)->recompute($supplier->id);
        $this->assertEqualsWithDelta(0, $statement['owed'], 0.001);
        $this->assertEqualsWithDelta(10, $statement['credit'], 0.001);
        $this->assertSame(PayablesService::PAID, Purchase::find($second)->payment_status);

        // El saldo a favor se usa solo en la siguiente compra.
        $third = $this->createPurchase($store, $warehouse, $supplier, $product, 25, ['mode' => 'CREDIT'])->json('data.id');
        $this->assertSame(PayablesService::PARTIAL, Purchase::find($third)->payment_status);
        $this->assertEqualsWithDelta(10, (float) Purchase::find($third)->paid_amount, 0.001);

        // Anular el pago desde Finanzas: el dinero vuelve y las compras quedan por pagar.
        $movement = FinanceMovement::where('type', FinanceMovement::SUPPLIER_PAYMENT)->where('finance_account_id', $bank->id)->firstOrFail();
        $this->api($store)->postJson("/api/finances/movements/{$movement->id}/void", ['reason' => 'pago duplicado'])->assertOk();
        $this->assertNotNull(PurchasePayment::where('supplier_id', $supplier->id)->first()->voided_at);
        $this->assertEqualsWithDelta(1000, $this->balance($bank), 0.001);
        $this->assertSame(PayablesService::PARTIAL, Purchase::find($first)->payment_status); // 40 de la devolución

        // Borrar una compra: sus pagos quedan a favor del proveedor.
        $paid = $this->createPurchase($store, $warehouse, $supplier, $product, 15, ['mode' => 'PAID', 'source' => 'other'])->json('data.id');
        $this->api($store)->deleteJson("/api/purchases/{$paid}")->assertOk();
        $this->assertNull(PurchasePayment::where('amount', 15)->where('supplier_id', $supplier->id)->value('purchase_id'));
    }

    public function test_revertir_en_caja_el_pago_a_proveedor_y_compras_antiguas(): void
    {
        [$store, $warehouse, $user, $session, $supplier, $product] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $id = $this->createPurchase($store, $warehouse, $supplier, $product, 20, ['mode' => 'PAID', 'source' => 'cash'])->json('data.id');
        $payment = PurchasePayment::where('purchase_id', $id)->firstOrFail();

        $this->api($store)->postJson("/api/cash-control/movements/{$payment->cash_movement_id}/reverse", ['reason' => 'se pagó con transferencia'])->assertOk();
        $this->assertNotNull($payment->fresh()->voided_at);
        $this->assertSame(PayablesService::UNPAID, Purchase::find($id)->payment_status);
        $this->assertEqualsWithDelta(100, app(CashControlService::class)->currentBalance($session->fresh()), 0.001);

        // Una compra anterior a Finanzas no cuenta hasta que se marque «por pagar».
        $old = $this->createPurchase($store, $warehouse, $supplier, $product, 70, null)->json('data.id');
        $this->assertNull(Purchase::find($old)->payment_status);
        $this->artisan('finance:mark-legacy-purchases', ['--apply' => true])->assertSuccessful();
        $this->assertSame(PayablesService::LEGACY, Purchase::find($old)->payment_status);
        $this->api($store)->getJson('/api/payables/overview')->assertJsonPath('owed', 20);
        $this->api($store)->postJson("/api/purchases/{$old}/mark-payable")->assertOk();
        $this->api($store)->getJson('/api/payables/overview')->assertJsonPath('owed', 90);
        $this->api($store)->getJson("/api/purchases/{$old}/payment-info")->assertOk()->assertJsonPath('status', PayablesService::UNPAID)->assertJsonPath('left', 70);
    }

    public function test_ventas_por_transferencia_entran_al_banco_y_se_corrigen_solas(): void
    {
        [$store, $warehouse, $user] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $old = $this->transferSale($store, $warehouse, 99, today()->subDays(10)->toDateString());
        $this->api($store)->postJson('/api/finances/accounts', [
            'type' => 'BANK', 'name' => 'Banco Pichincha', 'opening_balance' => 300,
            'opening_date' => today()->subDays(2)->toDateString(), 'receives_transfers' => true,
        ])->assertOk();
        $bank = FinanceAccount::where('store_id', $store->id)->firstOrFail();
        $this->assertTrue($bank->receives_transfers);

        $payment = $this->transferSale($store, $warehouse, 25, today()->toDateString());
        $this->transferSale($store, $warehouse, 40, today()->toDateString(), SalesPayment::CASH);
        $rows = $this->api($store)->getJson('/api/finances/movements')->assertOk()->json('data');
        // Solo la transferencia desde la apertura (la anterior ya está en el saldo inicial).
        $this->assertCount(1, $rows);
        $this->assertSame('SALE_TRANSFER', $rows[0]['type']);
        $this->assertNotNull($rows[0]['sale_id']);
        $this->assertEqualsWithDelta(325, $this->balance($bank), 0.001);
        $this->assertSame(0, FinanceMovement::where('sales_payment_id', $old->id)->count());

        // Editar el cobro, marcarlo «Observada» y volver a verificarlo.
        $payment->update(['amount' => 30]);
        $this->assertEqualsWithDelta(330, $this->balance($bank), 0.001);
        $payment->update(['reconciliation_status' => SalesPayment::RECONCILIATION_OBSERVED]);
        $this->assertEqualsWithDelta(300, $this->balance($bank), 0.001);
        $payment->update(['reconciliation_status' => SalesPayment::RECONCILIATION_VERIFIED]);
        $this->assertEqualsWithDelta(330, $this->balance($bank), 0.001);

        // No se anula a mano; si el cobro se borra, sale solo.
        $movement = FinanceMovement::where('sales_payment_id', $payment->id)->firstOrFail();
        $this->api($store)->postJson("/api/finances/movements/{$movement->id}/void", ['reason' => 'prueba'])->assertUnprocessable();
        $payment->delete();
        $this->assertEqualsWithDelta(300, $this->balance($bank), 0.001);

        // Devolución por transferencia: sale del banco.
        $sale = Sale::find($old->sale_id);
        SaleReturn::create([
            'date' => today()->toDateString(), 'customer_id' => $sale->customer_id, 'warehouse_id' => $warehouse->id,
            'grand_total' => 12, 'paid_amount' => 12, 'payment_type' => SalesPayment::BANK_TRANSFER, 'status' => SaleReturn::RECEIVED,
            'reference_code' => 'RET-'.Str::lower(Str::random(6)), 'sale_id' => $sale->id,
        ]);
        $this->assertEqualsWithDelta(288, $this->balance($bank), 0.001);
    }

    private function balance(FinanceAccount $account): float
    {
        // Cada consulta de la app vuelve a comparar; en la prueba se fuerza.
        app(FinanceService::class)->syncTransfers((int) $account->store_id, true);

        return app(FinanceService::class)->balance($account->fresh());
    }

    private function bank(Store $store, float $opening): FinanceAccount
    {
        return FinanceAccount::create(['store_id' => $store->id, 'type' => 'BANK', 'name' => 'Banco', 'opening_balance' => $opening, 'opening_date' => today()->subMonth()]);
    }

    private function createPurchase(Store $store, Warehouse $warehouse, Supplier $supplier, Product $product, float $total, ?array $payment)
    {
        return $this->api($store)->postJson('/api/purchases', [
            'supplier_id' => $supplier->id, 'warehouse_id' => $warehouse->id, 'date' => today()->toDateString(),
            'tax_rate' => 0, 'tax_amount' => 0, 'discount' => 0, 'shipping' => 0, 'grand_total' => $total,
            'received_amount' => 0, 'paid_amount' => 0, 'payment_type' => Purchase::CASH, 'notes' => null, 'status' => Purchase::RECEIVED,
            'purchase_items' => [[
                'product_id' => $product->id, 'product_cost' => $total, 'net_unit_cost' => $total, 'tax_type' => Purchase::EXCLUSIVE,
                'tax_value' => 0, 'tax_amount' => 0, 'discount_type' => Purchase::FIXED, 'discount_value' => 0, 'discount_amount' => 0,
                'purchase_unit' => (int) $product->product_unit, 'quantity' => 1, 'sub_total' => $total,
            ]],
        ] + ($payment ? ['payment' => $payment] : []));
    }

    private function transferSale(Store $store, Warehouse $warehouse, float $amount, string $date, int $type = SalesPayment::BANK_TRANSFER): SalesPayment
    {
        $suffix = Str::upper(Str::random(8));
        $customer = Customer::firstOrCreate(['store_id' => $store->id, 'identification' => '1312345678'], [
            'name' => 'Cliente Prueba', 'email' => "cliente-{$suffix}@example.test", 'phone' => '0999999999',
            'country' => 'Ecuador', 'city' => 'Manta', 'address' => 'Centro', 'tipo_identificacion' => Customer::TIPO_CEDULA,
        ]);
        $sale = Sale::create([
            'date' => $date, 'customer_id' => $customer->id, 'warehouse_id' => $warehouse->id, 'grand_total' => $amount,
            'paid_amount' => $amount, 'payment_type' => $type, 'status' => Sale::COMPLETED, 'payment_status' => Sale::PAID,
            'reference_code' => 'SA_'.$suffix,
        ]);

        return SalesPayment::create(['sale_id' => $sale->id, 'payment_date' => $date, 'payment_type' => $type, 'amount' => $amount]);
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
        $store = Store::create(['organization_id' => $organization->id, 'name' => "Pagos {$suffix}", 'slug' => "pagos-{$suffix}", 'is_active' => true]);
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
        $supplier = Supplier::create([
            'store_id' => $store->id, 'name' => "Plasticaucho {$suffix}", 'email' => "prov-{$suffix}@example.test",
            'phone' => '0999999999', 'country' => 'Ecuador', 'city' => 'Ambato', 'address' => 'Centro',
        ]);
        $product = Product::create([
            'store_id' => $store->id, 'name' => 'Zapatilla', 'code' => 'SKU'.Str::upper($suffix), 'product_code' => 'BAR'.Str::upper($suffix),
            'product_category_id' => ProductCategory::create(['store_id' => $store->id, 'name' => "Categoría {$suffix}"])->id,
            'brand_id' => Brand::create(['store_id' => $store->id, 'name' => "Marca {$suffix}"])->id,
            'product_cost' => 10, 'product_price' => 20, 'product_unit' => (string) BaseUnit::firstOrCreate(['name' => "Unidad {$suffix}"])->id,
            'warehouse_id' => $warehouse->id, 'stock_alert' => 0, 'barcode_symbol' => Product::CODE128,
        ]);
        ManageStock::create(['warehouse_id' => $warehouse->id, 'product_id' => $product->id, 'quantity' => 0]);

        return [$store, $warehouse, $user, $session, $supplier, $product];
    }
}
