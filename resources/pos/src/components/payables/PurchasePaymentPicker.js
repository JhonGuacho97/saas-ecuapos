import React from 'react';
import { SourcePicker, usePaymentContext } from './payablesShared';

/**
 * «¿Cómo se pagó?» al crear una compra: ya pagada (y de dónde salió el
 * dinero) o a crédito (con fecha límite opcional). Lo a crédito aparece en
 * «Por pagar».
 */
const PurchasePaymentPicker = ({ value, onChange, total, error, termsDays = null, supplierName = '' }) => {
    const context = usePaymentContext();
    const set = (changes) => onChange({ ...value, ...changes });

    return <div className='pay-picker fin-form'>
        <div className='fin-segment'>
            <button type='button' className={value.mode === 'PAID' ? 'is-active' : ''} onClick={() => set({ mode: 'PAID' })}><i className='bi bi-check-circle' />Ya está pagada</button>
            <button type='button' className={value.mode === 'CREDIT' ? 'is-active' : ''} onClick={() => set({ mode: 'CREDIT' })}><i className='bi bi-hourglass-split' />A crédito</button>
        </div>
        {value.mode === 'PAID' && <>
            <div className='fin-label'>¿De dónde salió el dinero?</div>
            <SourcePicker context={context} value={value.source} onChange={(source) => set({ source })} amount={Number(total) || 0} />
        </>}
        {value.mode === 'CREDIT' && <label>
            <span>Pagar hasta <small>(opcional)</small></span>
            <input type='date' value={value.due_date || ''} min={context?.today || undefined} onChange={(event) => set({ due_date: event.target.value, auto_due: false })} />
            <small className='pay-hint'>{value.auto_due && value.due_date
                ? `Con el plazo de ${supplierName || 'este proveedor'}: ${termsDays} días. Puedes cambiarla.`
                : 'Queda en «Por pagar». Puedes registrar pagos parciales cuando quieras.'}</small>
        </label>}
        {error && <p className='fin-error'><i className='bi bi-exclamation-circle' />{error}</p>}
    </div>;
};

export default PurchasePaymentPicker;
