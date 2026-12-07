<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Bases importadas de la plantilla original traían Árabe como idioma
 * predeterminado y cada usuario nuevo nacía en árabe. Es la misma
 * corrección que hace SettingTableSeeder en una base nueva: el valor
 * heredado (Árabe) pasa a Español. Ajustes no muestra este campo, así
 * que nadie pudo haberlo elegido a propósito.
 */
return new class extends Migration
{
    public function up(): void
    {
        $spanishId = DB::table('languages')->where('iso_code', 'sp')->value('id');
        if (! $spanishId) {
            return;
        }

        $arabicIds = DB::table('languages')->where('iso_code', 'ar')->pluck('id')->map(fn ($id) => (string) $id)->all();
        if ($arabicIds === []) {
            return;
        }

        DB::table('settings')
            ->where('key', 'default_language')
            ->whereIn('value', $arabicIds)
            ->update(['value' => (string) $spanishId]);
    }

    public function down(): void
    {
        // No se vuelve a poner Árabe.
    }
};
