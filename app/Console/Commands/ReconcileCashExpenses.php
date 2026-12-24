<?php

namespace App\Console\Commands;

use App\Models\CashMovement;
use App\Models\Expense;
use App\Models\ExpenseCategory;
use App\Services\CashControlService;
use Carbon\Carbon;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Pone de acuerdo Caja y Gastos con los datos que ya existen:
 *  1. Gastos cuya salida de caja se revirtió → quedan anulados.
 *  2. «Egresos manuales» de caja sin gasto → se crea el gasto (categoría
 *     «Gastos de caja», con su fecha) para que cuenten en Pérdidas y
 *     ganancias. La caja no cambia.
 *
 * Sin --apply solo muestra lo que haría.
 */
class ReconcileCashExpenses extends Command
{
    protected $signature = 'cash:reconcile-expenses {--apply : Guardar los cambios} {--skip= : IDs de egresos de caja a dejar fuera (no son gastos), separados por coma}';

    protected $description = 'Anula gastos revertidos en caja y pasa los egresos manuales de caja a Gastos';

    public const CATEGORY_NAME = 'Gastos de caja';

    public function handle(): int
    {
        $apply = (bool) $this->option('apply');
        $this->info($apply ? 'Aplicando cambios…' : 'Simulación (usa --apply para guardar):');

        $reversed = Expense::query()
            ->whereNotNull('cash_movement_id')
            ->whereHas('cashMovement.reversal')
            ->with('cashMovement.reversal')
            ->orderBy('id')
            ->get();
        foreach ($reversed as $expense) {
            $reversal = $expense->cashMovement->reversal;
            $this->line(sprintf('  anular gasto %s $%s «%s» (revertido %s)', $expense->reference_code, number_format((float) $expense->amount, 2), $expense->title, $reversal->created_at));
            if ($apply) {
                $expense->update([
                    'voided_at' => $reversal->created_at,
                    'voided_by' => $reversal->approved_by ?: $reversal->user_id,
                    'void_reason' => mb_substr('Revertido en caja: '.($reversal->reversal_reason ?: 'sin motivo'), 0, 255),
                ]);
            }
        }

        $linked = Expense::withVoided()->whereNotNull('cash_movement_id')->pluck('cash_movement_id');
        $skip = collect(explode(',', (string) $this->option('skip')))->map(fn ($id) => (int) trim($id))->filter()->values();
        $egresos = CashMovement::query()
            ->where('type', CashMovement::MANUAL_EXPENSE)
            ->whereDoesntHave('reversal')
            ->whereNotIn('id', $linked)
            ->when($skip->isNotEmpty(), fn ($query) => $query->whereNotIn('id', $skip))
            ->orderBy('id')
            ->get();
        $categories = [];
        foreach ($egresos as $movement) {
            $date = Carbon::parse($movement->created_at)->timezone('America/Guayaquil')->toDateString();
            $title = trim((string) $movement->description) ?: self::CATEGORY_NAME;
            $this->line(sprintf('  crear gasto %s $%s «%s» (egreso de caja #%d)', $date, number_format((float) $movement->amount, 2), mb_substr($title, 0, 60), $movement->id));
            if (! $apply) {
                continue;
            }
            DB::transaction(function () use ($movement, $date, $title, &$categories) {
                $categoryId = $categories[$movement->store_id] ??= ExpenseCategory::firstOrCreate(
                    ['store_id' => $movement->store_id, 'name' => self::CATEGORY_NAME]
                )->id;
                $expense = Expense::create([
                    'date' => $date,
                    'warehouse_id' => $movement->warehouse_id,
                    'expense_category_id' => $categoryId,
                    'amount' => round((float) $movement->amount, 2),
                    'title' => mb_substr($title, 0, 255),
                    'details' => 'Registrado en Caja como egreso manual.',
                    'paid_from_cash' => true,
                    'cash_movement_id' => $movement->id,
                ]);
                $expense->update(['reference_code' => CashControlService::expenseCode($movement->store_id).'_11'.$expense->id]);
            });
        }

        $this->info(sprintf('%d gasto(s) a anular · %d egreso(s) a pasar a Gastos ($%s).', $reversed->count(), $egresos->count(), number_format((float) $egresos->sum('amount'), 2)));

        return self::SUCCESS;
    }
}
