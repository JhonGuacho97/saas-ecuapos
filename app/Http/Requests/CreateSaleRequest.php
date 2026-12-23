<?php

namespace App\Http\Requests;

use App\Models\Sale;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Class CreateSaleRequest
 */
class CreateSaleRequest extends FormRequest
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
    public function rules(): array
    {
        return array_merge(Sale::$rules, [
            'requested_electronic_document' => ['nullable', 'in:01'],
            'payments' => ['nullable', 'array'],
            'payments.*.amount' => ['required_with:payments', 'numeric', 'min:0.01'],
            'payments.*.payment_type' => ['required_with:payments', 'integer', 'in:1,2,3,4'],
            'payments.*.reference' => ['nullable', 'string', 'max:100'],
        ]);
    }

    // La referencia de una transferencia es opcional: el cajero puede poner
    // los últimos dígitos del comprobante o el nombre de quien transfiere,
    // y la revisión se hace por monto, hora y total del día en
    // «Cobros por transferencia».
}
