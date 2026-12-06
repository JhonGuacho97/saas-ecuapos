import JsBarcode from 'jsbarcode';

/** barcode_symbol del producto → formato de JsBarcode. */
const SYMBOLS = {
    1: 'CODE128',
    2: 'CODE39',
    3: 'EAN8',
    4: 'UPC',
    5: 'EAN13',
};

const cache = new Map();

const render = (code, format) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    JsBarcode(svg, code, { format, displayValue: false, margin: 0, width: 2, height: 60 });
    const width = svg.getAttribute('width');
    const height = svg.getAttribute('height');
    // Se estira al tamaño de la caja: al ser vectores, las barras quedan
    // nítidas en cualquier tamaño de etiqueta.
    svg.setAttribute('viewBox', `0 0 ${parseFloat(width)} ${parseFloat(height)}`);
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.removeAttribute('style');
    return svg.outerHTML;
};

/**
 * SVG del código de barras como texto (se reutiliza para todas las
 * etiquetas del mismo producto). Si el código no sirve para el tipo
 * elegido (p. ej. un EAN-13 con letras) se usa Code 128, que acepta
 * cualquier texto. Devuelve null si no hay forma de dibujarlo.
 */
export const barcodeSvg = (code, symbol) => {
    const value = String(code ?? '').trim();
    if (!value) return null;
    const key = `${symbol}|${value}`;
    if (!cache.has(key)) {
        let svg = null;
        for (const format of [SYMBOLS[symbol] || 'CODE128', 'CODE128']) {
            try {
                svg = render(value, format);
                break;
            } catch (error) {
                svg = null;
            }
        }
        cache.set(key, svg);
    }
    return cache.get(key);
};
