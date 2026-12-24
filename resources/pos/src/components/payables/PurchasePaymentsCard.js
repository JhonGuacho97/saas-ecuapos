import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import { toastType } from '../../constants';
import useReadOnlyMode from '../../hooks/useReadOnlyMode';
import { PayModal, RegisterPaymentModal, StatusBadge, VoidPaymentModal, apiMessage, shortDate, useMoney } from './payablesShared';

/**
 * El pago de una compra en su detalle: cuánto se pagó, cuánto falta, sus
 * pagos y «Registrar pago». Una compra anterior a Finanzas se puede marcar
 * «por pagar» si en realidad se debe.
 */
const PurchasePaymentsCard = ({ purchaseId }) => {
    const dispatch = useDispatch();
    const money = useMoney();
    const readOnly = useReadOnlyMode();
    const [info, setInfo] = useState(null);
    const [modal, setModal] = useState(null);
    const [dueDate, setDueDate] = useState('');
    const [busy, setBusy] = useState(false);

    const load = useCallback(() => {
        apiConfig.get(`purchases/${purchaseId}/payment-info`)
            .then((response) => setInfo(response.data))
            .catch(() => setInfo(null));
    }, [purchaseId]);
    useEffect(() => { load(); }, [load]);

    if (!info) return null;
    const done = () => { setModal(null); load(); };

    const markPayable = (event) => {
        event.preventDefault();
        setBusy(true);
        apiConfig.post(`purchases/${purchaseId}/mark-payable`, { due_date: dueDate || null })
            .then(() => { dispatch(addToast({ text: 'La compra quedó en «Por pagar».' })); setBusy(false); done(); })
            .catch((failure) => { dispatch(addToast({ text: apiMessage(failure, 'No se pudo cambiar.'), type: toastType.ERROR })); setBusy(false); });
    };

    if (!info.tracked) {
        return <section className='pay-card'>
            <div className='pay-card-head'>
                <div><span className='pay-kicker'>Pago</span><h3>{info.status === 'LEGACY' ? 'Registrada antes de Finanzas' : 'Sin registro de pago'}</h3>
                    <p>Se da por pagada y no aparece en «Por pagar». Si en realidad se le debe al proveedor, márcala.</p></div>
                {!readOnly && <button type='button' className='fin-btn-ghost' onClick={() => setModal({ type: 'mark' })}><i className='bi bi-hourglass-split' />Marcar por pagar</button>}
            </div>
            {modal?.type === 'mark' && <PayModal title='Marcar por pagar' icon='bi-hourglass-split' onClose={() => setModal(null)} busy={busy}>
                <form className='fin-form' onSubmit={markPayable}>
                    <p className='pay-owed'><span>Se le deben <strong>{money(info.total)}</strong> a {info.supplier?.name}</span><small>Si ya tiene pagos o devoluciones a favor, se descuentan solos.</small></p>
                    <label><span>Pagar hasta <small>(opcional)</small></span><input type='date' value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label>
                    <footer>
                        <button type='button' className='fin-btn-ghost' onClick={() => setModal(null)} disabled={busy}>Cancelar</button>
                        <button type='submit' className='fin-btn-primary' disabled={busy}>Marcar por pagar</button>
                    </footer>
                </form>
            </PayModal>}
        </section>;
    }

    const progress = info.total > 0 ? Math.min(100, (info.paid / info.total) * 100) : 100;
    return <section className='pay-card'>
        <div className='pay-card-head'>
            <div>
                <span className='pay-kicker'>Pago <StatusBadge status={info.status} overdue={info.is_overdue} /></span>
                <h3>{info.left > 0 ? <>Falta <strong>{money(info.left)}</strong></> : 'Pagada por completo'}</h3>
                <p>Pagado {money(info.paid)} de {money(info.total)}{info.due_date && info.left > 0 ? ` · pagar hasta el ${shortDate(info.due_date)}` : ''}</p>
            </div>
            {info.left > 0 && !readOnly && <button type='button' className='fin-btn-primary' onClick={() => setModal({ type: 'pay' })}><i className='bi bi-cash-coin' />Registrar pago</button>}
        </div>
        <div className='pay-progress'><span style={{ width: `${progress}%` }} /></div>
        {info.payments.length > 0 && <ul className='pay-list'>
            {info.payments.map((payment) => <li key={payment.id} className={payment.voided ? 'is-voided' : ''}>
                <i className={`bi ${payment.source === 'CASH' ? 'bi-cash-stack' : payment.source === 'ACCOUNT' ? 'bi-bank' : 'bi-three-dots'}`} />
                <span><b>{payment.source_label}</b><small>{shortDate(payment.date)}{payment.reference ? ` · ${payment.reference}` : ''}{payment.voided ? ` · anulado: ${payment.void_reason}` : ''}</small></span>
                <strong>{money(payment.amount)}</strong>
                {!payment.voided && !readOnly && <button type='button' className='pay-link' onClick={() => setModal({ type: 'void', payment })}>Anular</button>}
            </li>)}
        </ul>}
        {info.paid > info.payments.filter((payment) => !payment.voided).reduce((sum, payment) => sum + payment.amount, 0) + 0.004 && <p className='fin-note'>Parte se cubrió con devoluciones, saldo a favor o pagos generales a {info.supplier?.name}.</p>}
        <Link className='pay-more' to={`/app/payables?supplier=${info.supplier?.id}`}>Ver todo lo de {info.supplier?.name} <i className='bi bi-arrow-right' /></Link>
        {modal?.type === 'pay' && <RegisterPaymentModal supplier={info.supplier} purchase={{ id: info.id, reference_code: info.reference_code, left: info.left }} owed={info.supplier_owed} onClose={() => setModal(null)} onSaved={done} />}
        {modal?.type === 'void' && <VoidPaymentModal payment={modal.payment} onClose={() => setModal(null)} onSaved={done} />}
    </section>;
};

export default PurchasePaymentsCard;
