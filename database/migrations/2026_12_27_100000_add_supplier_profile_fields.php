<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Proveedores: RUC o cédula, nombre comercial, contacto, plazo de crédito y
 * datos bancarios. Solo el nombre queda obligatorio.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('suppliers', function (Blueprint $table) {
            $table->string('tipo_identificacion', 2)->nullable()->after('name');
            $table->string('identification', 20)->nullable()->after('tipo_identificacion');
            $table->string('trade_name')->nullable()->after('identification');
            $table->string('contact_name')->nullable()->after('trade_name');
            $table->unsignedSmallInteger('payment_terms_days')->nullable()->after('address');
            $table->string('bank_name', 100)->nullable()->after('payment_terms_days');
            $table->string('bank_account_type', 20)->nullable()->after('bank_name');
            $table->string('bank_account_number', 40)->nullable()->after('bank_account_type');
            $table->unique(['store_id', 'identification']);
        });

        Schema::table('suppliers', function (Blueprint $table) {
            $table->string('email')->nullable()->change();
            $table->string('phone', 50)->nullable()->change();
            $table->string('country')->nullable()->change();
            $table->string('city')->nullable()->change();
            $table->text('address')->nullable()->change();
        });
    }

    public function down(): void
    {
        DB::table('suppliers')->whereNull('email')->orderBy('id')->eachById(function ($supplier) {
            DB::table('suppliers')->where('id', $supplier->id)->update(['email' => "sin-correo-{$supplier->id}@invalid.local"]);
        });
        foreach (['phone' => 'N/A', 'country' => 'Ecuador', 'city' => 'S/N', 'address' => 'S/N'] as $column => $fallback) {
            DB::table('suppliers')->whereNull($column)->update([$column => $fallback]);
        }

        Schema::table('suppliers', function (Blueprint $table) {
            $table->dropUnique(['store_id', 'identification']);
            $table->dropColumn(['tipo_identificacion', 'identification', 'trade_name', 'contact_name', 'payment_terms_days', 'bank_name', 'bank_account_type', 'bank_account_number']);
            $table->string('email')->nullable(false)->change();
            $table->string('phone')->nullable(false)->change();
            $table->string('country')->nullable(false)->change();
            $table->string('city')->nullable(false)->change();
            $table->text('address')->nullable(false)->change();
        });
    }
};
