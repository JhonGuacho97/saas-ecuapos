<?php

namespace App\Traits;

use App\Models\Sale;

/**
 * Cifras de una línea (SaleItem / CreditNoteItem) tal como van al XML y al
 * RIDE del SRI.
 *
 * Con presentación (six pack, caja...) el precio guardado es el de la
 * presentación, pero 'quantity' se guarda en unidades base para el stock
 * (2 six packs -> quantity 12). Al SRI la línea tiene que ir en la misma
 * escala que el precio: cantidad 2 a $8.50, no 12 a $8.50.
 *
 * Además precioUnitario y descuento van sin IVA y antes de descuento, de
 * modo que cantidad × precioUnitario − descuento = precioTotalSinImpuesto,
 * que es lo que el SRI verifica en cada línea.
 */
trait SriLineItem
{
    public function esPresentacionSri(): bool
    {
        return ! empty($this->product_presentation_id) && (float) $this->presentation_quantity > 0;
    }

    public function cantidadSri(): float
    {
        return $this->esPresentacionSri()
            ? (float) $this->presentation_quantity
            : (float) ($this->quantity ?? 1);
    }

    /**
     * Base imponible de la línea (<precioTotalSinImpuesto>). sub_total viene
     * siempre bruto (con IVA) y tax_amount es la porción de IVA dentro de
     * ese bruto, para Inclusivo y Exclusivo por igual.
     */
    public function precioTotalSinImpuestoSri(): float
    {
        return round($this->sub_total - $this->tax_amount, 2);
    }

    /**
     * Descuento sin IVA. Con precio "IVA incluido" el descuento se calculó
     * sobre el precio con IVA, así que se le quita el IVA para declararlo.
     */
    public function descuentoSri(): float
    {
        $descuento = (float) ($this->discount_amount ?? 0);
        $tarifa = (float) ($this->tax_value ?? 0);

        if ((int) $this->tax_type === Sale::INCLUSIVE && $tarifa > 0) {
            $descuento = $descuento / (1 + $tarifa / 100);
        }

        return round($descuento, 2);
    }

    /**
     * Precio unitario sin IVA y antes del descuento, por presentación si la
     * línea se vendió por presentación. Se deriva de la base para que la
     * línea cuadre siempre: cantidad × precio − descuento = base.
     * (Antes se usaba net_unit_price, que ya tiene restado el descuento, y
     * una línea con descuento quedaba restándolo dos veces.)
     */
    public function precioUnitarioSri(): float
    {
        $cantidad = $this->cantidadSri();
        if ($cantidad <= 0) {
            return round((float) $this->net_unit_price, 6);
        }

        return round(($this->precioTotalSinImpuestoSri() + $this->descuentoSri()) / $cantidad, 6);
    }

    /**
     * "CORONA 330 ML - SIX PACK X6". Sin presentación (o si es la unidad
     * base) queda solo el nombre del producto, igual que antes.
     */
    public function descripcionSri(): string
    {
        $nombre = $this->product->name ?? 'PRODUCTO';
        $presentacion = $this->etiquetaPresentacionSri();

        return mb_strtoupper($presentacion ? "{$nombre} - {$presentacion}" : $nombre, 'UTF-8');
    }

    public function etiquetaPresentacionSri(): ?string
    {
        if (! $this->esPresentacionSri()) {
            return null;
        }

        $equivalencia = (float) $this->presentation_equivalence;
        if ($equivalencia <= 0 || abs($equivalencia - 1) < 0.0001) {
            return null;
        }

        $unidades = rtrim(rtrim(number_format($equivalencia, 4, '.', ''), '0'), '.');
        $nombre = trim((string) ($this->productPresentation?->displayName() ?? ''));

        if ($nombre === '' || $nombre === 'Presentación') {
            return "X{$unidades}";
        }

        // "Caja x12" ya dice cuántas trae; "Six Pack" no.
        $yaTraeUnidades = preg_match('/(^|\D)'.preg_quote($unidades, '/').'(\D|$)/', $nombre) === 1;

        return $yaTraeUnidades ? $nombre : "{$nombre} X{$unidades}";
    }
}
