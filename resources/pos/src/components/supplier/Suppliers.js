import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import TopProgressBar from '../../shared/components/loaders/TopProgressBar';
import apiConfig from '../../config/apiConfig';
import ImportSuppliersModel from './ImportSuppliersModel';
import { CusModal, ContactButtons, MoreMenu, initials, useMoney } from '../customer/customerShared';
import { RegisterPaymentModal } from '../payables/payablesShared';
import { idLabel, lastBuyLabel, termsLabel, useDeleteSupplier } from './supplierShared';

/**
 * Proveedores: a quién le compras, cuándo fue la última vez y cuánto le
 * debes. Un clic abre la ficha; lo demás va en «⋯».
 */

const FILTERS = [
    { value: 'all', label: 'Todos' },
    { value: 'owe', label: 'Les debo' },
    { value: 'recent', label: 'Compras recientes' },
    { value: 'no_id', label: 'Sin RUC' },
    { value: 'inactive', label: 'Sin compras' },
];
const SORTS = [
    { value: 'recent', label: 'Compra más reciente' },
    { value: 'top', label: 'A los que más compro' },
    { value: 'name', label: 'Nombre (A-Z)' },
];
const AVATAR_TONES = ['', 'is-teal', 'is-orange', 'is-violet'];

export const DeleteSupplierModal = ({ supplier, onClose, onDeleted }) => {
    const { busy, error, remove } = useDeleteSupplier();
    return <CusModal title='Eliminar proveedor' icon='bi-trash' onClose={onClose} busy={busy}>
        <div className='fin-form'>
            <p className='cus-confirm'>¿Eliminar a <strong>{supplier.name}</strong>? No tiene compras registradas. Esta acción no se puede deshacer.</p>
            {error && <p className='fin-error'><i className='bi bi-exclamation-circle' />{error}</p>}
            <footer>
                <button type='button' className='fin-btn-ghost' onClick={onClose} disabled={busy}>Cancelar</button>
                <button type='button' className='fin-btn-danger' onClick={() => remove(supplier, onDeleted)} disabled={busy}>{busy ? 'Eliminando…' : 'Eliminar'}</button>
            </footer>
        </div>
    </CusModal>;
};

