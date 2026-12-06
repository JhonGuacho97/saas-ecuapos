<?php

namespace Tests\Feature;

use App\Exports\PurchaseReportExport;
use App\Models\BaseUnit;
use App\Models\Brand;
use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\Product;
use App\Models\ProductCategory;
use App\Models\Purchase;
use App\Models\PurchaseItem;
use App\Models\SaaSPlan;
use App\Models\Store;
use App\Models\Supplier;
use App\Models\User;
use App\Models\Warehouse;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use PhpOffice\PhpSpreadsheet\Cell\DataType;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * Excel del Informe de compras: tres hojas, estados en español, total
 * del período y los mismos filtros que la pantalla.
 */
class PurchaseReportExcelTest extends TestCase
{
    use DatabaseTransactions;

    public function test_la_hoja_compras_trae_resumen_detalle_y_total(): void
    {
        [$store, $warehouse] = $this->tienda();
        $product = $this->producto($store, $warehouse);
        $don = $this->proveedor($store, 'Don Cedeño');
        $zapas = $this->proveedor($store, 'Proveedor Zapatillas');
        $this->compra($warehouse, $don, $product, '2026-12-01', Purchase::RECEIVED, 10, 13.00, 0);
        $this->compra($warehouse, $zapas, $product, '2026-12-03', Purchase::PENDING, 6, 72.45, 9.45);

        $sheet = $this->excel($store)->build()->getSheetByName('Compras');

        $this->assertSame('Tienda Excel · Informe de compras', $sheet->getCell('A1')->getValue());
        $this->assertStringContainsString('todas las fechas', $sheet->getCell('A2')->getValue());
        $this->assertSame(['Fecha', 'Referencia', 'Proveedor', 'Bodega', 'Estado', 'Unidades', 'IVA', 'Total'], $sheet->rangeToArray('A8:H8')[0]);
        $this->assertSame('Don Cedeño', $sheet->getCell('C9')->getValue());
        $this->assertSame('Recibida', $sheet->getCell('E9')->getValue());
        $this->assertSame('Pendiente', $sheet->getCell('E10')->getValue());
        $this->assertSame('dd/mm/yyyy', $sheet->getStyle('A9')->getNumberFormat()->getFormatCode());
        $this->assertSame('Total del período (2 compras)', $sheet->getCell('A11')->getValue());
        $this->assertSame('=SUM(H9:H10)', $sheet->getCell('H11')->getValue());
        $this->assertEqualsWithDelta(85.45, $sheet->getCell('H11')->getCalculatedValue(), 0.001);
        $this->assertEqualsWithDelta(9.45, $sheet->getCell('G11')->getCalculatedValue(), 0.001);
        $this->assertEqualsWithDelta(85.45, $sheet->getCell('C6')->getCalculatedValue(), 0.001);
        $this->assertSame('1 / 1', $sheet->getCell('G6')->getValue());
        $this->assertSame('A9', $sheet->getFreezePane());
    }

    public function test_por_proveedor_y_productos_comprados(): void
    {
        [$store, $warehouse] = $this->tienda();
        $product = $this->producto($store, $warehouse);
        $don = $this->proveedor($store, 'Don Cedeño');
        $zapas = $this->proveedor($store, 'Proveedor Zapatillas');
        $this->compra($warehouse, $don, $product, '2026-12-01', Purchase::RECEIVED, 10, 13.00, 0);
        $this->compra($warehouse, $zapas, $product, '2026-12-02', Purchase::RECEIVED, 6, 60.00, 0);
        $this->compra($warehouse, $zapas, $product, '2026-12-03', Purchase::RECEIVED, 4, 27.00, 0);

        $book = $this->excel($store)->build();

        $suppliers = $book->getSheetByName('Por proveedor');
        $this->assertSame('Proveedor Zapatillas', $suppliers->getCell('A6')->getValue());
        $this->assertSame(2.0, (float) $suppliers->getCell('B6')->getValue());
        $this->assertEqualsWithDelta(0.87, $suppliers->getCell('D6')->getCalculatedValue(), 0.001);
        $this->assertEqualsWithDelta(100.0, $suppliers->getCell('C8')->getCalculatedValue(), 0.001);

        $items = $book->getSheetByName('Productos comprados');
        $this->assertSame('Cola 1 L', $items->getCell('D6')->getValue());
        $this->assertEqualsWithDelta(1.30, $items->getCell('H6')->getValue(), 0.0001);
        $this->assertEqualsWithDelta(100.0, $items->getCell('I9')->getCalculatedValue(), 0.001);
    }

