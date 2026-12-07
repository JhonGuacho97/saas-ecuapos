<?php

namespace App\Repositories;

use App\Models\Customer;
use App\Models\Setting;
use App\Models\Warehouse;
use Exception;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;

/**
 * Class SettingRepository
 */
class SettingRepository extends BaseRepository
{
    /**
     * @var array
     */
    protected $fieldSearchable = [
        'key',
        'value',
    ];

    /**
     * @var string[]
     */
    protected $allowedFields = [
        'key',
        'value',
    ];

    /**
     * Return searchable fields
     */
    public function getFieldsSearchable(): array
    {
        return $this->fieldSearchable;
    }

    /**
     * Configure the Model
     **/
    public function model(): string
    {
        return Setting::class;
    }

    /**
     * La bodega y el cliente por defecto tienen que ser de la tienda que se
     * está configurando: con los de otra tienda el POS no puede abrir.
     */
    private function assertStoreDefaults(array $input, int $storeId): void
    {
        if (! empty($input['default_warehouse'])
            && ! Warehouse::whereKey($input['default_warehouse'])->where('store_id', $storeId)->active()->exists()) {
            throw new UnprocessableEntityHttpException('La bodega por defecto debe ser una bodega activa de esta tienda.');
        }
        if (! empty($input['default_customer'])
            && ! Customer::whereKey($input['default_customer'])->where('store_id', $storeId)->exists()) {
            throw new UnprocessableEntityHttpException('El cliente por defecto debe ser un cliente de esta tienda.');
        }
    }

    /**
     * @return mixed
     */
public function updateSettings($input)
{
    try {
        DB::beginTransaction();

        // firstOrCreate() sin store_id encontraría/actualizaría la fila
        // NULL de fallback en vez del override de la tienda activa (ver
        // MigrateToInitialStoreSeeder::backfillSettings() -- existen
        // ambas para cada key), dejando el override desactualizado y
        // sin efecto real ya que index()/getFrontSettingsValue() lo
        // prefieren sobre el fallback.
        $storeId = requireCurrentStoreId();
        $this->assertStoreDefaults($input, $storeId);

        // Manejo del logo
        if (isset($input['logo']) && !empty($input['logo'])) {
            $setting = Setting::firstOrCreate(['key' => 'logo', 'store_id' => $storeId], ['value' => '']);
            
            $media = $setting->addMedia($input['logo'])
                ->toMediaCollection(Setting::PATH, config('app.media_disc'));
            
            $urlLogo = str_replace('\\', '/', $media->getFullUrl());
            $setting->update(['value' => $urlLogo]);
            $input['logo'] = $setting->getLogoAttribute();
        }

            $settingInputArray = Arr::only($input, [
                'currency',
                'email',
                'company_name',
                'phone',
                'developed',
                'footer',
                'default_language',
                'default_customer',
                'default_warehouse',
                'stripe_key',
                'stripe_secret',
                'sms_gateway',
                'twillo_sid',
                'twillo_token',
                'twillo_from',
                'smtp_host',
                'smtp_port',
                'smtp_username',
                'smtp_password',
                'smtp_Encryption',
                'address',
                'show_version_on_footer',
                'country',
                'state',
                'city',
                'postcode',
                'date_format',
                'purchase_code',
                'purchase_return_code',
                'sale_code',
                'sale_return_code',
                'expense_code',
                'is_currency_right',
                'show_logo_in_receipt',
                'show_app_name_in_sidebar'
            ]);

        foreach ($settingInputArray as $key => $value) {
            // index() enmascara smtp_password/stripe_secret/twillo_token
            // en la respuesta -- si el formulario los reenvía sin que el
            // usuario los haya tocado, este es exactamente ese valor
            // enmascarado, no la contraseña real. Sin este chequeo se
            // sobreescribiría la credencial real con la máscara literal
            // en cada guardado de Configuración que no toque ese campo.
            if (in_array($key, ['smtp_password', 'stripe_secret', 'twillo_token'])
                && $value === self::MAIL_PASSWORD_MASK) {
                continue;
            }

            $setting = Setting::firstOrCreate(['key' => $key, 'store_id' => $storeId], ['value' => '']);

            // Manejo de campos booleanos
            if (in_array($key, ['show_version_on_footer', 'is_currency_right',
                'show_logo_in_receipt', 'show_app_name_in_sidebar'])) {
                $value = !empty($value);
            }

            if (isset($value)) {
                $setting->update(['value' => $value]);
            }
        }
        
        DB::commit();
        return $input;
        
    } catch (Exception $exception) {
        DB::rollBack();
        throw new UnprocessableEntityHttpException($exception->getMessage());
    }
}
    /**
     * Valor enmascarado que index() devuelve en vez de una contraseña o
     * token real -- si vuelve tal cual en el submit, significa que el
     * usuario no lo cambió, así que no se debe sobreescribir con eso.
     */
    public const MAIL_PASSWORD_MASK = '••••••••';
}
