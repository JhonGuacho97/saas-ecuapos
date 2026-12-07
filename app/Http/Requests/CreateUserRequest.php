<?php

namespace App\Http\Requests;

use App\Models\User;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Class CreateUserRequest
 */
class CreateUserRequest extends FormRequest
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
        $rules = User::$rules;
        $rules['role_id'] = 'exists:roles,id';
        $rules['store_ids'] = 'nullable|array';
        $rules['store_ids.*'] = 'integer|exists:stores,id';
        $rules['store_warehouses'] = 'nullable|array';
        $rules['store_warehouses.*'] = 'nullable|integer';

        return $rules;
    }
}