    public function test_respeta_fechas_estado_busqueda_y_tienda(): void
    {
        [$store, $warehouse] = $this->tienda();
        [$otherStore, $otherWarehouse] = $this->tienda();
        $product = $this->producto($store, $warehouse);
        $don = $this->proveedor($store, 'Don Cedeño');
        $zapas = $this->proveedor($store, 'Proveedor Zapatillas');
        $this->compra($warehouse, $don, $product, '2026-11-20', Purchase::RECEIVED, 1, 5, 0);
        $this->compra($warehouse, $don, $product, '2026-12-02', Purchase::RECEIVED, 1, 7, 0);
        $this->compra($warehouse, $zapas, $product, '2026-12-02', Purchase::PENDING, 1, 9, 0);
        $this->compra($otherWarehouse, $this->proveedor($otherStore, 'Ajeno'), $this->producto($otherStore, $otherWarehouse), '2026-12-02', Purchase::RECEIVED, 1, 99, 0);

        $this->assertSame(3, $this->excel($store)->purchases()->count());
        $this->assertSame(2, $this->excel($store, ['start_date' => '2026-12-01', 'end_date' => '2026-12-06'])->purchases()->count());
        $this->assertSame(1, $this->excel($store, ['start_date' => '2026-12-01', 'end_date' => '2026-12-06', 'status' => '1'])->purchases()->count());
        $this->assertSame(1, $this->excel($store, ['search' => 'zapatillas'])->purchases()->count());
        $this->assertSame(3, $this->excel($store, ['start_date' => 'null', 'end_date' => 'null', 'status' => '0'])->purchases()->count());

        $line = $this->excel($store, ['start_date' => '2026-12-01', 'end_date' => '2026-12-06', 'status' => '1'])
            ->build()->getSheetByName('Compras')->getCell('A2')->getValue();
        $this->assertStringContainsString('01/12/2026 – 06/12/2026', $line);
        $this->assertStringContainsString('Estado: Recibida', $line);
    }

    public function test_un_nombre_con_igual_no_se_vuelve_formula(): void
    {
        [$store, $warehouse] = $this->tienda();
        $this->compra($warehouse, $this->proveedor($store, '=HYPERLINK("http://x")'), $this->producto($store, $warehouse), '2026-12-01', Purchase::RECEIVED, 1, 5, 0);

        $cell = $this->excel($store)->build()->getSheetByName('Compras')->getCell('C9');
        $this->assertSame(DataType::TYPE_STRING, $cell->getDataType());
    }

    public function test_sin_compras_muestra_aviso(): void
    {
        [$store] = $this->tienda();

        $sheet = $this->excel($store)->build()->getSheetByName('Compras');
        $this->assertSame('No hay compras con estos filtros.', $sheet->getCell('A9')->getValue());
        $this->assertSame(0.0, (float) $sheet->getCell('C6')->getValue());
    }

    public function test_la_descarga_queda_en_la_carpeta_privada_de_la_tienda(): void
    {
        [$store, $warehouse, $organization] = $this->tienda();
        $this->compra($warehouse, $this->proveedor($store, 'Don Cedeño'), $this->producto($store, $warehouse), '2026-12-01', Purchase::RECEIVED, 1, 5, 0);
        $user = User::create([
            'first_name' => 'Jhon',
            'last_name' => 'Prueba',
            'email' => Str::uuid().'@example.test',
            'phone' => '0999999990',
            'password' => bcrypt('secret123'),
            'status' => true,
        ]);
        $organization->users()->attach($user->id, ['role' => Organization::ROLE_OWNER, 'status' => Organization::STATUS_ACTIVE]);
        $user->stores()->attach($store->id);
        setPermissionsTeamId($store->id);
        $user->givePermissionTo(Permission::firstOrCreate(['name' => 'manage_reports', 'guard_name' => 'web']));
        Sanctum::actingAs($user, ['*']);
        $headers = ['X-Organization-Id' => (string) $organization->id, 'X-Store-Id' => (string) $store->id];

        $url = $this->withHeaders($headers)
            ->getJson('/api/total-purchase-report-excel?start_date=2026-12-01&end_date=2026-12-06')
            ->assertOk()
            ->json('data.total_purchase_excel_url');

        $filename = "informe-compras-{$user->id}.xlsx";
        $this->assertStringEndsWith("/api/tenant-files/excel/{$filename}", $url);
        $path = "tenants/{$organization->id}/stores/{$store->id}/excel/{$filename}";
        $this->assertTrue(Storage::disk('tenant_private')->exists($path));

        $this->withHeaders($headers)->get("/api/tenant-files/excel/{$filename}")->assertOk();
        Storage::disk('tenant_private')->delete($path);
    }

