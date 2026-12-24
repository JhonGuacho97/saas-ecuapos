<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Un gasto anulado (por ejemplo, porque su salida de caja se revirtió) se
 * conserva para la auditoría, pero deja de contar en totales y reportes.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('expenses', function (Blueprint $table) {
            if (! Schema::hasColumn('expenses', 'voided_at')) {
                $table->timestamp('voided_at')->nullable()->after('cash_movement_id');
                $table->unsignedBigInteger('voided_by')->nullable()->after('voided_at');
                $table->string('void_reason', 255)->nullable()->after('voided_by');
                $table->index('voided_at');
            }
        });
    }

    public function down(): void
    {
        Schema::table('expenses', function (Blueprint $table) {
            if (Schema::hasColumn('expenses', 'voided_at')) {
                $table->dropIndex(['voided_at']);
                $table->dropColumn(['voided_at', 'voided_by', 'void_reason']);
            }
        });
    }
};
