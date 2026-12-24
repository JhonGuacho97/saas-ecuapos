<?php

namespace App\Console\Commands;

use App\Models\Purchase;
use App\Services\PayablesService;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Las compras registradas antes de Finanzas quedan «Pagadas antes de
 * Finanzas»: no mueven ninguna cuenta ni aparecen en «Por pagar». Si alguna
 * sí se debe, se marca «por pagar» desde su detalle.
 *
 * Sin --apply solo muestra cuántas son.
 */
class MarkLegacyPurchases extends Command
{
    protected $signature = 'finance:mark-legacy-purchases {--apply : Guardar los cambios}';

    protected $description = 'Marca las compras anteriores a Finanzas como pagadas antes de Finanzas';

    public function handle(): int
    {
        $query = Purchase::query()->whereNull('payment_status');
        $count = (clone $query)->count();
        $total = round((float) (clone $query)->sum('grand_total'), 2);
        $this->line(sprintf('%d compra(s) anteriores ($%s) quedarían «Pagadas antes de Finanzas».', $count, number_format($total, 2)));

        if (! $this->option('apply') || $count === 0) {
            if ($count > 0) {
                $this->line('Nada guardado. Usa --apply para aplicarlo.');
            }

            return self::SUCCESS;
        }

        $updated = DB::transaction(fn () => Purchase::query()->whereNull('payment_status')->update(['payment_status' => PayablesService::LEGACY]));
        $this->info("Listo: {$updated} compra(s) marcadas.");

        return self::SUCCESS;
    }
}