    private function excel(Store $store, array $filters = []): PurchaseReportExport
    {
        return new PurchaseReportExport($filters, $store->id, null, 'Tienda Excel', 'Jhon Prueba');
    }

    private function tienda(): array
    {
        $suffix = Str::lower(Str::random(10));
        $organization = Organization::create(['name' => "Org {$suffix}", 'slug' => "org-{$suffix}", 'is_active' => true]);
        $store = Store::create(['organization_id' => $organization->id, 'name' => "Excel {$suffix}", 'slug' => "excel-{$suffix}", 'is_active' => true]);
        $warehouse = Warehouse::create([
            'store_id' => $store->id,
            'name' => "Bodega {$suffix}",
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'email' => "excel-{$suffix}@example.test",
        ]);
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
            'organization_id' => $organization->id,
            'saas_plan_id' => $plan->id,
            'status' => OrganizationSubscription::STATUS_ACTIVE,
            'starts_at' => now()->subDay(),
            'current_period_starts_at' => now()->subDay(),
            'current_period_ends_at' => now()->addMonth(),
            'auto_renew' => true,
        ]);

        return [$store, $warehouse, $organization];
    }

    private function proveedor(Store $store, string $name): Supplier
    {
        return Supplier::create([
            'store_id' => $store->id,
            'name' => $name,
            'email' => Str::uuid().'@example.test',
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'address' => 'Centro',
        ]);
    }

    private function producto(Store $store, Warehouse $warehouse): Product
    {
        $suffix = Str::upper(Str::random(8));
        $category = ProductCategory::create(['store_id' => $store->id, 'name' => "Categoría {$suffix}"]);
        $brand = Brand::create(['store_id' => $store->id, 'name' => "Marca {$suffix}"]);
        $unit = BaseUnit::firstOrCreate(['name' => "Unidad {$suffix}"]);

        return Product::create([
            'store_id' => $store->id,
            'name' => 'Cola 1 L',
            'code' => "SKU{$suffix}",
            'product_code' => "BAR{$suffix}",
            'product_category_id' => $category->id,
            'brand_id' => $brand->id,
            'product_cost' => 1,
            'product_price' => 2,
            'product_unit' => (string) $unit->id,
            'warehouse_id' => $warehouse->id,
            'stock_alert' => 0,
            'barcode_symbol' => Product::CODE128,
        ]);
    }

    private function compra(Warehouse $warehouse, Supplier $supplier, Product $product, string $date, int $status, float $quantity, float $total, float $tax): Purchase
    {
        $purchase = Purchase::create([
            'date' => $date,
            'supplier_id' => $supplier->id,
            'warehouse_id' => $warehouse->id,
            'tax_rate' => 0,
            'tax_amount' => 0,
            'discount' => 0,
            'shipping' => 0,
            'grand_total' => $total,
            'received_amount' => 0,
            'paid_amount' => 0,
            'payment_type' => Purchase::CASH,
            'status' => $status,
            'reference_code' => 'CO_'.Str::upper(Str::random(8)),
        ]);
        PurchaseItem::create([
            'purchase_id' => $purchase->id,
            'product_id' => $product->id,
            'product_cost' => $total / $quantity,
            'net_unit_cost' => ($total - $tax) / $quantity,
            'tax_type' => 1,
            'tax_value' => 15,
            'tax_amount' => $tax,
            'discount_type' => 1,
            'discount_value' => 0,
            'discount_amount' => 0,
            'purchase_unit' => 1,
            'quantity' => $quantity,
            'sub_total' => $total,
        ]);

        return $purchase;
    }
}
