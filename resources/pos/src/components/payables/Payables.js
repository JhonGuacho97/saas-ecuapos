import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import TopProgressBar from '../../shared/components/loaders/TopProgressBar';
import apiConfig from '../../config/apiConfig';
import { RegisterPaymentModal, StatusBadge, VoidPaymentModal, shortDate, useMoney } from './payablesShared';
import useReadOnlyMode from '../../hooks/useReadOnlyMode';

/**
 * «Por pagar»: cuánto se le debe a cada proveedor, qué está vencido y el
 * estado de cuenta de cada uno (compras, pagos y devoluciones).
 */

const SupplierDetail = ({ supplierId, onBack, onChanged }) => {
    const money = useMoney();
    const readOnly = useReadOnlyMode();
    const [data, setData] = useState(null);
    const [modal, setModal] = useState(null);
    const load = useCallback(() => {
        apiConfig.get(`payables/suppliers/${supplierId}`).then((response) => setData(response.data)).catch(() => setData(false));
    }, [supplierId]);
    useEffect(() => { load(); }, [load]);
    const done = () => { setModal(null); load(); onChanged(); };

    if (data === false) return <div className='pay-empty'><p>No se encontró el proveedor.</p><button type='button' className='fin-btn-ghost' onClick={onBack}>Volver</button></div>;
    if (!data) return <TopProgressBar />;
    const pending = data.purchases.filter((purchase) => purchase.left > 0);
    const paid = data.purchases.filter((purchase) => purchase.left <= 0);

    return <>
        <button type='button' className='pay-back' onClick={onBack}><i className='bi bi-arrow-left' />Todos los proveedores</button>
        <section className='pay-hero'>
            <div>
                <span className='pay-kicker'>{data.supplier.name}{data.supplier.phone ? ` · ${data.supplier.phone}` : ''}</span>
                <strong>{money(data.owed)}</strong>
                <p>{data.owed > 0 ? 'Se le debe' : 'No se le debe nada'}{data.overdue > 0 && <b className='pay-red'> · {money(data.overdue)} vencido</b>}{data.credit > 0 && <b className='pay-green'> · {money(data.credit)} a tu favor</b>}</p>
            </div>
            {data.owed > 0 && !readOnly && <button type='button' className='fin-btn-primary' onClick={() => setModal({ type: 'pay' })}><i className='bi bi-cash-coin' />Registrar pago</button>}
        </section>
        {data.credit > 0 && <p className='fin-note pay-credit-note'>El saldo a favor (por pagos de más o devoluciones) se usa solo en la próxima compra a {data.supplier.name}.</p>}

        <h2 className='pay-section-title'>Compras por pagar <span>{pending.length}</span></h2>
        {pending.length === 0 ? <p className='fin-note'>Nada pendiente.</p> : <ul className='pay-rows'>
            {pending.map((purchase) => <li key={purchase.id}>
                <Link to={`/app/purchases/detail/${purchase.id}`} className='pay-row-main'>
                    <span className='pay-row-text'><b>{purchase.reference_code}</b><small>{shortDate(purchase.date)}{purchase.due_date ? ` · pagar hasta ${shortDate(purchase.due_date)}` : ''}</small></span>
                    <StatusBadge status={purchase.status} overdue={purchase.is_overdue} />
                    <span className='pay-amounts'><strong>{money(purchase.left)}</strong><small>de {money(purchase.total)}</small></span>
                </Link>
                {!readOnly && <button type='button' className='fin-btn-ghost pay-row-btn' onClick={() => setModal({ type: 'pay', purchase })}>Pagar</button>}
            </li>)}
        </ul>}

        <h2 className='pay-section-title'>Pagos <span>{data.payments.length}</span></h2>
        {data.payments.length === 0 ? <p className='fin-note'>Todavía no hay pagos registrados.</p> : <ul className='pay-list is-boxed'>
            {data.payments.map((payment) => <li key={payment.id} className={payment.voided ? 'is-voided' : ''}>
                <i className={`bi ${payment.source === 'CASH' ? 'bi-cash-stack' : payment.source === 'ACCOUNT' ? 'bi-bank' : 'bi-three-dots'}`} />
                <span><b>{payment.source_label}{payment.purchase ? ` · ${payment.purchase.reference_code}` : ''}</b>
                    <small>{shortDate(payment.date)}{payment.reference ? ` · ${payment.reference}` : ''}{payment.user ? ` · ${payment.user}` : ''}{payment.voided ? ` · anulado: ${payment.void_reason}` : ''}</small></span>
                <strong>{money(payment.amount)}</strong>
                {!payment.voided && !readOnly && <button type='button' className='pay-link' onClick={() => setModal({ type: 'void', payment })}>Anular</button>}
            </li>)}
        </ul>}

        {data.returns.length > 0 && <>
            <h2 className='pay-section-title'>Devoluciones <span>{data.returns.length}</span></h2>
            <ul className='pay-list is-boxed'>
                {data.returns.map((item) => <li key={item.id}><i className='bi bi-arrow-return-left' /><span><b>{item.reference_code}</b><small>{shortDate(item.date)} · baja lo que se debe</small></span><strong>{money(item.amount)}</strong></li>)}
            </ul>
        </>}

        {paid.length > 0 && <details className='pay-paid'>
            <summary>Compras pagadas ({paid.length})</summary>
            <ul className='pay-rows'>
                {paid.map((purchase) => <li key={purchase.id}><Link to={`/app/purchases/detail/${purchase.id}`} className='pay-row-main'>
                    <span className='pay-row-text'><b>{purchase.reference_code}</b><small>{shortDate(purchase.date)}</small></span>
                    <StatusBadge status='PAID' />
                    <span className='pay-amounts'><strong>{money(purchase.total)}</strong></span>
                </Link></li>)}
            </ul>
        </details>}

        {modal?.type === 'pay' && <RegisterPaymentModal supplier={data.supplier} purchase={modal.purchase} owed={data.owed} onClose={() => setModal(null)} onSaved={done} />}
        {modal?.type === 'void' && <VoidPaymentModal payment={modal.payment} onClose={() => setModal(null)} onSaved={done} />}
    </>;
};

