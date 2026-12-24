import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDispatch, useSelector } from 'react-redux';
import { Link, useNavigate } from 'react-router-dom';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import TopProgressBar from '../../shared/components/loaders/TopProgressBar';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import { toastType } from '../../constants';
import useReadOnlyMode, { READ_ONLY_MESSAGE } from '../../hooks/useReadOnlyMode';
import './expenses.scss';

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

const Expenses = () => {
    const dispatch = useDispatch();
    const navigate = useNavigate();
    const currency = useSelector((state) => state.frontSetting?.value?.currency_symbol || '$');
    const [month, setMonth] = useState(() => monthStart(new Date()));
    const [categoryId, setCategoryId] = useState('');
    const [search, setSearch] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [page, setPage] = useState(1);
    const [rows, setRows] = useState([]);
    const [summary, setSummary] = useState({});
    const [categories, setCategories] = useState([]);
    const [meta, setMeta] = useState({ current_page: 1, last_page: 1, total: 0 });
    const [loading, setLoading] = useState(true);
    const [detail, setDetail] = useState(null);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [voiding, setVoiding] = useState(false);
    const [voidReason, setVoidReason] = useState('');
    const requestVersion = useRef(0);
    const readOnly = useReadOnlyMode();

    const money = (value) => `${currency}${Number(value || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const isCurrentMonth = month.getTime() === monthStart(new Date()).getTime();

    useEffect(() => {
        const timeout = window.setTimeout(() => { setDebouncedSearch(search.trim()); setPage(1); }, 300);
        return () => window.clearTimeout(timeout);
    }, [search]);

    const load = useCallback(async () => {
        const version = ++requestVersion.current;
        setLoading(true);
        const params = new URLSearchParams({ start_date: isoDate(month), end_date: isoDate(monthEnd(month)), page: String(page) });
        if (categoryId) params.set('expense_category_id', categoryId);
        if (debouncedSearch) params.set('search', debouncedSearch);
        try {
            const { data } = await apiConfig.get(`expenses/overview?${params.toString()}`);
            if (version !== requestVersion.current) return;
            setRows((current) => page > 1 ? [...current, ...(data.data || [])] : (data.data || []));
            setSummary(data.summary || {});
            setCategories(data.categories || []);
            setMeta(data.meta || { current_page: 1, last_page: 1, total: 0 });
        } catch (error) {
            if (version !== requestVersion.current) return;
            dispatch(addToast({ text: error?.response?.data?.message || 'No se pudieron cargar los gastos.', type: toastType.ERROR }));
        } finally {
            if (version === requestVersion.current) setLoading(false);
        }
    }, [dispatch, month, categoryId, debouncedSearch, page]);

    useEffect(() => { load(); }, [load]);

    useEffect(() => {
        if (!detail) return undefined;
        const old = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const close = (event) => event.key === 'Escape' && !deleting && setDetail(null);
        document.addEventListener('keydown', close);
        return () => { document.body.style.overflow = old; document.removeEventListener('keydown', close); };
    }, [detail, deleting]);

    const moveMonth = (delta) => { setMonth((current) => new Date(current.getFullYear(), current.getMonth() + delta, 1)); setPage(1); };
    const chooseCategory = (id) => { setCategoryId((current) => String(current) === String(id) ? '' : String(id)); setPage(1); };
    const openDetail = (row) => { setDetail(row); setConfirmDelete(false); setVoiding(false); setVoidReason(''); };

    const groups = useMemo(() => {
        const map = new Map();
        rows.forEach((row) => {
            if (!map.has(row.date)) map.set(row.date, []);
            map.get(row.date).push(row);
        });
        return Array.from(map.entries()).map(([date, items]) => ({ date, items, total: items.reduce((sum, item) => sum + (item.voided ? 0 : Number(item.amount || 0)), 0) }));
    }, [rows]);

    const usedCategories = categories.filter((item) => item.count > 0 || String(item.id) === String(categoryId));
    const hasFilters = Boolean(categoryId || debouncedSearch);

    const voidExpense = async () => {
        if (voidReason.trim().length < 3) {
            dispatch(addToast({ text: 'Escribe por qué se anula el gasto.', type: toastType.ERROR }));
            return;
        }
        setDeleting(true);
        try {
            await apiConfig.post(`expenses/${detail.id}/void`, { reason: voidReason.trim() });
            dispatch(addToast({ text: detail.cash_session_open ? 'Gasto anulado: el dinero volvió a la caja.' : 'Gasto anulado.' }));
            setDetail(null);
            setPage(1);
            await load();
        } catch (error) {
            const errors = error?.response?.data?.errors;
            dispatch(addToast({ text: errors ? Object.values(errors).flat()[0] : (error?.response?.data?.message || 'No se pudo anular el gasto.'), type: toastType.ERROR }));
        } finally { setDeleting(false); }
    };

    const remove = async () => {
        setDeleting(true);
        try {
            await apiConfig.delete(`expenses/${detail.id}`);
            dispatch(addToast({ text: 'Gasto eliminado.' }));
            setDetail(null);
            setPage(1);
            await load();
        } catch (error) {
            dispatch(addToast({ text: error?.response?.data?.message || 'No se pudo eliminar el gasto.', type: toastType.ERROR }));
        } finally { setDeleting(false); }
    };

    return <MasterLayout>
        <TabTitle title='Gastos' />
        {loading && <TopProgressBar force />}
        <div className='exp-page'>
            <header className='exp-heading'>
                <div>
                    <h1>Gastos</h1>
                    <p className='exp-summary'>
                        <strong>{money(summary.amount)}</strong>
                        <span>{summary.count || 0} {Number(summary.count) === 1 ? 'gasto' : 'gastos'}{hasFilters ? ' con este filtro' : ''}</span>
                        {Number(summary.from_cash) > 0 && <span className='exp-muted'>· {money(summary.from_cash)} desde caja</span>}
                    </p>
                </div>
                {!readOnly && <Link className='exp-btn-primary' to='/app/expenses/create'><i className='bi bi-plus-lg' /> Nuevo gasto</Link>}
            </header>

            <div className='exp-toolbar'>
                <div className='exp-month' role='group' aria-label='Mes'>
                    <button type='button' onClick={() => moveMonth(-1)} aria-label='Mes anterior'><i className='bi bi-chevron-left' /></button>
                    <span>{monthLabel(month)}</span>
                    <button type='button' onClick={() => moveMonth(1)} disabled={isCurrentMonth} aria-label='Mes siguiente'><i className='bi bi-chevron-right' /></button>
                </div>
                <label className='exp-search'>
                    <i className='bi bi-search' />
                    <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder='Buscar descripción, categoría o código' aria-label='Buscar gastos' />
                </label>
            </div>

            {usedCategories.length > 0 && <div className='exp-chips' role='group' aria-label='Filtrar por categoría'>
                <button type='button' className={!categoryId ? 'is-active' : ''} onClick={() => { setCategoryId(''); setPage(1); }}>Todas</button>
                {usedCategories.map((item) => <button type='button' key={item.id} className={String(categoryId) === String(item.id) ? 'is-active' : ''} onClick={() => chooseCategory(item.id)}>
                    {item.name}<span>{money(item.amount)}</span>
                </button>)}
            </div>}

            <section className='exp-list'>
                {!loading && rows.length === 0 && <div className='exp-empty'>
                    <i className='bi bi-receipt' />
                    <strong>{hasFilters ? 'No hay gastos con este filtro' : `No hay gastos en ${monthLabel(month).toLowerCase()}`}</strong>
                    <span>{hasFilters ? 'Prueba con otra categoría o búsqueda.' : 'Cuando registres uno, aparecerá aquí.'}</span>
                    {!hasFilters && !readOnly && <Link className='exp-btn-ghost' to='/app/expenses/create'><i className='bi bi-plus-lg' /> Registrar un gasto</Link>}
                </div>}

                {groups.map((group) => <div key={group.date} className='exp-day'>
                    <header><span>{dayLabel(group.date)}</span><span>{money(group.total)}</span></header>
                    {group.items.map((row) => {
                        const showTitle = row.title && row.title.trim().toLowerCase() !== String(row.category?.name || '').trim().toLowerCase();
                        return <button type='button' key={row.id} className={`exp-row${row.voided ? ' is-voided' : ''}`} onClick={() => openDetail(row)}>
                            <span className='exp-row-main'>
                                <strong>{row.category?.name || 'Sin categoría'}</strong>
                                {showTitle && <small>{row.title}</small>}
                            </span>
                            {row.voided
                                ? <span className='exp-source is-voided'><i className='bi bi-slash-circle' />Anulado</span>
                                : <span className={`exp-source${row.paid_from_cash ? ' is-cash' : ''}${row.paid_from_account ? ' is-account' : ''}`}>
                                    <i className={`bi ${row.paid_from_cash ? 'bi-cash-stack' : row.paid_from_account ? (row.paid_from_account.type === 'BANK' ? 'bi-bank' : 'bi-wallet2') : 'bi-credit-card'}`} />{row.paid_from_cash ? 'Caja' : (row.paid_from_account?.name || 'Otro medio')}
                                </span>}
                            <span className='exp-row-amount'>{money(row.amount)}</span>
                        </button>;
                    })}
                </div>)}

                {meta.current_page < meta.last_page && <button type='button' className='exp-more' disabled={loading} onClick={() => setPage((current) => current + 1)}>
                    {loading ? 'Cargando…' : `Ver más (${rows.length} de ${meta.total})`}
                </button>}
            </section>
        </div>

        {detail && createPortal(<div className='exp-modal-backdrop' onMouseDown={(event) => event.target === event.currentTarget && !deleting && setDetail(null)}>
            <section className='exp-modal' role='dialog' aria-modal='true' aria-labelledby='exp-detail-title'>
                <header>
                    <div><span>{detail.category?.name || 'Gasto'}</span><h2 id='exp-detail-title'>{money(detail.amount)}</h2></div>
                    <button type='button' onClick={() => setDetail(null)} disabled={deleting} aria-label='Cerrar'><i className='bi bi-x-lg' /></button>
                </header>
                <dl>
                    <div><dt>Descripción</dt><dd>{detail.title || '—'}</dd></div>
                    <div><dt>Fecha</dt><dd>{dayLabel(detail.date)}</dd></div>
                    <div><dt>Pagado con</dt><dd>{detail.paid_from_cash ? 'Dinero de la caja' : (detail.paid_from_account?.name || 'Otro medio')}</dd></div>
                    <div><dt>Almacén</dt><dd>{detail.warehouse?.name || '—'}</dd></div>
                    <div><dt>Código</dt><dd>{detail.reference_code || '—'}</dd></div>
                    {detail.details && <div className='is-wide'><dt>Nota</dt><dd>{detail.details}</dd></div>}
                    {detail.voided && <div className='is-wide'><dt>Anulado</dt><dd>{detail.void_reason || 'Sin motivo'}</dd></div>}
                </dl>
                {readOnly
                    ? <div className='exp-locked-note'><i className='bi bi-lock' /><span>{READ_ONLY_MESSAGE}</span></div>
                    : detail.voided
                    ? <div className='exp-locked-note'><i className='bi bi-slash-circle' /><span>Este gasto está anulado: no cuenta en el total ni en Pérdidas y ganancias.</span></div>
                    : detail.locked
                    ? (voiding
                        ? <div className='exp-confirm'><span>{detail.cash_session_open ? `El gasto se anula y los ${money(detail.amount)} vuelven a la caja abierta.` : 'La caja de ese día ya cerró: solo se anula el gasto, la caja no cambia.'}</span>
                            <input className='exp-input exp-void-reason' autoFocus maxLength={255} value={voidReason} onChange={(event) => setVoidReason(event.target.value)} placeholder='¿Por qué se anula? Ej. era un depósito al banco' />
                            <div><button type='button' className='exp-btn-danger' disabled={deleting} onClick={voidExpense}>{deleting ? 'Anulando…' : 'Sí, anular'}</button><button type='button' className='exp-btn-ghost' disabled={deleting} onClick={() => setVoiding(false)}>No</button></div></div>
                        : <div className='exp-locked-note'><i className='bi bi-lock' /><span>Se pagó desde la caja, por eso no se edita. Si hubo un error, anúlalo: {detail.cash_session_open ? 'el dinero vuelve a la caja.' : 'la caja de ese día ya cerró y no cambia.'} <button type='button' className='exp-inline-danger' onClick={() => setVoiding(true)}>Anular gasto</button></span></div>)
                    : confirmDelete
                        ? <div className='exp-confirm'><span>¿Eliminar este gasto de {money(detail.amount)}? No se puede deshacer.</span><div><button type='button' className='exp-btn-danger' disabled={deleting} onClick={remove}>{deleting ? 'Eliminando…' : 'Sí, eliminar'}</button><button type='button' className='exp-btn-ghost' disabled={deleting} onClick={() => setConfirmDelete(false)}>No</button></div></div>
                        : <footer><button type='button' className='exp-btn-primary' onClick={() => navigate(`/app/expenses/edit/${detail.id}`)}><i className='bi bi-pencil' /> Editar</button><button type='button' className='exp-btn-ghost is-danger' onClick={() => setConfirmDelete(true)}><i className='bi bi-trash' /> Eliminar</button></footer>}
            </section>
        </div>, document.body)}
    </MasterLayout>;
};

export default Expenses;
