<?php

namespace App\Exports;

use App\Exports\Concerns\StylesReportSheets;
use Carbon\Carbon;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Worksheet\PageSetup;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;

/**
 * Pedido sugerido: una hoja por proveedor con lo que hay que pedir (la
 * columna "Pedir" se puede cambiar y los totales se recalculan) y un
 * resumen con el total de cada proveedor.
 */
class ReplenishmentOrderExport
{
    use StylesReportSheets;

    private const COLUMNS = ['Modelo', 'Talla / variante', 'Código', 'Stock', 'En camino', 'Vendido', 'Pedir', 'Costo unit.', 'Total'];

    /** @param array $analysis Resultado de StockReplenishmentService::analyze */
    public function __construct(
        private readonly array $analysis,
        private readonly string $companyName,
        private readonly string $generatedBy,
        private readonly string $warehouseName,
    ) {
    }

    public function build(): Spreadsheet
    {
        $spreadsheet = new Spreadsheet();
        $spreadsheet->getDefaultStyle()->getFont()->setName('Calibri')->setSize(10);
        $spreadsheet->getProperties()->setCreator($this->companyName)->setTitle('Pedido sugerido');

        $summary = $spreadsheet->getActiveSheet();
        $summary->setTitle('Resumen');

        $totals = [];
        foreach ($this->bySupplier() as $supplierName => $groups) {
            $sheet = $spreadsheet->createSheet();
            $sheet->setTitle($this->sheetName($spreadsheet, $supplierName));
            $totals[] = ['name' => $supplierName, 'sheet' => $sheet->getTitle(), 'models' => count($groups)] + $this->buildSupplierSheet($sheet, $supplierName, $groups);
        }

        $this->buildSummarySheet($summary, $totals);
        $spreadsheet->setActiveSheetIndex(0);

        return $spreadsheet;
    }

    /** Solo lo que hay que pedir, agrupado por el proveedor del modelo. */
    private function bySupplier(): array
    {
        $result = [];
        foreach ($this->analysis['groups'] as $group) {
            if (($group['suggested'] ?? 0) <= 0) {
                continue;
            }
            $result[$group['supplier']['name'] ?? 'Sin proveedor'][] = $group;
        }
        uksort($result, fn ($a, $b) => ($a === 'Sin proveedor') <=> ($b === 'Sin proveedor') ?: strnatcasecmp($a, $b));
        foreach ($result as &$groups) {
            usort($groups, fn ($a, $b) => strnatcasecmp($a['name'], $b['name']));
        }

        return $result;
    }

    private function buildSupplierSheet(Worksheet $sheet, string $supplierName, array $groups): array
    {
        $this->writeTitleBlock($sheet, 'I', "{$this->companyName} · Pedido para {$supplierName}", $this->filtersLine(), $this->generatedLine());
        $sheet->fromArray(self::COLUMNS, null, 'A5');
        $this->styleHeaderRow($sheet, 'A5:I5');
        $sheet->getStyle('D5:I5')->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);

        $row = 6;
        foreach ($groups as $group) {
            foreach ($group['items'] as $item) {
                if ($item['suggested'] <= 0) {
                    continue;
                }
                $this->text($sheet, "A{$row}", $group['name']);
                $this->text($sheet, "B{$row}", $item['label'] ?: '—');
                $this->text($sheet, "C{$row}", $item['code']);
                $this->number($sheet, "D{$row}", $item['stock']);
                $this->number($sheet, "E{$row}", $item['on_way'] ?? 0);
                $this->number($sheet, "F{$row}", $item['sold']);
                $this->number($sheet, "G{$row}", $item['suggested']);
                $this->number($sheet, "H{$row}", $item['cost']);
                $this->formula($sheet, "I{$row}", "=G{$row}*H{$row}");
                $row++;
            }
        }
        $last = $row - 1;
        $this->styleBodyRows($sheet, 'A', 'I', 6, $last);
        $sheet->getStyle("D6:G{$row}")->getNumberFormat()->setFormatCode('General');
        $sheet->getStyle("H6:I{$row}")->getNumberFormat()->setFormatCode($this->moneyFormat);
        // La columna para cambiar a mano resalta un poco.
        $sheet->getStyle("G6:G{$last}")->getFont()->setBold(true)->getColor()->setRGB($this->blue);

        $this->text($sheet, "A{$row}", 'Total');
        $this->formula($sheet, "G{$row}", "=SUM(G6:G{$last})");
        $this->formula($sheet, "I{$row}", "=SUM(I6:I{$last})");
        $this->styleTotalRow($sheet, "A{$row}:I{$row}");