const Payables = () => {
    const money = useMoney();
    const readOnly = useReadOnlyMode();
    const [params, setParams] = useSearchParams();
    const supplierId = params.get('supplier');
    const [data, setData] = useState(null);
    const [modal, setModal] = useState(null);

    const load = useCallback(() => {
        apiConfig.get('payables/overview').then((response) => setData(response.data)).catch(() => setData({ owed: 0, overdue: 0, credit: 0, suppliers: [] }));
    }, []);
    useEffect(() => { load(); }, [load]);

    return <MasterLayout>
        <TabTitle title='Por pagar' />
        <div className='fin-page pay-page'>
            <div className='fin-heading'>
                <div><h1>Por pagar</h1><p>Lo que le debes a tus proveedores y lo que ya pagaste.</p></div>
                {!readOnly && <div className='fin-actions'><Link className='fin-btn-ghost' to='/app/purchases/create'><i className='bi bi-plus-lg' />Nueva compra</Link></div>}
            </div>
            {!data && <TopProgressBar />}
            {data && (supplierId
                ? <SupplierDetail supplierId={supplierId} onBack={() => setParams({})} onChanged={load} />
                : <>
                    <section className='pay-summary'>
                        <div><span>Debes</span><strong>{money(data.owed)}</strong></div>
                        <div className={data.overdue > 0 ? 'is-red' : ''}><span>Vencido</span><strong>{money(data.overdue)}</strong></div>
                        <div className={data.credit > 0 ? 'is-green' : ''}><span>A tu favor</span><strong>{money(data.credit)}</strong></div>
                    </section>
                    {data.suppliers.length === 0 ? <div className='pay-empty'>
                        <i className='bi bi-emoji-smile' />
                        <h3>No le debes nada a nadie</h3>
                        <p>Cuando registres una compra «A crédito», aparecerá aquí con lo que falta pagar.</p>
                    </div> : <ul className='pay-rows'>
                        {data.suppliers.map((row) => <li key={row.id}>
                            <button type='button' className='pay-row-main' onClick={() => setParams({ supplier: row.id })}>
                                <span className='pay-avatar'>{row.name.trim().charAt(0).toUpperCase()}</span>
                                <span className='pay-row-text'><b>{row.name}</b><small>{row.pending_count > 0 ? `${row.pending_count} ${row.pending_count === 1 ? 'compra' : 'compras'} · desde ${shortDate(row.oldest_date)}` : 'Sin compras pendientes'}{row.next_due_date ? ` · próxima: ${shortDate(row.next_due_date)}` : ''}</small></span>
                                {row.overdue > 0 && <span className='pay-badge is-overdue'><i className='bi bi-exclamation-circle-fill' />{money(row.overdue)} vencido</span>}
                                <span className='pay-amounts'><strong>{money(row.owed)}</strong>{row.credit > 0 && <small className='pay-green'>{money(row.credit)} a favor</small>}</span>
                            </button>
                            {row.owed > 0 && !readOnly && <button type='button' className='fin-btn-ghost pay-row-btn' onClick={() => setModal({ supplier: { id: row.id, name: row.name }, owed: row.owed })}>Pagar</button>}
                        </li>)}
                    </ul>}
                </>)}
            {modal && <RegisterPaymentModal supplier={modal.supplier} owed={modal.owed} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
        </div>
    </MasterLayout>;
};

export default Payables;
