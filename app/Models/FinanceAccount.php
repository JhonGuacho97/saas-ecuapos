<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Lugar donde hay dinero del negocio fuera de las cajas registradoras:
 * una cuenta de banco, la billetera o caja fuerte, una cuenta digital.
 */
class FinanceAccount extends BaseModel
{
    use BelongsToStore;

    public const BANK = 'BANK';
    public const WALLET = 'WALLET';
    public const DIGITAL = 'DIGITAL';
    public const TYPES = [self::BANK, self::WALLET, self::DIGITAL];

    protected $table = 'finance_accounts';

    protected $fillable = [
        'store_id', 'type', 'name', 'bank_name', 'account_kind', 'last_digits',
        'opening_balance', 'opening_date', 'is_active', 'receives_transfers',
    ];

    protected $casts = [
        'opening_balance' => 'decimal:2',
        'opening_date' => 'date',
        'is_active' => 'boolean',
        'receives_transfers' => 'boolean',
    ];

    public function movements(): HasMany
    {
        return $this->hasMany(FinanceMovement::class);
    }
}
