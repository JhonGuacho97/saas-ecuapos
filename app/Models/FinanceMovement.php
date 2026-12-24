<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Entrada o salida de dinero de una cuenta de Finanzas. Una transferencia
 * entre cuentas son dos movimientos con el mismo transfer_uuid; con una
 * caja, el otro lado es el movimiento de caja (cash_movement_id).
 */
class FinanceMovement extends BaseModel
{
    use BelongsToStore;

    public const IN = 'IN';
    public const OUT = 'OUT';

    public const TRANSFER_IN = 'TRANSFER_IN';
    public const TRANSFER_OUT = 'TRANSFER_OUT';
    public const FROM_CASH = 'FROM_CASH';
    public const TO_CASH = 'TO_CASH';
    public const EXPENSE = 'EXPENSE';
    public const OTHER_INCOME = 'OTHER_INCOME';
    public const OWNER_CONTRIBUTION = 'OWNER_CONTRIBUTION';
    public const OWNER_WITHDRAWAL = 'OWNER_WITHDRAWAL';
    public const ADJUSTMENT = 'ADJUSTMENT';
    public const SALE_TRANSFER = 'SALE_TRANSFER';
    public const SALE_REFUND = 'SALE_REFUND';
    public const SUPPLIER_PAYMENT = 'SUPPLIER_PAYMENT';

    /** Los registra el sistema desde ventas o compras; se corrigen allí. */
    public const SYNCED_TYPES = [self::SALE_TRANSFER, self::SALE_REFUND];

    /** Registrables a mano desde «Registrar». */
    public const MANUAL_TYPES = [self::EXPENSE, self::OTHER_INCOME, self::OWNER_CONTRIBUTION, self::OWNER_WITHDRAWAL];

    protected $table = 'finance_movements';

    protected $fillable = [
        'store_id', 'finance_account_id', 'type', 'direction', 'amount', 'date', 'description', 'reference',
        'transfer_uuid', 'cash_movement_id', 'cash_register_id', 'expense_id', 'user_id',
        'sales_payment_id', 'sale_return_id', 'purchase_payment_id',
        'voided_at', 'voided_by', 'void_reason',
    ];

    protected $casts = [
        'amount' => 'decimal:2',
        'date' => 'date',
        'voided_at' => 'datetime',
    ];

    public static function directionFor(string $type): string
    {
        return in_array($type, [self::TRANSFER_OUT, self::TO_CASH, self::EXPENSE, self::OWNER_WITHDRAWAL, self::SALE_REFUND, self::SUPPLIER_PAYMENT], true) ? self::OUT : self::IN;
    }

    public function scopeActive(Builder $query): Builder
    {
        return $query->whereNull($query->qualifyColumn('voided_at'));
    }

    public function account(): BelongsTo
    {
        return $this->belongsTo(FinanceAccount::class, 'finance_account_id');
    }

    public function cashRegister(): BelongsTo
    {
        return $this->belongsTo(CashRegister::class);
    }

    public function expense(): BelongsTo
    {
        return $this->belongsTo(Expense::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
