import React, { useEffect } from 'react';
import { connect } from 'react-redux';
import { useLocation, useParams } from 'react-router-dom';
import SalesForm from './SalesForm';
import MasterLayout from '../MasterLayout';
import { editSale, fetchSale } from '../../store/action/salesAction';
import { fetchAllCustomer } from '../../store/action/customerAction';
import { fetchAllWarehouses } from '../../store/action/warehouseAction';
import { getFormattedMessage, getFormattedOptions } from '../../shared/sharedMethod';
import paymentStatus from '../../shared/option-lists/paymentStatus.json';
import paymentType from '../../shared/option-lists/paymentType.json';
import Spinner from "../../shared/components/loaders/Spinner";
import TopProgressBar from "../../shared/components/loaders/TopProgressBar";
import { saleStatusOptions } from '../../constants';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
dayjs.extend( utc );

const EditSale = ( props ) => {
    const { fetchSale, sales, customers, fetchAllCustomer, warehouses, fetchAllWarehouses, isLoading } = props;
    const { id } = useParams();
    // Desde «Mis ventas recientes» del POS se vuelve al POS al guardar.
    const fromPos = new URLSearchParams( useLocation().search ).get( 'from' ) === 'pos';

    useEffect( () => {
        fetchAllCustomer();
        fetchAllWarehouses();
        fetchSale( id );
    }, [] );

    const statusFilterOptions = getFormattedOptions( saleStatusOptions )
    const statusDefaultValue = sales.attributes && sales.attributes.status && statusFilterOptions.filter( ( option ) => option.id === sales.attributes.status )
    const selectedPayment = sales.attributes && sales.attributes.payment_status && paymentStatus.filter( ( item ) => item.value === sales.attributes.payment_status )
    const selectedPaymentType = sales.attributes && sales.attributes.payment_type && paymentType.filter( ( item ) => item.value === sales.attributes.payment_type )

    const itemsValue = sales && sales.attributes && {
        date: dayjs.utc( sales.attributes.date ).format( 'YYYY-MM-DD' ),
        warehouse_id: {
            value: sales.attributes.warehouse_id,
            label: sales.attributes.warehouse_name,
        },
        customer_id: {
            value: sales.attributes.customer_id,
            label: sales.attributes.customer_name,
        },
        tax_rate: sales.attributes.tax_rate,
        tax_amount: sales.attributes.tax_amount,
        discount: sales.attributes.discount,
        shipping: sales.attributes.shipping,
        grand_total: sales.attributes.grand_total,
        amount: sales.attributes.amount,
        sale_items: sales.attributes.sale_items.map( ( item ) => {
            const hasPresentation = !!item.product_presentation_id;
            return {
                code: item.product && item.product.code,
                name: item.product && item.product.name,
                product_unit: item.product.product_unit,
                product_id: item.product_id,
                short_name: item.sale_unit && item.sale_unit.short_name && item.sale_unit.short_name,
                stock_alert: item.product && item.product.stock_alert,
                product_price: item.product_price,
                fix_net_unit: item.product_price,
                net_unit_price: item.product_price,
                tax_type: item.tax_type,
                tax_value: item.tax_value,
                tax_amount: item.tax_amount,
                // IVA que tiene HOY el producto: si difiere del de la línea,
                // la ventana de la línea ofrece "Usar IVA actual del producto".
                product_tax_type: item.product && item.product.tax_type,
                product_tax_value: item.product && item.product.order_tax,
                discount_type: item.discount_type,
                discount_value: item.discount_value,
                discount_amount: item.discount_amount,
                isEdit: true,
                stock: item.product && item.product.stocks.filter( item => item.warehouse_id === sales.attributes.warehouse_id ),
                sub_total: item.sub_total,
                sale_unit: item.sale_unit && item.sale_unit.id && item.sale_unit.id,
                // Si la línea tiene presentación, la "cantidad" editable son las
                // presentaciones vendidas (ej. 2 six-packs), no el total de
                // unidades sueltas (12) que guarda la BD -- product_price ya
                // es el precio por presentación, así que las dos cosas tienen
                // que ir de la mano o el subtotal sale mal.
                quantity: hasPresentation ? item.presentation_quantity : item.quantity,
                product_presentation_id: item.product_presentation_id,
                presentation_equivalence: item.presentation_equivalence,
                product_presentation: item.product_presentation,
                id: item.id,
                sale_item_id: item.id,
                newItem: '',
                quantity_limit: item.product.quantity_limit
            };
        } ),
        id: sales.id,
        notes: sales.attributes.note,
        is_Partial: sales.attributes.payment_status,
        payment_status: {
            label: selectedPayment && selectedPayment[ 0 ] && selectedPayment[ 0 ].label,
            value: selectedPayment && selectedPayment[ 0 ] && selectedPayment[ 0 ].value
        },
        payment_type: {
            label: selectedPaymentType && selectedPaymentType[ 0 ] && selectedPaymentType[ 0 ].label,
            value: selectedPaymentType && selectedPaymentType[ 0 ] && selectedPaymentType[ 0 ].value
        },
        status_id: {
            label: statusDefaultValue && statusDefaultValue[ 0 ] && statusDefaultValue[ 0 ].name,
            value: statusDefaultValue && statusDefaultValue[ 0 ] && statusDefaultValue[ 0 ].id
        }
    };

    return (
        <MasterLayout>
            <TopProgressBar />
            {isLoading ? <Spinner /> :
                <SalesForm singleSale={itemsValue} id={id} customers={customers} warehouses={warehouses}
                    backTo={fromPos ? '/app/pos' : '/app/sales'} />}
        </MasterLayout>
    )
};

const mapStateToProps = ( state ) => {
    const { sales, customers, warehouses, isLoading } = state;
    return { sales, customers, warehouses, isLoading }
};

export default connect( mapStateToProps, { fetchSale, editSale, fetchAllCustomer, fetchAllWarehouses } )( EditSale );
