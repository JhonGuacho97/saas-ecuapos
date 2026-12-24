import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDispatch, useSelector } from 'react-redux';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import TopProgressBar from '../../shared/components/loaders/TopProgressBar';
import ChipPicker from '../../shared/components/chip-picker/ChipPicker';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import { toastType } from '../../constants';
import useReadOnlyMode, { READ_ONLY_MESSAGE } from '../../hooks/useReadOnlyMode';
import './finances.scss';

/**
 * Finanzas: el dinero del negocio en un solo lugar. Cuentas (banco,
 * billetera, digitales) con su saldo, las cajas abiertas, «Mover dinero»
 * entre ellas y el historial de movimientos del mes.
 */

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const monthStart = (date) => new Date(date.getFullYear(), date.getMonth(), 1);
const monthEnd = (date) => new Date(date.getFullYear(), date.getMonth() + 1, 0);
const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const monthLabel = (date) => capitalize(date.toLocaleDateString('es-EC', { month: 'long', year: 'numeric' }));
const dayLabel = (iso) => {
    const now = new Date();
    const before = new Date(now);
    before.setDate(now.getDate() - 1);
    if (iso === isoDate(now)) return 'Hoy';
    if (iso === isoDate(before)) return 'Ayer';
    const [y, m, d] = String(iso).split('-').map(Number);
    return capitalize(new Date(y, m - 1, d).toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long' }));
};
const parseAmount = (value) => {
    const number = Number(String(value || '').replace(',', '.'));
    return Number.isFinite(number) ? number : 0;
};
const apiMessage = (error, fallback) => {
    const errors = error?.response?.data?.errors;
    return errors ? Object.values(errors).flat()[0] : (error?.response?.data?.message || fallback);
};

const ACCOUNT_TYPES = [
    { value: 'BANK', label: 'Banco', icon: 'bi-bank', placeholder: 'Ej. Banco Pichincha' },
    { value: 'WALLET', label: 'Billetera / caja fuerte', icon: 'bi-wallet2', placeholder: 'Ej. Caja fuerte' },
    { value: 'DIGITAL', label: 'Cuenta digital', icon: 'bi-phone', placeholder: 'Ej. Deuna' },
];
const accountIcon = (type) => ACCOUNT_TYPES.find((item) => item.value === type)?.icon || 'bi-wallet2';

const RECORD_TYPES = [
    { value: 'EXPENSE', label: 'Gasto', icon: 'bi-receipt', help: 'Luz, arriendo, internet… Queda también en Gastos y baja la utilidad.' },
    { value: 'OTHER_INCOME', label: 'Otro ingreso', icon: 'bi-plus-circle', help: 'Dinero que entra y no es una venta, como intereses del banco. Sube la utilidad.' },
    { value: 'OWNER_CONTRIBUTION', label: 'Aporte del dueño', icon: 'bi-box-arrow-in-down', help: 'Pones dinero tuyo en el negocio. No es venta: no cambia la utilidad.' },
    { value: 'OWNER_WITHDRAWAL', label: 'Retiro del dueño', icon: 'bi-box-arrow-up', help: 'Sacas dinero para ti. No es un gasto: no cambia la utilidad.' },
];

const MOVEMENT_LABELS = {
    TRANSFER_IN: 'Transferencia recibida',
    TRANSFER_OUT: 'Transferencia enviada',
    FROM_CASH: 'Depósito desde caja',
    TO_CASH: 'Enviado a caja',
    EXPENSE: 'Gasto',
    OTHER_INCOME: 'Otro ingreso',
    OWNER_CONTRIBUTION: 'Aporte del dueño',
    OWNER_WITHDRAWAL: 'Retiro del dueño',
    ADJUSTMENT: 'Ajuste de saldo',
    SALE_TRANSFER: 'Venta por transferencia',
    SALE_REFUND: 'Devolución por transferencia',
    SUPPLIER_PAYMENT: 'Pago a proveedor',
};
const MOVEMENT_ICONS = {
    TRANSFER_IN: 'bi-arrow-left-right', TRANSFER_OUT: 'bi-arrow-left-right', FROM_CASH: 'bi-cash-stack', TO_CASH: 'bi-cash-stack',
    EXPENSE: 'bi-receipt', OTHER_INCOME: 'bi-plus-circle', OWNER_CONTRIBUTION: 'bi-box-arrow-in-down', OWNER_WITHDRAWAL: 'bi-box-arrow-up', ADJUSTMENT: 'bi-sliders',
    SALE_TRANSFER: 'bi-bag-check', SALE_REFUND: 'bi-arrow-return-left', SUPPLIER_PAYMENT: 'bi-truck',
};

const emptyAccount = (today) => ({ type: 'BANK', name: '', bank_name: '', account_kind: 'AHORROS', last_digits: '', opening_balance: '', opening_date: today, is_active: true, receives_transfers: false });

const Modal = ({ title, icon, onClose, busy, children, wide }) => createPortal(
    <div className='fin-backdrop' onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
        <section className={`fin-modal${wide ? ' is-wide' : ''}`} role='dialog' aria-modal='true' aria-label={title}>
            <header><span><i className={`bi ${icon}`} />{title}</span><button type='button' className='fin-close' onClick={onClose} disabled={busy} aria-label='Cerrar'><i className='bi bi-x-lg' /></button></header>
            {children}
        </section>
    </div>, document.body);

const Finances = () => {
    const dispatch = useDispatch();
    const readOnly = useReadOnlyMode();
    const currency = useSelector((state) => state.frontSetting?.value?.currency_symbol || '$');
    const money = (value) => `${Number(value || 0) < 0 ? '−' : ''}${currency}${Math.abs(Number(value || 0)).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    const [overview, setOverview] = useState(null);
    const [loading, setLoading] = useState(true);
    const [month, setMonth] = useState(() => monthStart(new Date()));
    const [accountFilter, setAccountFilter] = useState('');
    const [rows, setRows] = useState([]);
    const [summary, setSummary] = useState({});
    const [rowsLoading, setRowsLoading] = useState(true);
    const [modal, setModal] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [accountForm, setAccountForm] = useState(null);
    const [moveForm, setMoveForm] = useState(null);
    const [recordForm, setRecordForm] = useState(null);
    const [recordCategory, setRecordCategory] = useState(null);
    const [adjustForm, setAdjustForm] = useState(null);
    const [detail, setDetail] = useState(null);
    const [voidReason, setVoidReason] = useState('');
    const requestVersion = useRef(0);

    const today = overview?.today || isoDate(new Date());
    const accounts = overview?.accounts || [];
    const activeAccounts = accounts.filter((account) => account.is_active);
    const registers = overview?.cash_registers || [];
    const openRegisters = registers.filter((register) => register.open);
    const isCurrentMonth = month.getTime() === monthStart(new Date()).getTime();

    const loadOverview = useCallback(async () => {
        try {
            const { data } = await apiConfig.get('finances/overview');
            setOverview(data);
        } catch (err) {
            dispatch(addToast({ text: apiMessage(err, 'No se pudo cargar Finanzas.'), type: toastType.ERROR }));
        } finally {
            setLoading(false);
        }
    }, []);

    const loadMovements = useCallback(async () => {
        const version = ++requestVersion.current;
        setRowsLoading(true);
        try {
            const params = { start_date: isoDate(monthStart(month)), end_date: isoDate(monthEnd(month)) };
            if (accountFilter) params.account_id = accountFilter;
            const { data } = await apiConfig.get('finances/movements', { params });
            if (version !== requestVersion.current) return;
            setRows(data.data || []);
            setSummary(data.summary || {});
        } catch (err) {
            if (version === requestVersion.current) dispatch(addToast({ text: apiMessage(err, 'No se pudieron cargar los movimientos.'), type: toastType.ERROR }));
        } finally {
            if (version === requestVersion.current) setRowsLoading(false);
        }
    }, [month, accountFilter]);

    useEffect(() => { loadOverview(); }, [loadOverview]);
    useEffect(() => { loadMovements(); }, [loadMovements]);

    const refresh = async () => { await Promise.all([loadOverview(), loadMovements()]); };
    const close = () => { if (!busy) { setModal(null); setError(''); } };
    const run = async (request, success) => {
        setBusy(true);
        setError('');
        try {
            const response = await request();
            dispatch(addToast({ text: typeof success === 'function' ? success(response) : success }));
            setModal(null);
            await refresh();
        } catch (err) {
            setError(apiMessage(err, 'No se pudo guardar.'));
        } finally {
            setBusy(false);
        }
    };

    const grouped = useMemo(() => {
        const map = new Map();
        rows.forEach((row) => {
            if (!map.has(row.date)) map.set(row.date, []);
            map.get(row.date).push(row);
        });
        return Array.from(map.entries()).map(([date, items]) => ({ date, items }));
    }, [rows]);

    // Desde / hacia: cuentas activas y cajas con turno abierto.
    const endpoints = useMemo(() => [
        ...activeAccounts.map((account) => ({ key: account.key, name: account.name, icon: accountIcon(account.type), balance: account.balance })),
        ...openRegisters.map((register) => ({ key: register.key, name: register.name, icon: 'bi-cash-stack', balance: register.balance, cash: true })),
    ], [overview]);

    const expenseOptions = useMemo(() => [...(overview?.expense_categories || [])]
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
        .map((item) => ({ value: item.id, label: item.name, count: item.count })), [overview]);

    const createExpenseCategory = async (name) => {
        const formData = new FormData();
        formData.append('name', name);
        const { data } = await apiConfig.post('expense-categories', formData);
        const created = { value: Number(data.data.id), label: data.data.attributes.name, count: 0 };
        setOverview((current) => ({ ...current, expense_categories: [...(current?.expense_categories || []), { id: created.value, name: created.label, count: 0 }] }));
        return created;
    };

    // ----- abrir formularios
    const openAccount = (account = null, type = 'BANK') => {
        setError('');
        setAccountForm(account ? { ...account, opening_balance: String(account.opening_balance).replace('.', ','), bank_name: account.bank_name || '', last_digits: account.last_digits || '', account_kind: account.account_kind || 'AHORROS' } : { ...emptyAccount(today), type });
        setModal('account');
    };
    const openMove = (from = '') => {
        setError('');
        const first = from || endpoints.find((item) => item.cash)?.key || endpoints[0]?.key || '';
        const to = endpoints.find((item) => item.key !== first && !(item.cash && first.startsWith('cash')))?.key || '';
        setMoveForm({ from: first, to, amount: '', date: today, description: '', reference: '' });
        setModal('move');
    };
    const openRecord = (type = 'EXPENSE', accountKey = '') => {
        setError('');
        setRecordCategory(null);
        const account = accountKey ? accountKey.replace('account:', '') : String(activeAccounts.find((item) => item.type === 'BANK')?.id || activeAccounts[0]?.id || '');
        setRecordForm({ type, finance_account_id: account, amount: '', date: today, description: '', reference: '' });
        setModal('record');
    };
    const openAdjust = (account) => {
        setError('');
        setAdjustForm({ account, real_balance: '', note: '' });
        setModal('adjust');
    };

    // ----- guardar
    const saveAccount = (event) => {
        event.preventDefault();
        const payload = { ...accountForm, opening_balance: parseAmount(accountForm.opening_balance) };
        run(() => (accountForm.id ? apiConfig.patch(`finances/accounts/${accountForm.id}`, payload) : apiConfig.post('finances/accounts', payload)),
            accountForm.id ? 'Cuenta actualizada.' : `Cuenta «${accountForm.name}» creada.`);
    };
    const saveMove = (event) => {
        event.preventDefault();
        const from = endpoints.find((item) => item.key === moveForm.from);
        const to = endpoints.find((item) => item.key === moveForm.to);
        run(() => apiConfig.post('finances/transfers', { ...moveForm, amount: parseAmount(moveForm.amount) }),
            `${money(parseAmount(moveForm.amount))} movidos de ${from?.name} a ${to?.name}.`);
    };
    const saveRecord = (event) => {
        event.preventDefault();
        if (recordForm.type === 'EXPENSE' && !recordCategory) {
            setError('Elige en qué se gastó.');
            return;
        }
        const payload = { ...recordForm, amount: parseAmount(recordForm.amount), ...(recordForm.type === 'EXPENSE' ? { expense_category_id: recordCategory.value } : {}) };
        run(() => apiConfig.post('finances/movements', payload),
            recordForm.type === 'EXPENSE' ? 'Gasto registrado: se descontó de la cuenta y ya está en Gastos.' : 'Movimiento registrado.');
    };
    const saveAdjust = (event) => {
        event.preventDefault();
        run(() => apiConfig.post(`finances/accounts/${adjustForm.account.id}/adjust`, { real_balance: parseAmount(adjustForm.real_balance), note: adjustForm.note }),
            (response) => response?.data?.message || 'Saldo ajustado.');
    };
    const voidMovement = () => {
        if (voidReason.trim().length < 3) {
            setError('Escribe por qué se anula.');
            return;
        }
        run(() => apiConfig.post(`finances/movements/${detail.id}/void`, { reason: voidReason.trim() }), 'Movimiento anulado.');
    };

    const moveFrom = endpoints.find((item) => item.key === moveForm?.from);
    const moveExceeds = moveFrom && parseAmount(moveForm?.amount) > Number(moveFrom.balance || 0);
    const recordAccount = activeAccounts.find((item) => String(item.id) === String(recordForm?.finance_account_id));
    const recordType = RECORD_TYPES.find((item) => item.value === recordForm?.type);
    const recordIsOut = ['EXPENSE', 'OWNER_WITHDRAWAL'].includes(recordForm?.type);
    const recordExceeds = recordIsOut && recordAccount && parseAmount(recordForm?.amount) > Number(recordAccount.balance || 0);
    const adjustDifference = adjustForm && adjustForm.real_balance !== '' ? Math.round((parseAmount(adjustForm.real_balance) - Number(adjustForm.account.balance || 0)) * 100) / 100 : null;
    const filterName = accounts.find((account) => String(account.id) === String(accountFilter))?.name;
    const totalAccounts = activeAccounts.reduce((sum, account) => sum + Number(account.balance || 0), 0);
    const totalCash = openRegisters.reduce((sum, register) => sum + Number(register.balance || 0), 0);

    return <MasterLayout>
        <TabTitle title='Finanzas' />
        {(loading || rowsLoading) && <TopProgressBar force />}
        <div className='fin-page'>
            <header className='fin-heading'>
                <div>
                    <h1>Finanzas</h1>
                    <p>El dinero del negocio: cajas, banco y billetera en un solo lugar.</p>
                </div>
                {accounts.length > 0 && !readOnly && <div className='fin-actions'>
                    <button type='button' className='fin-btn-ghost' onClick={() => openRecord()}><i className='bi bi-plus-lg' />Registrar</button>
                    <button type='button' className='fin-btn-primary' onClick={() => openMove()} disabled={endpoints.length < 2}><i className='bi bi-arrow-left-right' />Mover dinero</button>
                </div>}
            </header>

            {!loading && accounts.length === 0 && <section className='fin-welcome'>
                <i className='bi bi-wallet2' />
                <h2>Agrega dónde guardas el dinero del negocio</h2>
                <p>Crea tu cuenta del banco o tu billetera con el saldo que tienen hoy. Desde ahí, los depósitos de Caja y los gastos pagados por banco se registran solos.</p>
                {readOnly ? <p className='fin-note'><i className='bi bi-lock' /> {READ_ONLY_MESSAGE}</p> : <div>{ACCOUNT_TYPES.map((type) => <button type='button' key={type.value} onClick={() => openAccount(null, type.value)}><i className={`bi ${type.icon}`} /><span>{type.label}</span></button>)}</div>}
            </section>}

            {accounts.length > 0 && <>
                <section className='fin-total'>
                    <span>Dinero disponible</span>
                    <strong>{money(overview?.total)}</strong>
                    <small>{money(totalAccounts)} en cuentas{openRegisters.length > 0 ? ` · ${money(totalCash)} en ${openRegisters.length === 1 ? 'la caja abierta' : `${openRegisters.length} cajas abiertas`}` : ''}</small>
                </section>
                {(overview?.receivable?.total > 0 || overview?.payable?.total > 0) && <section className='fin-owe'>
                    {overview.receivable.total > 0 && <a href={overview.can_view_receivable ? '#/app/accounts-receivable' : undefined} className='is-in'>
                        <span>Te deben</span><strong>{money(overview.receivable.total)}</strong>
                        {overview.receivable.overdue > 0 && <small>{money(overview.receivable.overdue)} vencido</small>}
                    </a>}
                    {overview.payable.total > 0 && <a href={overview.payable.can_view ? '#/app/payables' : undefined} className='is-out'>
                        <span>Debes a proveedores</span><strong>{money(overview.payable.total)}</strong>
                        {overview.payable.overdue > 0 && <small>{money(overview.payable.overdue)} vencido</small>}
                    </a>}
                    {overview.payable.total > 0 && <div>
                        <span>Libre si pagas todo</span><strong className={overview.total - overview.payable.total < 0 ? 'is-negative' : ''}>{money(overview.total - overview.payable.total)}</strong>
                    </div>}
                </section>}

                <section className='fin-cards'>
                    {accounts.map((account) => <article key={account.key} className={`fin-card${account.is_active ? '' : ' is-off'}${String(accountFilter) === String(account.id) ? ' is-selected' : ''}`}>
                        <button type='button' className='fin-card-main' onClick={() => setAccountFilter(String(accountFilter) === String(account.id) ? '' : String(account.id))} title='Ver sus movimientos'>
                            <span className={`fin-card-icon is-${account.type.toLowerCase()}`}><i className={`bi ${accountIcon(account.type)}`} /></span>
                            <span className='fin-card-name'>{account.name}<small>{[account.type === 'BANK' && account.account_kind ? (account.account_kind === 'AHORROS' ? 'Ahorros' : 'Corriente') : null, account.last_digits ? `····${account.last_digits}` : null, !account.is_active ? 'Desactivada' : null, account.receives_transfers ? 'Recibe transferencias' : null].filter(Boolean).join(' · ') || ACCOUNT_TYPES.find((item) => item.value === account.type)?.label}</small></span>
                            <strong className={account.balance < 0 ? 'is-negative' : ''}>{money(account.balance)}</strong>
                        </button>
                        {!readOnly && <footer>
                            {account.is_active && <button type='button' onClick={() => openAdjust(account)}><i className='bi bi-sliders' />Ajustar saldo</button>}
                            <button type='button' onClick={() => openAccount(account)}><i className='bi bi-pencil' />Editar</button>
                        </footer>}
                    </article>)}
                    {registers.map((register) => <article key={register.key} className={`fin-card is-cash${register.open ? '' : ' is-closed'}`}>
                        <div className='fin-card-main'>
                            <span className='fin-card-icon is-cash'><i className='bi bi-cash-stack' /></span>
                            <span className='fin-card-name'>{register.name}<small>{register.open ? `Turno abierto${register.cashier ? ` · ${register.cashier}` : ''}` : 'Cerrada'}</small></span>
                            <strong>{register.open ? money(register.balance) : '—'}</strong>
                        </div>
                        {!readOnly && <footer>{register.open ? <button type='button' onClick={() => openMove(register.key)}><i className='bi bi-bank' />Depositar</button> : <span>El efectivo se cuenta al abrir el turno.</span>}</footer>}
                    </article>)}
                    {!readOnly && <button type='button' className='fin-card-add' onClick={() => openAccount()}><i className='bi bi-plus-lg' />Agregar cuenta</button>}
                </section>
                {!accounts.some((account) => account.receives_transfers && account.is_active) && activeAccounts.some((account) => account.type !== 'WALLET') && <p className='fin-tip'>
                    <i className='bi bi-lightbulb' />¿Las ventas por transferencia llegan a una de estas cuentas? Edítala y marca «Aquí llegan las transferencias»: entrarán solas.
                </p>}

                <section className='fin-movements'>
                    <div className='fin-toolbar'>
                        <div className='fin-month'>
                            <button type='button' onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label='Mes anterior'><i className='bi bi-chevron-left' /></button>
                            <span>{monthLabel(month)}</span>
                            <button type='button' onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} disabled={isCurrentMonth} aria-label='Mes siguiente'><i className='bi bi-chevron-right' /></button>
                        </div>
                        {filterName && <button type='button' className='fin-filter' onClick={() => setAccountFilter('')}>{filterName}<i className='bi bi-x' /></button>}
                        <p className='fin-flow'><span className='is-in'>Entró {money(summary.money_in)}</span><span className='is-out'>Salió {money(summary.money_out)}</span><small>sin contar el dinero movido entre tus cuentas</small></p>
                    </div>

                    <div className='fin-list'>
                        {!rowsLoading && grouped.length === 0 && <div className='fin-empty'><i className='bi bi-inbox' /><strong>Sin movimientos en {monthLabel(month).toLowerCase()}</strong><span>Los depósitos de Caja, los gastos pagados por banco y lo que muevas aquí aparecen en esta lista.</span></div>}
                        {grouped.map((group) => <div className='fin-day' key={group.date}>
                            <header>{dayLabel(group.date)}</header>
                            {group.items.map((row) => <button type='button' key={row.id} className={`fin-row${row.voided ? ' is-voided' : ''}`} onClick={() => { setDetail(row); setVoidReason(''); setError(''); setModal('detail'); }}>
                                <span className={`fin-row-icon is-${row.direction.toLowerCase()}`}><i className={`bi ${MOVEMENT_ICONS[row.type] || 'bi-dot'}`} /></span>
                                <span className='fin-row-main'>
                                    <strong>{row.description || MOVEMENT_LABELS[row.type]}</strong>
                                    <small>{MOVEMENT_LABELS[row.type]} · {row.account?.name}{row.counterpart ? (row.direction === 'IN' ? ` ← ${row.counterpart}` : ` → ${row.counterpart}`) : ''}{row.expense?.category ? ` · ${row.expense.category}` : ''}{row.voided ? ' · Anulado' : ''}</small>
                                </span>
                                <span className={`fin-row-amount is-${row.direction.toLowerCase()}`}>{row.direction === 'IN' ? '+' : '−'}{money(row.amount)}</span>
                            </button>)}
                        </div>)}
                    </div>
                </section>
            </>}
        </div>

        {modal === 'account' && accountForm && <Modal title={accountForm.id ? 'Editar cuenta' : 'Nueva cuenta'} icon={accountIcon(accountForm.type)} onClose={close} busy={busy}>
            <form onSubmit={saveAccount} className='fin-form'>
                <div className='fin-segment'>{ACCOUNT_TYPES.map((type) => <button type='button' key={type.value} className={accountForm.type === type.value ? 'is-active' : ''} onClick={() => setAccountForm({ ...accountForm, type: type.value })}><i className={`bi ${type.icon}`} />{type.label}</button>)}</div>
                <label>Nombre<input autoFocus required maxLength={100} value={accountForm.name} onChange={(event) => setAccountForm({ ...accountForm, name: event.target.value })} placeholder={ACCOUNT_TYPES.find((type) => type.value === accountForm.type)?.placeholder} /></label>
                {accountForm.type === 'BANK' && <div className='fin-grid'>
                    <label>Tipo de cuenta<div className='fin-segment is-small'>{[['AHORROS', 'Ahorros'], ['CORRIENTE', 'Corriente']].map(([value, label]) => <button type='button' key={value} className={accountForm.account_kind === value ? 'is-active' : ''} onClick={() => setAccountForm({ ...accountForm, account_kind: value })}>{label}</button>)}</div></label>
                    <label><span>Últimos dígitos <small>(opcional)</small></span><input maxLength={8} inputMode='numeric' value={accountForm.last_digits} onChange={(event) => setAccountForm({ ...accountForm, last_digits: event.target.value.replace(/\D/g, '') })} placeholder='Ej. 4521' /></label>
                </div>}
                <div className='fin-grid'>
                    <label>{accountForm.id ? 'Saldo inicial' : '¿Cuánto hay hoy?'}<div className='fin-amount'><span>{currency}</span><input inputMode='decimal' value={accountForm.opening_balance} onChange={(event) => setAccountForm({ ...accountForm, opening_balance: event.target.value.replace(/[^\d.,-]/g, '') })} placeholder='0,00' /></div></label>
                    <label>A la fecha<input type='date' max={today} value={accountForm.opening_date || today} onChange={(event) => setAccountForm({ ...accountForm, opening_date: event.target.value })} /></label>
                </div>
                {accountForm.type !== 'WALLET' && <label className='fin-check'><input type='checkbox' checked={!!accountForm.receives_transfers} onChange={(event) => setAccountForm({ ...accountForm, receives_transfers: event.target.checked })} /> Aquí llegan las transferencias de ventas <small>Cada venta cobrada por transferencia desde la fecha del saldo entra sola a esta cuenta. Solo una cuenta puede tenerlo.</small></label>}
                {accountForm.id && <label className='fin-check'><input type='checkbox' checked={accountForm.is_active} onChange={(event) => setAccountForm({ ...accountForm, is_active: event.target.checked })} /> Cuenta activa <small>Una cuenta desactivada no aparece para mover dinero ni pagar gastos.</small></label>}
                {accountForm.id && <p className='fin-note'>Cambiar el saldo inicial cambia el saldo actual. Si el banco dice otra cifra, mejor usa «Ajustar saldo».</p>}
                {error && <p className='fin-error'><i className='bi bi-exclamation-circle' /> {error}</p>}
                <footer><button type='button' className='fin-btn-ghost' onClick={close} disabled={busy}>Cancelar</button><button className='fin-btn-primary' disabled={busy}>{busy ? 'Guardando…' : (accountForm.id ? 'Guardar cambios' : 'Crear cuenta')}</button></footer>
            </form>
        </Modal>}

        {modal === 'move' && moveForm && <Modal title='Mover dinero' icon='bi-arrow-left-right' onClose={close} busy={busy}>
            <form onSubmit={saveMove} className='fin-form'>
                <div className='fin-amount is-big'><span>{currency}</span><input autoFocus required inputMode='decimal' value={moveForm.amount} onChange={(event) => setMoveForm({ ...moveForm, amount: event.target.value.replace(/[^\d.,]/g, '') })} placeholder='0,00' /></div>
                <span className='fin-label'>Desde</span>
                <div className='fin-picks'>{endpoints.map((item) => <button type='button' key={item.key} className={moveForm.from === item.key ? 'is-active' : ''} onClick={() => setMoveForm({ ...moveForm, from: item.key, to: moveForm.to === item.key ? '' : moveForm.to })}><i className={`bi ${item.icon}`} /><span>{item.name}<small>{money(item.balance)}</small></span></button>)}</div>
                <span className='fin-label'>Hacia</span>
                <div className='fin-picks'>{endpoints.filter((item) => item.key !== moveForm.from && !(item.cash && moveForm.from.startsWith('cash'))).map((item) => <button type='button' key={item.key} className={moveForm.to === item.key ? 'is-active' : ''} onClick={() => setMoveForm({ ...moveForm, to: item.key })}><i className={`bi ${item.icon}`} /><span>{item.name}<small>{money(item.balance)}</small></span></button>)}</div>
                {moveExceeds && <p className='fin-warning'><i className='bi bi-exclamation-triangle' /> Supera el saldo de {moveFrom.name} ({money(moveFrom.balance)}).</p>}
                <div className='fin-grid'>
                    <label><span>Nota <small>(opcional)</small></span><input maxLength={255} value={moveForm.description} onChange={(event) => setMoveForm({ ...moveForm, description: event.target.value })} placeholder='Ej. depósito de ventas' /></label>
                    <label><span>Referencia <small>(opcional)</small></span><input maxLength={100} value={moveForm.reference} onChange={(event) => setMoveForm({ ...moveForm, reference: event.target.value })} placeholder='N.º de depósito' /></label>
                </div>
                {!moveForm.from.startsWith('cash') && !moveForm.to.startsWith('cash') && <label className='fin-date'>Fecha<input type='date' max={today} value={moveForm.date} onChange={(event) => setMoveForm({ ...moveForm, date: event.target.value })} /></label>}
                <p className='fin-note'>Mover dinero entre tus cuentas no cambia la utilidad.{(moveForm.from.startsWith('cash') || moveForm.to.startsWith('cash')) ? ' El movimiento queda también en el libro de esa caja.' : ''}</p>
                {error && <p className='fin-error'><i className='bi bi-exclamation-circle' /> {error}</p>}
                <footer><button type='button' className='fin-btn-ghost' onClick={close} disabled={busy}>Cancelar</button><button className='fin-btn-primary' disabled={busy || !moveForm.from || !moveForm.to}>{busy ? 'Guardando…' : 'Mover dinero'}</button></footer>
            </form>
        </Modal>}

        {modal === 'record' && recordForm && <Modal title='Registrar movimiento' icon='bi-plus-lg' onClose={close} busy={busy} wide>
            <form onSubmit={saveRecord} className='fin-form'>
                <div className='fin-types'>{RECORD_TYPES.map((type) => <button type='button' key={type.value} className={recordForm.type === type.value ? 'is-active' : ''} onClick={() => { setRecordForm({ ...recordForm, type: type.value }); setError(''); }}><i className={`bi ${type.icon}`} />{type.label}</button>)}</div>
                <p className='fin-note'>{recordType?.help}</p>
                <div className='fin-amount is-big'><span>{currency}</span><input autoFocus required inputMode='decimal' value={recordForm.amount} onChange={(event) => setRecordForm({ ...recordForm, amount: event.target.value.replace(/[^\d.,]/g, '') })} placeholder='0,00' /></div>
                <span className='fin-label'>{recordIsOut ? '¿De qué cuenta sale?' : '¿A qué cuenta entra?'}</span>
                <div className='fin-picks'>{activeAccounts.map((account) => <button type='button' key={account.id} className={String(recordForm.finance_account_id) === String(account.id) ? 'is-active' : ''} onClick={() => setRecordForm({ ...recordForm, finance_account_id: String(account.id) })}><i className={`bi ${accountIcon(account.type)}`} /><span>{account.name}<small>{money(account.balance)}</small></span></button>)}</div>
                {recordExceeds && <p className='fin-warning'><i className='bi bi-exclamation-triangle' /> Supera el saldo de {recordAccount.name} ({money(recordAccount.balance)}).</p>}
                {recordForm.type === 'EXPENSE' && <div className='fin-category'><span className='fin-label'>¿En qué se gastó?</span><ChipPicker options={expenseOptions} value={recordCategory} onChange={setRecordCategory} onCreate={overview?.can_create_expense_category ? createExpenseCategory : undefined} limit={8} searchPlaceholder='Buscar categoría' createLabel='Nueva categoría' emptyText='Todavía no hay categorías de gastos.' ariaLabel='Categoría del gasto' /></div>}
                <div className='fin-grid'>
                    <label><span>Descripción <small>(opcional)</small></span><input maxLength={255} value={recordForm.description} onChange={(event) => setRecordForm({ ...recordForm, description: event.target.value })} placeholder={recordForm.type === 'EXPENSE' && recordCategory ? `Si lo dejas vacío, queda «${recordCategory.label}»` : 'Ej. pago de luz de diciembre'} /></label>
                    <label>Fecha<input type='date' max={today} value={recordForm.date} onChange={(event) => setRecordForm({ ...recordForm, date: event.target.value })} /></label>
                </div>
                {error && <p className='fin-error'><i className='bi bi-exclamation-circle' /> {error}</p>}
                <footer><button type='button' className='fin-btn-ghost' onClick={close} disabled={busy}>Cancelar</button><button className='fin-btn-primary' disabled={busy || !recordForm.finance_account_id}>{busy ? 'Guardando…' : `Registrar ${recordType?.label.toLowerCase()}`}</button></footer>
            </form>
        </Modal>}

        {modal === 'adjust' && adjustForm && <Modal title={`Ajustar saldo · ${adjustForm.account.name}`} icon='bi-sliders' onClose={close} busy={busy}>
            <form onSubmit={saveAdjust} className='fin-form'>
                <p className='fin-note'>Escribe el saldo que muestra hoy el banco (o lo que contaste en la billetera). El sistema registra la diferencia como un ajuste.</p>
                <div className='fin-adjust'><span>Saldo en el sistema</span><strong>{money(adjustForm.account.balance)}</strong></div>
                <label>Saldo real<div className='fin-amount'><span>{currency}</span><input autoFocus required inputMode='decimal' value={adjustForm.real_balance} onChange={(event) => setAdjustForm({ ...adjustForm, real_balance: event.target.value.replace(/[^\d.,-]/g, '') })} placeholder='0,00' /></div></label>
                {adjustDifference !== null && <p className={`fin-diff${adjustDifference === 0 ? '' : adjustDifference > 0 ? ' is-in' : ' is-out'}`}>{adjustDifference === 0 ? 'Coincide: no hace falta ajustar.' : `Diferencia: ${adjustDifference > 0 ? '+' : '−'}${money(Math.abs(adjustDifference))}`}</p>}
                <label><span>Nota <small>(opcional)</small></span><input maxLength={255} value={adjustForm.note} onChange={(event) => setAdjustForm({ ...adjustForm, note: event.target.value })} placeholder='Ej. comisión del banco' /></label>
                {error && <p className='fin-error'><i className='bi bi-exclamation-circle' /> {error}</p>}
                <footer><button type='button' className='fin-btn-ghost' onClick={close} disabled={busy}>Cancelar</button><button className='fin-btn-primary' disabled={busy || adjustDifference === 0}>{busy ? 'Guardando…' : 'Ajustar'}</button></footer>
            </form>
        </Modal>}

        {modal === 'detail' && detail && <Modal title={MOVEMENT_LABELS[detail.type]} icon={MOVEMENT_ICONS[detail.type] || 'bi-dot'} onClose={close} busy={busy}>
            <div className='fin-form'>
                <div className={`fin-detail-amount is-${detail.direction.toLowerCase()}${detail.voided ? ' is-voided' : ''}`}>{detail.direction === 'IN' ? '+' : '−'}{money(detail.amount)}</div>
                <dl className='fin-detail'>
                    <div><dt>Fecha</dt><dd>{dayLabel(detail.date)}</dd></div>
                    <div><dt>Cuenta</dt><dd>{detail.account?.name}</dd></div>
                    {detail.counterpart && <div><dt>{detail.direction === 'IN' ? 'Desde' : 'Hacia'}</dt><dd>{detail.counterpart}</dd></div>}
                    {detail.description && <div><dt>Descripción</dt><dd>{detail.description}</dd></div>}
                    {detail.reference && <div><dt>Referencia</dt><dd>{detail.reference}</dd></div>}
                    {detail.sale_id && <div><dt>Venta</dt><dd><a href={`#/app/sales/detail/${detail.sale_id}`}>Ver la venta</a></dd></div>}
                    {detail.supplier && <div><dt>Proveedor</dt><dd><a href={`#/app/payables?supplier=${detail.supplier.id}`}>{detail.supplier.name}</a>{detail.purchase ? <> · <a href={`#/app/purchases/detail/${detail.purchase.id}`}>{detail.purchase.reference_code}</a></> : ''}</dd></div>}
                    {detail.expense && <div><dt>Gasto</dt><dd><a href={`#/app/expenses/edit/${detail.expense.id}`}>{detail.expense.reference_code}</a>{detail.expense.category ? ` · ${detail.expense.category}` : ''}</dd></div>}
                    {detail.voided && <div><dt>Anulado</dt><dd>{detail.void_reason || '—'}</dd></div>}
                </dl>
                {detail.synced && !detail.voided && <p className='fin-note'>Entra {detail.type === 'SALE_REFUND' ? 'y sale ' : ''}sola desde la venta. Si el dinero no llegó, márcalo «Observada» en <a href='#/app/bank-transfer-payments'>Transferencias</a>; si el monto está mal, corrige la venta.</p>}
                {detail.synced && detail.voided && <p className='fin-note'>No cuenta en el saldo: el cobro se marcó «Observada», cambió o se eliminó.</p>}
                {!detail.voided && !detail.synced && !readOnly && <>
                    <label>Anular este movimiento<input maxLength={255} value={voidReason} onChange={(event) => setVoidReason(event.target.value)} placeholder='¿Por qué se anula?' /></label>
                    <p className='fin-note'>{detail.touches_cash ? 'También se revierte en la caja (solo si su turno sigue abierto).' : detail.type.startsWith('TRANSFER') ? 'Se anulan los dos lados de la transferencia.' : detail.expense ? 'El gasto también queda anulado y deja de restar en la utilidad.' : detail.type === 'SUPPLIER_PAYMENT' ? 'El pago se anula y la compra vuelve a quedar por pagar.' : 'El saldo de la cuenta vuelve a como estaba.'}</p>
                </>}
                {error && <p className='fin-error'><i className='bi bi-exclamation-circle' /> {error}</p>}
                <footer><button type='button' className='fin-btn-ghost' onClick={close} disabled={busy}>Cerrar</button>{!detail.voided && !detail.synced && !readOnly && <button type='button' className='fin-btn-danger' onClick={voidMovement} disabled={busy}>{busy ? 'Anulando…' : 'Anular'}</button>}</footer>
            </div>
        </Modal>}
    </MasterLayout>;
};

export default Finances;
