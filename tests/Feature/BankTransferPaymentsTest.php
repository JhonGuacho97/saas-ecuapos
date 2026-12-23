<?php

namespace Tests\Feature;

use App\Models\Customer;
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
use Tests\CreatesSaaSTenant;
use App\Models\OrganizationSubscription;

class BankTransferPaymentsTest extends TestCase
{
    use DatabaseTransactions, CreatesSaaSTenant;

    public function test_module_lists_mixed_transfers_and_isolates_the_active_store(): void
    {
        [$store, $user, $sale] = $this->context('primary');
        [, , $foreignSale] = $this->context('foreign');

        SalesPayment::create(['sale_id' => $sale->id, 'payment_date' => now()->toDateString(), 'payment_type' => SalesPayment::OTHER, 'amount' => 10, 'received_amount' => 10]);
        $transfer = SalesPayment::create(['sale_id' => $sale->id, 'payment_date' => now()->toDateString(), 'payment_type' => SalesPayment::BANK_TRANSFER, 'amount' => 20, 'received_amount' => 20, 'reference' => 'BANCO-ABC-001']);
        SalesPayment::create(['sale_id' => $foreignSale->id, 'payment_date' => now()->toDateString(), 'payment_type' => SalesPayment::BANK_TRANSFER, 'amount' => 99, 'received_amount' => 99, 'reference' => 'BANCO-ABC-001']);

        Sanctum::actingAs($user, ['*']);
        $response = $this->withHeader('X-Store-Id', $store->id)
            ->getJson('/api/bank-transfer-payments?search=BANCO-ABC&mixed=1');

        $response->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $transfer->id)
            ->assertJsonPath('data.0.sale.is_mixed', true)
            ->assertJsonPath('data.0.duplicate_count', 1)
            ->assertJsonPath('data.0.sale.payments.0.amount', 10)
            ->assertJsonPath('data.0.sale.payments.1.amount', 20)
            ->assertJsonPath('summary.amount', 20);
        $this->assertStringNotContainsString('Customer foreign', $response->getContent());
    }

    public function test_transfer_filter_in_sales_includes_a_mixed_sale_even_when_cash_is_legacy_primary_method(): void
    {
        [$store, $user, $sale] = $this->context('filter');
        SalesPayment::create(['sale_id' => $sale->id, 'payment_date' => now()->toDateString(), 'payment_type' => SalesPayment::BANK_TRANSFER, 'amount' => 25, 'received_amount' => 25, 'reference' => 'MIX-001']);

        Sanctum::actingAs($user, ['*']);
        $this->withHeader('X-Store-Id', $store->id)
            ->getJson('/api/sales?payment_type='.SalesPayment::BANK_TRANSFER)
            ->assertOk()
            ->assertJsonFragment(['reference_code' => $sale->reference_code]);
    }

    public function test_transfer_reference_is_optional_and_reconciliation_is_audited(): void
    {
        [$store, $user, $sale] = $this->context('review');
        $payment = SalesPayment::create(['sale_id' => $sale->id, 'payment_date' => now()->toDateString(), 'payment_type' => SalesPayment::BANK_TRANSFER, 'amount' => 10, 'received_amount' => 10, 'reference' => 'REV-001']);

        Sanctum::actingAs($user, ['*']);
        $headers = ['X-Store-Id' => $store->id];

        // Sin referencia también se puede cobrar por transferencia.
        $this->withHeaders($headers)->postJson("/api/sales/{$sale->id}/capture-payment", [
            'payment_date' => now()->toDateString(),
            'payment_type' => SalesPayment::BANK_TRANSFER,
            'amount' => 5,
        ])->assertSuccessful();
        $this->assertSame(2, SalesPayment::where('sale_id', $sale->id)->count());

        $this->withHeaders($headers)->patchJson("/api/bank-transfer-payments/{$payment->id}/reconciliation", [
            'status' => SalesPayment::RECONCILIATION_OBSERVED,
            'note' => '',
        ])->assertUnprocessable();

        $this->withHeaders($headers)->patchJson("/api/bank-transfer-payments/{$payment->id}/reconciliation", [
            'status' => SalesPayment::RECONCILIATION_VERIFIED,
            'note' => 'Confirmada en el estado bancario.',
        ])->assertOk()->assertJsonPath('data.reconciliation_status', SalesPayment::RECONCILIATION_VERIFIED);

        $this->assertDatabaseHas('sales_payments', [
            'id' => $payment->id,
            'reconciliation_status' => SalesPayment::RECONCILIATION_VERIFIED,
            'reconciled_by' => $user->id,
        ]);
        $this->assertNotNull($payment->fresh()->reconciled_at);
    }

    public function test_tabs_and_daily_totals_only_count_pending_transfers(): void
    {
        [$store, $user, $sale] = $this->context('days');
        $today = now('America/Guayaquil')->toDateString();
        $yesterday = now('America/Guayaquil')->subDay()->toDateString();
        $this->transfer($sale, 12.50, $today);
        $this->transfer($sale, 8, $today);
        $this->transfer($sale, 5, $yesterday);
        $this->transfer($sale, 40, $yesterday, null, SalesPayment::RECONCILIATION_VERIFIED);

        Sanctum::actingAs($user, ['*']);
        $response = $this->withHeader('X-Store-Id', $store->id)
            ->getJson('/api/bank-transfer-payments?status=PENDING&per_page=100')
            ->assertOk()
            ->assertJsonCount(3, 'data')
            ->assertJsonPath('summary.pending', 3)
            ->assertJsonPath('summary.verified', 1)
            ->assertJsonPath('summary.all', 4)
            ->assertJsonPath('summary.pending_amount', 25.5)
            ->assertJsonPath('days.0.date', $today)
            ->assertJsonPath('days.0.count', 2)
            ->assertJsonPath('days.0.amount', 20.5)
            ->assertJsonPath('days.1.date', $yesterday)
            ->assertJsonPath('days.1.count', 1);
        $this->assertCount(2, $response->json('days'));
    }

    public function test_a_whole_day_is_verified_only_if_it_did_not_change(): void
    {
        [$store, $user, $sale] = $this->context('bulk-day');
        $day = now('America/Guayaquil')->toDateString();
        $first = $this->transfer($sale, 12.50, $day);
        $second = $this->transfer($sale, 8, $day);
        $observed = $this->transfer($sale, 3, $day, null, SalesPayment::RECONCILIATION_OBSERVED);

        Sanctum::actingAs($user, ['*']);
        $headers = ['X-Store-Id' => $store->id];

        // Lo que el usuario vio ya no coincide (llegó otra o cambió el total).
        $this->withHeaders($headers)->patchJson('/api/bank-transfer-payments/reconciliation', [
            'status' => SalesPayment::RECONCILIATION_VERIFIED, 'date' => $day, 'expected_count' => 1, 'expected_amount' => 12.50,
        ])->assertStatus(409);
        $this->assertSame(SalesPayment::RECONCILIATION_PENDING, $first->fresh()->reconciliation_status);

        $this->withHeaders($headers)->patchJson('/api/bank-transfer-payments/reconciliation', [
            'status' => SalesPayment::RECONCILIATION_VERIFIED, 'date' => $day, 'expected_count' => 2, 'expected_amount' => 20.50,
        ])->assertOk()->assertJsonPath('message', '2 transferencias verificadas.');

        $this->assertSame(SalesPayment::RECONCILIATION_VERIFIED, $first->fresh()->reconciliation_status);
        $this->assertSame($user->id, (int) $second->fresh()->reconciled_by);
        // La observada no se toca al verificar el día.
        $this->assertSame(SalesPayment::RECONCILIATION_OBSERVED, $observed->fresh()->reconciliation_status);

        // Deshacer: vuelven a «Por revisar».
        $this->withHeaders($headers)->patchJson('/api/bank-transfer-payments/reconciliation', [
            'status' => SalesPayment::RECONCILIATION_PENDING, 'ids' => [$first->id, $second->id],
        ])->assertOk();
        $this->assertNull($first->fresh()->reconciled_at);
        $this->assertSame(SalesPayment::RECONCILIATION_PENDING, $second->fresh()->reconciliation_status);
    }

    public function test_bulk_verify_by_ids_cannot_touch_another_store(): void
    {
        [$store, $user, $sale] = $this->context('bulk-ids');
        [, , $foreignSale] = $this->context('bulk-foreign');
        $mine = $this->transfer($sale, 10, now()->toDateString());
        $foreign = $this->transfer($foreignSale, 10, now()->toDateString());

        Sanctum::actingAs($user, ['*']);
        $this->withHeader('X-Store-Id', $store->id)->patchJson('/api/bank-transfer-payments/reconciliation', [
            'status' => SalesPayment::RECONCILIATION_VERIFIED, 'ids' => [$mine->id, $foreign->id],
        ])->assertUnprocessable();
        $this->assertSame(SalesPayment::RECONCILIATION_PENDING, $mine->fresh()->reconciliation_status);
        $this->assertSame(SalesPayment::RECONCILIATION_PENDING, $foreign->fresh()->reconciliation_status);

        $this->withHeader('X-Store-Id', $store->id)->patchJson('/api/bank-transfer-payments/reconciliation', [
            'status' => SalesPayment::RECONCILIATION_VERIFIED, 'ids' => [$mine->id],
        ])->assertOk();
        $this->assertSame(SalesPayment::RECONCILIATION_VERIFIED, $mine->fresh()->reconciliation_status);
    }

    public function test_short_references_and_different_amounts_are_not_duplicates(): void
    {
        [$store, $user, $sale] = $this->context('dups');
        $day = now()->toDateString();
        $short = $this->transfer($sale, 5, $day, '01');
        $this->transfer($sale, 5, $day, '01');
        $real = $this->transfer($sale, 15, $day, '884512');
        $this->transfer($sale, 15, now()->subDays(3)->toDateString(), '884512');
        $otherAmount = $this->transfer($sale, 9, $day, '770001');
        $this->transfer($sale, 20, $day, '770001');
        $old = $this->transfer($sale, 7, now()->subDays(90)->toDateString(), '993300');
        $this->transfer($sale, 7, $day, '993300');

        Sanctum::actingAs($user, ['*']);
        $rows = collect($this->withHeader('X-Store-Id', $store->id)
            ->getJson('/api/bank-transfer-payments?per_page=100')->assertOk()->json('data'))->keyBy('id');

        $this->assertSame(0, $rows[$short->id]['duplicate_count']);
        $this->assertSame(2, $rows[$real->id]['duplicate_count']);
        $this->assertSame(1, $rows[$otherAmount->id]['duplicate_count']);
        $this->assertSame(1, $rows[$old->id]['duplicate_count']);

        $ids = collect($this->withHeader('X-Store-Id', $store->id)
            ->getJson('/api/bank-transfer-payments?reference_state=duplicate&per_page=100')->assertOk()->json('data'))->pluck('id')->all();
        $this->assertContains($real->id, $ids);
        $this->assertCount(2, $ids);
    }

    private function transfer(Sale $sale, float $amount, string $date, ?string $reference = null, string $status = SalesPayment::RECONCILIATION_PENDING): SalesPayment
    {
        return SalesPayment::create([
            'sale_id' => $sale->id, 'payment_date' => $date, 'payment_type' => SalesPayment::BANK_TRANSFER,
            'amount' => $amount, 'received_amount' => $amount, 'reference' => $reference,
            'reconciliation_status' => $status,
            'reconciliation_note' => $status === SalesPayment::RECONCILIATION_OBSERVED ? 'Falta en el banco' : null,
        ]);
    }

    private function context(string $label): array
    {
        return $this->transferContext($label);
    }

    public function test_read_only_subscription_blocks_reconciliation_but_keeps_transfers_visible(): void
    {
        [$store, $user, $sale] = $this->context('expired');
        $payment = SalesPayment::create(['sale_id' => $sale->id, 'payment_date' => now()->toDateString(), 'payment_type' => SalesPayment::BANK_TRANSFER, 'amount' => 10, 'reference' => 'EXPIRED-001']);
        OrganizationSubscription::where('organization_id', $store->organization_id)->update(['current_period_ends_at' => now()->subDay()]);
        Sanctum::actingAs($user, ['*']);
        $this->withHeader('X-Store-Id', $store->id)->getJson('/api/bank-transfer-payments')->assertOk();
        $this->withHeader('X-Store-Id', $store->id)->patchJson("/api/bank-transfer-payments/{$payment->id}/reconciliation", ['status' => 'VERIFIED'])->assertStatus(402);
        $this->withHeader('X-Store-Id', $store->id)->patchJson('/api/bank-transfer-payments/reconciliation', ['status' => 'VERIFIED', 'ids' => [$payment->id]])->assertStatus(402);
        $this->assertSame('PENDING', $payment->fresh()->reconciliation_status);
    }

    public function test_foreign_transfer_ids_cannot_be_read_or_reconciled(): void
    {
        [$store, $user] = $this->context('own');
        [, , $foreignSale] = $this->context('another');
        $payment = SalesPayment::create(['sale_id' => $foreignSale->id, 'payment_date' => now()->toDateString(), 'payment_type' => SalesPayment::BANK_TRANSFER, 'amount' => 10, 'reference' => 'FOREIGN-001']);
        Sanctum::actingAs($user, ['*']);
        foreach (['get', 'patch'] as $method) {
            $url = "/api/bank-transfer-payments/{$payment->id}".($method === 'patch' ? '/reconciliation' : '');
            $response = $this->withHeader('X-Store-Id', $store->id)->json(strtoupper($method), $url, $method === 'patch' ? ['status' => 'VERIFIED'] : []);
            $this->assertContains($response->status(), [403, 404]);
        }
        $this->assertDatabaseHas('sales_payments', ['id' => $payment->id, 'reconciliation_status' => 'PENDING']);
    }

    private function transferContext(string $label): array
    {
        $suffix = Str::lower(Str::random(8));
        $organization = $this->subscribedOrganization();
        $store = Store::create(['organization_id' => $organization->id, 'name' => "Transfer {$label}", 'slug' => "transfer-{$label}-{$suffix}", 'is_active' => true]);
        $user = User::create([
            'first_name' => 'Transfer', 'last_name' => 'Tester',
            'email' => "transfer-{$label}-{$suffix}@example.test", 'phone' => '0999999999',
            'password' => bcrypt('secret123'), 'status' => true,
        ]);
        $user->stores()->attach($store->id);
        $organization->users()->attach($user->id, ['role' => 'OWNER', 'status' => 'ACTIVE']);
        setPermissionsTeamId($store->id);
        foreach (['manage_sale', 'view_bank_transfer_payments', 'reconcile_bank_transfer_payments'] as $name) {
            $user->givePermissionTo(Permission::firstOrCreate(['name' => $name, 'guard_name' => 'web']));
        }
        $warehouse = Warehouse::create([
            'store_id' => $store->id, 'name' => "Warehouse {$suffix}", 'phone' => '0999999999',
            'country' => 'Ecuador', 'city' => 'Manta', 'email' => "warehouse-{$suffix}@example.test", 'is_active' => true,
        ]);
        $customer = Customer::create([
            'store_id' => $store->id, 'name' => "Customer {$label}", 'email' => "customer-{$suffix}@example.test",
            'phone' => '0999999999', 'country' => 'Ecuador', 'city' => 'Manta', 'address' => 'Test',
        ]);
        $sale = Sale::create([
            'date' => now()->toDateString(), 'customer_id' => $customer->id, 'warehouse_id' => $warehouse->id,
            'grand_total' => 30, 'paid_amount' => 0, 'payment_type' => SalesPayment::CASH,
            'status' => Sale::COMPLETED, 'payment_status' => Sale::UNPAID,
            'reference_code' => "SALE-{$label}-{$suffix}", 'user_id' => $user->id,
        ]);

        return [$store, $user, $sale];
    }
}
