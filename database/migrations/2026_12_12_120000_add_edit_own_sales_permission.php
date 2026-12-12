<?php

use App\Models\Role;
use Illuminate\Database\Migrations\Migration;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\PermissionRegistrar;

/**
 * «Editar mis ventas»: el cajero puede editar las ventas que él mismo
 * registró (desde «Mis ventas recientes» del POS). El administrador y
 * los roles con todos los permisos también lo reciben.
 */
return new class extends Migration
{
    public function up(): void
    {
        // Roles que hoy tienen todos los permisos (no solo 'admin'): si no
        // reciben el nuevo, dejarían de contar como administradores.
        $fullAccessRoleIds = Permission::where('name', 'edit_own_sales')->exists()
            ? []
            : Role::unrestrictedRoleIds();

        $permission = Permission::firstOrCreate(
            ['name' => 'edit_own_sales', 'guard_name' => 'web'],
            ['display_name' => 'Editar mis ventas']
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
        // El permiso no se elimina: puede estar asignado a roles.
    }
};
