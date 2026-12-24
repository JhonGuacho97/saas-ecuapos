import React from 'react';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import ExpenseForm from './ExpenseForm';

const CreateExpense = () => (
    <MasterLayout>
        <TabTitle title='Nuevo gasto' />
        <div className='exp-page exp-page--form'>
            <header className='exp-form-heading'><h1>Nuevo gasto</h1></header>
            <ExpenseForm />
        </div>
    </MasterLayout>
);

export default CreateExpense;
