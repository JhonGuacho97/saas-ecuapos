<?php

namespace App\Exports;

use App\Exports\Concerns\StylesReportSheets;
use App\Models\Purchase;
use App\Models\Warehouse;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use PhpOffice\PhpSpreadsheet\Shared\Date as ExcelDate;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

/**
 * Excel del Informe de compras: hoja "Compras" (resumen, detalle y total),
 * "Por proveedor" y "Productos comprados". Usa los mismos filtros que la
 * pantalla: fechas de compra, estado y búsqueda.
 */
class PurchaseReportExport
{
    use StylesReportSheets;

    public const STATUS_LABELS = [
        Purchase::RECEIVED => 'Recibida',
        Purchase::PENDING => 'Pendiente',
        Purchase::ORDERED => 'Ordenada',
    ];

    private ?string $startDate;

    private ?string $endDate;

    private ?int $status;

    private string $search;

    private ?Collection $purchases = null;

    /**
     * @param  array{start_date?: ?string, end_date?: ?string, status?: mixed, search?: ?string}  $filters
     */
    public function __construct(
        array $filters,
        private readonly ?int $storeId,
        private readonly ?int $restrictedWarehouseId,
        private readonly string $companyName,
        private readonly string $generatedBy,
    ) {
        $this->startDate = $this->validDate($filters['start_date'] ?? null);
        $this->endDate = $this->validDate($filters['end_date'] ?? null);
        if (! $this->startDate || ! $this->endDate) {
            $this->startDate = $this->endDate = null;
        }
        $status = (int) ($filters['status'] ?? 0);
        $this->status = array_key_exists($status, self::STATUS_LABELS) ? $status : null;
        $this->search = trim((string) ($filters['search'] ?? ''));
    }

    /** Escribe el archivo en la ruta dada (en el SaaS, dentro del disco privado de la tienda). */
    public function writeTo(string $absolutePath): void
    {
        if (! is_dir(dirname($absolutePath))) {
            mkdir(dirname($absolutePath), 0775, true);
        }
        (new Xlsx($this->build()))->save($absolutePath);
    }

    public function build(): Spreadsheet
    {
        $spreadsheet = new Spreadsheet();
        $spreadsheet->getDefaultStyle()->getFont()->setName('Calibri')->setSize(10);
        $spreadsheet->getProperties()
            ->setCreator($this->companyName)
            ->setTitle('Informe de compras')
            ->setSubject('Informe de compras');

        $this->buildPurchasesSheet($spreadsheet->getActiveSheet());
        $this->buildSuppliersSheet($spreadsheet->createSheet());
        $this->buildItemsSheet($spreadsheet->createSheet());

        $spreadsheet->setActiveSheetIndex(0);

        return $spreadsheet;
    }

    public function purchases(): Collection
    {
        return $this->purchases ??= $this->query()->get();
    }

    private function query(): Builder
    {
        $query = Purchase::query()
            ->with([
                'supplier',
                'warehouse',
                'purchaseItems.product',
                'purchaseItems.productPresentation.presentationType',
                'purchaseItems.productPresentation.variationType',
            ])
            ->orderBy('date')
            ->orderBy('id');

        if ($this->storeId) {
            $query->whereIn('warehouse_id', Warehouse::where('store_id', $this->storeId)->active()->pluck('id'));
        }
        if ($this->restrictedWarehouseId) {
            $query->where('warehouse_id', $this->restrictedWarehouseId);
        }
        if ($this->startDate) {
            $query->whereBetween('date', [$this->startDate, $this->endDate]);
        }
        if ($this->status) {
            $query->where('status', $this->status);
        }
        if ($this->search !== '') {
            $like = '%'.$this->search.'%';
            $query->where(function (Builder $nested) use ($like) {
                $nested->where('reference_code', 'like', $like)
                    ->orWhereHas('supplier', fn (Builder $q) => $q->where('name', 'like', $like))
                    ->orWhereHas('warehouse', fn (Builder $q) => $q->where('name', 'like', $like));
            });
        }

        return $query;
    }

