import React from 'react';
import { Link } from 'react-router-dom';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import SupplierForm from './SupplierForm';
import '../customer/customerShared';
import './supplierShared';

const CreateSupplier = () => <MasterLayout>
    <TabTitle title='Nuevo proveedor' />
    <div className='fin-page cus-page sup-page'>
        <div className='cus-form'>
            <Link className='cus-back' to='/app/suppliers'><i className='bi bi-arrow-left' />Proveedores</Link>
            <div className='fin-heading'><div><h1>Nuevo proveedor</h1><p>Escribe el RUC: traemos la razón social y la dirección del SRI.</p></div></div>
        </div>
        <SupplierForm />
    </div>
</MasterLayout>;

export default CreateSupplier;
