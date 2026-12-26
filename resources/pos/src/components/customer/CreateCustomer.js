import React from 'react';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import { Link } from 'react-router-dom';
import CustomerForm from './CustomerForm';
import './customerShared';

const CreateCustomer = () => <MasterLayout>
    <TabTitle title='Nuevo cliente' />
    <div className='fin-page cus-page'>
        <div className='cus-form'>
            <Link className='cus-back' to='/app/customers'><i className='bi bi-arrow-left' />Clientes</Link>
            <div className='fin-heading'><div><h1>Nuevo cliente</h1><p>Empieza por la cédula o el RUC: buscamos sus datos en el SRI.</p></div></div>
        </div>
        <CustomerForm />
    </div>
</MasterLayout>;

export default CreateCustomer;