    private function buildPurchasesSheet(Worksheet $sheet): void
    {
        $sheet->setTitle('Compras');
        $this->writeTitleBlock($sheet, 'H', $this->companyName.' · Informe de compras', $this->filtersLine(), $this->generatedLine());

        $purchases = $this->purchases();
        $headerRow = 8;
        $firstRow = $headerRow + 1;
        $lastRow = $headerRow + max($purchases->count(), 0);
        $totalRow = $lastRow + 1;

        // Resumen: cuatro recuadros de dos columnas cada uno.
        $received = $purchases->where('status', Purchase::RECEIVED)->count();
        $kpis = [
            ['A', 'B', 'Compras', fn ($cell) => $this->number($sheet, $cell, $purchases->count()), '#,##0'],
            ['C', 'D', 'Total comprado', fn ($cell) => $purchases->isEmpty() ? $this->number($sheet, $cell, 0) : $this->formula($sheet, $cell, "=H{$totalRow}"), $this->moneyFormat],
            ['E', 'F', 'Proveedores', fn ($cell) => $this->number($sheet, $cell, $purchases->pluck('supplier_id')->unique()->count()), '#,##0'],
            ['G', 'H', 'Recibidas / en proceso', fn ($cell) => $this->text($sheet, $cell, $received.' / '.($purchases->count() - $received)), null],
        ];
        foreach ($kpis as [$from, $to, $label, $write, $format]) {
            $this->text($sheet, "{$from}5", $label);
            $sheet->mergeCells("{$from}5:{$to}5");
            $write("{$from}6");
            $sheet->mergeCells("{$from}6:{$to}6");
            if ($format) {
                $sheet->getStyle("{$from}6")->getNumberFormat()->setFormatCode($format);
            }
            $sheet->getStyle("{$from}5:{$to}6")->getBorders()->getOutline()->setBorderStyle(Border::BORDER_THIN)->getColor()->setRGB($this->line);
            $sheet->getStyle("{$from}6")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);
        }
        $sheet->getStyle('A5:H5')->getFont()->setSize(9)->getColor()->setRGB($this->muted);
        $sheet->getStyle('A6:H6')->getFont()->setBold(true)->setSize(14)->getColor()->setRGB($this->navy);
        $sheet->getRowDimension(6)->setRowHeight(22);

