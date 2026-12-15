<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('products', function (Blueprint $table) {
            // Un servicio (corte de cabello, reparación, sesión de tatuaje)
            // se vende y factura como cualquier producto, pero no tiene
            // inventario: nunca se agota ni mueve manage_stocks.
            $table->boolean('is_service')->default(false)->after('is_kit');
            // El precio se escribe al cobrar (ej. "Tatuaje desde $40").
            $table->boolean('open_price')->default(false)->after('is_service');
        });
    }

    public function down(): void
    {
        Schema::table('products', function (Blueprint $table) {
            $table->dropColumn(['is_service', 'open_price']);
        });
    }
};