const Suppliers = () => {
    const navigate = useNavigate();
    const money = useMoney();
    const [search, setSearch] = useState('');
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState('all');
    const [sort, setSort] = useState('recent');
    const [rows, setRows] = useState([]);
    const [info, setInfo] = useState(null);
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(true);
    const [modal, setModal] = useState(null);
    const requestId = useRef(0);

    useEffect(() => {
        const timer = setTimeout(() => setQuery(search.trim()), 300);
        return () => clearTimeout(timer);
    }, [search]);

    const load = useCallback((nextPage = 1) => {
        const id = ++requestId.current;
        setLoading(true);
        apiConfig.get('suppliers-directory', { params: { search: query || undefined, filter, sort, page: nextPage, per_page: 30 } })
            .then((response) => {
                if (id !== requestId.current) return;
                setInfo(response.data);
                setRows((current) => (nextPage === 1 ? response.data.data : [...current, ...response.data.data]));
                setPage(nextPage);
            })
            .catch(() => id === requestId.current && setInfo((current) => current || { data: [], meta: { total: 0, last_page: 1 }, counts: {}, totals: {}, permissions: {} }))
            .finally(() => id === requestId.current && setLoading(false));
    }, [query, filter, sort]);
    useEffect(() => { load(1); }, [load]);

    const counts = info?.counts || {};
    const totals = info?.totals || {};
    const canPurchase = Boolean(info?.permissions?.purchase);
    const open = (row) => navigate(`/app/suppliers/detail/${row.id}`);

    return <MasterLayout>
        <TabTitle title='Proveedores' />
        {loading && <TopProgressBar />}
        <div className='fin-page cus-page sup-page'>
            <div className='fin-heading'>
                <div><h1>Proveedores</h1><p>{counts.all !== undefined ? `${counts.all} ${counts.all === 1 ? 'proveedor' : 'proveedores'} · ${totals.purchases_90d || 0} ${totals.purchases_90d === 1 ? 'compra' : 'compras'} en 90 días` : 'A quién le compras y cuánto le debes.'}</p></div>
                <div className='fin-actions'>
                    <MoreMenu text='Más' icon='bi-three-dots' items={[{ label: 'Importar proveedores', icon: 'bi-upload', onClick: () => setModal({ type: 'import' }) }]} />
                    <Link className='fin-btn-primary' to='/app/suppliers/create'><i className='bi bi-plus-lg' />Nuevo proveedor</Link>
                </div>
            </div>

            {info && <section className='cus-strip sup-strip'>
                <button type='button' className={totals.owed > 0 ? 'is-debt' : ''} onClick={() => setFilter('owe')}>
                    <span className='cus-strip-icon'><i className='bi bi-hourglass-split' /></span>
                    <span>{totals.owed > 0
                        ? <><b>Debes {money(totals.owed)}</b><small>{totals.overdue > 0 ? `${money(totals.overdue)} vencido · ` : ''}{totals.owed_suppliers} {totals.owed_suppliers === 1 ? 'proveedor' : 'proveedores'}</small></>
                        : <><b>No debes nada</b><small>Todas tus compras están pagadas</small></>}</span>
                </button>
                <button type='button' className='is-soon' onClick={() => navigate('/app/payables')}>
                    <span className='cus-strip-icon'><i className='bi bi-calendar-event' /></span>
                    <span><b>{totals.due_soon > 0 ? `Vence esta semana: ${money(totals.due_soon)}` : 'Nada vence esta semana'}</b><small>{totals.due_soon > 0 ? `${totals.due_soon_suppliers} ${totals.due_soon_suppliers === 1 ? 'proveedor' : 'proveedores'} · ver Por pagar` : 'Revisa todo en Por pagar'}</small></span>
                </button>
                <button type='button' className='is-bought' onClick={() => { setFilter('recent'); setSort('top'); }}>
                    <span className='cus-strip-icon'><i className='bi bi-bag-check' /></span>
                    <span><b>Comprado en 90 días</b><small>{money(totals.bought_90d)} en {totals.purchases_90d || 0} {totals.purchases_90d === 1 ? 'compra' : 'compras'}</small></span>
                </button>
            </section>}

            <div className='cus-toolbar'>
                <label className='cus-search'>
                    <i className='bi bi-search' />
                    <input type='search' value={search} onChange={(event) => setSearch(event.target.value)} placeholder='Buscar por nombre, RUC, teléfono o contacto' aria-label='Buscar proveedor' />
                    {search && <button type='button' onClick={() => setSearch('')} aria-label='Limpiar búsqueda'><i className='bi bi-x' /></button>}
                </label>
                <select className='cus-sort' value={sort} onChange={(event) => setSort(event.target.value)} aria-label='Ordenar'>
                    {SORTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
            </div>
            <div className='cus-filters' role='tablist'>
                {FILTERS.map((option) => <button key={option.value} type='button' role='tab' aria-selected={filter === option.value} className={filter === option.value ? 'is-active' : ''} onClick={() => setFilter(option.value)}>
                    {option.label}{counts[option.value] !== undefined && <span>{counts[option.value]}</span>}
                </button>)}
            </div>

            {info && rows.length === 0 && !loading && <div className='cus-empty'>
                <i className={`bi ${query ? 'bi-search' : 'bi-truck'}`} />
                <h3>{query ? `Nada para «${query}»` : filter === 'all' ? 'Todavía no tienes proveedores' : 'Ningún proveedor en este filtro'}</h3>
                <p>{query ? 'Prueba con otra parte del nombre o con el RUC.' : filter === 'all' ? 'Registra a quién le compras para llevar tus compras y lo que le debes.' : 'Prueba con «Todos».'}</p>
                {filter === 'all' && !query && <Link className='fin-btn-primary' to='/app/suppliers/create'><i className='bi bi-plus-lg' />Nuevo proveedor</Link>}
            </div>}

            {rows.length > 0 && <ul className='cus-list'>
                {rows.map((row) => {
                    const terms = termsLabel(row.payment_terms_days);
                    return <li key={row.id} onClick={() => open(row)} onKeyDown={(event) => event.key === 'Enter' && open(row)} tabIndex={0}>
                        <span className={`cus-avatar ${AVATAR_TONES[row.id % AVATAR_TONES.length]}`}>{initials(row.name)}</span>
                        <span className='cus-main'>
                            <b>{row.name}{terms && <em className='cus-tag is-blue'>{terms}</em>}{!row.identification && <em className='cus-tag'>Sin RUC</em>}</b>
                            <small>{[row.identification ? idLabel(row) : null, row.contact_name, row.phone, !row.identification && !row.phone ? row.city : null].filter(Boolean).join(' · ') || 'Sin datos de contacto'}</small>
                        </span>
                        <ContactButtons phone={row.phone} email={row.email} compact />
                        <span className='cus-activity'>
                            <b>{row.purchases_count > 0 ? lastBuyLabel(row.days_since_last_purchase) : 'Sin compras'}</b>
                            <small>{row.purchases_count > 0 ? `${row.purchases_count} ${row.purchases_count === 1 ? 'compra' : 'compras'} · ${money(row.total_bought)}` : row.created_days_ago === 0 ? 'Registrado hoy' : `Registrado hace ${row.created_days_ago} días`}</small>
                        </span>
                        <span className='cus-debt'>
                            {row.owed > 0 ? <span className={`cus-badge${row.overdue > 0 ? ' is-overdue' : ''}`}>Debes {money(row.owed)}</span>
                                : row.purchases_count > 0 && <span className='cus-badge is-ok'>Al día</span>}
                        </span>
                        <MoreMenu items={[
                            { label: 'Ver ficha', icon: 'bi-person-vcard', onClick: () => open(row) },
                            canPurchase && { label: 'Nueva compra', icon: 'bi-cart-plus', onClick: () => navigate(`/app/purchases/create?supplier_id=${row.id}`) },
                            canPurchase && row.owed > 0 && { label: 'Registrar pago', icon: 'bi-cash-coin', onClick: () => setModal({ type: 'pay', supplier: row }) },
                            { label: 'Editar', icon: 'bi-pencil', onClick: () => navigate(`/app/suppliers/edit/${row.id}`) },
                            row.purchases_count === 0 && { label: 'Eliminar', icon: 'bi-trash', danger: true, onClick: () => setModal({ type: 'delete', supplier: row }) },
                        ]} />
                    </li>;
                })}
            </ul>}
            {info && page < (info.meta?.last_page || 1) && <button type='button' className='fin-btn-ghost cus-more' disabled={loading} onClick={() => load(page + 1)}>
                {loading ? 'Cargando…' : `Ver más (${info.meta.total - rows.length} restantes)`}
            </button>}
        </div>

        {modal?.type === 'import' && <ImportSuppliersModel show handleClose={() => { setModal(null); load(1); }} />}
        {modal?.type === 'delete' && <DeleteSupplierModal supplier={modal.supplier} onClose={() => setModal(null)} onDeleted={() => { setModal(null); load(1); }} />}
        {modal?.type === 'pay' && <RegisterPaymentModal supplier={{ id: modal.supplier.id, name: modal.supplier.name }} owed={modal.supplier.owed} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(1); }} />}
    </MasterLayout>;
};

export default Suppliers;
