<?php

namespace Tests\Feature;

use App\Models\BaseUnit;
use App\Models\Brand;
use App\Models\Customer;
use App\Models\Product;
use App\Models\ProductCategory;
use App\Models\ProductPresentation;
use App\Models\Sale;
use App\Models\SaleItem;
use App\Models\Store;
use App\Models\Variation;
use App\Models\VariationType;
use App\Repositories\SaleRepository;
use App\Services\SriXmlService;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Tests\TestCase;

/**
 * Factura electrónica con presentaciones (six pack, caja...): la línea va
 * en packs, con el precio del pack, y cuadra
 * (cantidad × precioUnitario − descuento = precioTotalSinImpuesto).
 * El IVA de la línea sale del producto, no de lo que manda la pantalla.
 */
class SriPresentationInvoiceTest extends TestCase
{
    use DatabaseTransactions;

    public function test_pack_con_iva_incluido_va_en_packs_y_cuadra(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::INCLUSIVE);

        $item = $this->calcular($product, $pack, 2);

        $this->assertSame(12.0, (float) $item->quantity, 'el stock sigue en botellas');
        $this->assertSame(2.0, $item->cantidadSri());
        $this->assertSame(14.78, $item->precioTotalSinImpuestoSri());
        $this->assertSame(2.22, $item->valorIvaSri());
        $this->assertSame(7.39, $item->precioUnitarioSri());
        $this->assertSame(0.0, $item->descuentoSri());
        $this->assertStringEndsWith(' - SIX PACK X6', $item->descripcionSri());
        $this->assertLineaCuadra($item);
    }

    public function test_pack_con_iva_sumado_y_descuento_fijo_cuadra(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::EXCLUSIVE);

        $item = $this->calcular($product, $pack, 2, ['discount_type' => Sale::FIXED, 'discount_value' => 0.50]);

        $this->assertSame(2.0, $item->cantidadSri());
        $this->assertSame(8.5, $item->precioUnitarioSri());
        $this->assertSame(1.0, $item->descuentoSri());
        $this->assertSame(16.0, $item->precioTotalSinImpuestoSri());
        $this->assertSame(2.4, $item->valorIvaSri());
        $this->assertLineaCuadra($item);
    }

    public function test_pack_con_iva_incluido_y_descuento_porcentual_declara_descuento_sin_iva(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::INCLUSIVE);

        $item = $this->calcular($product, $pack, 2, ['discount_type' => Sale::PERCENTAGE, 'discount_value' => 10]);

        $this->assertSame(15.3, round((float) $item->sub_total, 2), 'el cliente paga 2 × 8.50 − 10%');
        $this->assertSame(1.48, $item->descuentoSri());
        $this->assertSame(13.3, $item->precioTotalSinImpuestoSri());
        $this->assertLineaCuadra($item);
    }

    public function test_sin_presentacion_la_linea_queda_como_antes(): void
    {
        [$product] = $this->packProduct(0, Sale::EXCLUSIVE);

        $item = $this->calcular($product, null, 3);

        $this->assertSame(3.0, $item->cantidadSri());
        $this->assertSame(1.5, $item->precioUnitarioSri());
        $this->assertSame(4.5, $item->precioTotalSinImpuestoSri());
        $this->assertSame(mb_strtoupper($product->name), $item->descripcionSri());
        $this->assertLineaCuadra($item);
    }

    public function test_el_iva_sale_del_producto_y_no_de_la_pantalla(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::INCLUSIVE);

        // La pantalla manda "sin IVA": el servidor usa el 15% incluido del producto.
        $item = $this->calcular($product, $pack, 1, ['tax_type' => Sale::EXCLUSIVE, 'tax_value' => 0]);

        $this->assertSame(Sale::INCLUSIVE, (int) $item->tax_type);
        $this->assertSame(15.0, (float) $item->tax_value);
        $this->assertSame(8.5, round((float) $item->sub_total, 2));
        $this->assertSame(1.11, $item->valorIvaSri());
    }

    public function test_pedido_del_catalogo_siempre_va_con_iva_incluido(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::EXCLUSIVE);
        $repository = app(SaleRepository::class);
        $flag = new \ReflectionProperty($repository, 'catalogPricesIncludeTax');
        $flag->setAccessible(true);
        $flag->setValue($repository, true);

        $item = new SaleItem($repository->calculationSaleItems($this->line($product, $pack, 1, [])));

        $this->assertSame(Sale::INCLUSIVE, (int) $item->tax_type);
        $this->assertSame(8.5, round((float) $item->sub_total, 2), 'el cliente paga el precio publicado');
    }

    public function test_la_revision_previa_acepta_una_factura_con_packs(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::INCLUSIVE);

        $this->validar($this->saleCon([
            $this->calcular($product, $pack, 2),
            $this->calcular($product, null, 3),
        ]));

        $this->addToAssertionCount(1);
    }

    public function test_la_revision_previa_frena_una_linea_en_botellas_a_precio_de_pack(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::INCLUSIVE);
        $item = $this->calcular($product, $pack, 2);
        $item->presentation_quantity = 12; // 12 a precio de pack: lo que salía antes

        $this->expectException(\RuntimeException::class);
        $this->expectExceptionMessage('inconsistencia de cálculo');

        $this->validar($this->saleCon([$item]));
    }

    public function test_la_nota_de_credito_carga_la_linea_como_pack(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::INCLUSIVE);
        [$sale] = $this->ventaGuardada($product, $pack);

        $linea = app(\App\Repositories\CreditNoteRepository::class)->buscarFactura($sale->reference_code)['sale_items'][0];

        $this->assertSame(2.0, (float) $linea['quantity'], 'se carga en packs, no en botellas');
        $this->assertSame($pack->id, (int) $linea['product_presentation_id']);
        $this->assertSame(6.0, (float) $linea['presentation_equivalence']);
        $this->assertSame('Six Pack', $linea['product_presentation']['name']);
        $this->assertSame(8.5, (float) $linea['product_price']);
    }

    public function test_al_editar_una_venta_la_linea_conserva_su_iva(): void
    {
        [$product, $pack] = $this->packProduct(0, Sale::EXCLUSIVE);
        [$sale, $guardada] = $this->ventaGuardada($product, $pack);
        $product->update(['order_tax' => 15, 'tax_type' => Sale::INCLUSIVE]);

        $linea = app(SaleRepository::class)->calculationSaleItems(
            $this->line($product, $pack, 2, ['sale_item_id' => $guardada->id]), null, $sale->id
        );

        $this->assertSame(Sale::EXCLUSIVE, (int) $linea['tax_type']);
        $this->assertSame(0.0, (float) $linea['tax_value']);
    }

    public function test_usar_iva_actual_del_producto_en_una_linea_guardada(): void
    {
        [$product, $pack] = $this->packProduct(0, Sale::EXCLUSIVE);
        [$sale, $guardada] = $this->ventaGuardada($product, $pack);
        $product->update(['order_tax' => 15, 'tax_type' => Sale::INCLUSIVE]);

        // La pantalla manda otro IVA: igual manda el del producto.
        $linea = app(SaleRepository::class)->calculationSaleItems(
            $this->line($product, $pack, 2, [
                'sale_item_id' => $guardada->id,
                'use_product_tax' => true,
                'tax_type' => Sale::EXCLUSIVE,
                'tax_value' => 5,
            ]), null, $sale->id
        );

        $this->assertArrayNotHasKey('use_product_tax', $linea);
        $this->assertSame(Sale::INCLUSIVE, (int) $linea['tax_type']);
        $this->assertSame(15.0, (float) $linea['tax_value']);
        $this->assertSame(17.0, round((float) $linea['sub_total'], 2), 'con IVA incluido el total no cambia');
        $this->assertSame(2.22, round((float) $linea['tax_amount'], 2));
    }

    public function test_no_se_cambia_el_iva_de_una_venta_ya_facturada(): void
    {
        [$product, $pack] = $this->packProduct(0, Sale::EXCLUSIVE);
        [$sale, $guardada] = $this->ventaGuardada($product, $pack);
        $product->update(['order_tax' => 15, 'tax_type' => Sale::INCLUSIVE]);
        \App\Models\ElectronicInvoice::create([
            'sale_id' => $sale->id,
            'store_id' => $product->store_id,
            'tipo_comprobante' => \App\Models\ElectronicInvoice::FACTURA,
            'clave_acceso' => Str::random(49),
            'secuencial' => '000000001',
            'estado' => \App\Models\ElectronicInvoice::AUTORIZADA,
        ]);

        $this->expectException(\Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException::class);
        $this->expectExceptionMessage('nota de crédito');

        app(SaleRepository::class)->calculationSaleItems(
            $this->line($product, $pack, 2, ['sale_item_id' => $guardada->id, 'use_product_tax' => true]), null, $sale->id
        );
    }

    public function test_iva_cambiado_a_mano_se_respeta_con_permiso(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::INCLUSIVE);
        $this->conPermisoDePrecio(true);

        $item = $this->calcular($product, $pack, 1, [
            'tax_override' => true,
            'tax_type' => Sale::EXCLUSIVE,
            'tax_value' => 0,
        ]);

        $this->assertSame(Sale::EXCLUSIVE, (int) $item->tax_type);
        $this->assertSame(0.0, (float) $item->tax_value);
        $this->assertSame(8.5, round((float) $item->sub_total, 2));
        $this->assertSame(0.0, round((float) $item->tax_amount, 2));
    }

    public function test_iva_cambiado_a_mano_en_una_linea_guardada(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::INCLUSIVE);
        [$sale, $guardada] = $this->ventaGuardada($product, $pack);
        $this->conPermisoDePrecio(true);

        $linea = app(SaleRepository::class)->calculationSaleItems(
            $this->line($product, $pack, 2, [
                'sale_item_id' => $guardada->id,
                'tax_override' => true,
                'tax_type' => Sale::INCLUSIVE,
                'tax_value' => 0,
            ]), null, $sale->id
        );

        $this->assertArrayNotHasKey('tax_override', $linea);
        $this->assertSame(0.0, (float) $linea['tax_value']);
        $this->assertSame(17.0, round((float) $linea['sub_total'], 2));
    }

    public function test_iva_a_mano_sin_permiso_se_rechaza(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::INCLUSIVE);
        $this->conPermisoDePrecio(false);

        $this->expectException(\Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException::class);
        $this->expectExceptionMessage('No tienes permiso para cambiar el IVA');

        $this->calcular($product, $pack, 1, ['tax_override' => true, 'tax_type' => Sale::EXCLUSIVE, 'tax_value' => 0]);
    }

    public function test_iva_a_mano_solo_con_tarifas_del_sri(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::INCLUSIVE);
        $this->conPermisoDePrecio(true);

        $this->expectException(\Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException::class);
        $this->expectExceptionMessage('no es una tarifa del SRI');

        $this->calcular($product, $pack, 1, ['tax_override' => true, 'tax_type' => Sale::INCLUSIVE, 'tax_value' => 10]);
    }

    public function test_el_catalogo_no_acepta_iva_a_mano(): void
    {
        [$product, $pack] = $this->packProduct(15, Sale::EXCLUSIVE);
        $this->conPermisoDePrecio(true);
        $repository = app(SaleRepository::class);
        $flag = new \ReflectionProperty($repository, 'catalogPricesIncludeTax');
        $flag->setAccessible(true);
        $flag->setValue($repository, true);

        $item = new SaleItem($repository->calculationSaleItems($this->line($product, $pack, 1, [
            'tax_override' => true, 'tax_type' => Sale::EXCLUSIVE, 'tax_value' => 0,
        ])));

        $this->assertSame(Sale::INCLUSIVE, (int) $item->tax_type);
        $this->assertSame(15.0, (float) $item->tax_value);
    }

    /** Usuario autenticado con o sin el permiso de cambiar precios en el POS. */
    private function conPermisoDePrecio(bool $puede): void
    {
        $this->actingAs(new \App\Models\User(['first_name' => 'Cajero', 'email' => 'cajero@example.test']));
        \Illuminate\Support\Facades\Gate::before(
            fn ($user, string $ability) => $ability === 'override_pos_price' ? $puede : null
        );
    }

    /**
     * Venta guardada con 2 six packs, en una sucursal y un cliente de la
     * misma tienda que el producto.
     */
    private function ventaGuardada(Product $product, ProductPresentation $pack): array
    {
        $reference = 'NCPACK'.Str::upper(Str::random(8));
        $warehouse = \App\Models\Warehouse::create([
            'store_id' => $product->store_id,
            'name' => "Sucursal {$reference}",
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'email' => strtolower($reference).'@example.test',
        ]);
        $customer = Customer::create([
            'store_id' => $product->store_id,
            'name' => 'Cliente licoreria',
            'email' => 'cliente-'.strtolower($reference).'@example.test',
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'address' => 'Test',
            'identification' => '1312345678',
        ]);
        $sale = Sale::create([
            'store_id' => $product->store_id,
            'customer_id' => $customer->id,
            'warehouse_id' => $warehouse->id,
            'reference_code' => $reference,
            'date' => now()->toDateString(),
            'tax_rate' => 0,
            'tax_amount' => 0,
            'discount' => 0,
            'shipping' => 0,
            'grand_total' => 17,
            'paid_amount' => 17,
            'received_amount' => 17,
            'payment_type' => Sale::CASH,
            'status' => Sale::COMPLETED,
            'payment_status' => Sale::PAID,
        ]);
        $item = $sale->saleItems()->save(new SaleItem(app(SaleRepository::class)->calculationSaleItems(
            $this->line($product, $pack, 2, ['sale_unit' => \App\Models\Unit::query()->value('id')])
        )));

        return [$sale, $item];
    }

    private function saleCon(array $lineas): Sale
    {
        $items = new Collection($lineas);
        $sale = new Sale([
            'tax_rate' => 0,
            'tax_amount' => 0,
            'discount' => 0,
            'shipping' => 0,
            'grand_total' => round($items->sum('sub_total'), 2),
        ]);
        $sale->setRelation('customer', new Customer(['name' => 'Cliente', 'identification' => '1317342465']));
        $sale->setRelation('saleItems', $items);
        $items->each(fn (SaleItem $item) => $item->setRelation('sale', $sale));

        return $sale;
    }

    private function validar(Sale $sale): void
    {
        $validar = new \ReflectionMethod(SriXmlService::class, 'validarCalculos');
        $validar->setAccessible(true);
        $validar->invoke(app(SriXmlService::class), $sale);
    }

    private function assertLineaCuadra(SaleItem $item): void
    {
        $this->assertEqualsWithDelta(
            $item->precioTotalSinImpuestoSri(),
            round($item->cantidadSri() * $item->precioUnitarioSri() - $item->descuentoSri(), 2),
            0.01,
            'cantidad × precioUnitario − descuento debe dar el total sin impuesto'
        );
    }

    private function calcular(Product $product, ?ProductPresentation $pack, float $quantity, array $overrides = []): SaleItem
    {
        $item = new SaleItem(app(SaleRepository::class)->calculationSaleItems(
            $this->line($product, $pack, $quantity, $overrides)
        ));
        $item->setRelation('product', $product);
        $item->setRelation('productPresentation', $pack);
        $item->setRelation('sale', new Sale(['tax_rate' => 0]));

        return $item;
    }

    private function line(Product $product, ?ProductPresentation $pack, float $quantity, array $overrides): array
    {
        return array_merge([
            'product_id' => $product->id,
            'product_presentation_id' => $pack?->id,
            'quantity' => $quantity,
            'discount_type' => Sale::FIXED,
            'discount_value' => 0,
            'tax_type' => Sale::EXCLUSIVE,
            'tax_value' => 0,
            'sale_unit' => null,
        ], $overrides);
    }

    private function packProduct(float $iva, int $taxType): array
    {
        $suffix = Str::upper(Str::random(8));
        $store = Store::create(['name' => "Licoreria {$suffix}", 'slug' => 'licoreria-'.Str::lower($suffix), 'is_active' => true]);
        $category = ProductCategory::create(['store_id' => $store->id, 'name' => "Cervezas {$suffix}"]);
        $brand = Brand::create(['store_id' => $store->id, 'name' => "Marca {$suffix}"]);
        $unit = BaseUnit::firstOrCreate(['name' => "Unidad {$suffix}"]);
        $variation = Variation::create(['store_id' => $store->id, 'name' => "Empaques {$suffix}", 'is_presentation' => true]);
        $type = VariationType::create(['store_id' => $store->id, 'variation_id' => $variation->id, 'name' => 'Six Pack']);
        $product = Product::create([
            'store_id' => $store->id,
            'name' => "Cerveza {$suffix}",
            'code' => "SKU{$suffix}",
            'product_code' => "BAR{$suffix}",
            'product_category_id' => $category->id,
            'brand_id' => $brand->id,
            'product_cost' => 1,
            'product_price' => 1.50,
            'product_unit' => (string) $unit->id,
            'stock_alert' => 0,
            'order_tax' => $iva,
            'tax_type' => $taxType,
            'barcode_symbol' => Product::CODE128,
            'manage_presentations' => true,
        ]);
        $pack = ProductPresentation::create([
            'product_id' => $product->id,
            'variation_type_id' => $type->id,
            'equivalence' => 6,
            'price' => 8.50,
            'cost' => 6,
            'is_default' => false,
        ]);

        return [$product, $pack];
    }
}
