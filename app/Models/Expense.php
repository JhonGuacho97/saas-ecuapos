<?php

namespace App\Models;

use App\Traits\HasJsonResourcefulData;
use App\Models\Concerns\BelongsToStoreThroughWarehouse;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * App\Models\Expense
 *
 * @property int $id
 * @property string $date
 * @property int $warehouse_id
 * @property int $expense_category_id
 * @property float $amount
 * @property string|null $details
 * @property \Illuminate\Support\Carbon|null $created_at
 * @property \Illuminate\Support\Carbon|null $updated_at
 * @property-read \App\Models\ExpenseCategory $expenseCategory
 * @property-read \App\Models\Warehouse $warehouse
 * @method static \Illuminate\Database\Eloquent\Builder|Expense newModelQuery()
 * @method static \Illuminate\Database\Eloquent\Builder|Expense newQuery()
 * @method static \Illuminate\Database\Eloquent\Builder|Expense query()
 * @method static \Illuminate\Database\Eloquent\Builder|Expense whereAmount($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Expense whereCreatedAt($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Expense whereDate($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Expense whereDetails($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Expense whereExpenseCategoryId($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Expense whereId($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Expense whereUpdatedAt($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Expense whereWarehouseId($value)
 * @method static \Illuminate\Database\Eloquent\Builder|Expense whereReferenceCode($value)
 * @property string|null $reference_code
 * @property string|null $title
 * @method static \Illuminate\Database\Eloquent\Builder|Expense whereTitle($value)
 * @mixin \Eloquent
 */
class Expense extends BaseModel
{
    use HasFactory, HasJsonResourcefulData, BelongsToStoreThroughWarehouse;

    protected $table = 'expenses';

    const JSON_API_TYPE = 'expenses';

    protected $fillable = [
        'date',
        'warehouse_id',
        'expense_category_id',
        'amount',
        'paid_from_cash',
        'cash_movement_id',
        'reference_code',
        'details',
        'title',
        'voided_at',
        'voided_by',
        'void_reason',
    ];

    public static $rules = [
        'date' => 'required|date',
        'warehouse_id' => 'required|exists:warehouses,id',
        'expense_category_id' => 'required|exists:expense_categories,id',
        'amount' => 'required|numeric',
        'title' => 'required',
        'paid_from_cash' => 'sometimes|boolean',
        'finance_account_id' => 'nullable|integer',
    ];

    public $casts = [
        'date' => 'date',
        'paid_from_cash' => 'boolean',
        'voided_at' => 'datetime',
    ];

    /**
     * Un gasto anulado no cuenta en ningún total (Pérdidas y ganancias,
     * inicio, reportes, Excel). Solo se ve donde se pide con withVoided().
     */
    protected static function booted(): void
    {
        static::addGlobalScope('not_voided', fn (Builder $query) => $query->whereNull($query->qualifyColumn('voided_at')));
    }

    public function scopeWithVoided(Builder $query): Builder
    {
        return $query->withoutGlobalScope('not_voided');
    }

    public function isVoided(): bool
    {
        return $this->voided_at !== null;
    }

    public function prepareLinks(): array
    {
        return [
            'self' => route('expenses.show', $this->id),
        ];
    }

    public function prepareAttributes(): array
    {
        $fields = [
            'date' => $this->date,
            'warehouse_id' => $this->warehouse_id,
            'expense_category_id' => $this->expense_category_id,
            'amount' => $this->amount,
            'paid_from_cash' => $this->paid_from_cash,
            'cash_movement_id' => $this->cash_movement_id,
            'details' => $this->details,
            'reference_code' => $this->reference_code,
            'warehouse_name' => $this->warehouse->name,
            'expense_category_name' => $this->expenseCategory->name,
            'title' => $this->title,
            'created_at' => $this->created_at,
            'voided_at' => $this->voided_at,
            'void_reason' => $this->void_reason,
            'paid_from_account_name' => $this->financeMovement?->account?->name,
        ];

        return $fields;
    }

    public function warehouse(): BelongsTo
    {
        return $this->belongsTo(Warehouse::class, 'warehouse_id', 'id');
    }

    /** Pago desde una cuenta de Finanzas (banco, billetera…), si lo hubo. */
    public function financeMovement()
    {
        return $this->hasOne(FinanceMovement::class)->whereNull('voided_at')->latestOfMany();
    }

    public function cashMovement(): BelongsTo
    {
        return $this->belongsTo(CashMovement::class, 'cash_movement_id');
    }

    public function expenseCategory(): BelongsTo
    {
        return $this->belongsTo(ExpenseCategory::class, 'expense_category_id', 'id');
    }

    /**
     * @var string[]
     */
    public static $availableRelations = [
        'warehouse_id' => 'warehouse',
        'expense_category_id' => 'expenseCategory',
    ];
}
