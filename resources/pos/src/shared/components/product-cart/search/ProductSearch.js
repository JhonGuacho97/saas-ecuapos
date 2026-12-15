import React, {useMemo, useState} from 'react';
import {connect, useDispatch} from 'react-redux';
import ProductSearchBox from '../../product-search/ProductSearchBox';
import {addToast} from '../../../../store/action/toastAction';
import {toastType} from '../../../../constants';
import {searchPurchaseProduct} from '../../../../store/action/purchaseProductAction';
import {getFormattedMessage, placeholderText} from '../../../sharedMethod';
import {FontAwesomeIcon} from "@fortawesome/react-fontawesome";
import {faSearch} from "@fortawesome/free-solid-svg-icons";
import SalesPresentationSelectModal from './SalesPresentationSelectModal';
import PurchasePresentationSelectModal from './PurchasePresentationSelectModal';

/**
 * Buscador de productos compartido por 8 formularios (Compra, Devolución de
 * compra, Venta, Cotización, Devolución de venta, Ajuste, Transferencia,
 * Imprimir código).
 *
 * presentationMode ('sale' | 'purchase' | undefined) es OPCIONAL: si el
 * formulario que lo usa no lo manda, el comportamiento es exactamente el
 * de siempre (cero cambios para los formularios que no lo necesitan hoy).
 * Cuando sí se manda, y el producto encontrado tiene manage_presentations
 * activo, en vez de agregarlo directo al carrito se abre un modal para
 * elegir la presentación (Six Pack/Caja/...) y la cantidad -- 'sale' usa
 * el precio de venta de esa presentación, 'purchase' usa su costo.
 */
const ProductSearch = (props) => {
    const {
        values,
        products,
        updateProducts,
        setUpdateProducts,
        customProducts,
        searchPurchaseProduct,
        handleValidation,
        isAllProducts,
        presentationMode,
        initialSearchCode,
    } = props;
    const [presentationProduct, setPresentationProduct] = useState(null);
    const dispatch = useDispatch();

    // Productos que se pueden buscar: con bodega elegida y, salvo en los
    // formularios que aceptan todo (compras, etiquetas), solo con stock.
    const searchItems = useMemo(() => {
        if (!values.warehouse_id) return [];
        const list = isAllProducts
            ? products
            : products.filter((item) => item?.attributes?.stock?.quantity > 0);
        return list.map((item) => ({
            id: item.id,
            name: item.attributes.name,
            code: item.attributes.code,
            variationLabel: item.attributes.variation_product?.variation_type_name || null,
            stock: item.attributes.stock?.quantity ?? null,
            isService: Boolean(item.attributes.is_service),
            price: presentationMode === 'purchase' ? item.attributes.product_cost : item.attributes.product_price,
        }));
    }, [products, isAllProducts, values.warehouse_id, presentationMode]);

    // Agrega al carrito el producto con ese código. Devuelve true si el
    // código era de un producto (agregado o avisado como repetido).
    const addByCode = (code) => {
        if (!values.warehouse_id) {
            handleValidation?.();
            return false;
        }
        const matchedProduct = products.find((item) => item.attributes.code === code);
        if (!matchedProduct) return false;
        const baseLine = customProducts.find((line) => line.product_id === matchedProduct.id);
        if (!baseLine) return false;

        if (updateProducts.find((line) => line.product_id === matchedProduct.id)) {
            dispatch(addToast({
                text: getFormattedMessage('globally.product-already-added.validate.message'),
                type: toastType.ERROR
            }));
        } else if (presentationMode && matchedProduct?.attributes?.manage_presentations) {
            // Este producto vende/compra por presentaciones -- se
            // pregunta cuál y cuántas en vez de agregar directo.
            setPresentationProduct(matchedProduct);
        } else {
            searchPurchaseProduct(matchedProduct.id);
            setUpdateProducts([...updateProducts, baseLine]);
        }
        return true;
    }

    const onPresentationConfirm = (product, presentation, qty) => {
        const baseLine = customProducts.find((item) => item.product_id === product.id);
        if (!baseLine) {
            return;
        }

        const newLine = {
            ...baseLine,
            product_presentation_id: presentation.id,
            product_presentation: presentation,
            presentation_quantity: qty,
            presentation_equivalence: presentation.equivalence,
            // OJO: NO tocar short_name acá -- ese campo es la unidad
            // PROPIA del producto (ej. "Unidad"), la que se usa para
            // mostrar el stock disponible ("66 UNIDAD"). Ponerle el
            // nombre de la presentación elegida (ej. "Caja") hacía que el
            // stock se mostrara mal etiquetado ("66 CAJA"), como si esas
            // 66 unidades fueran 66 cajas.
            quantity: qty,
            sub_total: 0.00,
        };

        if (presentationMode === 'purchase') {
            const cost = presentation.effective_cost ?? presentation.cost ?? 0;
            newLine.product_cost = cost;
            newLine.net_unit_cost = cost;
            newLine.fix_net_unit = cost;
        } else {
            const price = presentation.effective_price ?? presentation.price ?? 0;
            newLine.product_price = price;
            newLine.net_unit_price = price;
            newLine.fix_net_unit = price;
        }

        setUpdateProducts([...updateProducts, newLine]);
        setPresentationProduct(null);
    }

    return (
        <div className='position-relative custom-search'>
            <ProductSearchBox
                items={searchItems}
                onSelect={(item) => addByCode(item.code)}
                onSearch={(text) => addByCode(text.trim())}
                initialQuery={values.warehouse_id && searchItems.length ? (initialSearchCode || '') : ''}
                placeholder={placeholderText('globally.search.field.label')}
            />
            <FontAwesomeIcon icon={faSearch}
                             className='d-flex align-items-center top-0 bottom-0 react-search-icon my-auto text-gray-600 position-absolute'/>
            {presentationMode === 'sale' && (
                <SalesPresentationSelectModal
                    show={!!presentationProduct}
                    onHide={() => setPresentationProduct(null)}
                    product={presentationProduct}
                    onConfirm={onPresentationConfirm}
                />
            )}
            {presentationMode === 'purchase' && (
                <PurchasePresentationSelectModal
                    show={!!presentationProduct}
                    onHide={() => setPresentationProduct(null)}
                    product={presentationProduct}
                    onConfirm={onPresentationConfirm}
                />
            )}
        </div>
    );
}

export default connect(null, {searchPurchaseProduct})(ProductSearch);
