<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Finanzas fase 2:
 *  - Pagos a proveedores (purchase_payments) y estado de pago de cada compra.
 *  - Las devoluciones de compra nuevas cuentan como saldo a favor.
 *  - La cuenta que recibe las transferencias de ventas, y el vínculo de
 *    cada movimiento con su cobro, devolución o pago a proveedor.
 *
 * Las compras existentes quedan sin estado (null): no cuentan en «Por
 * pagar» hasta que el comando finance:mark-legacy-purchases las marque
 * como pagadas antes de Finanzas, o alguien las marque «por pagar».
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('purchase_payments')) {
            Schema::create('purchase_payments', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('store_id')->index();
                $table->unsignedBigInteger('supplier_id')->index();
                $table->unsignedBigInteger('purchase_id')->nullable()->index();
                $table->date('date');
                $table->decimal('amount', 14, 2);
                $table->string('source', 10);
                $table->unsignedBigInteger('finance_account_id')->nullable();
                $table->unsignedBigInteger('cash_movement_id')->nullable()->index();
                $table->string('reference', 100)->nullable();
                $table->string('note', 255)->nullable();
                $table->unsignedBigInteger('user_id')->nullable();
                $table->timestamp('voided_at')->nullable()->index();
                $table->unsignedBigInteger('voided_by')->nullable();
                $table->string('void_reason', 255)->nullable();
                $table->timestamps();
            });
        }

        Schema::table('purchases', function (Blueprint $table) {
            if (! Schema::hasColumn('purchases', 'payment_status')) {
                $table->string('payment_status', 10)->nullable()->index();
            }
            if (! Schema::hasColumn('purchases', 'payment_due_date')) {
                $table->date('payment_due_date')->nullable();
            }
        });

        Schema::table('purchases_return', function (Blueprint $table) {
            if (! Schema::hasColumn('purchases_return', 'counts_for_payables')) {
                $table->boolean('counts_for_payables')->default(false);
            }
        });

        Schema::table('finance_accounts', function (Blueprint $table) {
            if (! Schema::hasColumn('finance_accounts', 'receives_transfers')) {
                $table->boolean('receives_transfers')->default(false);
            }
        });

        Schema::table('finance_movements', function (Blueprint $table) {
            if (! Schema::hasColumn('finance_movements', 'sales_payment_id')) {
                $table->unsignedBigInteger('sales_payment_id')->nullable()->index();
                $table->unsignedBigInteger('sale_return_id')->nullable()->index();
                $table->unsignedBigInteger('purchase_payment_id')->nullable()->index();
            }
        });
    }

    public function down(): void
    {
        Schema::table('finance_movements', fn (Blueprint $table) => $table->dropColumn(['sales_payment_id', 'sale_return_id', 'purchase_payment_id']));
        Schema::table('finance_accounts', fn (Blueprint $table) => $table->dropColumn('receives_transfers'));
        Schema::table('purchases_return', fn (Blueprint $table) => $table->dropColumn('counts_for_payables'));
        Schema::table('purchases', fn (Blueprint $table) => $table->dropColumn(['payment_status', 'payment_due_date']));
        Schema::dropIfExists('purchase_payments');
    }
};
