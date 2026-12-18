<?php

namespace App\Http\Requests;

use App\Models\Brand;
use Illuminate\Foundation\Http\FormRequest;

class UpdateMainProductRequest extends FormRequest
{
    /**
     * Determine if the user is authorized to make this request.
     */
    public function authorize(): bool
    {
        return true;
    }

    /** Sin marca elegida => "Sin marca" de la tienda. */
    protected function prepareForValidation(): void
    {
        $this->merge(['brand_id' => Brand::idOrDefault($this->input('brand_id'), currentStoreId())]);
    }

    /**
     * Get the validation rules that apply to the request.
     */
    public function rules(): array
    {

        // if (request()->get('product_type') == 1) {
        //     $rules = Product::$rules;
        //     $rules['code'] = 'required|unique:main_products,code,' . $this->route('product');
        //     $rules['product_code'] = 'required';
        //     return $rules;
        // }

        // if (request()->get('product_type') == 2) {
        // $variationData = json_decode(request()->get('variation_data'), true);
        // $this->merge([
        //     'variation_data' => $variationData,
        // ]);

        return [
            'name' => 'required',
            'product_code' => 'required|unique:main_products,code,' . $this->route('product'),
            'product_category_id' => 'required|exists:product_categories,id',
            'brand_id' => 'required|exists:brands,id',
            // 'product_cost' => 'required|numeric', //
            // 'product_price' => 'required|numeric', //
            'product_unit' => 'required',
            'sale_unit' => 'nullable',
            'purchase_unit' => 'nullable',
            // 'stock_alert' => 'nullable', //
            'quantity_limit' => 'nullable',
            // 'order_tax' => 'nullable|numeric', //
            // 'tax_type' => 'nullable', //
            'notes' => 'nullable',
            'barcode_symbol' => 'required',
            'images.*' => 'image|mimes:jpg,jpeg,png',
            'catalog_visible' => 'nullable|boolean',
            'catalog_featured' => 'nullable|boolean',
            'catalog_description' => 'nullable|string|max:1000',
            // 'variation_data.*.product_cost' => 'required|numeric',
            // 'variation_data.*.product_price' => 'required|numeric',
            // 'variation_data.*.stock_alert' => 'nullable',
            // 'variation_data.*.order_tax' => 'nullable|numeric',
            // 'variation_data.*.tax_type' => 'nullable',
        ];
        // }

        // return Product::$rules;
    }

    public function messages(): array
    {
        return [
            'code.unique' => __('messages.error.code_taken'),
        ];
    }
}
