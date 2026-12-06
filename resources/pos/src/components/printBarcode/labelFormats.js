/**
 * Formatos de etiqueta, todo en milímetros.
 *
 * - Rollo térmico: una etiqueta por página, la página mide lo mismo
 *   que la etiqueta (así la impresora térmica no corre el papel de más).
 * - Hoja A4: grilla de columnas × filas centrada en la hoja, con el
 *   espacio entre columnas/filas de las hojas adhesivas comunes.
 */
const roll = (id, width, height, hint) => ({
    id,
    kind: 'roll',
    label: `${width} × ${height} mm`,
    hint,
    width,
    height,
    perPage: 1,
});

const sheet = (id, columns, rows, width, height, gapX = 2.5, gapY = 0) => ({
    id,
    kind: 'sheet',
    label: `${columns * rows} por hoja`,
    hint: `${width} × ${height} mm`,
    columns,
    rows,
    width,
    height,
    gapX,
    gapY,
    perPage: columns * rows,
});

export const A4 = { width: 210, height: 297 };

export const LABEL_FORMATS = [
    roll('roll-50x25', 50, 25, 'El más común'),
    roll('roll-40x30', 40, 30),
    roll('roll-58x40', 58, 40, 'Rollo de 58 mm'),
    roll('roll-30x20', 30, 20, 'Joyería y accesorios'),
    sheet('a4-40', 4, 10, 45.7, 25.4),
    sheet('a4-30', 3, 10, 63.5, 26),
    sheet('a4-24', 3, 8, 63.5, 33.9),
    sheet('a4-21', 3, 7, 63.5, 38.1),
    sheet('a4-14', 2, 7, 99.1, 38.1),
    sheet('a4-10', 2, 5, 99.1, 57),
];

export const DEFAULT_FORMAT_ID = 'roll-50x25';

export const findFormat = (id) =>
    LABEL_FORMATS.find((format) => format.id === id) || LABEL_FORMATS.find((format) => format.id === DEFAULT_FORMAT_ID);

/** Margen superior/izquierdo para que la grilla quede centrada en la hoja. */
export const sheetMargins = (format) => ({
    left: (A4.width - format.columns * format.width - (format.columns - 1) * format.gapX) / 2,
    top: (A4.height - format.rows * format.height - (format.rows - 1) * format.gapY) / 2,
});

/** Regla @page para imprimir con el tamaño exacto del formato. */
export const pageStyleFor = (format) => `
    @page { size: ${format.kind === 'roll' ? `${format.width}mm ${format.height}mm` : 'A4'}; margin: 0; }
    html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
`;
