export const editPrepareArray = (products, warehouse_id) => {
    let purchaseProductRowArray = [];
    products.forEach(product => {
        const hasPresentation = Boolean(product.product_presentation_id);
        purchaseProductRowArray.push({
            name: product.name,
            code: product.product.code,
            variation_type_name: product.product.variation_type?.name || null,
            product_unit: product.product.product_unit,
            product_id: product.product_id,
            short_name: product.purchase_unit.short_name,
            stock_alert: product.product.stock_alert,
            product_cost: product.product_cost,
            fix_net_unit : product.product_cost,
            net_unit_cost: product.product_cost,
            tax_type: product.tax_type,
            tax_value: product.tax_value,
            tax_amount: product.tax_amount,
            discount_type: product.discount_type,
            discount_value: product.discount_value,
            discount_amount: product.discount_amount,
            purchase_unit:product.purchase_unit.id,
            // La BD conserva quantity en unidades base para inventario. En el
            // formulario se edita la cantidad comprada de la presentación.
            quantity: hasPresentation ? product.presentation_quantity : product.quantity,
            product_presentation_id: product.product_presentation_id || null,
            presentation_quantity: product.presentation_quantity,
            presentation_equivalence: product.presentation_equivalence,
            product_presentation: product.product_presentation || null,
            sub_total: Number(product.sub_total),
            id: product.id,
            purchase_item_id: product.id,
            newItem: '',
            isEdit: true,
            stocks: product.product.stocks.filter(item => item.warehouse_id === warehouse_id)
        })
    });
    return purchaseProductRowArray;
};
