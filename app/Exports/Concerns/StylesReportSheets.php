<?php

namespace App\Exports\Concerns;

use PhpOffice\PhpSpreadsheet\Cell\DataType;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Style\Alignment;
use PhpOffice\PhpSpreadsheet\Style\Border;
use PhpOffice\PhpSpreadsheet\Style\Fill;
use PhpOffice\PhpSpreadsheet\Worksheet\PageSetup;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

/**
 * Estilo común de los Excel del POS: encabezado con el negocio y los
 * filtros, tabla con cabecera azul, filas alternadas y fila de total.
 * Pensado para reutilizarlo en el resto de informes.
 */
trait StylesReportSheets
{
    protected string $navy = '071A45';
    protected string $blue = '1765F3';
    protected string $sky = 'EAF1FF';
    protected string $zebra = 'F7F9FD';
    protected string $line = 'E3E8F0';
    protected string $muted = '5B6475';

    protected string $moneyFormat = '"$"#,##0.00';
    /** Montos que pueden ser negativos (utilidades): la pérdida sale en rojo. */
    protected string $signedMoneyFormat = '"$"#,##0.00;[Red]-"$"#,##0.00';
    protected string $percentFormat = '0.0%;[Red]-0.0%';
    protected string $dateFormat = 'dd/mm/yyyy';

    /** Texto siempre como texto: un nombre que empiece con "=" no se vuelve fórmula. */
    protected function text(Worksheet $sheet, string $cell, ?string $value): void
    {
        $sheet->setCellValueExplicit($cell, (string) $value, DataType::TYPE_STRING);
    }

    protected function number(Worksheet $sheet, string $cell, $value): void
    {
        $sheet->setCellValueExplicit($cell, (float) $value, DataType::TYPE_NUMERIC);
    }

    protected function formula(Worksheet $sheet, string $cell, string $formula): void
    {
        $sheet->setCellValueExplicit($cell, $formula, DataType::TYPE_FORMULA);
    }

    /** Filas 1 a 3: título, filtros y quién lo generó. */
    protected function writeTitleBlock(Worksheet $sheet, string $lastColumn, string $title, string $filters, string $generated): void
    {
        $sheet->setShowGridlines(false);
        $lines = [1 => $title, 2 => $filters, 3 => $generated];
        foreach ($lines as $row => $value) {
            $this->text($sheet, "A{$row}", $value);
            $sheet->mergeCells("A{$row}:{$lastColumn}{$row}");
        }
        $sheet->getStyle('A1')->getFont()->setBold(true)->setSize(15)->getColor()->setRGB($this->navy);
        $sheet->getStyle('A2:A3')->getFont()->setSize(10)->getColor()->setRGB($this->muted);
        $sheet->getRowDimension(1)->setRowHeight(24);
    }

    protected function styleHeaderRow(Worksheet $sheet, string $range): void
    {
        $style = $sheet->getStyle($range);
        $style->getFont()->setBold(true)->getColor()->setRGB('FFFFFF');
        $style->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB($this->blue);
        $style->getAlignment()->setVertical(Alignment::VERTICAL_CENTER);
    }

    /** Filas de datos: línea fina abajo y una de cada dos con fondo suave. */
    protected function styleBodyRows(Worksheet $sheet, string $firstColumn, string $lastColumn, int $firstRow, int $lastRow): void
    {
        if ($lastRow < $firstRow) {
            return;
        }
        $sheet->getStyle("{$firstColumn}{$firstRow}:{$lastColumn}{$lastRow}")
            ->getBorders()->getBottom()->setBorderStyle(Border::BORDER_THIN)->getColor()->setRGB($this->line);
        for ($row = $firstRow + 1; $row <= $lastRow; $row += 2) {
            $sheet->getStyle("{$firstColumn}{$row}:{$lastColumn}{$row}")
                ->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB($this->zebra);
        }
    }

    protected function styleTotalRow(Worksheet $sheet, string $range): void
    {
        $style = $sheet->getStyle($range);
        $style->getFont()->setBold(true)->getColor()->setRGB($this->navy);
        $style->getFill()->setFillType(Fill::FILL_SOLID)->getStartColor()->setRGB($this->sky);
        $style->getBorders()->getTop()->setBorderStyle(Border::BORDER_MEDIUM)->getColor()->setRGB($this->blue);
    }

    protected function setColumnWidths(Worksheet $sheet, array $widths): void
    {
        foreach ($widths as $column => $width) {
            $sheet->getColumnDimension($column)->setWidth($width);
        }
    }

    /** Hoja horizontal, ajustada al ancho de la página y con la cabecera en cada hoja impresa. */
    protected function setupPrinting(Worksheet $sheet, int $headerRow): void
    {
        $sheet->getPageSetup()
            ->setOrientation(PageSetup::ORIENTATION_LANDSCAPE)
            ->setFitToWidth(1)
            ->setFitToHeight(0)
            ->setRowsToRepeatAtTopByStartAndEnd($headerRow, $headerRow);
        $sheet->getPageMargins()->setLeft(0.4)->setRight(0.4)->setTop(0.5)->setBottom(0.5);
    }

    protected function writeEmptyNotice(Worksheet $sheet, int $row, string $lastColumn, string $message): void
    {
        $this->text($sheet, "A{$row}", $message);
        $sheet->mergeCells("A{$row}:{$lastColumn}{$row}");
        $sheet->getStyle("A{$row}")->getFont()->setItalic(true)->getColor()->setRGB($this->muted);
    }

    abstract public function build(): Spreadsheet;

    public function writeTo(string $absolutePath): void
    {
        if (! is_dir(dirname($absolutePath))) {
            mkdir(dirname($absolutePath), 0775, true);
        }
        (new Xlsx($this->build()))->save($absolutePath);
    }
}
