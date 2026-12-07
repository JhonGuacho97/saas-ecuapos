@php
    $money = fn ($value) => '$'.number_format((float) $value, 2);
    $qty = fn ($value) => rtrim(rtrim(number_format((float) $value, 2, '.', ''), '0'), '.');
@endphp
<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="utf-8">
    <title>{{ $title }} {{ $number }}</title>
    <style>
        @page { margin: 22px 22px 34px; }
        * { box-sizing: border-box; }
        body { font-family: 'Helvetica', sans-serif; font-size: 9px; color: #222; line-height: 1.35; }
        table { width: 100%; border-collapse: collapse; }

        .header td { vertical-align: top; }
        .logo { max-width: 180px; max-height: 70px; margin-bottom: 6px; }
        .company-name { font-size: 14px; font-weight: bold; color: #1a1a1a; }
        .muted { color: #666; }
        .small { font-size: 8px; color: #555; }
        .ruc { font-size: 8.5px; font-weight: bold; margin-top: 3px; }

        .doc-box { border: 1.5px solid #333; border-radius: 3px; padding: 8px 10px; }
        .doc-title { font-size: 11px; font-weight: bold; text-transform: uppercase; text-align: center; letter-spacing: .5px; border-bottom: 1px solid #ccc; padding-bottom: 4px; margin-bottom: 5px; }
        .doc-box .label { font-size: 7.5px; color: #777; text-transform: uppercase; letter-spacing: .3px; }
        .doc-box .value { font-size: 9px; font-weight: bold; }
        .doc-box td { padding: 2px 0; }

        .status { display: inline-block; padding: 1px 7px; border-radius: 8px; font-size: 8px; font-weight: bold; }
        .status-received { background: #e7f6ee; color: #11734b; }
        .status-pending { background: #e8f0fe; color: #1d4ed8; }
        .status-ordered { background: #fff4de; color: #a15c07; }

        .box { border: 1px solid #d0d0d0; border-radius: 3px; padding: 7px 9px; }
        .box-title { font-size: 8px; font-weight: bold; text-transform: uppercase; letter-spacing: .5px; color: #555; border-bottom: 1px solid #e2e2e2; padding-bottom: 3px; margin-bottom: 4px; }
        .box td { padding: 1px 0; vertical-align: top; }

        .detail { margin-top: 12px; }
        .detail thead { display: table-header-group; }
        .detail th { background: #2c2c2c; color: #fff; border: 1px solid #2c2c2c; padding: 5px 4px; font-size: 7.5px; text-transform: uppercase; letter-spacing: .3px; text-align: left; }
        .detail td { border: 1px solid #e0e0e0; padding: 4px; font-size: 8px; vertical-align: top; }
        .detail tbody tr:nth-child(even) td { background: #f9f9f9; }
        .detail tr { page-break-inside: avoid; }
        .num, .detail th.num { text-align: right; white-space: nowrap; }
        .sub { font-size: 7px; color: #777; }

        .totals td { padding: 3px 6px; font-size: 9px; }
        .totals .label { text-align: right; color: #555; }
        .totals .value { text-align: right; width: 82px; font-weight: bold; }
        .totals .total td { border-top: 1.5px solid #333; padding-top: 5px; }
        .totals .total .label { font-size: 11px; font-weight: bold; color: #1a1a1a; }
        .totals .total .value { font-size: 12px; color: #1a1a1a; }

        .footer { position: fixed; bottom: -22px; left: 0; right: 0; font-size: 7px; color: #888; border-top: 1px solid #e2e2e2; padding-top: 4px; }
    </style>
</head>
<body>

<div class="footer">
    <table><tr>
        <td>{{ $generated }}</td>
    </tr></table>
</div>

<table class="header">
    <tr>
        <td style="width: 58%; padding-right: 14px;">
            @if ($company['logo'])
                <img class="logo" src="{{ $company['logo'] }}" alt="Logo">
            @endif
            <div class="company-name">{{ $company['name'] }}</div>
            @if ($company['legal_name'])
                <div class="small">{{ $company['legal_name'] }}</div>
            @endif
            @if ($company['ruc'])
                <div class="ruc">RUC: {{ $company['ruc'] }}</div>
            @endif
            @if ($company['address'])
                <div class="small" style="margin-top: 3px;">{{ $company['address'] }}</div>
            @endif
            <div class="small">{{ implode(' · ', array_filter([$company['phone'], $company['email']])) }}</div>
        </td>
        <td style="width: 42%;">
            <div class="doc-box">
                <div class="doc-title">{{ $title }}</div>
                <table>
                    <tr><td class="label">N.º</td><td class="value" style="text-align:right;">{{ $number }}</td></tr>
                    <tr><td class="label">Fecha</td><td class="value" style="text-align:right;">{{ $date }}</td></tr>
                    <tr><td class="label">Estado</td><td style="text-align:right;"><span class="status status-{{ $status['tone'] }}">{{ $status['label'] }}</span></td></tr>
                    @if ($warehouse)
                        <tr><td class="label">Bodega</td><td class="value" style="text-align:right;">{{ $warehouse }}</td></tr>
                    @endif
                </table>
            </div>
        </td>
    </tr>
</table>

<div class="box" style="margin-top: 10px;">
    <div class="box-title">Proveedor</div>
    <table>
        <tr>
            <td style="width: 58%;"><strong>{{ $supplier['name'] }}</strong></td>
            <td>@if ($supplier['phone'])<span class="muted">Teléfono:</span> {{ $supplier['phone'] }}@endif</td>
        </tr>
        <tr>
            <td class="muted">{{ $supplier['address'] }}</td>
            <td>@if ($supplier['email'])<span class="muted">Correo:</span> {{ $supplier['email'] }}@endif</td>
        </tr>
    </table>
</div>

<table class="detail">
    <thead>
        <tr>
            <th style="width: 13%;">Cód.</th>
            <th>Descripción</th>
            <th class="num" style="width: 8%;">Cant.</th>
            <th class="num" style="width: 11%;">Costo unit.</th>
            <th class="num" style="width: 10%;">Desc.</th>
            <th class="num" style="width: 7%;">% IVA</th>
            <th class="num" style="width: 12%;">Total</th>
        </tr>
    </thead>
    <tbody>
        @forelse ($rows as $row)
            <tr>
                <td>{{ $row['code'] }}</td>
                <td>{{ $row['description'] }}@if ($row['detail'])<br><span class="sub">{{ $row['detail'] }}</span>@endif</td>
                <td class="num">{{ $qty($row['quantity']) }}</td>
                <td class="num">{{ $money($row['unit_cost']) }}</td>
                <td class="num">{{ $money($row['discount']) }}</td>
                <td class="num">{{ $qty($row['rate']) }}%</td>
                <td class="num">{{ $money($row['total']) }}</td>
            </tr>
        @empty
            <tr><td colspan="7" style="text-align:center; color:#888;">La compra no tiene productos.</td></tr>
        @endforelse
    </tbody>
</table>

<table style="margin-top: 10px; page-break-inside: avoid;">
    <tr>
        <td style="width: 55%; vertical-align: top; padding-right: 12px;">
            <div class="box">
                <div class="box-title">Información adicional</div>
                <div>{{ count($rows) }} {{ count($rows) === 1 ? 'línea' : 'líneas' }} · {{ $qty($units) }} unidades</div>
                @if ($notes !== '')
                    <div style="margin-top: 3px;"><span class="muted">Notas:</span> {{ $notes }}</div>
                @endif
                <div class="small" style="margin-top: 5px;">Documento interno de compra; no es un comprobante tributario.</div>
            </div>
        </td>
        <td style="width: 45%; vertical-align: top;">
            <table class="totals">
                @foreach ($totals['subtotals'] as $line)
                    <tr><td class="label">{{ $line['label'] }}</td><td class="value">{{ $money($line['value']) }}</td></tr>
                @endforeach
                <tr><td class="label">Subtotal sin impuestos</td><td class="value">{{ $money($totals['subtotal']) }}</td></tr>
                @if ($totals['discount'] > 0)
                    <tr><td class="label">Descuento</td><td class="value">-{{ $money($totals['discount']) }}</td></tr>
                @endif
                @foreach ($totals['taxes'] as $line)
                    <tr><td class="label">{{ $line['label'] }}</td><td class="value">{{ $money($line['value']) }}</td></tr>
                @endforeach
                @if ($totals['order_tax'] > 0)
                    <tr><td class="label">Impuesto de la orden {{ $totals['order_tax_rate'] }}%</td><td class="value">{{ $money($totals['order_tax']) }}</td></tr>
                @endif
                @if ($totals['shipping'] > 0)
                    <tr><td class="label">Envío</td><td class="value">{{ $money($totals['shipping']) }}</td></tr>
                @endif
                <tr class="total"><td class="label">Valor total</td><td class="value">{{ $money($totals['total']) }}</td></tr>
                @if ($totals['paid'] !== null)
                    <tr><td class="label">Pagado</td><td class="value">{{ $money($totals['paid']) }}</td></tr>
                    <tr><td class="label">Saldo</td><td class="value">{{ $money($totals['balance']) }}</td></tr>
                @endif
            </table>
        </td>
    </tr>
</table>

</body>
</html>
