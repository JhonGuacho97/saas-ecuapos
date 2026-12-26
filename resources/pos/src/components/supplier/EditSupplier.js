import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import TopProgressBar from '../../shared/components/loaders/TopProgressBar';
import apiConfig from '../../config/apiConfig';
import SupplierForm from './SupplierForm';
import '../customer/customerShared';
import './supplierShared';

const FIELDS = ['name', 'tipo_identificacion', 'identification', 'trade_name', 'contact_name', 'email', 'phone', 'address', 'city', 'country',
    'payment_terms_days', 'bank_name', 'bank_account_type', 'bank_account_number'];

const EditSupplier = () => {
    const { id } = useParams();
    const [supplier, setSupplier] = useState(null);

    useEffect(() => {
        setSupplier(null);
        apiConfig.get(`suppliers/${id}`).then((response) => {
            const attributes = response.data.data.attributes || {};
            setSupplier({ id: Number(id), ...Object.fromEntries(FIELDS.map((key) => [key, attributes[key]])) });
        }).catch(() => setSupplier(false));
    }, [id]);

    return <MasterLayout>
        <TabTitle title='Editar proveedor' />
        {supplier === null && <TopProgressBar />}
        <div className='fin-page cus-page sup-page'>
            <div className='cus-form'>
                <Link className='cus-back' to={`/app/suppliers/detail/${id}`}><i className='bi bi-arrow-left' />Ficha del proveedor</Link>
                <div className='fin-heading'><div><h1>Editar proveedor</h1>{supplier && <p>{supplier.name}</p>}</div></div>
            </div>
            {supplier && <SupplierForm key={supplier.id} supplier={supplier} />}
            {supplier === false && <div className='cus-empty'><i className='bi bi-truck' /><h3>No encontramos este proveedor</h3></div>}
        </div>
    </MasterLayout>;
};

export default EditSupplier;
