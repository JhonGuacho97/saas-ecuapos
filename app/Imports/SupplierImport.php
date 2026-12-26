<?php

namespace App\Imports;

use App\Models\Supplier;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Maatwebsite\Excel\Concerns\ToCollection;
use Maatwebsite\Excel\Concerns\WithChunkReading;
use Maatwebsite\Excel\Concerns\WithStartRow;
use Maatwebsite\Excel\Concerns\WithValidation;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;

class SupplierImport implements ToCollection, WithChunkReading, WithStartRow, WithValidation
{
    public function collection(Collection $rows): JsonResponse
    {
        $collection = $rows->toArray();

        foreach ($collection as $key => $row) {
            try {
                DB::beginTransaction();

                $storeId = requireCurrentStoreId();
                // Solo el nombre es obligatorio; el correo se valida si viene.
                $email = trim((string) ($row[1] ?? ''));
                if ($email !== '' && Supplier::whereEmail($email)->whereStoreId($storeId)->exists()) {
                    throw new UnprocessableEntityHttpException('El correo '.$email.' ya lo usa otro proveedor.');
                }
                if ($email !== '' && ! filter_var($email, FILTER_VALIDATE_EMAIL)) {
                    throw new UnprocessableEntityHttpException('El correo '.$email.' no es válido.');
                }

                $supplierData = Supplier::normalizeInput([
                    'name' => $row[0],
                    'email' => $email,
                    'phone' => (string) ($row[2] ?? ''),
                    'country' => (string) ($row[3] ?? ''),
                    'city' => (string) ($row[4] ?? ''),
                    'address' => (string) ($row[5] ?? ''),
                ]);
                $supplierData['store_id'] = $storeId;

                Supplier::create($supplierData);

                DB::commit();
            } catch (\Exception $e) {
                throw new UnprocessableEntityHttpException($e->getMessage());
            }

            return response()->json([
                'data' => [
                    'message' => 'Suppliers imported successfully',
                ],
            ]);
        }
    }

    public function chunkSize(): int
    {
        return 1;
    }

    public function startRow(): int
    {
        return 2;
    }

    public function rules(): array
    {
        return [
            '0' => 'required',
            '1' => 'nullable',
            '2' => 'nullable',
            '3' => 'nullable',
            '4' => 'nullable',
            '5' => 'nullable',
        ];
    }

    public function customValidationMessages()
    {
        return [
            '0.required' => 'Name field is required',
            '1.required' => 'Email field is required',
            '2.required' => 'Phone Number field is required',
            '3.required' => 'Country field is required',
            '4.required' => 'City field is required',
            '5.required' => 'Address field is required',
        ];
    }
}
