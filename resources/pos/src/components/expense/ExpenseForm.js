import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, useNavigate } from 'react-router-dom';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import { toastType } from '../../constants';
import ChipPicker from '../../shared/components/chip-picker/ChipPicker';
import useReadOnlyMode, { READ_ONLY_MESSAGE } from '../../hooks/useReadOnlyMode';
import './expenses.scss';

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const today = () => isoDate(new Date());
const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return isoDate(d); };
const normalize = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const parseAmount = (value) => Number(String(value || '').replace(',', '.'));

const apiError = (error, fallback) => {
    const data = error?.response?.data;
    const errors = data?.errors;
    return new Error(errors ? Object.values(errors).flat()[0] : (data?.message || fallback));
};

/**
 * Crear o editar un gasto. El monto va primero; la categoría se elige con
 * botones (y se puede crear ahí mismo); la descripción es opcional; el
 * almacén solo se pregunta si hay más de uno; y queda a la vista de dónde
 * salió el dinero.
 */
const ExpenseForm = ({ expenseId }) => {
    const dispatch = useDispatch();
    const navigate = useNavigate();
    const isEdit = Boolean(expenseId);
    const currency = useSelector((state) => state.frontSetting?.value?.currency_symbol || '$');
    const permissions = useSelector((state) => Array.isArray(state.config) ? state.config : []);
    const canCreateCategory = permissions.includes('manage_expense_categories');
    const amountRef = useRef(null);
    const readOnly = useReadOnlyMode();

    const [context, setContext] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [locked, setLocked] = useState(false);
    const [amount, setAmount] = useState('');
    const [category, setCategory] = useState(null);
    const [title, setTitle] = useState('');
    const [date, setDate] = useState(today());
    const [showOtherDate, setShowOtherDate] = useState(false);
    const [warehouseId, setWarehouseId] = useState(null);
    const [payFrom, setPayFrom] = useState('cash');
    const [paidFromAccount, setPaidFromAccount] = useState(null);
    const [details, setDetails] = useState('');
    const [showDetails, setShowDetails] = useState(false);
    const [error, setError] = useState('');

    const money = (value) => `${currency}${Number(value || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    const loadContext = async () => {
        const { data } = await apiConfig.get('expenses/form-context');
        setContext(data);
        return data;
    };

    useEffect(() => {
        let active = true;
        (async () => {
            try {
                const data = await loadContext();
                if (!active) return;
                if (isEdit) {
                    const response = await apiConfig.get(`expenses/${expenseId}`);
                    const attributes = response.data?.data?.attributes || {};
                    if (!active) return;
                    setLocked(Boolean(attributes.cash_movement_id || attributes.voided_at));
                    setAmount(attributes.amount != null ? String(Number(attributes.amount)).replace('.', ',') : '');
                    setCategory(attributes.expense_category_id ? { value: attributes.expense_category_id, label: attributes.expense_category_name } : null);
                    setTitle(attributes.title === attributes.expense_category_name ? '' : (attributes.title || ''));
                    const savedDate = String(attributes.date || '').slice(0, 10) || today();
                    setDate(savedDate);
                    setShowOtherDate(![today(), yesterday()].includes(savedDate));
                    setWarehouseId(attributes.warehouse_id);
                    setDetails(attributes.details || '');
                    setShowDetails(Boolean(attributes.details));
                    setPaidFromAccount(attributes.paid_from_account_name || null);
                } else {
                    setWarehouseId(data.default_warehouse_id);
                    const hasCash = (data.open_cash || []).some((cash) => cash.warehouse_id === data.default_warehouse_id);
                    setPayFrom(hasCash ? 'cash' : 'other');
                }
            } catch (err) {
                dispatch(addToast({ text: apiError(err, 'No se pudo cargar el formulario.').message, type: toastType.ERROR }));
            } finally {
                if (active) setLoading(false);
            }
        })();
        return () => { active = false; };
    }, [expenseId]);

    useEffect(() => { if (!loading && !locked) amountRef.current?.focus(); }, [loading, locked]);

    const categoryOptions = useMemo(() => (context?.categories || []).map((item) => ({ value: item.id, label: item.name, count: item.count })), [context]);
    const warehouses = context?.warehouses || [];
    const openCash = (context?.open_cash || []).find((cash) => cash.warehouse_id === warehouseId);
    const amountNumber = parseAmount(amount);
    const exceedsCash = payFrom === 'cash' && openCash && amountNumber > Number(openCash.balance);
    const financeAccounts = context?.finance_accounts || [];
    const payAccount = financeAccounts.find((account) => payFrom === `account:${account.id}`);
    const exceedsAccount = payAccount && amountNumber > Number(payAccount.balance);

    const suggestions = useMemo(() => {
        if (!category) return [];
        const typed = normalize(title);
        return (context?.recent_titles || [])
            .filter((item) => item.expense_category_id === category.value)
            .map((item) => item.title)
            .filter((item) => normalize(item) !== normalize(category.label) && normalize(item) !== typed && (!typed || normalize(item).includes(typed)))
            .slice(0, 4);
    }, [context, category, title]);

    const changeWarehouse = (id) => {
        setWarehouseId(id);
        if (!isEdit) setPayFrom((context?.open_cash || []).some((cash) => cash.warehouse_id === id) ? 'cash' : 'other');
    };

    const createCategory = async (name) => {
        const formData = new FormData();
        formData.append('name', name);
        let created;
        try {
            const { data } = await apiConfig.post('expense-categories', formData);
            created = { value: Number(data.data.id), label: data.data.attributes.name, count: 0 };
        } catch (err) {
            throw apiError(err, 'No se pudo crear la categoría.');
        }
        setContext((current) => ({ ...current, categories: [...(current?.categories || []), { id: created.value, name: created.label, count: 0 }] }));
        return created;
    };

    const validate = () => {
        if (!(amountNumber > 0)) return '¿Cuánto gastaste? Escribe un monto mayor a cero.';
        if (!category) return 'Elige en qué se gastó.';
        if (!warehouseId) return 'Elige el almacén.';
        if (!date) return 'Elige la fecha.';
        if (exceedsCash) return `El gasto supera el efectivo en caja (${money(openCash.balance)}).`;
        return '';
    };

    const resetForAnother = async () => {
        setAmount('');
        setTitle('');
        setDetails('');
        setShowDetails(false);
        try { await loadContext(); } catch (err) { /* el formulario sigue usable */ }
        amountRef.current?.focus();
    };

    const submit = async (another = false) => {
        const message = validate();
        setError(message);
        if (message) return;
        setSaving(true);
        const payload = {
            date,
            title: title.trim(),
            warehouse_id: warehouseId,
            expense_category_id: category.value,
            amount: amountNumber,
            details: showDetails ? details.trim() : (details || ''),
        };
        try {
            if (isEdit) {
                await apiConfig.put(`expenses/${expenseId}`, payload);
                dispatch(addToast({ text: 'Gasto actualizado.' }));
                navigate('/app/expenses');
            } else {
                await apiConfig.post('expenses', { ...payload, paid_from_cash: payFrom === 'cash' && Boolean(openCash), ...(payAccount ? { finance_account_id: payAccount.id } : {}) });
                dispatch(addToast({ text: payAccount ? `Gasto de ${money(amountNumber)} registrado y descontado de ${payAccount.name}.` : `Gasto de ${money(amountNumber)} registrado.` }));
                if (another) await resetForAnother();
                else navigate('/app/expenses');
            }
        } catch (err) {
            setError(apiError(err, 'No se pudo guardar el gasto.').message);
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return <div className='exp-form-card exp-form-loading'><span className='spinner-border spinner-border-sm' /> Cargando…</div>;
    }

    if (readOnly) {
        return <div className='exp-form-card exp-locked'>
            <i className='bi bi-lock' />
            <h2>Modo consulta</h2>
            <p>{READ_ONLY_MESSAGE}</p>
            <div><Link className='exp-btn-ghost' to='/app/expenses'>Volver a gastos</Link></div>
        </div>;
    }

    if (locked) {
        return <div className='exp-form-card exp-locked'>
            <i className='bi bi-lock' />
            <h2>Este gasto se pagó desde la caja</h2>
            <p>Ya quedó registrado en el libro de caja, por eso no se puede editar. Si hubo un error, registra una reversión en Caja y vuelve a crear el gasto.</p>
            <div><Link className='exp-btn-primary' to='/app/cash-control'>Ir a Caja</Link><Link className='exp-btn-ghost' to='/app/expenses'>Volver a gastos</Link></div>
        </div>;
    }

    return <form className='exp-form-card' onSubmit={(event) => { event.preventDefault(); submit(false); }} noValidate>
        <section className='exp-field'>
            <label htmlFor='expense-amount' className='exp-label'>¿Cuánto gastaste?</label>
            <div className={`exp-amount${error && !(amountNumber > 0) ? ' has-error' : ''}`}>
                <span>{currency}</span>
                <input id='expense-amount' ref={amountRef} inputMode='decimal' autoComplete='off' placeholder='0,00'
                    value={amount} onChange={(event) => { setAmount(event.target.value.replace(/[^0-9.,]/g, '')); setError(''); }} />
            </div>
        </section>

        <section className='exp-field'>
            <span className='exp-label'>¿En qué?</span>
            <ChipPicker
                options={categoryOptions}
                value={category}
                onChange={(option) => { setCategory(option); setError(''); }}
                onCreate={canCreateCategory ? createCategory : undefined}
                limit={8}
                searchPlaceholder='Buscar categoría'
                createLabel='Nueva categoría'
                emptyText={canCreateCategory ? 'Crea tu primera categoría, por ejemplo «Arriendo» o «Transporte».' : 'Todavía no hay categorías de gastos.'}
                ariaLabel='Categoría del gasto'
            />
        </section>

        <section className='exp-field'>
            <label htmlFor='expense-title' className='exp-label'>Descripción <small>(opcional)</small></label>
            <input id='expense-title' className='exp-input' maxLength={255} value={title} onChange={(event) => setTitle(event.target.value)}
                placeholder={category ? `Si lo dejas vacío, queda «${category.label}»` : 'Ej. Sábado y domingo, funda de basura…'} />
            {suggestions.length > 0 && <div className='exp-suggestions'>
                <span>Usadas antes:</span>
                {suggestions.map((item) => <button type='button' key={item} onClick={() => setTitle(item)}>{item}</button>)}
            </div>}
            {!showDetails
                ? <button type='button' className='exp-link' onClick={() => setShowDetails(true)}>+ Agregar una nota</button>
                : <textarea className='exp-input exp-notes' rows={2} value={details} onChange={(event) => setDetails(event.target.value)} placeholder='Nota interna (opcional)' />}
        </section>

        <section className='exp-field'>
            <span className='exp-label'>Fecha</span>
            <div className='exp-segment'>
                <button type='button' className={!showOtherDate && date === today() ? 'is-active' : ''} onClick={() => { setDate(today()); setShowOtherDate(false); }}>Hoy</button>
                <button type='button' className={!showOtherDate && date === yesterday() ? 'is-active' : ''} onClick={() => { setDate(yesterday()); setShowOtherDate(false); }}>Ayer</button>
                <button type='button' className={showOtherDate ? 'is-active' : ''} onClick={() => setShowOtherDate(true)}><i className='bi bi-calendar3' /> Otra</button>
                {showOtherDate && <input type='date' className='exp-input exp-date' value={date} max={today()} onChange={(event) => setDate(event.target.value)} aria-label='Fecha del gasto' />}
            </div>
        </section>

        {warehouses.length > 1 && <section className='exp-field'>
            <span className='exp-label'>Almacén</span>
            <div className='exp-segment is-wrap'>
                {warehouses.map((warehouse) => <button type='button' key={warehouse.id} className={warehouseId === warehouse.id ? 'is-active' : ''} onClick={() => changeWarehouse(warehouse.id)}>{warehouse.name}</button>)}
            </div>
        </section>}

        {isEdit && paidFromAccount && <p className='exp-hint'><i className='bi bi-bank' /> Pagado desde {paidFromAccount}. Si cambias el monto o la fecha, la cuenta se actualiza.</p>}

        {!isEdit && <section className='exp-field'>
            <span className='exp-label'>¿De dónde salió el dinero?</span>
            <div className='exp-pay'>
                <button type='button' className={payFrom === 'cash' ? 'is-active' : ''} disabled={!openCash} onClick={() => setPayFrom('cash')}>
                    <i className='bi bi-cash-stack' />
                    <span><strong>De la caja abierta</strong><small>{openCash ? `Hay ${money(openCash.balance)} en caja. Se descuenta y queda en el libro de caja.` : 'No tienes una caja abierta en este almacén.'}</small></span>
                </button>
                {financeAccounts.map((account) => <button type='button' key={account.id} className={payFrom === `account:${account.id}` ? 'is-active' : ''} onClick={() => setPayFrom(`account:${account.id}`)}>
                    <i className={`bi ${account.type === 'BANK' ? 'bi-bank' : account.type === 'WALLET' ? 'bi-wallet2' : 'bi-phone'}`} />
                    <span><strong>{account.name}</strong><small>Saldo {money(account.balance)}. Se descuenta de esta cuenta en Finanzas.</small></span>
                </button>)}
                <button type='button' className={payFrom === 'other' ? 'is-active' : ''} onClick={() => setPayFrom('other')}>
                    <i className='bi bi-credit-card' />
                    <span><strong>Otro medio</strong><small>{financeAccounts.length ? 'Tarjeta u otro dinero que no se lleva en Finanzas.' : 'Banco, tarjeta o dinero fuera de la caja. No toca la caja.'}</small></span>
                </button>
            </div>
            {exceedsCash && <p className='exp-warning'><i className='bi bi-exclamation-triangle' /> El gasto supera el efectivo en caja ({money(openCash.balance)}).</p>}
            {exceedsAccount && <p className='exp-warning'><i className='bi bi-exclamation-triangle' /> El gasto supera el saldo de {payAccount.name} ({money(payAccount.balance)}).</p>}
        </section>}

        {error && <p className='exp-error' role='alert'><i className='bi bi-exclamation-circle' /> {error}</p>}

        <footer className='exp-actions'>
            <button type='submit' className='exp-btn-primary' disabled={saving}>{saving ? 'Guardando…' : (isEdit ? 'Guardar cambios' : 'Guardar gasto')}</button>
            {!isEdit && <button type='button' className='exp-btn-ghost' disabled={saving} onClick={() => submit(true)}>Guardar y crear otro</button>}
            <Link className='exp-btn-link' to='/app/expenses'>Cancelar</Link>
        </footer>
    </form>;
};

export default ExpenseForm;
