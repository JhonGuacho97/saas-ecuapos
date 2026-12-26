import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import TopProgressBar from '../../shared/components/loaders/TopProgressBar';
import apiConfig from '../../config/apiConfig';
import CustomerForm from './CustomerForm';
import './customerShared';

const FIELDS = ['name', 'email', 'phone', 'tipo_identificacion', 'identification', 'country', 'city', 'address', 'credit_enabled', 'credit_limit', 'default_payment_terms_days'];

const EditCustomer = () => {
    const { id } = useParams();
    const [customer, setCustomer] = useState(null);

    useEffect(() => {
        setCustomer(null);
        apiConfig.get(`customers/${id}`).then((response) => {
            const attributes = response.data.data.attributes || {};
            setCustomer({ id: Number(id), ...Object.fromEntries(FIELDS.map((key) => [key, attributes[key]])) });
        }).catch(() => setCustomer(false));
    }, [id]);

    return <MasterLayout>
        <TabTitle title='Editar cliente' />
        {customer === null && <TopProgressBar />}
        <div className='fin-page cus-page'>
            <div className='cus-form'>
                <Link className='cus-back' to={`/app/customers/detail/${id}`}><i className='bi bi-arrow-left' />Ficha del cliente</Link>
                <div className='fin-heading'><div><h1>Editar cliente</h1>{customer && <p>{customer.name}</p>}</div></div>
            </div>
            {customer && <CustomerForm key={customer.id} customer={customer} />}
            {customer === false && <div className='cus-empty'><i className='bi bi-person-x' /><h3>No encontramos este cliente</h3></div>}
        </div>
    </MasterLayout>;
};

export default EditCustomer;
