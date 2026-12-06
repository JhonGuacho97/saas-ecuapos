import React from 'react';
import { A4, sheetMargins } from './labelFormats';
import { barcodeSvg } from './barcodeSvg';

/**
 * Una etiqueta, medida en milímetros. La letra crece con el alto de la
 * etiqueta y el código de barras ocupa el espacio que sobra.
 */
export const Label = ({ line, format, show, companyName, formatPrice }) => {
    const svg = barcodeSvg(line.code, line.symbol);
    const font = Math.min(3.4, Math.max(2, format.height * 0.105));
    const name = [show.name && line.name, show.variant && line.variant].filter(Boolean).join(' · ');
    const footer = show.code || show.price;

    return (
        <div
            className='blabel'
            style={{ width: `${format.width}mm`, height: `${format.height}mm`, fontSize: `${font}mm`, padding: `${Math.min(1.6, format.height * 0.06)}mm 2mm` }}
        >
            {show.company && companyName && <div className='blabel__company'>{companyName}</div>}
            {name && <div className='blabel__name'>{name}</div>}
            <div className='blabel__bars'>
                {svg ? <div className='blabel__svg' dangerouslySetInnerHTML={{ __html: svg }} /> : <span className='blabel__nocode'>Sin código</span>}
            </div>
            {footer && (
                <div className={`blabel__footer ${show.code && show.price ? '' : 'blabel__footer--single'}`}>
                    {show.code && <span className='blabel__code'>{line.code}</span>}
                    {show.price && <span className='blabel__price'>{formatPrice(line.price)}</span>}
                </div>
            )}
        </div>
    );
};

/** Expande la lista en etiquetas sueltas (una por unidad). */
export const expandLabels = (lines, skip = 0) => {
    const labels = Array.from({ length: skip }, () => null);
    lines.forEach((line) => {
        for (let index = 0; index < (Number(line.quantity) || 0); index++) labels.push(line);
    });
    return labels;
};

/** Parte la lista de etiquetas en páginas del formato. */
export const paginate = (labels, format) => {
    const pages = [];
    for (let index = 0; index < labels.length; index += format.perPage) {
        pages.push(labels.slice(index, index + format.perPage));
    }
    return pages;
};

/**
 * Una página tal como sale de la impresora: en rollo, la etiqueta sola;
 * en A4, la hoja completa con la grilla centrada.
 */
export const LabelPage = ({ labels, format, labelProps, last }) => {
    const breakAfter = last ? {} : { pageBreakAfter: 'always', breakAfter: 'page' };

    if (format.kind === 'roll') {
        return (
            <div className='blabel-page' style={{ width: `${format.width}mm`, height: `${format.height}mm`, ...breakAfter }}>
                {labels[0] && <Label line={labels[0]} format={format} {...labelProps} />}
            </div>
        );
    }

    const margins = sheetMargins(format);
    return (
        <div className='blabel-page' style={{ width: `${A4.width}mm`, height: `${A4.height}mm`, ...breakAfter }}>
            <div
                style={{
                    position: 'absolute',
                    left: `${margins.left}mm`,
                    top: `${margins.top}mm`,
                    display: 'grid',
                    gridTemplateColumns: `repeat(${format.columns}, ${format.width}mm)`,
                    gridAutoRows: `${format.height}mm`,
                    columnGap: `${format.gapX}mm`,
                    rowGap: `${format.gapY}mm`,
                }}
            >
                {labels.map((line, index) =>
                    line ? <Label key={index} line={line} format={format} {...labelProps} /> : <div key={index} />
                )}
            </div>
        </div>
    );
};
