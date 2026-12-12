// Cálculo de cada línea de la nota de crédito, igual al del servidor
// (CreditNoteRepository::calculationCreditNoteItem). El servidor vuelve a
// calcular todo al guardar; esto es solo para mostrar los valores.
export const PERCENTAGE = 1;
export const FIXED = 2;
export const EXCLUSIVE = 1;
export const INCLUSIVE = 2;

export const DEVOLUCION = "POR_DEVOLUCION";

export const CONCEPTOS = [
    { value: "POR_DEVOLUCION", label: "Devolución", help: "El cliente devuelve productos. Regresan al stock.", icon: "bi-box-arrow-in-left" },
    { value: "POR_DESCUENTO", label: "Descuento", help: "Rebaja después de la venta. No mueve stock.", icon: "bi-percent" },
    { value: "POR_CORRECCION_PRECIO", label: "Corrección de precio", help: "Se cobró un precio mayor al correcto.", icon: "bi-tag" },
    { value: "POR_ERROR_FACTURACION", label: "Error de facturación", help: "Productos o valores facturados por error.", icon: "bi-exclamation-diamond" },
    { value: "OTRO", label: "Otro", help: "Cualquier otro ajuste a favor del cliente.", icon: "bi-three-dots" },
];

export const MOTIVOS_SUGERIDOS = {
    POR_DEVOLUCION: ["Producto defectuoso", "Talla o modelo equivocado", "El cliente desistió de la compra"],
    POR_DESCUENTO: ["Descuento comercial posterior a la venta", "Promoción no aplicada en la factura"],
    POR_CORRECCION_PRECIO: ["Precio cobrado mayor al vigente", "Error al digitar el precio"],
    POR_ERROR_FACTURACION: ["Producto facturado por error", "Cantidad facturada por error"],
    OTRO: [],
};

const num = (value) => Number(value) || 0;

// Precio por unidad ya con el descuento de la factura (antes de impuestos
// si el IVA es aparte; con IVA si el precio lo incluye).
export const valorUnitarioOriginal = (line) => {
    const price = num(line.product_price);
    const discount = num(line.discount_value);
    const perUnit = Number(line.discount_type) === PERCENTAGE ? (discount * price) / 100 : discount;
    return Math.max(price - perUnit, 0);
};

export const calcularLinea = ({ price, quantity, discountType, discountValue, taxType, taxValue }) => {
    const qty = num(quantity);
    let net = num(price);
    if (Number(discountType) === PERCENTAGE) {
        net -= (num(discountValue) * num(price)) / 100;
    } else if (Number(discountType) === FIXED) {
        net -= num(discountValue);
    }

    let perTax = 0;
    if (Number(taxType) === EXCLUSIVE) {
        perTax = (net * num(taxValue)) / 100;
    } else if (Number(taxType) === INCLUSIVE) {
        perTax = (net * num(taxValue)) / (100 + num(taxValue));
        net -= perTax;
    }

    return { subtotal: net * qty, impuesto: perTax * qty, total: (net + perTax) * qty };
};

// Lo que se manda al servidor por línea. En una devolución se respetan el
// precio y el descuento de la factura; en los demás conceptos se acredita
// el valor unitario que se escribió, sin descuento adicional.
export const lineaParaEnviar = (line, edit, concepto) => {
    const esDevolucion = concepto === DEVOLUCION;
    return {
        product_id: line.product_id,
        product_presentation_id: line.product_presentation_id || null,
        sale_unit: line.sale_unit,
        quantity: num(edit.qty),
        product_price: esDevolucion ? num(line.product_price) : num(edit.valor),
        discount_type: esDevolucion ? Number(line.discount_type) || FIXED : FIXED,
        discount_value: esDevolucion ? num(line.discount_value) : 0,
        tax_type: Number(line.tax_type) || EXCLUSIVE,
        tax_value: num(line.tax_value),
    };
};

export const montosDeLinea = (line, edit, concepto) => {
    const enviada = lineaParaEnviar(line, edit, concepto);
    return calcularLinea({
        price: enviada.product_price,
        quantity: enviada.quantity,
        discountType: enviada.discount_type,
        discountValue: enviada.discount_value,
        taxType: enviada.tax_type,
        taxValue: enviada.tax_value,
    });
};

// Máximo por línea: en devolución lo que falta devolver; en los demás,
// lo vendido.
export const maximoDeLinea = (line, concepto) =>
    concepto === DEVOLUCION ? num(line.disponible) : num(line.vendido);

export const money = (value) => `$${num(value).toFixed(2)}`;