        $headings = ['Fecha', 'Referencia', 'Proveedor', 'Bodega', 'Estado', 'Unidades', 'IVA', 'Total'];
        foreach ($headings as $index => $heading) {
            $this->text($sheet, chr(65 + $index).$headerRow, $heading);
        }
        $this->styleHeaderRow($sheet, "A{$headerRow}:H{$headerRow}");
        $sheet->getStyle("F{$headerRow}:H{$headerRow}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);

        if ($purchases->isEmpty()) {
            $this->writeEmptyNotice($sheet, $firstRow, 'H', 'No hay compras con estos filtros.');
        }

        $row = $firstRow;
        foreach ($purchases as $purchase) {
            $this->number($sheet, "A{$row}", ExcelDate::PHPToExcel(Carbon::parse($purchase->date)->startOfDay()));
            $this->text($sheet, "B{$row}", $purchase->reference_code);
            $this->text($sheet, "C{$row}", $purchase->supplier?->name ?? '—');
            $this->text($sheet, "D{$row}", $purchase->warehouse?->name ?? '—');
            $this->text($sheet, "E{$row}", self::STATUS_LABELS[$purchase->status] ?? '—');
            $this->number($sheet, "F{$row}", $purchase->purchaseItems->sum('quantity'));
            $this->number($sheet, "G{$row}", (float) $purchase->purchaseItems->sum('tax_amount') + (float) $purchase->tax_amount);
            $this->number($sheet, "H{$row}", $purchase->grand_total);
            $row++;
        }

        if ($purchases->isNotEmpty()) {
            $this->styleBodyRows($sheet, 'A', 'H', $firstRow, $lastRow);
            $sheet->getStyle("A{$firstRow}:A{$lastRow}")->getNumberFormat()->setFormatCode($this->dateFormat);
            $sheet->getStyle("A{$firstRow}:A{$lastRow}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);
            $sheet->getStyle("F{$firstRow}:F{$totalRow}")->getNumberFormat()->setFormatCode('General');
            $sheet->getStyle("G{$firstRow}:H{$totalRow}")->getNumberFormat()->setFormatCode($this->moneyFormat);

            $this->text($sheet, "A{$totalRow}", 'Total del período ('.$purchases->count().' '.($purchases->count() === 1 ? 'compra' : 'compras').')');
            $sheet->mergeCells("A{$totalRow}:E{$totalRow}");
            foreach (['F', 'G', 'H'] as $column) {
                $this->formula($sheet, "{$column}{$totalRow}", "=SUM({$column}{$firstRow}:{$column}{$lastRow})");
            }
            $this->styleTotalRow($sheet, "A{$totalRow}:H{$totalRow}");
            $sheet->setAutoFilter("A{$headerRow}:H{$lastRow}");
        }

        $this->setColumnWidths($sheet, ['A' => 12, 'B' => 16, 'C' => 32, 'D' => 20, 'E' => 13, 'F' => 11, 'G' => 13, 'H' => 15]);
        $sheet->freezePane('A'.$firstRow);
        $this->setupPrinting($sheet, $headerRow);
        $sheet->setSelectedCell('A1');
    }

    private function buildSuppliersSheet(Worksheet $sheet): void
    {
        $sheet->setTitle('Por proveedor');
        $this->writeTitleBlock($sheet, 'D', $this->companyName.' · Compras por proveedor', $this->filtersLine(), $this->generatedLine());

        $bySupplier = $this->purchases()
            ->groupBy(fn ($purchase) => $purchase->supplier?->name ?? '—')
            ->map(fn (Collection $group, $name) => [
                'name' => (string) $name,
                'count' => $group->count(),
                'total' => (float) $group->sum('grand_total'),
            ])
            ->sortByDesc('total')
            ->values();

        $headerRow = 5;
        $firstRow = $headerRow + 1;
        $lastRow = $headerRow + $bySupplier->count();
        $totalRow = $lastRow + 1;

        foreach (['Proveedor', 'Compras', 'Total', '% del total'] as $index => $heading) {
            $this->text($sheet, chr(65 + $index).$headerRow, $heading);
        }
        $this->styleHeaderRow($sheet, "A{$headerRow}:D{$headerRow}");
        $sheet->getStyle("B{$headerRow}:D{$headerRow}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);

        if ($bySupplier->isEmpty()) {
            $this->writeEmptyNotice($sheet, $firstRow, 'D', 'No hay compras con estos filtros.');
        } else {
            $row = $firstRow;
            foreach ($bySupplier as $supplier) {
                $this->text($sheet, "A{$row}", $supplier['name']);
                $this->number($sheet, "B{$row}", $supplier['count']);
                $this->number($sheet, "C{$row}", $supplier['total']);
                $this->formula($sheet, "D{$row}", "=IF(\$C\${$totalRow}=0,0,C{$row}/\$C\${$totalRow})");
                $row++;
            }
            $this->styleBodyRows($sheet, 'A', 'D', $firstRow, $lastRow);

            $this->text($sheet, "A{$totalRow}", 'Total');
            $this->formula($sheet, "B{$totalRow}", "=SUM(B{$firstRow}:B{$lastRow})");
            $this->formula($sheet, "C{$totalRow}", "=SUM(C{$firstRow}:C{$lastRow})");
            $this->formula($sheet, "D{$totalRow}", "=SUM(D{$firstRow}:D{$lastRow})");
            $this->styleTotalRow($sheet, "A{$totalRow}:D{$totalRow}");

            $sheet->getStyle("B{$firstRow}:B{$totalRow}")->getNumberFormat()->setFormatCode('#,##0');
            $sheet->getStyle("C{$firstRow}:C{$totalRow}")->getNumberFormat()->setFormatCode($this->moneyFormat);
            $sheet->getStyle("D{$firstRow}:D{$totalRow}")->getNumberFormat()->setFormatCode('0.0%');
        }

        $this->setColumnWidths($sheet, ['A' => 36, 'B' => 12, 'C' => 16, 'D' => 13]);
        $sheet->freezePane('A'.$firstRow);
        $this->setupPrinting($sheet, $headerRow);
        $sheet->setSelectedCell('A1');
    }

    private function buildItemsSheet(Worksheet $sheet): void
    {
        $sheet->setTitle('Productos comprados');
        $this->writeTitleBlock($sheet, 'I', $this->companyName.' · Productos comprados', $this->filtersLine(), $this->generatedLine());

        $headerRow = 5;
        $firstRow = $headerRow + 1;
        $headings = ['Fecha', 'Referencia', 'Proveedor', 'Producto', 'Código', 'Presentación', 'Cantidad', 'Costo unitario', 'Subtotal'];
        foreach ($headings as $index => $heading) {
            $this->text($sheet, chr(65 + $index).$headerRow, $heading);
        }
        $this->styleHeaderRow($sheet, "A{$headerRow}:I{$headerRow}");
        $sheet->getStyle("G{$headerRow}:I{$headerRow}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_RIGHT);

        $row = $firstRow;
        foreach ($this->purchases() as $purchase) {
            $date = ExcelDate::PHPToExcel(Carbon::parse($purchase->date)->startOfDay());
            foreach ($purchase->purchaseItems as $item) {
                $presentation = $item->productPresentation;
                $quantity = $presentation && $item->presentation_quantity
                    ? (float) $item->presentation_quantity
                    : (float) $item->quantity;
                $subtotal = (float) $item->sub_total;

                $this->number($sheet, "A{$row}", $date);
                $this->text($sheet, "B{$row}", $purchase->reference_code);
                $this->text($sheet, "C{$row}", $purchase->supplier?->name ?? '—');
                $this->text($sheet, "D{$row}", $item->product?->name ?? 'Producto eliminado');
                $this->text($sheet, "E{$row}", $item->product?->code ?? '');
                $this->text($sheet, "F{$row}", $presentation ? $presentation->displayName() : 'Unidad');
                $this->number($sheet, "G{$row}", $quantity);
                $this->number($sheet, "H{$row}", $quantity > 0 ? round($subtotal / $quantity, 4) : 0);
                $this->number($sheet, "I{$row}", $subtotal);
                $row++;
            }
        }
        $lastRow = $row - 1;
        $totalRow = $row;

        if ($lastRow < $firstRow) {
            $this->writeEmptyNotice($sheet, $firstRow, 'I', 'No hay productos con estos filtros.');
        } else {
            $this->styleBodyRows($sheet, 'A', 'I', $firstRow, $lastRow);
            $sheet->getStyle("A{$firstRow}:A{$lastRow}")->getNumberFormat()->setFormatCode($this->dateFormat);
            $sheet->getStyle("A{$firstRow}:A{$lastRow}")->getAlignment()->setHorizontal(Alignment::HORIZONTAL_LEFT);
            $sheet->getStyle("G{$firstRow}:G{$lastRow}")->getNumberFormat()->setFormatCode('General');
            $sheet->getStyle("H{$firstRow}:I{$totalRow}")->getNumberFormat()->setFormatCode($this->moneyFormat);

            $this->text($sheet, "A{$totalRow}", 'Total de productos');
            $sheet->mergeCells("A{$totalRow}:H{$totalRow}");
            $this->formula($sheet, "I{$totalRow}", "=SUM(I{$firstRow}:I{$lastRow})");
            $this->styleTotalRow($sheet, "A{$totalRow}:I{$totalRow}");
            $sheet->setAutoFilter("A{$headerRow}:I{$lastRow}");
        }

        $this->setColumnWidths($sheet, ['A' => 12, 'B' => 16, 'C' => 26, 'D' => 34, 'E' => 14, 'F' => 15, 'G' => 11, 'H' => 15, 'I' => 15]);
        $sheet->freezePane('A'.$firstRow);
        $this->setupPrinting($sheet, $headerRow);
        $sheet->setSelectedCell('A1');
    }

    private function filtersLine(): string
    {
        $period = $this->startDate
            ? Carbon::parse($this->startDate)->format('d/m/Y').' – '.Carbon::parse($this->endDate)->format('d/m/Y')
            : 'todas las fechas';
        $parts = [
            'Período: '.$period,
            'Estado: '.($this->status ? self::STATUS_LABELS[$this->status] : 'todos'),
        ];
        if ($this->restrictedWarehouseId) {
            $parts[] = 'Bodega: '.(Warehouse::whereKey($this->restrictedWarehouseId)->value('name') ?? '—');
        }
        if ($this->search !== '') {
            $parts[] = 'Búsqueda: "'.$this->search.'"';
        }

        return implode('  ·  ', $parts);
    }

    private function generatedLine(): string
    {
        $line = 'Generado: '.now('America/Guayaquil')->format('d/m/Y H:i');

        return $this->generatedBy !== '' ? $line.' por '.$this->generatedBy : $line;
    }

    private function validDate(?string $value): ?string
    {
        if (! $value || ! preg_match('/^\d{4}-\d{2}-\d{2}$/', $value)) {
            return null;
        }
        try {
            return Carbon::createFromFormat('Y-m-d', $value)->format('Y-m-d');
        } catch (\Throwable) {
            return null;
        }
    }
}
