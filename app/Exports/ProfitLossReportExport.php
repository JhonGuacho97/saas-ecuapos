<?php

namespace App\Exports;

use App\Exports\Concerns\StylesReportSheets;
use Carbon\Carbon;
use PhpOffice\PhpSpreadsheet\Shared\Date as ExcelDate;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;

/**
 * Excel de Pérdidas y ganancias. Recibe el mismo arreglo que muestra la
 * pantalla (ProfitLossReportService::generate) para que los números sean
 * idénticos: Resumen, Productos, Categorías, Gastos, Evolución y, si hay
 * más de una, Sucursales.
 */
class ProfitLossReportExport
{
    use StylesReportSheets;

    public function __construct(
        private readonly array $report,
        private readonly string $companyName,
        private readonly string $generatedBy,
        private readonly ?string $warehouseName = null,
    ) {
    }

    public function build(): Spreadsheet
    {
        $spreadsheet = new Spreadsheet();
        $spreadsheet->getDefaultStyle()->getFont()->setName('Calibri')->setSize(10);
        $spreadsheet->getProperties()
            ->setCreator($this->companyName)
            ->setTitle('Pérdidas y ganancias')
            ->setSubject('Pérdidas y ganancias');

        $this->buildSummarySheet($spreadsheet->getActiveSheet());
        $this->buildProductsSheet($spreadsheet->createSheet());
        $this->buildCategoriesSheet($spreadsheet->createSheet());
        $this->buildExpensesSheet($spreadsheet->createSheet());
        $this->buildTrendSheet($spreadsheet->createSheet());
        if (count($this->report['warehouse_profitability'] ?? []) > 1) {
            $this->buildWarehousesSheet($spreadsheet->createSheet());
        }

        $spreadsheet->setActiveSheetIndex(0);

        return $spreadsheet;
    }

