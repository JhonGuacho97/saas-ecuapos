<?php

namespace App\Exports\Concerns;

/**
 * Rango de fechas (start_date / end_date, Y-m-d) que manda el filtro de
 * fecha del informe. Se aplica sobre la columna `date` del documento,
 * igual que los listados, para que el Excel traiga lo mismo que se ve.
 */
trait FiltersByRequestDate
{
    protected function applyRequestDateRange($query, string $column = 'date')
    {
        $start = (string) request()->get('start_date', '');
        $end = (string) request()->get('end_date', '');
        $isDate = fn (string $value) => (bool) preg_match('/^\d{4}-\d{2}-\d{2}$/', $value);

        if ($isDate($start) && $isDate($end)) {
            $query->whereBetween($column, [$start, $end]);
        }

        return $query;
    }
}
