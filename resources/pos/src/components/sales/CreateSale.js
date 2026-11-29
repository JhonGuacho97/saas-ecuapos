import React, {useEffect, useState} from 'react';
import {connect} from 'react-redux';
import {useNavigate} from 'react-router-dom';
import SalesForm from './SalesForm';
import MasterLayout from '../MasterLayout';
import {addSale} from '../../store/action/salesAction';
import {fetchAllCustomer} from '../../store/action/customerAction';
import {fetchAllWarehouses} from '../../store/action/warehouseAction';
import {getFormattedMessage} from '../../shared/sharedMethod';

const CreateSale = (props) => {
    const {addSale, customers, fetchAllCustomer, warehouses, fetchAllWarehouses} = props;
    const navigate = useNavigate();
 
    useEffect(() => {
        fetchAllCustomer();
        fetchAllWarehouses();
    }, []);

    // Al guardar bien se queda en esta pantalla con el formulario limpio
    // (se vuelve a montar) y conserva la elección de factura o recibo.
    const [formKey, setFormKey] = useState(0);
    const [lastEmitir, setLastEmitir] = useState(false);

    const addSaleData = (formValue, emitirFacturaSri = false) => {
        addSale(formValue, navigate, emitirFacturaSri, () => {
            setLastEmitir(emitirFacturaSri);
            setFormKey((value) => value + 1);
            window.scrollTo(0, 0);
        });
    };

    return (
        <MasterLayout>
            <SalesForm key={formKey} addSaleData={addSaleData} customers={customers} warehouses={warehouses}
                initialEmitirFacturaSri={lastEmitir}/>
        </MasterLayout>
    )
};

const mapStateToProps = (state) => {
    const {customers, warehouses, totalRecord} = state;
    return {customers, warehouses, totalRecord}
};

export default connect(mapStateToProps, {addSale, fetchAllCustomer, fetchAllWarehouses})(CreateSale);