    private function buildSummarySheet(Worksheet $sheet): void
    {
        $sheet->setTitle('Resumen');
        $this->writeTitleBlock($sheet, 'D', $this->companyName.' · Pérdidas y ganancias', $this->filtersLine(true), $this->generatedLine());

        $r = $this->report;
        $comparison = $r['comparison'] ?? [];
        $previous = fn (string $key) => $comparison[$key]['previous'] ?? null;
        $margin = fn ($value) => number_format((float) $value, 1, ',', '.').' %';

        $headerRow = 5;
        foreach (['Estado de resultados', 'Este período', 'Período anterior', 'Variación'] as $index => $heading) {
            $this->text($sheet, chr(65 + $index).$headerRow, $heading);
        }
        $this->styleHeaderRow($sheet, "A{$headerRow}:D{$headerRow}");
        $sheet->getStyle("B{$headerRow}:D{$headerRow}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);

        // [texto, valor, valor del período anterior, tipo de fila]
        $lines = [
            ['Ventas brutas', $r['gross_sales'] ?? 0, null, 'line'],
            ['− Devoluciones de venta', $r['sales_returns'] ?? 0, null, 'minus'],
            ['− IVA cobrado', $r['taxes'] ?? 0, null, 'minus'],
            ['Ventas netas', $r['net_sales'] ?? 0, $previous('net_sales'), 'subtotal'],
            ['− Costo de mercadería', $r['cost_of_goods_sold'] ?? 0, null, 'minus'],
            ['Utilidad bruta · margen '.$margin($r['gross_margin_percent'] ?? 0), $r['gross_profit'] ?? 0, $previous('gross_profit'), 'subtotal'],
            ['− Gastos', $r['expenses'] ?? 0, $previous('expenses'), 'minus'],
            ...((float) ($r['other_income'] ?? 0) != 0.0 ? [['+ Otros ingresos', $r['other_income'], null, 'line']] : []),
            ['Utilidad neta · margen '.$margin($r['net_margin_percent'] ?? 0), $r['net_profit'] ?? 0, $previous('net_profit'), 'total'],
        ];

        $row = $headerRow + 1;
        foreach ($lines as [$label, $value, $before, $type]) {
            $this->text($sheet, "A{$row}", $label);
            $this->number($sheet, "B{$row}", $value);
            if ($before !== null) {
                $this->number($sheet, "C{$row}", $before);
                $this->formula($sheet, "D{$row}", "=IF(C{$row}=0,\"—\",(B{$row}-C{$row})/ABS(C{$row}))");
            }
            $range = "A{$row}:D{$row}";
            if ($type === 'minus') {
                $sheet->getStyle("A{$row}")->getAlignment()->setIndent(2);
                $sheet->getStyle($range)->getFont()->getColor()->setRGB($this->muted);
            } elseif ($type === 'subtotal') {
                $sheet->getStyle($range)->getFont()->setBold(true)->getColor()->setRGB($this->navy);
                $sheet->getStyle($range)->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB($this->zebra);
            } elseif ($type === 'total') {
                $this->styleTotalRow($sheet, $range);
            }
            $sheet->getStyle($range)->getBorders()->getBottom()->setBorderStyle(Border::BORDER_THIN)->getColor()->setRGB($this->line);
            $row++;
        }
        $lastLine = $row - 1;
        $sheet->getStyle('B'.($headerRow + 1).":C{$lastLine}")->getNumberFormat()->setFormatCode($this->signedMoneyFormat);
        $sheet->getStyle('D'.($headerRow + 1).":D{$lastLine}")->getNumberFormat()->setFormatCode('+0.0%;-0.0%;0.0%');
        $sheet->getStyle('D'.($headerRow + 1).":D{$lastLine}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);
        $sheet->getRowDimension($lastLine)->setRowHeight(20);

        // Indicadores, cada uno en su columna.
        $labelRow = $lastLine + 2;
        $valueRow = $labelRow + 1;
        $kpis = [
            ['A', 'Ventas realizadas', $r['transactions'] ?? 0, '#,##0'],
            ['B', 'Ticket promedio', $r['average_ticket'] ?? 0, $this->moneyFormat],
            ['C', 'Por cobrar', $r['outstanding_receivables'] ?? 0, $this->moneyFormat],
            ['D', 'Compras del período', $r['purchases'] ?? 0, $this->moneyFormat],
        ];
        foreach ($kpis as [$column, $label, $value, $format]) {
            $this->text($sheet, "{$column}{$labelRow}", $label);
            $this->number($sheet, "{$column}{$valueRow}", $value);
            $sheet->getStyle("{$column}{$valueRow}")->getNumberFormat()->setFormatCode($format);
            $sheet->getStyle("{$column}{$valueRow}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);
            $sheet->getStyle("{$column}{$labelRow}:{$column}{$valueRow}")->getBorders()->getOutline()->setBorderStyle(Border::BORDER_THIN)->getColor()->setRGB($this->line);
        }
        $sheet->getStyle("A{$labelRow}:D{$labelRow}")->getFont()->setSize(9)->getColor()->setRGB($this->muted);
        $sheet->getStyle("A{$valueRow}:D{$valueRow}")->getFont()->setBold(true)->setSize(13)->getColor()->setRGB($this->navy);
        $sheet->getRowDimension($valueRow)->setRowHeight(21);

        $quality = $r['cost_quality'] ?? [];
        if (($quality['estimated_lines'] ?? 0) > 0) {
            $noteRow = $valueRow + 2;
            $this->text($sheet, "A{$noteRow}", 'Atención: '.$quality['estimated_lines'].' de '.$quality['total_lines'].' líneas vendidas tienen el costo estimado, así que la utilidad es aproximada.');
            $sheet->mergeCells("A{$noteRow}:D{$noteRow}");
            $sheet->getStyle("A{$noteRow}")->getFont()->setItalic(true)->getColor()->setRGB('9A6700');
        }

        $this->setColumnWidths($sheet, ['A' => 42, 'B' => 18, 'C' => 18, 'D' => 18]);
        $this->setupPrinting($sheet, $headerRow);
        $sheet->getPageSetup()->setOrientation(\PhpOffice\PhpSpreadsheet\Worksheet\PageSetup::ORIENTATION_PORTRAIT);
        $sheet->setSelectedCell('A1');
    }

    private function buildProductsSheet(Worksheet $sheet): void
    {
        $sheet->setTitle('Productos');
        $rows = array_map(fn ($row) => [
            ['text', $row['name'] ?? ''],
            ['text', $row['category'] ?? ''],
            ['number', $row['quantity'] ?? 0],
            ['number', $row['revenue'] ?? 0],
            ['number', $row['cost'] ?? 0],
            ['number', $row['profit'] ?? 0],
            ['number', ((float) ($row['margin_percent'] ?? 0)) / 100],
        ], $this->report['product_profitability'] ?? []);

        $this->writeTable(
            $sheet,
            'Rentabilidad por producto',
            ['Producto', 'Categoría', 'Cantidad', 'Ventas netas', 'Costo', 'Utilidad', 'Margen'],
            $rows,
            ['C' => 'General', 'D' => $this->moneyFormat, 'E' => $this->moneyFormat, 'F' => $this->signedMoneyFormat, 'G' => $this->percentFormat],
            ['D' => 'sum', 'E' => 'sum', 'F' => 'sum', 'G' => '=IF(D{t}=0,0,F{t}/D{t})'],
            'Total de productos',
            'No hay productos con movimiento en este período.',
            ['A' => 38, 'B' => 22, 'C' => 11, 'D' => 15, 'E' => 15, 'F' => 15, 'G' => 11],
        );
    }

    private function buildCategoriesSheet(Worksheet $sheet): void
    {
        $sheet->setTitle('Categorías');
        $rows = array_map(fn ($row) => [
            ['text', $row['name'] ?? ''],
            ['number', $row['revenue'] ?? 0],
            ['number', $row['cost'] ?? 0],
            ['number', $row['profit'] ?? 0],
            ['number', ((float) ($row['margin_percent'] ?? 0)) / 100],
        ], $this->report['category_profitability'] ?? []);

        $this->writeTable(
            $sheet,
            'Rentabilidad por categoría',
            ['Categoría', 'Ventas netas', 'Costo', 'Utilidad', 'Margen'],
            $rows,
            ['B' => $this->moneyFormat, 'C' => $this->moneyFormat, 'D' => $this->signedMoneyFormat, 'E' => $this->percentFormat],
            ['B' => 'sum', 'C' => 'sum', 'D' => 'sum', 'E' => '=IF(B{t}=0,0,D{t}/B{t})'],
            'Total',
            'No hay categorías con movimiento en este período.',
            ['A' => 32, 'B' => 16, 'C' => 16, 'D' => 16, 'E' => 11],
        );
    }

    private function buildExpensesSheet(Worksheet $sheet): void
    {
        $sheet->setTitle('Gastos');
        $rows = array_map(fn ($row) => [
            ['text', $row['name'] ?? ''],
            ['number', $row['amount'] ?? 0],
            ['formula', '=IF($B${t}=0,0,B{r}/$B${t})'],
        ], $this->report['expense_breakdown'] ?? []);

        $this->writeTable(
            $sheet,
            'Gastos por categoría',
            ['Categoría de gasto', 'Monto', '% del total'],
            $rows,
            ['B' => $this->moneyFormat, 'C' => '0.0%'],
            ['B' => 'sum', 'C' => 'sum'],
            'Total de gastos',
            'No hay gastos registrados en este período.',
            ['A' => 34, 'B' => 16, 'C' => 13],
        );
    }

    private function buildTrendSheet(Worksheet $sheet): void
    {
        $sheet->setTitle('Evolución');
        $trend = $this->report['trend'] ?? [];
        $granularity = $trend['granularity'] ?? 'daily';
        $labels = $trend['labels'] ?? [];

        $rows = [];
        foreach ($labels as $index => $label) {
            $date = $granularity === 'monthly' ? Carbon::createFromFormat('Y-m-d', $label.'-01') : Carbon::parse($label);
            $rows[] = [
                ['number', ExcelDate::PHPToExcel($date->startOfDay())],
                ['number', $trend['net_sales'][$index] ?? 0],
                ['number', $trend['gross_profit'][$index] ?? 0],
                ['number', $trend['net_profit'][$index] ?? 0],
            ];
        }

        $first = match ($granularity) {
            'weekly' => 'Semana del',
            'monthly' => 'Mes',
            default => 'Día',
        };

        $this->writeTable(
            $sheet,
            'Evolución del período',
            [$first, 'Ventas netas', 'Utilidad bruta', 'Utilidad neta'],
            $rows,
            ['A' => $granularity === 'monthly' ? 'mmmm yyyy' : $this->dateFormat, 'B' => $this->signedMoneyFormat, 'C' => $this->signedMoneyFormat, 'D' => $this->signedMoneyFormat],
            ['B' => 'sum', 'C' => 'sum', 'D' => 'sum'],
            'Total',
            'No hay movimientos en este período.',
            ['A' => 16, 'B' => 16, 'C' => 16, 'D' => 16],
        );
        $sheet->getStyle('A6:A'.(5 + count($rows)))->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);
    }

    private function buildWarehousesSheet(Worksheet $sheet): void
    {
        $sheet->setTitle('Sucursales');
        $rows = array_map(fn ($row) => [
            ['text', $row['name'] ?? ''],
            ['number', $row['net_sales'] ?? 0],
            ['number', $row['expenses'] ?? 0],
            ['number', $row['net_profit'] ?? 0],
            ['number', ((float) ($row['margin_percent'] ?? 0)) / 100],
        ], $this->report['warehouse_profitability'] ?? []);

        $this->writeTable(
            $sheet,
            'Resultado por sucursal',
            ['Sucursal', 'Ventas netas', 'Gastos', 'Utilidad neta', 'Margen'],
            $rows,
            ['B' => $this->moneyFormat, 'C' => $this->moneyFormat, 'D' => $this->signedMoneyFormat, 'E' => $this->percentFormat],
            ['B' => 'sum', 'C' => 'sum', 'D' => 'sum', 'E' => '=IF(B{t}=0,0,D{t}/B{t})'],
            'Total',
            '',
            ['A' => 30, 'B' => 16, 'C' => 16, 'D' => 16, 'E' => 11],
        );
    }

    /**
     * Tabla con título, cabecera en la fila 5, datos desde la 6 y fila de
     * total. En las fórmulas, {r} es la fila actual y {t} la del total.
     *
     * @param  array<int, array<int, array{0: string, 1: mixed}>>  $rows
     */
    private function writeTable(Worksheet $sheet, string $title, array $headings, array $rows, array $formats, array $totals, string $totalLabel, string $emptyMessage, array $widths): void
    {
        $lastColumn = chr(64 + count($headings));
        $this->writeTitleBlock($sheet, $lastColumn, $this->companyName.' · '.$title, $this->filtersLine(false), $this->generatedLine());

        $headerRow = 5;
        $firstRow = 6;
        $lastRow = $headerRow + count($rows);
        $totalRow = $lastRow + 1;

        foreach ($headings as $index => $heading) {
            $this->text($sheet, chr(65 + $index).$headerRow, $heading);
        }
        $this->styleHeaderRow($sheet, "A{$headerRow}:{$lastColumn}{$headerRow}");
        $sheet->getStyle("B{$headerRow}:{$lastColumn}{$headerRow}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);

        if ($rows === []) {
            $this->writeEmptyNotice($sheet, $firstRow, $lastColumn, $emptyMessage);
        } else {
            $replace = fn (string $formula, int $row) => str_replace(['{r}', '{t}'], [$row, $totalRow], $formula);
            $row = $firstRow;
            foreach ($rows as $cells) {
                foreach ($cells as $index => [$type, $value]) {
                    $cell = chr(65 + $index).$row;
                    match ($type) {
                        'text' => $this->text($sheet, $cell, (string) $value),
                        'formula' => $this->formula($sheet, $cell, $replace($value, $row)),
                        default => $this->number($sheet, $cell, $value),
                    };
                }
                $row++;
            }
            $this->styleBodyRows($sheet, 'A', $lastColumn, $firstRow, $lastRow);

            $this->text($sheet, "A{$totalRow}", $totalLabel);
            foreach ($totals as $column => $total) {
                $formula = $total === 'sum' ? "=SUM({$column}{$firstRow}:{$column}{$lastRow})" : $replace($total, $totalRow);
                $this->formula($sheet, "{$column}{$totalRow}", $formula);
            }
            $this->styleTotalRow($sheet, "A{$totalRow}:{$lastColumn}{$totalRow}");

            foreach ($formats as $column => $format) {
                $sheet->getStyle("{$column}{$firstRow}:{$column}{$totalRow}")->getNumberFormat()->setFormatCode($format);
            }
            $sheet->setAutoFilter("A{$headerRow}:{$lastColumn}{$lastRow}");
        }

        $this->setColumnWidths($sheet, $widths);
        $sheet->freezePane('A'.$firstRow);
        $this->setupPrinting($sheet, $headerRow);
        $sheet->setSelectedCell('A1');
    }

    private function filtersLine(bool $withComparison): string
    {
        $date = fn ($value) => $value ? Carbon::parse($value)->format('d/m/Y') : '—';
        $parts = [
            'Período: '.$date($this->report['start_date'] ?? null).' – '.$date($this->report['end_date'] ?? null),
            'Sucursal: '.($this->warehouseName ?: 'todas'),
        ];
        $comparison = $this->report['comparison'] ?? [];
        if ($withComparison && ! empty($comparison['start_date'])) {
            $parts[] = 'Comparado con: '.$date($comparison['start_date']).' – '.$date($comparison['end_date']);
        }

        return implode('  ·  ', $parts);
    }

    private function generatedLine(): string
    {
        $line = 'Generado: '.now('America/Guayaquil')->format('d/m/Y H:i');

        return $this->generatedBy !== '' ? $line.' por '.$this->generatedBy : $line;
    }
}
