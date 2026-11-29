// Búsqueda de productos por palabras, usada por el buscador del POS y por
// el de los formularios (venta, compra, ajustes, etc.).
//
// Reglas:
// - Un producto aparece solo si contiene TODAS las palabras escritas
//   (en nombre, variante o código), sin importar mayúsculas, tildes ni
//   el orden de las palabras. Las de 1-2 letras deben ser el inicio de una
//   palabra ("Zapatilla V" no trae "Havaiana").
// - Orden: código exacto, código que empieza igual, nombre que empieza
//   igual, palabras que empiezan igual y, al final, el resto.
// - Solo si no hay ninguna coincidencia se buscan parecidos (errores de
//   tipeo de una o dos letras), marcados como aproximados.

export const normalizeText = (value) =>
    String(value ?? '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase();

const splitWords = (text) => text.split(/[^a-z0-9]+/).filter(Boolean);

export const queryTokens = (query) =>
    normalizeText(query).trim().split(/\s+/).filter(Boolean);

// Prepara cada producto una sola vez (se recalcula solo si cambia la lista).
export const buildSearchIndex = (items) =>
    (items || []).map((item, position) => {
        const name = normalizeText(item.name).trim();
        const variant = normalizeText(item.variationLabel).trim();
        const code = normalizeText(item.code).trim();
        const text = `${name} ${variant} ${code}`;
        return { item, position, name, variant, code, text, words: splitWords(text) };
    });

const editDistance = (a, b, max) => {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
        const current = [i];
        let rowMin = i;
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
            rowMin = Math.min(rowMin, current[j]);
        }
        if (rowMin > max) return max + 1;
        previous = current;
    }
    return previous[b.length];
};

// Distancia de una palabra escrita a la palabra más parecida del producto
// (comparando también con el inicio de la palabra, por si aún se escribe).
const closestWordDistance = (token, words, max) => {
    let best = max + 1;
    for (const word of words) {
        if (word.startsWith(token)) return 0;
        const candidates = [word, word.slice(0, token.length), word.slice(0, token.length + 1)];
        for (const candidate of candidates) {
            best = Math.min(best, editDistance(token, candidate, max));
            if (best === 0) return 0;
        }
    }
    return best;
};

const rankExact = (entry, tokens, whole) => {
    if (entry.code === whole) return 0;
    if (entry.code.startsWith(whole)) return 1;
    if (entry.name.startsWith(whole)) return 2;
    if (tokens.every((token) => entry.words.some((word) => word.startsWith(token)))) return 3;
    return 4;
};

const byRankThenName = (a, b) =>
    a.rank - b.rank ||
    a.entry.name.length - b.entry.name.length ||
    a.entry.name.localeCompare(b.entry.name) ||
    a.entry.variant.localeCompare(b.entry.variant) ||
    a.entry.position - b.entry.position;

/**
 * Devuelve { results, total, approximate }:
 * - results: los productos a mostrar (máximo `limit`).
 * - total: cuántos coinciden en total.
 * - approximate: true si no hubo coincidencias y son parecidos.
 */
export const searchProducts = (index, query, limit = 30) => {
    const tokens = queryTokens(query);
    if (!tokens.length) return { results: [], total: 0, approximate: false };
    const whole = tokens.join(' ');

    // Palabras de 1-2 letras ("v", "xl") deben ser el inicio de una palabra
    // del producto; las más largas pueden estar en cualquier parte.
    const tokenMatches = (entry, token) =>
        token.length <= 2
            ? entry.words.some((word) => word.startsWith(token))
            : entry.text.includes(token);

    const exact = [];
    for (const entry of index) {
        if (tokens.every((token) => tokenMatches(entry, token))) {
            exact.push({ entry, rank: rankExact(entry, tokens, whole) });
        }
    }
    if (exact.length) {
        exact.sort(byRankThenName);
        return { results: exact.slice(0, limit).map((hit) => hit.entry.item), total: exact.length, approximate: false };
    }

    // Sin coincidencias: parecidos, solo con palabras de 3+ letras.
    const fuzzyTokens = tokens.filter((token) => token.length >= 3);
    if (!fuzzyTokens.length) return { results: [], total: 0, approximate: false };
    const approx = [];
    for (const entry of index) {
        let distance = 0;
        let matches = true;
        for (const token of fuzzyTokens) {
            const max = token.length >= 6 ? 2 : 1;
            const found = closestWordDistance(token, entry.words, max);
            if (found > max) { matches = false; break; }
            distance += found;
        }
        if (matches) approx.push({ entry, rank: distance });
    }
    approx.sort(byRankThenName);
    return { results: approx.slice(0, limit).map((hit) => hit.entry.item), total: approx.length, approximate: approx.length > 0 };
};

// Busca un código exacto (lo que manda un lector de código de barras).
export const findExactCode = (items, query) => {
    const wanted = normalizeText(query).trim();
    if (!wanted) return null;
    return (items || []).find((item) => normalizeText(item.code).trim() === wanted) || null;
};

// Partes de un texto para resaltar lo que coincide con lo escrito.
export const highlightParts = (text, query) => {
    const original = String(text ?? '');
    const normalized = normalizeText(original);
    const tokens = queryTokens(query);
    if (!tokens.length || normalized.length !== original.length) return [{ text: original, match: false }];
    const marks = new Array(original.length).fill(false);
    for (const token of tokens) {
        let from = 0;
        let at = normalized.indexOf(token, from);
        while (at !== -1) {
            for (let i = at; i < at + token.length; i++) marks[i] = true;
            from = at + token.length;
            at = normalized.indexOf(token, from);
        }
    }
    const parts = [];
    for (let i = 0; i < original.length; i++) {
        const last = parts[parts.length - 1];
        if (last && last.match === marks[i]) last.text += original[i];
        else parts.push({ text: original[i], match: marks[i] });
    }
    return parts;
};
