import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, useNavigate } from 'react-router-dom';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import TopProgressBar from '../../shared/components/loaders/TopProgressBar';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import ImportCustomersModel from './ImportCustomersModel';
import CustomerPasswordModal from './CustomerPasswordModal';
import { CusModal, ContactButtons, ID_TYPES, MoreMenu, apiMessage, initials, sinceLabel, useMoney } from './customerShared';

/**
 * Clientes: quién compra, cuándo fue la última vez y quién debe. Un clic
 * abre la ficha; editar, acceso al catálogo y eliminar van en «⋯».
 */

const FILTERS = [
    { value: 'all', label: 'Todos' },
    { value: 'debt', label: 'Con saldo pendiente' },
    { value: 'credit', label: 'Con crédito' },
    { value: 'new', label: 'Nuevos (30 días)' },
    { value: 'inactive', label: 'Sin compras' },
];
const SORTS = [
    { value: 'recent', label: 'Compra más reciente' },
    { value: 'top', label: 'Los que más compran' },
    { value: 'name', label: 'Nombre (A-Z)' },
];

export const DeleteCustomerModal = ({ customer, onClose, onDeleted }) => {
    const dispatch = useDispatch();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const remove = () => {
        setBusy(true);
        apiConfig.delete(`customers/${customer.id}`)
            .then(() => { dispatch(addToast({ text: `${customer.name} fue eliminado.` })); onDeleted(); })
            .catch((failure) => { setError(apiMessage(failure, 'No se pudo eliminar.')); setBusy(false); });
    };
    return <CusModal title='Eliminar cliente' icon='bi-trash' onClose={onClose} busy={busy}>
        <div className='fin-form'>
            <p className='cus-confirm'>¿Eliminar a <strong>{customer.name}</strong>? No tiene compras registradas. Esta acción no se puede deshacer.</p>
            {error && <p className='fin-error'><i className='bi bi-exclamation-circle' />{error}</p>}
            <footer>
                <button type='button' className='fin-btn-ghost' onClick={onClose} disabled={busy}>Cancelar</button>
                <button type='button' className='fin-btn-danger' onClick={remove} disabled={busy}>{busy ? 'Eliminando…' : 'Eliminar'}</button>
            </footer>
        </div>
    </CusModal>;
};

