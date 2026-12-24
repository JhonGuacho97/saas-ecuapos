<?php

use App\Models\Role;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\PermissionRegistrar;

/**
 * Finanzas: cuentas del negocio (banco, billetera, cuentas digitales) y
 * cada movimiento de dinero entre ellas o hacia/desde las cajas.
 * Solo el dueño o administrador las ve (permiso manage_finances).
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('finance_accounts')) {
            Schema::create('finance_accounts', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('store_id')->index();
                $table->string('type', 20);
                $table->string('name', 100);
                $table->string('bank_name', 100)->nullable();
                $table->string('account_kind', 20)->nullable();
                $table->string('last_digits', 8)->nullable();
                $table->decimal('opening_balance', 14, 2)->default(0);
                $table->date('opening_date');
                $table->boolean('is_active')->default(true);
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('finance_movements')) {
            Schema::create('finance_movements', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('store_id')->index();
                $table->unsignedBigInteger('finance_account_id')->index();
                $table->string('type', 30);
                $table->string('direction', 3);
                $table->decimal('amount', 14, 2);
                $table->date('date');
                $table->string('description', 255)->nullable();
                $table->string('reference', 100)->nullable();
                $table->uuid('transfer_uuid')->nullable()->index();
                $table->unsignedBigInteger('cash_movement_id')->nullable()->index();
                $table->unsignedBigInteger('cash_register_id')->nullable();
                $table->unsignedBigInteger('expense_id')->nullable()->index();
                $table->unsignedBigInteger('user_id')->nullable();
                $table->timestamp('voided_at')->nullable()->index();
                $table->unsignedBigInteger('voided_by')->nullable();
                $table->string('void_reason', 255)->nullable();
                $table->timestamps();
            });
        }

        $fullAccessRoleIds = Permission::where('name', 'manage_finances')->exists()
            ? []
            : Role::unrestrictedRoleIds();
        $permission = Permission::firstOrCreate(
            ['name' => 'manage_finances', 'guard_name' => 'web'],
            ['display_name' => 'Gestionar finanzas']
        );
        $originalStoreId = getPermissionsTeamId();
        Role::where('name', Role::ADMIN)->orWhereIn('id', $fullAccessRoleIds)->get()->each(function (Role $role) use ($permission) {
            setPermissionsTeamId($role->store_id);
            $role->givePermissionTo($permission);
        });
        setPermissionsTeamId($originalStoreId);
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    public function down(): void
    {
        Schema::dropIfExists('finance_movements');
        Schema::dropIfExists('finance_accounts');
    }
};