        $sheet->setAutoFilter("A5:I{$last}");
        $sheet->freezePane('A6');
        $this->setColumnWidths($sheet, ['A' => 34, 'B' => 18, 'C' => 16, 'D' => 9, 'E' => 10, 'F' => 10, 'G' => 9, 'H' => 12, 'I' => 13]);
        $this->setupPrinting($sheet, 5);

        return ['units_cell' => "G{$row}", 'cost_cell' => "I{$row}"];
    }

    private function buildSummarySheet(Worksheet $sheet, array $totals): void
    {
        $this->writeTitleBlock($sheet, 'D', "{$this->companyName} · Pedido sugerido", $this->filtersLine(), $this->generatedLine());
        $sheet->fromArray(['Proveedor', 'Modelos', 'Unidades a pedir', 'Costo estimado'], null, 'A5');
        $this->styleHeaderRow($sheet, 'A5:D5');
        $sheet->getStyle('B5:D5')->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);

        if (! $totals) {
            $this->writeEmptyNotice($sheet, 6, 'D', 'No hay nada para pedir con estos filtros.');
            $this->setColumnWidths($sheet, ['A' => 34, 'B' => 10, 'C' => 16, 'D' => 16]);

            return;
        }

        $row = 6;
        foreach ($totals as $total) {
            $quoted = "'".str_replace("'", "''", $total['sheet'])."'";
            $this->text($sheet, "A{$row}", $total['name']);
            $this->number($sheet, "B{$row}", $total['models']);
            $this->formula($sheet, "C{$row}", "={$quoted}!{$total['units_cell']}");
            $this->formula($sheet, "D{$row}", "={$quoted}!{$total['cost_cell']}");
            $sheet->getCell("A{$row}")->getHyperlink()->setUrl("sheet://{$quoted}!A1");
            $row++;
        }
        $last = $row - 1;
        $this->styleBodyRows($sheet, 'A', 'D', 6, $last);
        $sheet->getStyle("B6:C{$row}")->getNumberFormat()->setFormatCode('General');
        $sheet->getStyle("D6:D{$row}")->getNumberFormat()->setFormatCode($this->moneyFormat);

        $this->text($sheet, "A{$row}", 'Total');
        $this->formula($sheet, "B{$row}", "=SUM(B6:B{$last})");
        $this->formula($sheet, "C{$row}", "=SUM(C6:C{$last})");
        $this->formula($sheet, "D{$row}", "=SUM(D6:D{$last})");
        $this->styleTotalRow($sheet, "A{$row}:D{$row}");

        $note = $row + 2;
        $this->text($sheet, "A{$note}", 'Las cantidades se pueden cambiar en la columna «Pedir» de cada proveedor; los totales se recalculan.');
        $sheet->mergeCells("A{$note}:D{$note}");
        $sheet->getStyle("A{$note}")->getFont()->setItalic(true)->getColor()->setRGB($this->muted);

        $this->setColumnWidths($sheet, ['A' => 34, 'B' => 10, 'C' => 16, 'D' => 16]);
        $this->setupPrinting($sheet, 5);
        $sheet->getPageSetup()->setOrientation(PageSetup::ORIENTATION_PORTRAIT);
    }

    /** Nombre de hoja válido (máx. 31, sin []:*?/\) y sin repetir. */
    private function sheetName(Spreadsheet $spreadsheet, string $name): string
    {
        $base = trim(mb_substr(preg_replace('/[\[\]:*?\/\\\\]/', ' ', $name), 0, 28)) ?: 'Proveedor';
        $candidate = $base;
        for ($index = 2; $spreadsheet->sheetNameExists($candidate); $index++) {
            $candidate = mb_substr($base, 0, 26)." {$index}";
        }

        return $candidate;
    }

    private function filtersLine(): string
    {
        $period = $this->analysis['period'];
        $date = fn ($value) => Carbon::parse($value)->format('d/m/Y');

        return "Bodega: {$this->warehouseName} · Ventas del {$date($period['start_date'])} al {$date($period['end_date'])} ({$period['days']} días) · Stock para {$period['cover']} días";
    }

    private function generatedLine(): string
    {
        $line = 'Generado: '.now('America/Guayaquil')->format('d/m/Y H:i');

        return $this->generatedBy !== '' ? $line.' por '.$this->generatedBy : $line;
    }
}
