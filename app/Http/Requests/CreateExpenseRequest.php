<?php

namespace App\Http\Requests;

use App\Models\Expense;
use App\Models\ExpenseCategory;
use Illuminate\Validation\Rule;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Class CreateExpenseRequest
 */
class CreateExpenseRequest extends FormRequest
{
    /**
     * Determine if the user is authorized to make this request.
     */
    public function authorize(): bool
    {
        return true;
    }

    /**
     * Get the validation rules that apply to the request.
     */
    /**
     * La descripción es opcional: si queda vacía se usa el nombre de la
     * categoría (el título sigue siendo obligatorio en la base de datos y
     * se muestra en caja, informes y el Excel de gastos).
     */
    protected function prepareForValidation(): void
    {
        $title = trim((string) $this->input('title', ''));
        if ($title === '' && $this->filled('expense_category_id')) {
            $title = (string) ExpenseCategory::whereKey($this->input('expense_category_id'))->value('name');
        }
        $this->merge(['title' => $title]);
    }

    public function rules(): array
    {
        return array_merge(Expense::$rules, [
            'amount' => 'required|numeric|gt:0',
            'title' => 'required|string|max:255',
            'expense_category_id' => [
                'required',
                Rule::exists('expense_categories', 'id')->when(
                    currentStoreId(),
                    fn ($rule) => $rule->where('store_id', currentStoreId())
                ),
            ],
        ]);
    }

    public function messages(): array
    {
        return [
            'amount.gt' => 'El monto debe ser mayor a cero.',
            'expense_category_id.required' => 'Elige en qué se gastó.',
            'expense_category_id.exists' => 'Esa categoría no es de esta tienda.',
            'warehouse_id.required' => 'Elige el almacén.',
        ];
    }
}