const Customers = () => {
    const navigate = useNavigate();
    const money = useMoney();
    const config = useSelector((state) => state.config);
    const canChangePassword = Array.isArray(config) && config.includes('change_customer_passwords');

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
        apiConfig.get('customers-directory', { params: { search: query || undefined, filter, sort, page: nextPage, per_page: 30 } })
            .then((response) => {
                if (id !== requestId.current) return;
                setInfo(response.data);
                setRows((current) => (nextPage === 1 ? response.data.data : [...current, ...response.data.data]));
                setPage(nextPage);
            })
            .catch(() => id === requestId.current && setInfo((current) => current || { data: [], meta: { total: 0, last_page: 1 }, counts: {}, totals: {} }))
            .finally(() => id === requestId.current && setLoading(false));
    }, [query, filter, sort]);
    useEffect(() => { load(1); }, [load]);

    const counts = info?.counts || {};
    const open = (row) => navigate(`/app/customers/detail/${row.id}`);

    return <MasterLayout>
        <TabTitle title='Clientes' />
        {loading && <TopProgressBar />}
        <div className='fin-page cus-page'>
            <div className='fin-heading'>
                <div><h1>Clientes</h1><p>{counts.all !== undefined ? `${counts.all} ${counts.all === 1 ? 'cliente registrado' : 'clientes registrados'}` : 'Quién te compra, cuánto y quién te debe.'}</p></div>
                <div className='fin-actions'>
                    <MoreMenu text='Más' icon='bi-three-dots' items={[{ label: 'Importar clientes', icon: 'bi-upload', onClick: () => setModal({ type: 'import' }) }]} />
                    <Link className='fin-btn-primary' to='/app/customers/create'><i className='bi bi-person-plus' />Nuevo cliente</Link>
                </div>
            </div>

            {(info?.walk_in || (info?.can_view_receivable && info?.totals?.receivable > 0)) && <section className='cus-strip'>
                {info.walk_in && <button type='button' onClick={() => navigate(`/app/customers/detail/${info.walk_in.id}`)}>
                    <span className='cus-strip-icon'><i className='bi bi-people' /></span>
                    <span><b>Consumidor Final</b><small>{info.walk_in.sales_30d} {info.walk_in.sales_30d === 1 ? 'venta' : 'ventas'} en 30 días · {money(info.walk_in.total_30d)}</small></span>
                </button>}
                {info.can_view_receivable && info.totals.receivable > 0 && <button type='button' className='is-debt' onClick={() => setFilter('debt')}>
                    <span className='cus-strip-icon'><i className='bi bi-hourglass-split' /></span>
                    <span><b>Te deben {money(info.totals.receivable)}</b><small>{info.totals.overdue > 0 ? `${money(info.totals.overdue)} vencido · ` : ''}{counts.debt} {counts.debt === 1 ? 'cliente' : 'clientes'}</small></span>
                </button>}
            </section>}

            <div className='cus-toolbar'>
                <label className='cus-search'>
                    <i className='bi bi-search' />
                    <input type='search' value={search} onChange={(event) => setSearch(event.target.value)} placeholder='Buscar por nombre, cédula/RUC, teléfono o correo' aria-label='Buscar cliente' />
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
                <i className={`bi ${query ? 'bi-search' : 'bi-people'}`} />
                <h3>{query ? `Nada para «${query}»` : filter === 'all' ? 'Todavía no tienes clientes' : 'Ningún cliente en este filtro'}</h3>
                <p>{query ? 'Prueba con otra parte del nombre o con la cédula.' : filter === 'all' ? 'Registra a tus clientes frecuentes para ver cuánto compran y enviarles sus facturas.' : 'Prueba con «Todos».'}</p>
                {filter === 'all' && !query && <Link className='fin-btn-primary' to='/app/customers/create'><i className='bi bi-person-plus' />Nuevo cliente</Link>}
            </div>}

            {rows.length > 0 && <ul className='cus-list'>
                {rows.map((row) => <li key={row.id} onClick={() => open(row)} onKeyDown={(event) => event.key === 'Enter' && open(row)} tabIndex={0}>
                    <span className='cus-avatar'>{initials(row.name)}</span>
                    <span className='cus-main'>
                        <b>{row.name}{row.is_new && <em className='cus-tag is-new'>Nuevo</em>}{row.credit_enabled && <em className='cus-tag'>Crédito</em>}</b>
                        <small>{row.identification ? `${ID_TYPES[row.tipo_identificacion] || 'ID'} ${row.identification}` : 'Sin identificación'}{row.phone ? ` · ${row.phone}` : ''}</small>
                    </span>
                    <ContactButtons phone={row.phone} email={row.email} compact />
                    <span className='cus-activity'>
                        <b>{sinceLabel(row.days_since_last_sale)}</b>
                        <small>{row.sales_count > 0 ? `${row.sales_count} ${row.sales_count === 1 ? 'compra' : 'compras'} · ${money(row.total_spent)}` : 'Aún no compra'}</small>
                    </span>
                    <span className='cus-debt'>{row.balance > 0 && <span className={`cus-badge${row.overdue > 0 ? ' is-overdue' : ''}`}>Debe {money(row.balance)}</span>}</span>
                    <MoreMenu items={[
                        { label: 'Ver ficha', icon: 'bi-person-vcard', onClick: () => open(row) },
                        { label: 'Editar', icon: 'bi-pencil', onClick: () => navigate(`/app/customers/edit/${row.id}`) },
                        canChangePassword && row.email && { label: row.has_catalog_account ? 'Contraseña del catálogo' : 'Crear acceso al catálogo', icon: 'bi-key', onClick: () => setModal({ type: 'password', customer: row }) },
                        row.sales_count === 0 && { label: 'Eliminar', icon: 'bi-trash', danger: true, onClick: () => setModal({ type: 'delete', customer: row }) },
                    ]} />
                </li>)}
            </ul>}
            {info && page < (info.meta?.last_page || 1) && <button type='button' className='fin-btn-ghost cus-more' disabled={loading} onClick={() => load(page + 1)}>
                {loading ? 'Cargando…' : `Ver más (${info.meta.total - rows.length} restantes)`}
            </button>}
        </div>

        {modal?.type === 'import' && <ImportCustomersModel show handleClose={() => { setModal(null); load(1); }} />}
        {modal?.type === 'delete' && <DeleteCustomerModal customer={modal.customer} onClose={() => setModal(null)} onDeleted={() => { setModal(null); load(1); }} />}
        <CustomerPasswordModal show={modal?.type === 'password'} customer={modal?.customer} onHide={() => setModal(null)} onSaved={() => { setModal(null); load(1); }} />
    </MasterLayout>;
};

export default Customers;
