<?php
// app/Models/Customer.php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;

use App\Traits\HasJsonResourcefulData;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * App\Models\Customer
 *
 * @property int $id
 * @property string|null $identification
 * @property string|null $tipo_identificacion
 * @property bool $es_consumidor_final
 * @property string $name
 * @property string|null $email
 * @property string|null $phone
 * @property string|null $dob
 * @property string $country
 * @property string $city
 * @property string $address
 * @property \Illuminate\Support\Carbon|null $created_at
 * @property \Illuminate\Support\Carbon|null $updated_at
 * @property-read \Illuminate\Database\Eloquent\Collection<int, \App\Models\Quotation> $quotations
 * @property-read int|null $quotations_count
 * @property-read \Illuminate\Database\Eloquent\Collection<int, \App\Models\Sale> $sales
 * @property-read int|null $sales_count
 * @property-read \Illuminate\Database\Eloquent\Collection<int, \App\Models\SaleReturn> $salesReturns
 * @property-read int|null $sales_returns_count
 * @method static \Illuminate\Database\Eloquent\Builder|Customer newModelQuery()
 * @method static \Illuminate\Database\Eloquent\Builder|Customer newQuery()
 * @method static \Illuminate\Database\Eloquent\Builder|Customer query()
 * @method static \Illuminate\Database\Eloquent\Builder|Customer whereAddress($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Customer whereCity($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Customer whereCountry($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Customer whereCreatedAt($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Customer whereDob($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Customer whereEmail($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Customer whereEsConsumidorFinal($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Customer whereId($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Customer whereIdentification($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Customer whereName($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Customer wherePhone($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Customer whereTipoIdentificacion($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Customer whereUpdatedAt($value)
 * @mixin \Eloquent
 */
class Customer extends BaseModel
{
    use HasFactory, HasJsonResourcefulData, BelongsToStore;

    protected $table = 'customers';

    const JSON_API_TYPE = 'customers';

    // Códigos SRI para tipo de identificación
    const TIPO_RUC = '04';
    const TIPO_CEDULA = '05';
    const TIPO_PASAPORTE = '06';
    const TIPO_CONSUMIDOR_FINAL = '07';
    const TIPO_EXTERIOR = '08';

    protected $fillable = [
        'store_id',
        'identification',
        'tipo_identificacion',    // NUEVO — '04','05','06','07','08'
        'es_consumidor_final',    // NUEVO — boolean
        'credit_enabled',
        'credit_limit',
        'default_payment_terms_days',
        'name',
        'email',
        'phone',
        'country',
        'city',
        'address',
        'dob',
    ];

    protected $casts = [
        'es_consumidor_final' => 'boolean',
        'credit_enabled' => 'boolean',
        'credit_limit' => 'double',
        'default_payment_terms_days' => 'integer',
    ];

    public const DEFAULT_COUNTRY = 'Ecuador';

    protected static function booted(): void
    {
        // La base exige ciudad y país; en el formulario son opcionales.
        // creating/updating (no saving): así corre después de que la tienda
        // quede asignada al cliente.
        $completar = function (Customer $customer) {
            if (trim((string) $customer->country) === '') {
                $customer->country = self::DEFAULT_COUNTRY;
            }
            if (trim((string) $customer->city) === '') {
                $customer->city = self::defaultCity($customer->store_id);
            }
        };
        static::creating($completar);
        static::updating($completar);
    }

    /**
     * Ciudad de la sucursal: la predeterminada del usuario si es de esta
     * tienda; si no, la primera sucursal de la tienda que tenga ciudad.
     */
    public static function defaultCity(?int $storeId): string
    {
        $user = auth()->user();
        $default = $user ? Warehouse::acrossStores()->find($user->warehouseIdForStore($storeId)) : null;
        if ($default && trim((string) $default->city) !== ''
            && ($storeId === null || (int) $default->store_id === (int) $storeId)) {
            return trim($default->city);
        }

        $city = Warehouse::query()
            ->when($storeId !== null, fn ($query) => $query->where('store_id', $storeId))
            ->whereNotNull('city')
            ->where('city', '<>', '')
            ->orderBy('id')
            ->value('city');

        return trim((string) $city) ?: 'S/N';
    }

    public static $rules = [
        'identification' => 'nullable|unique:customers',
        'tipo_identificacion' => 'nullable|in:04,05,06,07,08',
        'es_consumidor_final' => 'nullable|boolean',
        'credit_enabled' => 'nullable|boolean',
        'credit_limit' => 'nullable|numeric|min:0|max:9999999999999.99',
        'default_payment_terms_days' => 'nullable|integer|min:0|max:3650',
        'name' => 'required',
        'email' => 'nullable|string|max:255',
        'phone' => 'nullable|string|max:50',
        // Ciudad y país son opcionales: si llegan vacíos se completan al
        // guardar (Ecuador y la ciudad de la sucursal, ver booted()).
        'country' => 'nullable|string|max:255',
        'city' => 'nullable|string|max:255',
        'address' => 'required',
        'dob' => 'nullable|date',
    ];

    /**
     * Devuelve el tipo de identificación SRI.
     * Si es consumidor final, siempre retorna '07'.
     * Si no tiene tipo definido, lo infiere por la longitud.
     */
    public function tipoIdentificacionSri(): string
    {
        if ($this->es_consumidor_final || strtolower($this->name) === 'consumidor final') {
            return self::TIPO_CONSUMIDOR_FINAL; // '07'
        }

        if ($this->tipo_identificacion) {
            return $this->tipo_identificacion;
        }

        return match (strlen((string) $this->identification)) {
            13 => self::TIPO_RUC,
            10 => self::TIPO_CEDULA,
            default => self::TIPO_PASAPORTE,
        };
    }

    /**
     * Devuelve la identificación según el SRI.
     * Consumidor final usa 9999999999999 (13 nueves).
     */
    public function identificacionSri(): string
    {
        // Detectar consumidor final por nombre o por flag
        if ($this->es_consumidor_final || strtolower($this->name) === 'consumidor final') {
            return '9999999999999';
        }

        return (string) ($this->identification ?? '9999999999999');
    }

    /**
     * Correo al que se le pueden enviar documentos (RIDE, venta,
     * devolución), o null si no corresponde. Consumidor final nunca recibe
     * correos: su ficha suele llevar un correo de relleno
     * (consumidorfinal@gmail.com) que tiene formato válido pero no existe,
     * y cada envío rebotaba y dañaba la reputación del remitente.
     */
    public function emailParaEnvios(): ?string
    {
        if ($this->es_consumidor_final
            || strtolower(trim((string) $this->name)) === 'consumidor final'
            || trim((string) $this->identification) === '9999999999999') {
            return null;
        }

        $email = trim((string) $this->email);

        return filter_var($email, FILTER_VALIDATE_EMAIL) ? $email : null;
    }

    /**
     * Nombre que irá en el XML del SRI.
     */
    public function razonSocialSri(): string
    {
        if ($this->es_consumidor_final || strtolower($this->name) === 'consumidor final') {
            return 'CONSUMIDOR FINAL';
        }

        return strtoupper($this->name);
    }

    // ── Relaciones (sin cambios) ──────────────────

    public function sales(): HasMany
    {
        return $this->hasMany(Sale::class, 'customer_id', 'id');
    }

    public function quotations(): HasMany
    {
        return $this->hasMany(Quotation::class, 'customer_id', 'id');
    }

    public function salesReturns(): HasMany
    {
        return $this->hasMany(SaleReturn::class, 'customer_id', 'id');
    }

    public function store(): BelongsTo
    {
        return $this->belongsTo(Store::class, 'store_id', 'id');
    }

    public function account(): HasOne
    {
        return $this->hasOne(CustomerAccount::class);
    }

    public function catalogOrders(): HasMany
    {
        return $this->hasMany(CatalogOrder::class);
    }

    // ── Métodos existentes (sin cambios) ─────────

    public function prepareLinks(): array
    {
        return ['self' => route('customers.show', $this->id)];
    }

    public function prepareAttributes(): array
    {
        $catalogAccount = $this->relationLoaded('account') ? $this->account : null;

        return [
            'identification' => $this->identification,
            'tipo_identificacion' => $this->tipo_identificacion,
            'es_consumidor_final' => $this->es_consumidor_final,
            'credit_enabled' => $this->credit_enabled,
            'credit_limit' => $this->credit_limit,
            'default_payment_terms_days' => $this->default_payment_terms_days,
            'name' => $this->name,
            'email' => $this->email,
            'phone' => $this->phone,
            'country' => $this->country,
            'city' => $this->city,
            'address' => $this->address,
            'dob' => $this->dob,
            'has_catalog_account' => $catalogAccount !== null,
            'catalog_account_active' => (bool) ($catalogAccount?->is_active),
            'created_at' => $this->created_at,
        ];
    }

    public function prepareCustomers(): array
    {
        return ['id' => $this->id, 'name' => $this->name];
    }
}
