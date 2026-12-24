import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDispatch, useSelector } from 'react-redux';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import { toastType } from '../../constants';
import '../finances/finances.scss';
import './payables.scss';

/**
 * Piezas comunes de «Por pagar»: el formato de dinero, el modal, el
 * selector «¿de dónde sale el dinero?», registrar y anular pagos.
 */

export const PAYMENT_STATUS = {
    PAID: { label: 'Pagada', tone: 'is-paid', icon: 'bi-check-circle-fill' },
    PARTIAL: { label: 'Pago parcial', tone: 'is-partial', icon: 'bi-circle-half' },
    UNPAID: { label: 'Por pagar', tone: 'is-unpaid', icon: 'bi-clock-fill' },
    LEGACY: { label: 'Antes de Finanzas', tone: 'is-legacy', icon: 'bi-archive' },
};

export const useMoney = () => {
    const currency = useSelector((state) => state.frontSetting?.value?.currency_symbol || '$');
    return (value) => `${Number(value || 0) < 0 ? '−' : ''}${currency}${Math.abs(Number(value || 0)).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export const parseAmount = (value) => {
    const number = Number(String(value || '').replace(',', '.'));
    return Number.isFinite(number) ? number : 0;
};

export const apiMessage = (error, fallback) => {
    const errors = error?.response?.data?.errors;
    return errors ? Object.values(errors).flat()[0] : (error?.response?.data?.message || fallback);
};

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);
export const shortDate = (iso) => {
    if (!iso) return '';
    const [y, m, d] = String(iso).split('-').map(Number);
    return capitalize(new Date(y, m - 1, d).toLocaleDateString('es-EC', { day: 'numeric', month: 'short', year: 'numeric' }));
};

export const PayModal = ({ title, icon, onClose, busy, children }) => createPortal(
    <div className='fin-backdrop' onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
        <section className='fin-modal' role='dialog' aria-modal='true' aria-label={title}>
            <header><span><i className={`bi ${icon}`} />{title}</span><button type='button' className='fin-close' onClick={onClose} disabled={busy} aria-label='Cerrar'><i className='bi bi-x-lg' /></button></header>
            {children}
        </section>
    </div>, document.body);

/** De dónde puede salir el dinero: la caja abierta del usuario, las cuentas de Finanzas u otro medio. */
export const usePaymentContext = () => {
    const [context, setContext] = useState(null);
    useEffect(() => {
        let alive = true;
        apiConfig.get('payables/payment-context')
            .then((response) => alive && setContext(response.data))
            .catch(() => alive && setContext({ open_cash: null, accounts: [], today: null }));
        return () => { alive = false; };
    }, []);
    return context;
};

export const SourcePicker = ({ context, value, onChange, amount }) => {
    const money = useMoney();
    if (!context) return <p className='fin-note'>Cargando…</p>;
    const options = [];
    if (context.open_cash) {
        options.push({ value: 'cash', icon: 'bi-cash-stack', label: `Caja abierta · ${context.open_cash.name}`, hint: `Saldo ${money(context.open_cash.balance)}`, balance: context.open_cash.balance });
    }
    (context.accounts || []).forEach((account) => options.push({
        value: `account:${account.id}`, icon: account.type === 'BANK' ? 'bi-bank' : account.type === 'DIGITAL' ? 'bi-phone' : 'bi-wallet2',
        label: account.name, hint: `Saldo ${money(account.balance)}`, balance: account.balance,
    }));
    options.push({ value: 'other', icon: 'bi-three-dots', label: 'Otro medio', hint: 'No mueve caja ni cuentas' });
    const selected = options.find((option) => option.value === value);
    const short = selected && selected.balance !== undefined && amount > Number(selected.balance) + 0.004;

    return <>
        <div className='fin-picks'>
            {options.map((option) => (
                <button key={option.value} type='button' className={value === option.value ? 'is-active' : ''} onClick={() => onChange(option.value)}>
                    <i className={`bi ${option.icon}`} />
                    <span>{option.label}<small>{option.hint}</small></span>
                </button>
            ))}
        </div>
        {short && <p className='fin-warning'><i className='bi bi-exclamation-triangle' />No alcanza: tiene {money(selected.balance)}.</p>}
    </>;
};

/** Registrar un pago a un proveedor, de una compra o a su deuda en general. */
export const RegisterPaymentModal = ({ supplier, purchase, owed, onClose, onSaved }) => {
    const dispatch = useDispatch();
    const money = useMoney();
    const context = usePaymentContext();
    const suggested = purchase ? purchase.left : owed;
    const [form, setForm] = useState({ amount: suggested ? Number(suggested).toFixed(2) : '', source: '', date: '', reference: '' });
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event?.target ? event.target.value : event }));
    const amount = parseAmount(form.amount);

    useEffect(() => {
        if (context?.today && !form.date) setForm((current) => ({ ...current, date: context.today }));
    }, [context]);

    const submit = (event) => {
        event.preventDefault();
        if (amount <= 0) return setError('Escribe el monto.');
        if (amount > Number(owed) + 0.004) return setError(`A ${supplier.name} se le debe ${money(owed)}; no puedes pagar más.`);
        if (!form.source) return setError('Elige de dónde sale el dinero.');
        setBusy(true);
        setError('');
        apiConfig.post('payables/payments', {
            supplier_id: supplier.id,
            purchase_id: purchase?.id || null,
            amount,
            source: form.source,
            date: form.source === 'cash' ? null : form.date,
            reference: form.reference || null,
        }).then(() => {
            dispatch(addToast({ text: `Pago de ${money(amount)} a ${supplier.name} registrado.` }));
            onSaved();
        }).catch((failure) => {
            setError(apiMessage(failure, 'No se pudo registrar el pago.'));
            setBusy(false);
        });
    };

    return <PayModal title={`Pagar a ${supplier.name}`} icon='bi-cash-coin' onClose={onClose} busy={busy}>
        <form className='fin-form' onSubmit={submit}>
            <p className='pay-owed'>
                <span>{purchase ? <>Compra {purchase.reference_code}: falta <strong>{money(purchase.left)}</strong></> : <>Se le debe <strong>{money(owed)}</strong></>}</span>
                {purchase && Number(owed) > Number(purchase.left) + 0.004 && <small>En total se le debe {money(owed)}; lo que pagues de más cubre sus otras compras, de la más antigua a la más nueva.</small>}
            </p>
            <label><span>Monto</span>
                <div className='fin-amount is-big'><span>$</span><input inputMode='decimal' value={form.amount} onChange={set('amount')} autoFocus /></div>
            </label>
            <div className='fin-label'>¿De dónde sale el dinero?</div>
            <SourcePicker context={context} value={form.source} onChange={set('source')} amount={amount} />
            <div className='fin-grid'>
                {form.source !== 'cash' && <label><span>Fecha</span><input type='date' value={form.date} max={context?.today || undefined} onChange={set('date')} /></label>}
                <label><span>Referencia <small>(opcional)</small></span><input type='text' maxLength={100} value={form.reference} onChange={set('reference')} placeholder='N.º de transferencia o recibo' /></label>
            </div>
            {form.source === 'cash' && <p className='fin-note'>Sale hoy de tu caja como «Pago a proveedor».</p>}
            {error && <p className='fin-error'><i className='bi bi-exclamation-circle' />{error}</p>}
            <footer>
                <button type='button' className='fin-btn-ghost' onClick={onClose} disabled={busy}>Cancelar</button>
                <button type='submit' className='fin-btn-primary' disabled={busy}>{busy ? 'Guardando…' : 'Registrar pago'}</button>
            </footer>
        </form>
    </PayModal>;
};

export const VoidPaymentModal = ({ payment, onClose, onSaved }) => {
    const dispatch = useDispatch();
    const money = useMoney();
    const [reason, setReason] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const submit = (event) => {
        event.preventDefault();
        if (reason.trim().length < 3) return setError('Escribe por qué se anula el pago.');
        setBusy(true);
        apiConfig.post(`payables/payments/${payment.id}/void`, { reason: reason.trim() })
            .then(() => { dispatch(addToast({ text: 'Pago anulado.' })); onSaved(); })
            .catch((failure) => { setError(apiMessage(failure, 'No se pudo anular el pago.')); setBusy(false); });
    };
    const returns = payment.source === 'CASH' ? 'El dinero vuelve a la caja si sigue abierta.' : payment.source === 'ACCOUNT' ? `El dinero vuelve a ${payment.source_label}.` : 'No mueve caja ni cuentas.';

    return <PayModal title='Anular pago' icon='bi-x-circle' onClose={onClose} busy={busy}>
        <form className='fin-form' onSubmit={submit}>
            <p className='pay-owed'><span>Pago de <strong>{money(payment.amount)}</strong> del {shortDate(payment.date)}</span><small>{returns} Lo que cubría vuelve a quedar por pagar.</small></p>
            <label><span>Motivo</span><input type='text' maxLength={255} value={reason} onChange={(event) => setReason(event.target.value)} placeholder='Ej. se registró dos veces' autoFocus /></label>
            {error && <p className='fin-error'><i className='bi bi-exclamation-circle' />{error}</p>}
            <footer>
                <button type='button' className='fin-btn-ghost' onClick={onClose} disabled={busy}>Cancelar</button>
                <button type='submit' className='fin-btn-danger' disabled={busy}>{busy ? 'Anulando…' : 'Anular pago'}</button>
            </footer>
        </form>
    </PayModal>;
};

export const StatusBadge = ({ status, overdue }) => {
    const info = PAYMENT_STATUS[status];
    if (!info) return null;
    return <span className={`pay-badge ${overdue ? 'is-overdue' : info.tone}`}><i className={`bi ${overdue ? 'bi-exclamation-circle-fill' : info.icon}`} />{overdue ? 'Vencida' : info.label}</span>;
};
