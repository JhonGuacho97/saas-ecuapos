import React, { useEffect, useState } from 'react';
import apiConfig from '../../config/apiConfig';

// «Cobro» de editar venta: cambia la forma de pago y el monto de cada
// cobro, agrega o quita cobros. Lo que el servidor marca como bloqueado
// (caja cerrada, transferencia conciliada, factura autorizada) se muestra
// pero no se puede tocar.
export const PAYMENT_METHODS = [
    { value: 1, label: 'Efectivo', icon: 'bi-cash-coin' },
    { value: 3, label: 'Transferencia', icon: 'bi-bank' },
    { value: 2, label: 'Cheque', icon: 'bi-postcard' },
    { value: 4, label: 'Otro', icon: 'bi-three-dots' },
];

const round2 = (value) => Math.round(Number(value || 0) * 100) / 100;
let tempId = 0;

const SalePaymentsEditor = ({ saleId, grandTotal, currency = '$', onChange }) => {
    const [state, setState] = useState({ loading: true, error: null, lockedReason: null, credited: 0, lines: [] });

    useEffect(() => {
        let active = true;
        apiConfig.get(`sales/${saleId}/payment-lines`)
            .then((response) => {
                if (!active) return;
                const data = response.data.data || {};
                const lines = (data.lines || []).map((line) => ({ ...line, key: `p${line.id}`, amount: String(line.amount) }));
                setState({ loading: false, error: null, lockedReason: data.locked_reason, credited: Number(data.credited_amount || 0), lines });
            })
            .catch((error) => active && setState((current) => ({
                ...current, loading: false, error: error?.response?.data?.message || 'No se pudieron cargar los cobros.',
            })));
        return () => { active = false; };
    }, [saleId]);

    useEffect(() => {
        if (state.loading || state.error) {
            onChange(null);
            return;
        }
        onChange({ locked: Boolean(state.lockedReason), credited: state.credited, lines: state.lines });
    }, [state]);

    const money = (value) => `${currency}${round2(value).toFixed(2)}`;
    const editable = !state.loading && !state.error && !state.lockedReason;
    const paid = round2(state.lines.reduce((sum, line) => sum + Number(line.amount || 0), 0));
    const balance = round2(Number(grandTotal || 0) - state.credited - paid);

    const updateLine = (key, changes) => setState((current) => ({
        ...current,
        lines: current.lines.map((line) => (line.key === key ? { ...line, ...changes } : line)),
    }));
    const removeLine = (key) => setState((current) => ({ ...current, lines: current.lines.filter((line) => line.key !== key) }));
    const addLine = () => setState((current) => ({
        ...current,
        lines: [...current.lines, {
            id: null, key: `n${++tempId}`, payment_type: 1, reference: '', locked_reason: null,
            amount: balance > 0 ? balance.toFixed(2) : '',
        }],
    }));

    return (
        <div className='sale-pay-edit'>
            <div className='sale-desk__pay-row'>
                <h2>Cobro</h2>
                {!state.loading && !state.error && (
                    <div className='sale-pay-edit__totals'>
                        <span>Cobrado <b>{money(paid)}</b></span>
                        {state.credited > 0 && <span>Notas de crédito <b>{money(state.credited)}</b></span>}
                        <span className={balance > 0.004 ? 'is-due' : balance < -0.004 ? 'is-over' : 'is-ok'}>
                            {balance < -0.004 ? 'Excede' : 'Saldo'} <b>{money(Math.abs(balance))}</b>
                        </span>
                    </div>
                )}
            </div>

            {state.loading && <p className='sale-desk__pay-note'><i className='bi bi-arrow-repeat' /> Cargando cobros…</p>}
            {state.error && <p className='sale-pay-edit__notice is-error'><i className='bi bi-exclamation-triangle' /> {state.error}</p>}
            {state.lockedReason && <p className='sale-pay-edit__notice'><i className='bi bi-lock' /> {state.lockedReason}</p>}

            {!state.loading && !state.error && (
                <div className='sale-pay-edit__lines'>
                    {state.lines.length === 0 && (
                        <p className='sale-desk__pay-note'><i className='bi bi-journal-text' /> Sin cobros: el saldo queda en cuentas por cobrar.</p>
                    )}
                    {state.lines.map((line) => {
                        const locked = !editable || Boolean(line.locked_reason);
                        return (
                            <div key={line.key} className={`sale-pay-edit__line ${locked ? 'is-locked' : ''}`}>
                                <div className='sale-pay-edit__methods' role='radiogroup' aria-label='Forma de pago'>
                                    {PAYMENT_METHODS.map((method) => (
                                        <button key={method.value} type='button' role='radio' disabled={locked}
                                            aria-checked={Number(line.payment_type) === method.value}
                                            className={Number(line.payment_type) === method.value ? 'is-active' : ''}
                                            onClick={() => updateLine(line.key, { payment_type: method.value })}>
                                            <i className={`bi ${method.icon}`} /> {method.label}
                                        </button>
                                    ))}
                                </div>
                                <div className='sale-pay-edit__fields'>
                                    <label className='sale-pay-edit__amount'>
                                        <span>{currency}</span>
                                        <input className='form-control' type='number' min='0.01' step='0.01' inputMode='decimal'
                                            value={line.amount} disabled={locked} aria-label='Monto del cobro'
                                            onChange={(e) => updateLine(line.key, { amount: e.target.value })} />
                                    </label>
                                    {Number(line.payment_type) === 3 && (
                                        <input className='form-control sale-pay-edit__reference' type='text' maxLength={120}
                                            value={line.reference || ''} disabled={locked} placeholder='Referencia (opcional)'
                                            aria-label='Referencia de la transferencia'
                                            onChange={(e) => updateLine(line.key, { reference: e.target.value })} />
                                    )}
                                    {locked ? (
                                        <span className='sale-pay-edit__lock' title={line.locked_reason || state.lockedReason || ''}>
                                            <i className='bi bi-lock' />
                                        </span>
                                    ) : (
                                        <button type='button' className='sale-pay-edit__remove' title='Quitar cobro' aria-label='Quitar cobro'
                                            onClick={() => removeLine(line.key)}>
                                            <i className='bi bi-trash3' />
                                        </button>
                                    )}
                                </div>
                                {line.locked_reason && <small className='sale-pay-edit__why'>{line.locked_reason}</small>}
                            </div>
                        );
                    })}
                    {editable && (
                        <button type='button' className='sale-desk__link' onClick={addLine}>
                            <i className='bi bi-plus-lg' /> Agregar cobro
                        </button>
                    )}
                </div>
            )}
        </div>
    );
};

export default SalePaymentsEditor;
