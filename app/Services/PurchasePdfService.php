<?php

namespace App\Services;

use App\Models\Purchase;
use Barryvdh\DomPDF\Facade\Pdf;
use Carbon\Carbon;

/**
 * PDF de una compra con el mismo estilo del RIDE de las facturas: empresa a
 * la izquierda, recuadro del documento a la derecha, detalle con talla y
 * totales por tarifa de IVA.
 */
class PurchasePdfService
{
    private const STATUS = [
        Purchase::RECEIVED => ['label' => 'Recibida', 'tone' => 'received'],
        Purchase::PENDING => ['label' => 'Pendiente', 'tone' => 'pending'],
        Purchase::ORDERED => ['label' => 'Ordenada', 'tone' => 'ordered'],
    ];

    public function render(Purchase $purchase, string $generatedBy = ''): string
    {
        $dompdf = Pdf::loadView('pdf.purchase-pdf', $this->data($purchase, $generatedBy))
            ->setPaper('a4', 'portrait')
            ->setOption(['tempDir' => public_path(), 'chroot' => public_path()])
            ->getDomPDF();
        $dompdf->render();

        // "Página X de Y" se escribe después de armar todas las páginas.
        $canvas = $dompdf->getCanvas();
        $font = $dompdf->getFontMetrics()->getFont('Helvetica');
        $canvas->page_text($canvas->get_width() - 84, $canvas->get_height() - 20, 'Página {PAGE_NUM} de {PAGE_COUNT}', $font, 6.5, [0.53, 0.53, 0.53]);

        return $dompdf->output();
    }

    /** Todo lo que muestra el PDF, ya calculado. */
    public function data(Purchase $purchase, string $generatedBy = ''): array
    {
        $purchase->loadMissing([
            'supplier',
            'warehouse',
            'purchaseItems.product.variationType',
            'purchaseItems.productPresentation.variationType',
        ]);
        $storeId = $purchase->warehouse?->store_id;
        $sri = SriConfigService::get($storeId);

        $rows = [];
        $subtotals = [];
        $taxes = [];
        foreach ($purchase->purchaseItems as $item) {
            $presentation = $item->productPresentation?->variationType?->name;
            $quantity = $presentation ? (float) $item->presentation_quantity : (float) $item->quantity;
            $tax = round((float) $item->tax_amount, 2);
            // Lo que cuesta la línea sin IVA y ya con su descuento.
            $base = round((float) $item->sub_total - $tax, 2);
            $discount = round((float) $item->discount_amount, 2);
            $rate = $tax > 0 ? (float) $item->tax_value : 0.0;
            $variant = $item->product?->variationType?->name;

            $rows[] = [
                'code' => (string) ($item->product?->code ?? ''),
                'description' => trim(($item->product?->name ?? 'Producto eliminado').($variant ? ' · '.$variant : '')),
                'detail' => $presentation ? "{$presentation} · ".$this->number((float) $item->presentation_equivalence).' unidades' : null,
                'quantity' => $quantity,
                'unit_cost' => $quantity > 0 ? ($base + $discount) / $quantity : 0.0,
                'discount' => $discount,
                'rate' => $rate,
                'total' => $base,
            ];

            $key = $this->number($rate);
            $subtotals[$key] = ($subtotals[$key] ?? 0) + $base;
            if ($tax > 0) {
                $taxes[$key] = ($taxes[$key] ?? 0) + $tax;
            }
        }
        krsort($subtotals, SORT_NUMERIC);
        krsort($taxes, SORT_NUMERIC);

        $total = (float) $purchase->grand_total;
        $paid = (float) ($purchase->paid_amount ?: $purchase->received_amount);
        $status = self::STATUS[(int) $purchase->status] ?? self::STATUS[Purchase::RECEIVED];

        return [
            'title' => $purchase->isReceived() ? 'Compra' : 'Orden de compra',
            'number' => (string) $purchase->reference_code,
            'date' => $purchase->date ? Carbon::parse($purchase->date)->format('d/m/Y') : '',
            'status' => $status,
            'warehouse' => (string) ($purchase->warehouse?->name ?? ''),
            'company' => [
                'name' => (string) ($sri['nombre_comercial'] ?: $sri['razon_social'] ?: getSettingValue('company_name')),
                'legal_name' => $sri['razon_social'] && $sri['razon_social'] !== $sri['nombre_comercial'] ? $sri['razon_social'] : null,
                'ruc' => (string) ($sri['ruc'] ?? ''),
                'address' => (string) ($sri['dir_matriz'] ?: getSettingValue('address')),
                'phone' => (string) getSettingValue('phone'),
                'email' => (string) getSettingValue('email'),
                'logo' => app(SriRideService::class)->obtenerLogoBase64($sri, $storeId),
            ],
            'supplier' => [
                'name' => (string) ($purchase->supplier?->name ?? 'Sin proveedor'),
                'phone' => (string) ($purchase->supplier?->phone ?? ''),
                'email' => (string) ($purchase->supplier?->email ?? ''),
                'address' => trim(implode(', ', array_filter([$purchase->supplier?->address, $purchase->supplier?->city, $purchase->supplier?->country]))),
            ],
            'rows' => $rows,
            'units' => array_sum(array_column($rows, 'quantity')),
            'totals' => [
                'subtotals' => collect($subtotals)->map(fn ($value, $rate) => ['label' => "Subtotal {$rate}%", 'value' => round($value, 2)])->values()->all(),
                'subtotal' => round(array_sum($subtotals), 2),
                'discount' => round((float) $purchase->discount, 2),
                'taxes' => collect($taxes)->map(fn ($value, $rate) => ['label' => "IVA {$rate}%", 'value' => round($value, 2)])->values()->all(),
                'order_tax' => round((float) $purchase->tax_amount, 2),
                'order_tax_rate' => $this->number((float) $purchase->tax_rate),
                'shipping' => round((float) $purchase->shipping, 2),
                'total' => round($total, 2),
                'paid' => $paid > 0 ? round($paid, 2) : null,
                'balance' => $paid > 0 ? round(max(0, $total - $paid), 2) : null,
            ],
            'notes' => trim((string) $purchase->notes),
            'generated' => 'Generado por EcuaPOS · '.now('America/Guayaquil')->format('d/m/Y H:i').($generatedBy !== '' ? ' · '.$generatedBy : ''),
        ];
    }

    /** 15 → "15", 12.5 → "12,5". */
    private function number(float $value): string
    {
        return rtrim(rtrim(number_format($value, 2, ',', ''), '0'), ',');
    }
}
