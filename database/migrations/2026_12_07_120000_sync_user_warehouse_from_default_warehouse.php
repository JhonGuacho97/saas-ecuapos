<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Desde ahora la bodega de cada usuario se guarda por tienda en
 * user_warehouse. Esta tabla no se usaba (solo se llenó una vez al pasar
 * a multitienda), así que se rehace con la bodega que hoy limita a cada
 * usuario (users.default_warehouse_id): nadie gana ni pierde acceso.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::transaction(function () {
            DB::table('user_warehouse')->delete();

            $rows = DB::table('users')
                ->join('warehouses', 'warehouses.id', '=', 'users.default_warehouse_id')
                ->whereNotNull('users.default_warehouse_id')
                ->get(['users.id as user_id', 'warehouses.id as warehouse_id'])
                ->map(fn ($row) => [
                    'user_id' => $row->user_id,
                    'warehouse_id' => $row->warehouse_id,
                    'created_at' => now(),
                    'updated_at' => now(),
                ])
                ->all();

            if ($rows) {
                DB::table('user_warehouse')->insert($rows);
            }
        });
    }

    public function down(): void
    {
        // Los datos siguen también en users.default_warehouse_id.
    }
};
