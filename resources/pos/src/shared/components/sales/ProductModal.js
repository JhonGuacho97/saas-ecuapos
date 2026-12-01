import React, {useEffect, useState} from 'react';
import {Button, Form, InputGroup, Modal, Row} from 'react-bootstrap-v5';
import {subTotalCount, discountAmountMultiply, taxAmountMultiply, amountBeforeTax} from '../../calculation/calculation';
import {decimalValidate, getFormattedMessage, placeholderText, getFormattedOptions} from '../../sharedMethod';
import ReactSelect from '../../select/reactSelect';
import { taxMethodOptions, discountMethodOptions } from '../../../constants';

// Tarifas de IVA que acepta el SRI (las mismas que valida el servidor).
const SRI_TAX_RATES = [0, 5, 8, 12, 13, 14, 15];

const ProductModal = (props) => {
    const {
        product,
        setIsShowModal,
        isShowModal,
        onProductUpdateInCart,
        updateCost,
        updateDiscount,
        updateTax,
        updateSubTotal,
        productSales,
        updateSaleUnit,
        frontSetting,
        canOverrideTax
    } = props;

    const [productModalData, setProductModalData] = useState(product);
    const [netUnit, setNetUnit] = useState(product.fix_net_unit);
    const [taxValue, setTaxValue] = useState(product.tax_value);
    const [taxType, setTaxType] = useState(product.tax_type);
    const [discountValue, setDiscountValue] = useState(product.discount_value);
    const [productUnit, setProductUnit] = useState('0');
    const [selectedSaleUnit, setSelectedSaleUnit] = useState(null);
    const [errors, setErrors] = useState({
        taxValue: '',
        discountValue: '',
        netUnit: ''
    });

    // tax type dropdown functionality
    const taxTypeFilterOptions = getFormattedOptions(taxMethodOptions)
    // discount type dropdown functionality
    const discountTypeFilterOptions = getFormattedOptions(discountMethodOptions)
    const [discountType, setDiscountType] = useState(product.discount_type);
    const onDiscountTypeChange = (obj) => {
        setDiscountType(obj);
    };

    useEffect(() => {
        setSelectedSaleUnit(productSales.length && productSales.filter((item) =>
            Number(item.id) === Number(product.sale_unit && product.sale_unit.value ? product.sale_unit.value : product.sale_unit)).map((item) => {
            return ({label: item.attributes.name, value: item.id})
        }))
        setProductUnit(product.sale_unit);
    }, [productSales]);

    const defaultTaxType = product.tax_type === '1' || product.tax_type === 1 ? {value: taxTypeFilterOptions[0].id, label: taxTypeFilterOptions[0].name} : {
        value: taxTypeFilterOptions[1].id, label: taxTypeFilterOptions[1].name
    }

    const defaultDiscountType = product.discount_type === '1' || product.discount_type === 1 ? {
        value: discountTypeFilterOptions[0].id,
        label: discountTypeFilterOptions[0].name
    } : {value: discountTypeFilterOptions[1].id, label: discountTypeFilterOptions[1].name}

    useEffect(() => {
        setProductModalData(product);
        setNetUnit(netUnit ? (netUnit).toFixed(2) : parseFloat(product.fix_net_unit.toFixed(2)));
        setTaxValue(product.tax_value ? parseFloat(product.tax_value).toFixed(2) : '0.00')
        setTaxType(product.tax_type === '1' || product.tax_type === 1 ? {value: taxTypeFilterOptions[0].id, label: taxTypeFilterOptions[0].name} : {
            value: taxTypeFilterOptions[1].id, label: taxTypeFilterOptions[1].name
        });
        setDiscountValue(product.discount_value ? parseFloat(product.discount_value).toFixed(2) : '0.00')
        setDiscountType(product.discount_type === '1' || product.discount_type === 1 ? {
            value: 1,
            label: getFormattedMessage('discount-type.filter.percentage.label')
        } : {value: 2, label: getFormattedMessage('discount-type.filter.fixed.label')});
        product.sub_total = Number(subTotalCount(product))
    }, [productModalData]);

    const handleValidation = () => {
        let errorss = {};
        let isValid = false;
        if (taxValue > 100) {
            errorss['taxValue'] = getFormattedMessage('globally.tax-length.validate.label');
        } else if (discountType.value === 1 && Number(discountValue) > 100) {
            errorss['discountValue'] = getFormattedMessage('globally.discount-length.validate.label');
        } else if (discountType.value === 2 && Number(discountValue) >= netUnit) {
            errorss['discountValue'] = getFormattedMessage('globally.discount-price-length.validate.label');
        } else if (netUnit === null) {
            errorss['netUnit'] = getFormattedMessage('globally.require-input.validate.label');
        } else {
            isValid = true;
        }
        setErrors(errorss);
        return isValid;
    };

    const onChangePrice = (e) => {
        const {value} = e.target;
        // check if value includes a decimal point
        if (value.match(/\./g)) {
            const [, decimal] = value.split('.');
            // restrict value to only 2 decimal places
            if (decimal?.length > 2) {
                // do nothing
                return;
            }
        }
        setNetUnit(value);
    };

    const onTaxTypeChange = (obj) => {
        setTaxType(obj);
    };

    const onChangeTax = (e) => {
        const {value} = e.target ? e.target : '0.00';
        // check if value includes a decimal point
        if (value.match(/\./g)) {
            const [, decimal] = value.split('.');
            // restrict value to only 2 decimal places
            if (decimal?.length > 2) {
                // do nothing
                return;
            }
        }
        setTaxValue(value);
        setErrors('')
    };



    const onChangeDiscount = (e) => {
        const {value} = e.target ? e.target : '0.00';
        // check if value includes a decimal point
        if (value.match(/\./g)) {
            const [, decimal] = value.split('.');
            // restrict value to only 2 decimal places
            if (decimal?.length > 2) {
                // do nothing
                return;
            }
        }
        setDiscountValue(value);
        setErrors('')
    };

    const onSaleUnitChange = (newlySelectedUnit) => {
        setProductUnit(newlySelectedUnit)
        setSelectedSaleUnit(newlySelectedUnit)
    };

    // IVA de la línea. Viene del producto (o, al editar, del que se vendió).
    // Quien puede cambiar precios puede cambiarlo a mano solo para esta
    // línea (tax_override); el servidor revisa el permiso y que la tarifa
    // exista en el SRI. "Usar IVA actual del producto" (use_product_tax) lo
    // vuelve a tomar del producto, sin permiso especial.
    const originalTaxType = Number(product.original_tax_type ?? product.tax_type) === 2 ? 2 : 1;
    const originalTaxValue = Number(product.original_tax_value ?? product.tax_value ?? 0);
    const currentTaxType = Number(taxType?.value ?? taxType) === 2 ? 2 : 1;
    const currentTaxValue = Number(taxValue || 0);
    const [taxSource, setTaxSource] = useState(
        product.use_product_tax ? 'product' : product.tax_override ? 'manual' : 'original'
    );
    const taxChanged = currentTaxType !== originalTaxType || Math.abs(currentTaxValue - originalTaxValue) > 0.001;
    const productTaxType = Number(product.product_tax_type) === 2 ? 2 : 1;
    const productTaxValue = Number(product.product_tax_value || 0);
    const canUseProductTax = !!product.sale_item_id && product.product_tax_type !== undefined && (
        productTaxValue !== currentTaxValue || productTaxType !== currentTaxType
    );
    const taxLabel = (value, type) => `${Number(value || 0)}% · ${Number(type) === 2 ? 'el precio ya incluye IVA' : 'se suma al precio'}`;
    const taxRateOptions = SRI_TAX_RATES.includes(currentTaxValue)
        ? SRI_TAX_RATES
        : [...SRI_TAX_RATES, currentTaxValue].sort((a, b) => a - b);

    const setLineTax = (value, type) => {
        const option = taxTypeFilterOptions[type === 2 ? 1 : 0];
        setTaxValue(Number(value).toFixed(2));
        setTaxType({value: option.id, label: option.name});
    };

    const onUseProductTax = () => {
        setLineTax(productTaxValue, productTaxType);
        setTaxSource('product');
    };

    const onManualTaxType = (e) => {
        setLineTax(currentTaxValue, Number(e.target.value));
        setTaxSource('manual');
    };

    const onManualTaxValue = (e) => {
        setLineTax(Number(e.target.value), currentTaxType);
        setTaxSource('manual');
    };

    const onRestoreTax = () => {
        setLineTax(originalTaxValue, originalTaxType);
        setTaxSource('original');
    };

    const onSaveDetailModal = (e) => {
        e.preventDefault();
        const valid = handleValidation();
        if (valid) {
            const newProduct = product;
            newProduct.product_price = Number(netUnit);
            newProduct.fix_net_unit = Number(netUnit);
            newProduct.net_unit_price = amountBeforeTax(product);
            newProduct.tax_type = taxType.value.toString();
            newProduct.tax_value = Number(taxValue);
            newProduct.original_tax_type = originalTaxType;
            newProduct.original_tax_value = originalTaxValue;
            newProduct.use_product_tax = taxChanged && taxSource === 'product';
            newProduct.tax_override = taxChanged && taxSource !== 'product';
            newProduct.tax_amount = taxAmountMultiply(product);
            newProduct.discount_type = discountType.value.toString();
            newProduct.discount_value = Number(discountValue);
            newProduct.discount_amount = discountAmountMultiply(product);
            newProduct.sub_total = subTotalCount(product);
            if (productUnit) {
                newProduct.sale_unit = productUnit.value ? productUnit.value : productUnit;
            }
            onProductUpdateInCart(newProduct);
            setIsShowModal(false);
            setErrors('')
            updateCost(newProduct.net_unit_price = amountBeforeTax(product))
            updateTax(newProduct.tax_value = taxValue)
            updateDiscount(newProduct.discount_value = discountValue)
            updateSaleUnit(newProduct.sale_unit = productUnit.value ? productUnit.value : productUnit)
            updateSubTotal(subTotalCount(product))
        }
    };

    const clearField = () => {
        setIsShowModal(!isShowModal);
        setErrors('');
    };

    return (
        <Modal show={isShowModal} onHide={clearField} keyboard={true}>
            <Form onKeyPress={(e) => {
                if (e.key === 'Enter') {
                    onSaveDetailModal(e)
                }
            }}>
                <Modal.Header closeButton>
                    <Modal.Title>{product.name}</Modal.Title>
                </Modal.Header>
                <Modal.Body className='pb-3'>
                    <Row>
                        <div className='col-md-12 mb-5'>
                            <label className='form-label'>
                                {getFormattedMessage('product.input.product-price.label')}:
                            </label>
                            <span className='required'/>
                            <InputGroup>
                                <input type='text' name='product_price' className='form-control'
                                              onKeyPress={(event) => decimalValidate(event)}
                                              onChange={onChangePrice} value={netUnit}
                                              placeholder={placeholderText('product.input.product-price.placeholder.label')}
                                />
                                <InputGroup.Text>{frontSetting.value && frontSetting.value.currency_symbol}</InputGroup.Text>
                            </InputGroup>
                            <span
                                className='text-danger d-block fw-400 fs-small mt-2'>{errors['netUnit'] ? errors['netUnit'] : null}</span>
                        </div>
                        <div className='col-md-12 mb-5'>
                            <div className='d-flex align-items-center justify-content-between'>
                                <label className='form-label mb-2'>IVA de esta línea</label>
                                {taxChanged && (
                                    <button type='button' className='btn btn-link btn-sm p-0 mb-2' onClick={onRestoreTax}>
                                        Restaurar
                                    </button>
                                )}
                            </div>
                            <div className='d-flex gap-2'>
                                <select className='form-select' style={{maxWidth: 120}} aria-label='Porcentaje de IVA'
                                        value={currentTaxValue} onChange={onManualTaxValue} disabled={!canOverrideTax}>
                                    {taxRateOptions.map((rate) => (
                                        <option key={rate} value={rate}>{rate}%</option>
                                    ))}
                                </select>
                                <select className='form-select' aria-label='Tratamiento del IVA'
                                        value={currentTaxType} onChange={onManualTaxType} disabled={!canOverrideTax}>
                                    <option value={2}>El precio ya incluye IVA</option>
                                    <option value={1}>Se suma al precio</option>
                                </select>
                            </div>
                            <small className={`d-block mt-1 ${taxChanged ? 'text-primary' : 'text-muted'}`}>
                                {taxChanged
                                    ? (taxSource === 'product'
                                        ? 'Se usará el IVA actual del producto al guardar la venta.'
                                        : `Cambiado solo para esta línea (antes: ${taxLabel(originalTaxValue, originalTaxType)}).`)
                                    : (product.sale_item_id ? 'Así se vendió esta línea.' : 'Viene del producto.')}
                                {!canOverrideTax && ' Tu rol no puede cambiar el IVA.'}
                            </small>
                            {canUseProductTax && taxSource !== 'product' && (
                                <div className='d-flex flex-wrap align-items-center gap-2 mt-2'>
                                    <small className='text-muted'>
                                        El producto hoy tiene {taxLabel(productTaxValue, productTaxType)}.
                                    </small>
                                    <Button type='button' size='sm' variant='outline-primary' onClick={onUseProductTax}>
                                        Usar IVA actual del producto
                                    </Button>
                                </div>
                            )}
                        </div>
                        <div className='col-md-12 mb-5'>
                            <ReactSelect  title={getFormattedMessage('purchase.product-modal.select.discount-type.label')}
                                    multiLanguageOption={discountTypeFilterOptions} onChange={onDiscountTypeChange} errors={''}
                                    defaultValue={defaultDiscountType}
                                    placeholder={placeholderText("pos-sale.select.discount-type.placeholder")}
                            />
                        </div>
                        <div className='col-md-12 mb-5'>
                            <label
                                className='form-label'>{getFormattedMessage('purchase.order-item.table.discount.column.label')}:</label>
                            <span className='required'/>
                            <input type='text' name='discountValue' className='form-control'
                                          onChange={onChangeDiscount}
                                          onKeyPress={(event) => decimalValidate(event)} value={discountValue}/>
                            <span
                                className='text-danger d-block fw-400 fs-small mt-2'>{errors['discountValue'] ? errors['discountValue'] : null}</span>
                        </div>
                        {product.newItem !== '' &&
                        <div className='col-md-12 mb-5'>
                            <ReactSelect title={getFormattedMessage('product.input.sale-unit.label')}
                                         defaultValue={selectedSaleUnit} value={selectedSaleUnit}
                                         data={productSales} onChange={onSaleUnitChange} errors={''}
                                         placeholder={placeholderText("product.input.sale-unit.placeholder.label")}
                            />
                        </div>
                        }
                    </Row>
                </Modal.Body>
                <Modal.Footer children='justify-content-start' className='pt-0'>
                    <div className='d-flex'>
                        <Button className='btn btn-primary me-2' type='submit'
                                onClick={(e) => onSaveDetailModal(e)}>
                            {getFormattedMessage('globally.save-btn')}
                        </Button>
                        <Button onClick={(e) => {
                            e.stopPropagation();
                            setIsShowModal(false)
                        }}
                                type='reset' variant='light' className='btn btn-secondary'>
                            {getFormattedMessage('globally.cancel-btn')}
                        </Button>
                    </div>
                </Modal.Footer>
            </Form>
        </Modal>
    )
};

export default ProductModal;
