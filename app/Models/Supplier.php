<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;

use App\Traits\HasJsonResourcefulData;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * App\Models\Supplier
 *
 * @method static \Illuminate\Database\Eloquent\Builder|Supplier newModelQuery()
 * @method static \Illuminate\Database\Eloquent\Builder|Supplier newQuery()
 * @method static \Illuminate\Database\Eloquent\Builder|Supplier query()
 * @property int $id
 * @property string $name
 * @property string $email
 * @property string $phone
 * @property string $country
 * @property string $city
 * @property string $address
 * @property \Illuminate\Support\Carbon|null $created_at
 * @property \Illuminate\Support\Carbon|null $updated_at
 * @method static \Illuminate\Database\Eloquent\Builder|Supplier whereAddress($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Supplier whereCity($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Supplier whereCountry($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Supplier whereCreatedAt($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Supplier whereEmail($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Supplier whereId($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Supplier whereName($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Supplier wherePhone($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Supplier whereUpdatedAt($value)
 * @property-read \Illuminate\Database\Eloquent\Collection<int, \App\Models\Purchase> $purchases
 * @property-read int|null $purchases_count
 * @mixin \Eloquent
 */
class Supplier extends BaseModel
{
    use HasFactory, HasJsonResourcefulData, BelongsToStore;

    protected $table = 'suppliers';

    const JSON_API_TYPE = 'suppliers';

    protected $fillable = [
        'store_id',
        'name',
        'tipo_identificacion',
        'identification',
        'trade_name',
        'contact_name',
        'email',
        'phone',
        'country',
        'city',
        'address',
        'payment_terms_days',
        'bank_name',
        'bank_account_type',
        'bank_account_number',
    ];

    protected $casts = [
        'payment_terms_days' => 'integer',
    ];

    public const TIPO_RUC = '04';
    public const TIPO_CEDULA = '05';
    public const TIPO_EXTERIOR = '08';

    public const BANK_ACCOUNT_TYPES = ['AHORROS', 'CORRIENTE'];

    // Solo el nombre es obligatorio; el RUC es recomendado. Lo demás se
    // completa cuando se tenga (ver CreateSupplierRequest).
    public static $rules = [
        'name' => 'required|string|max:255',
        'tipo_identificacion' => 'nullable|in:04,05,08',
        'trade_name' => 'nullable|string|max:255',
        'contact_name' => 'nullable|string|max:255',
        'phone' => 'nullable|string|max:50',
        'country' => 'nullable|string|max:255',
        'city' => 'nullable|string|max:255',
        'address' => 'nullable|string|max:1000',
        'payment_terms_days' => 'nullable|integer|min:0|max:365',
        'bank_name' => 'nullable|string|max:100',
        'bank_account_type' => 'nullable|in:AHORROS,CORRIENTE',
        'bank_account_number' => 'nullable|string|max:40',
    ];

    /** Limpia lo que llega del formulario: vacíos a null y RUC solo con dígitos. */
    public static function normalizeInput(array $input): array
    {
        foreach (['tipo_identificacion', 'identification', 'trade_name', 'contact_name', 'email', 'phone', 'country', 'city', 'address', 'bank_name', 'bank_account_type', 'bank_account_number', 'payment_terms_days'] as $key) {
            if (array_key_exists($key, $input) && is_string($input[$key])) {
                $input[$key] = trim($input[$key]) === '' ? null : trim($input[$key]);
            }
        }
        if (! empty($input['identification'])) {
            $input['identification'] = ($input['tipo_identificacion'] ?? null) === self::TIPO_EXTERIOR
                ? mb_strtoupper(preg_replace('/\s+/', '', $input['identification']))
                : preg_replace('/\D/', '', $input['identification']);
        }
        if (array_key_exists('identification', $input) && empty($input['identification'])) {
            $input['identification'] = null;
            $input['tipo_identificacion'] = null;
        } elseif (! empty($input['identification']) && empty($input['tipo_identificacion'])) {
            $input['tipo_identificacion'] = strlen($input['identification']) === 13 ? self::TIPO_RUC : self::TIPO_CEDULA;
        }
        if (! empty($input['email'])) {
            $input['email'] = mb_strtolower($input['email']);
        }

        return $input;
    }

    public function prepareLinks(): array
    {
        return [
            'self' => route('suppliers.show', $this->id),
        ];
    }

    public function prepareAttributes(): array
    {
        $fields = [
            'name' => $this->name,
            'tipo_identificacion' => $this->tipo_identificacion,
            'identification' => $this->identification,
            'trade_name' => $this->trade_name,
            'contact_name' => $this->contact_name,
            'email' => $this->email,
            'phone' => $this->phone,
            'country' => $this->country,
            'city' => $this->city,
            'address' => $this->address,
            'payment_terms_days' => $this->payment_terms_days,
            'bank_name' => $this->bank_name,
            'bank_account_type' => $this->bank_account_type,
            'bank_account_number' => $this->bank_account_number,
            'created_at' => $this->created_at,
        ];

        return $fields;
    }

    public function purchases(): HasMany
    {
        return $this->hasMany(Purchase::class, 'supplier_id', 'id');
    }

    public function store(): BelongsTo
    {
        return $this->belongsTo(Store::class, 'store_id', 'id');
    }
}
