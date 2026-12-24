import React from 'react';
import { useParams } from 'react-router-dom';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import ExpenseForm from './ExpenseForm';

const EditExpense = () => {
    const { id } = useParams();

    return <MasterLayout>
        <TabTitle title='Editar gasto' />
        <div className='exp-page exp-page--form'>
            <header className='exp-form-heading'><h1>Editar gasto</h1></header>
            <ExpenseForm expenseId={id} />
        </div>
    </MasterLayout>;
};

export default EditExpense;
