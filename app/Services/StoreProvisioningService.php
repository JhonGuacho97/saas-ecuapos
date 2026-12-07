<?php

namespace App\Services;

use App\Models\CashRegister;
use App\Models\CatalogSetting;
use App\Models\Customer;
use App\Models\Setting;
use App\Models\Store;
use App\Models\Warehouse;

/**
 * Lo mínimo que una tienda necesita para operar: su bodega, su
 * «Consumidor final», su caja, su catálogo (apagado) y sus propios
 * ajustes. Sin esto, una tienda nueva heredaba la bodega y el cliente
 * por defecto de otra tienda y el POS fallaba con «La bodega no
 * pertenece a la tienda activa».
 */
class StoreProvisioningService
{
    /** Ajustes que se copian de la tienda de origen (presentación, no credenciales). */
    private const COPIED_SETTINGS = [
        'currency', 'email', 'phone', 'developed', 'footer', 'default_language',
        'address', 'country', 'state', 'city', 'postcode', 'date_format',
        'is_currency_right', 'show_version_on_footer', 'show_logo_in_receipt',
        'show_app_name_in_sidebar', 'purchase_code', 'purchase_return_code',
        'sale_code', 'sale_return_code', 'expense_code',
    ];

    /**
     * Crea bodega, cliente, caja y catálogo de la tienda.
     *
     * @return array{warehouse: Warehouse, customer: Customer}
     */
    public function createBasics(Store $store, array $data = []): array
    {
        $city = trim((string) ($data['city'] ?? '')) ?: 'Manta';
        $province = trim((string) ($data['province'] ?? '')) ?: 'Manabí';
        $phone = (string) ($data['phone'] ?? '') ?: '0999999999';

        $warehouse = Warehouse::create([
            'store_id' => $store->id,
            'is_active' => true,
            'name' => trim((string) ($data['warehouse_name'] ?? '')) ?: 'Bodega principal',
            'phone' => $phone,
            'country' => 'Ecuador',
            'city' => $city,
            'email' => null,
            'zip_code' => null,
        ]);

        $customer = Customer::create([
            'store_id' => $store->id,
            'identification' => '9999999999999',
            'tipo_identificacion' => Customer::TIPO_CONSUMIDOR_FINAL,
            'es_consumidor_final' => true,
            'name' => 'Consumidor final',
            'email' => 'customer@ecua-pos.com',
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => $city,
            'address' => "{$city}, {$province}, Ecuador",
        ]);

        CashRegister::create([
            'store_id' => $store->id,
            'warehouse_id' => $warehouse->id,
            'name' => 'Caja principal',
            'code' => 'CAJA-01',
            'is_active' => true,
        ]);

        CatalogSetting::create([
            'store_id' => $store->id,
            'warehouse_id' => $warehouse->id,
            'is_enabled' => false,
            'whatsapp_number' => preg_replace('/\D+/', '', $phone),
            'headline' => 'Compra fácil y rápido',
            'description' => 'Descubre nuestros productos y realiza tu pedido.',
            'show_stock' => true,
            'allow_pickup' => true,
            'allow_delivery' => false,
            'delivery_fee' => 0,
            'minimum_order' => 0,
        ]);

        return compact('warehouse', 'customer');
    }

    /**
     * Tienda creada desde «Tiendas»: copia los ajustes de presentación de
     * la tienda donde está el usuario, con nombre, bodega y cliente propios.
     */
    public function provisionFrom(Store $store, ?int $sourceStoreId): array
    {
        $source = $this->settingsOf($sourceStoreId);
        $basics = $this->createBasics($store, [
            'city' => $source['city'] ?? null,
            'province' => $source['state'] ?? null,
            'phone' => $source['phone'] ?? null,
        ]);

        $settings = array_intersect_key($source, array_flip(self::COPIED_SETTINGS));
        $settings['company_name'] = $store->name;
        $settings['default_warehouse'] = (string) $basics['warehouse']->id;
        $settings['default_customer'] = (string) $basics['customer']->id;
        if ($logo = getLogoUrl($sourceStoreId)) {
            $settings['logo'] = $logo;
        }

        foreach ($settings as $key => $value) {
            Setting::updateOrCreate(['store_id' => $store->id, 'key' => $key], ['value' => (string) $value]);
        }

        return $basics;
    }

    /** Ajustes efectivos de una tienda: los suyos encima de los generales. */
    private function settingsOf(?int $storeId): array
    {
        return Setting::query()
            ->where(fn ($query) => $query->whereNull('store_id')->when($storeId, fn ($q) => $q->orWhere('store_id', $storeId)))
            ->orderBy('store_id')
            ->get()
            ->pluck('value', 'key')
            ->toArray();
    }
}
