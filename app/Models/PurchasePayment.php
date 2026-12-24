<?php

namespace App\Models;

use App\Models\Concerns\BelongsToStore;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Pago a un proveedor. Si viene de una compra concreta, primero cubre esa
 * compra; lo que sobra (y los pagos sin compra) se aplica a las compras
 * más antiguas del proveedor.
 */
class PurchasePayment extends BaseModel
{
    use BelongsToStore;

    public const CASH = 'CASH';
    public const ACCOUNT = 'ACCOUNT';
    public const OTHER = 'OTHER';

    protected $table = 'purchase_payments';

    protected $fillable = [
        'store_id', 'supplier_id', 'purchase_id', 'date', 'amount', 'source', 'finance_account_id',
        'cash_movement_id', 'reference', 'note', 'user_id', 'voided_at', 'voided_by', 'void_reason',
    ];

    protected $casts = [
        'date' => 'date',
        'amount' => 'decimal:2',
        'voided_at' => 'datetime',
    ];

    public function scopeActive(Builder $query): Builder
    {
        return $query->whereNull($query->qualifyColumn('voided_at'));
    }

    public function supplier(): BelongsTo
    {
        return $this->belongsTo(Supplier::class);
    }

    public function purchase(): BelongsTo
    {
        return $this->belongsTo(Purchase::class);
    }

    public function account(): BelongsTo
    {
        return $this->belongsTo(FinanceAccount::class, 'finance_account_id');
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
