<?php

namespace App\Http\Requests;

use App\Models\Supplier;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

/**
 * Class UpdateCustomerRequest
 */
class UpdateSupplierRequest extends FormRequest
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
    protected function prepareForValidation(): void
    {
        $this->replace(Supplier::normalizeInput($this->all()));
    }

    public function rules(): array
    {
        $rules = Supplier::$rules;
        $rules['email'] = [
            'nullable',
            'email',
            'max:255',
            Rule::unique('suppliers', 'email')->where(fn ($query) => $query->where('store_id', currentStoreId()))
                ->ignore($this->route('supplier')),
        ];
        $rules['identification'] = [
            'nullable',
            'string',
            'max:20',
            function ($attribute, $value, $fail) {
                $tipo = $this->input('tipo_identificacion');
                if ($tipo === Supplier::TIPO_RUC && ! preg_match('/^\d{13}$/', $value)) {
                    $fail('El RUC debe tener 13 dígitos.');
                } elseif ($tipo === Supplier::TIPO_CEDULA && ! preg_match('/^\d{10}$/', $value)) {
                    $fail('La cédula debe tener 10 dígitos.');
                }
            },
            Rule::unique('suppliers', 'identification')->where(fn ($query) => $query->where('store_id', currentStoreId()))
                ->ignore($this->route('supplier')),
        ];

        return $rules;
    }

    public function messages(): array
    {
        return [
            'name.required' => 'Escribe el nombre del proveedor.',
            'email.unique' => 'Ese correo ya lo usa otro proveedor.',
            'email.email' => 'El correo no parece válido.',
            'identification.unique' => 'Ya tienes un proveedor con esa identificación.',
        ];
    }
}
