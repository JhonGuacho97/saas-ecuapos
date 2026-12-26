import React, { useCallback, useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, useNavigate, useParams } from 'react-router-dom';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import TopProgressBar from '../../shared/components/loaders/TopProgressBar';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import CustomerPasswordModal from './CustomerPasswordModal';
import { DeleteCustomerModal } from './Customers';
import '../payables/payables.scss';
import { CusModal, ContactButtons, ID_TYPES, MoreMenu, apiMessage, initials, shortDate, sinceLabel, useMoney } from './customerShared';

/**
 * Ficha del cliente: quién es, cuánto compra, qué compra y cuánto debe.
 * Solo lee lo que ya existe; los cobros usan la misma API de Cartera.
 */

const DUE = {
    overdue: ['Vencida', 'is-overdue'],
    due_today: ['Vence hoy', ''],
    current: ['Al día', 'is-ok'],
    unassigned: ['Sin fecha', 'is-ok'],
};
const PAY_TYPES = [[1, 'Efectivo'], [3, 'Transferencia'], [2, 'Cheque'], [4, 'Otro']];
const today = () => new Date().toLocaleDateString('en-CA');

const CollectModal = ({ statement, onClose, onDone }) => {
    const dispatch = useDispatch();
    const money = useMoney();
    const total = Number(statement.summary.total_receivable);
    const [form, setForm] = useState({ amount: String(total), payment_type: 1, payment_date: today(), reference: '' });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const amount = Number(form.amount);
    const submit = (event) => {
        event.preventDefault();
        if (!(amount > 0) || amount > total + 0.001) { setError(`El cobro debe ser mayor a cero y hasta ${money(total)}.`); return; }
        setBusy(true);
        apiConfig.post(`accounts-receivable/customers/${statement.customer.id}/payments`, form)
            .then((response) => {
                const n = response.data.data?.allocations?.length || 0;
                dispatch(addToast({ text: `Cobro de ${money(amount)} aplicado a ${n} documento${n === 1 ? '' : 's'}.` }));
                onDone();
            })
            .catch((failure) => { setError(apiMessage(failure, 'No se pudo registrar el cobro.')); setBusy(false); });
    };
    return <CusModal title='Registrar cobro' icon='bi-cash-coin' onClose={onClose} busy={busy}>
        <form className='fin-form' onSubmit={submit}>
            <p className='pay-owed'><span>Te debe <strong>{money(total)}</strong></span><small>Lo que cobres se aplica primero a lo más antiguo.</small></p>
            <label><span>¿Cuánto te pagó?</span>
                <div className='fin-amount is-big'><span>$</span><input autoFocus inputMode='decimal' value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} /></div>
            </label>
            <div className='fin-label'>¿Cómo pagó?</div>
            <div className='fin-segment'>{PAY_TYPES.map(([value, label]) => <button key={value} type='button' className={form.payment_type === value ? 'is-active' : ''} onClick={() => setForm({ ...form, payment_type: value })}>{label}</button>)}</div>
            {form.payment_type === 1 && <p className='fin-note'>El efectivo entra a tu caja abierta.</p>}
            <div className='fin-grid'>
                <label><span>Fecha</span><input type='date' value={form.payment_date} max={today()} onChange={(event) => setForm({ ...form, payment_date: event.target.value })} /></label>
                <label><span>Referencia <small>(opcional)</small></span><input type='text' maxLength='255' value={form.reference} onChange={(event) => setForm({ ...form, reference: event.target.value })} placeholder='N.º de transferencia o recibo' /></label>
            </div>
            {error && <p className='fin-error'><i className='bi bi-exclamation-circle' />{error}</p>}
            <footer>
                <button type='button' className='fin-btn-ghost' onClick={onClose} disabled={busy}>Cancelar</button>
                <button type='submit' className='fin-btn-primary' disabled={busy}>{busy ? 'Registrando…' : `Cobrar ${money(amount || 0)}`}</button>
            </footer>
        </form>
    </CusModal>;
};

const Purchases = ({ customerId, canOpenSale }) => {
    const money = useMoney();
    const [state, setState] = useState({ rows: [], page: 0, last: 1, total: 0, loading: true });
    const load = useCallback((page) => {
        setState((current) => ({ ...current, loading: true }));
        apiConfig.get(`customers-directory/${customerId}/purchases`, { params: { page } })
            .then((response) => setState((current) => ({
                rows: page === 1 ? response.data.data : [...current.rows, ...response.data.data],
                page, last: response.data.meta.last_page, total: response.data.meta.total, loading: false,
            })))
            .catch(() => setState((current) => ({ ...current, loading: false })));
    }, [customerId]);
    useEffect(() => { load(1); }, [load]);

    if (!state.loading && state.rows.length === 0) return <div className='cus-empty'><i className='bi bi-bag' /><h3>Todavía no compra</h3><p>Cuando le vendas, sus compras aparecerán aquí.</p></div>;
    const Row = ({ sale }) => <>
        <span className='cus-row-icon'><i className={`bi ${sale.document ? 'bi-receipt' : 'bi-bag'}`} /></span>
        <span className='cus-row-text'>
            <b>{sale.document ? `Factura ${sale.document}` : sale.reference_code}</b>
            <small>{shortDate(sale.date)} · {sale.items} {sale.items === 1 ? 'producto' : 'productos'}{sale.document ? ` · ${sale.reference_code}` : ''}</small>
        </span>
        <span className='cus-row-amount'>
            <strong>{money(sale.grand_total)}</strong>
            {sale.balance > 0 ? <span className='cus-badge'>Debe {money(sale.balance)}</span> : <small>{sale.payment_status === 1 ? 'Pagada' : ''}</small>}
        </span>
    </>;
    return <>
        <ul className='cus-rows'>
            {state.rows.map((sale) => <li key={sale.id}>{canOpenSale ? <Link to={`/app/sales/detail/${sale.id}`}><Row sale={sale} /></Link> : <div className='cus-row'><Row sale={sale} /></div>}</li>)}
        </ul>
        {state.page < state.last && <button type='button' className='fin-btn-ghost cus-more' disabled={state.loading} onClick={() => load(state.page + 1)}>{state.loading ? 'Cargando…' : `Ver más (${state.total - state.rows.length} restantes)`}</button>}
    </>;
};

const Products = ({ products }) => {
    const money = useMoney();
    if (!products.length) return <div className='cus-empty'><i className='bi bi-box-seam' /><h3>Sin productos todavía</h3><p>Aquí verás lo que este cliente compra con más frecuencia.</p></div>;
    return <ul className='cus-rows'>
        {products.map((product) => <li key={product.product_id}><div className='cus-row'>
            <span className='cus-row-icon'><i className='bi bi-box-seam' /></span>
            <span className='cus-row-text'><b>{product.name}</b><small>{product.times} {product.times === 1 ? 'vez' : 'veces'} · {product.quantity} {product.quantity === 1 ? 'unidad' : 'unidades'} · última {shortDate(product.last_date)}</small></span>
            <span className='cus-row-amount'><strong>{money(product.total)}</strong></span>
        </div></li>)}
    </ul>;
};

const Receivable = ({ customerId, canCollect, onChanged }) => {
    const money = useMoney();
    const [statement, setStatement] = useState(null);
    const [collecting, setCollecting] = useState(false);
    const load = useCallback(() => {
        apiConfig.get(`accounts-receivable/customers/${customerId}/statement`)
            .then((response) => setStatement(response.data.data))
            .catch(() => setStatement({ documents: [], summary: { total_receivable: 0 } }));
    }, [customerId]);
    useEffect(() => { load(); }, [load]);
    if (!statement) return null;
    if (!statement.documents.length) return <div className='cus-empty'><i className='bi bi-check2-circle' /><h3>No te debe nada</h3><p>Todas sus ventas están pagadas.</p></div>;
    return <>
        <div className='cus-credit'>
            <div><b>Te debe {money(statement.summary.total_receivable)}</b><small>{statement.summary.documents} {statement.summary.documents === 1 ? 'documento pendiente' : 'documentos pendientes'}{statement.summary.overdue > 0 ? ` · ${money(statement.summary.overdue)} vencido` : ''}</small></div>
            {canCollect && <button type='button' className='fin-btn-primary' onClick={() => setCollecting(true)}><i className='bi bi-cash-coin' />Cobrar</button>}
        </div>
        <ul className='cus-rows'>
            {statement.documents.map((document) => {
                const due = DUE[document.collection_status] || DUE.unassigned;
                return <li key={document.id}><div className='cus-row'>
                    <span className='cus-row-icon'><i className='bi bi-hourglass-split' /></span>
                    <span className='cus-row-text'><b>{document.reference_code}</b><small>Emitida {shortDate(document.date)}{document.payment_due_date ? ` · vence ${shortDate(document.payment_due_date)}` : ''}{document.days_overdue > 0 ? ` · ${document.days_overdue} días de atraso` : ''}</small></span>
                    <span className='cus-row-amount'><strong>{money(document.balance)}</strong><span className={`cus-badge ${due[1]}`}>{due[0]}</span></span>
                </div></li>;
            })}
        </ul>
        {collecting && <CollectModal statement={statement} onClose={() => setCollecting(false)} onDone={() => { setCollecting(false); load(); onChanged(); }} />}
    </>;
};

const CustomerDetail = () => {
    const { id } = useParams();
    const navigate = useNavigate();
    const money = useMoney();
    const config = useSelector((state) => state.config);
    const canOpenSale = Array.isArray(config) && config.includes('manage_sale');
    const [data, setData] = useState(null);
    const [tab, setTab] = useState('purchases');
    const [modal, setModal] = useState(null);

    const load = useCallback(() => {
        apiConfig.get(`customers-directory/${id}`).then((response) => setData(response.data)).catch(() => setData(false));
    }, [id]);
    useEffect(() => { setData(null); setTab('purchases'); load(); }, [load]);

    if (data === false) return <MasterLayout><div className='fin-page cus-page'><div className='cus-empty'><i className='bi bi-person-x' /><h3>No encontramos este cliente</h3><Link className='fin-btn-primary' to='/app/customers'>Volver a clientes</Link></div></div></MasterLayout>;
    if (!data) return <MasterLayout><TopProgressBar /></MasterLayout>;

    const { customer, stats, credit, permissions } = data;
    const walkIn = customer.is_walk_in;
    const used = credit.credit_limit > 0 ? Math.min(100, (credit.outstanding_balance / credit.credit_limit) * 100) : 0;
    const showDebt = permissions.view_receivable && !walkIn;
    const tabs = [
        { key: 'purchases', label: 'Compras', count: stats.sales_count },
        !walkIn && { key: 'products', label: 'Lo que compra' },
        showDebt && { key: 'debt', label: 'Cuenta por cobrar', count: credit.documents || undefined },
        !walkIn && { key: 'info', label: 'Datos' },
    ].filter(Boolean);

    return <MasterLayout>
        <TabTitle title={customer.name} />
        <div className='fin-page cus-page'>
            <Link className='cus-back' to='/app/customers'><i className='bi bi-arrow-left' />Clientes</Link>
            <section className='cus-hero'>
                <span className='cus-avatar'>{walkIn ? <i className='bi bi-people' /> : initials(customer.name)}</span>
                <div className='cus-hero-main'>
                    <h1>{customer.name}</h1>
                    <p>{walkIn ? 'Cliente del sistema para ventas sin datos del comprador.' : [customer.identification ? `${ID_TYPES[customer.tipo_identificacion] || 'ID'} ${customer.identification}` : 'Sin identificación', customer.city, customer.created_at && `Cliente desde ${shortDate(customer.created_at)}`].filter(Boolean).join(' · ')}</p>
                    {!walkIn && <ContactButtons phone={customer.phone} email={customer.email} />}
                </div>
                {!walkIn && <div className='cus-hero-actions'>
                    <Link className='fin-btn-ghost' to={`/app/customers/edit/${customer.id}`}><i className='bi bi-pencil' />Editar</Link>
                    <MoreMenu items={[
                        permissions.change_password && customer.email && { label: customer.has_catalog_account ? 'Contraseña del catálogo' : 'Crear acceso al catálogo', icon: 'bi-key', onClick: () => setModal('password') },
                        data.can_delete && { label: 'Eliminar cliente', icon: 'bi-trash', danger: true, onClick: () => setModal('delete') },
                    ]} />
                </div>}
            </section>

            <div className='cus-stats'>
                <div><span>Total comprado</span><strong>{money(stats.total_spent)}</strong><small>{stats.sales_90d ? `${money(stats.total_90d)} en 90 días` : 'Nada en 90 días'}</small></div>
                <div><span>Compras</span><strong>{stats.sales_count}</strong><small>{stats.first_sale_date ? `Desde ${shortDate(stats.first_sale_date)}` : 'Aún no compra'}</small></div>
                <div><span>Ticket promedio</span><strong>{money(stats.average_ticket)}</strong><small>Por compra</small></div>
                {showDebt && credit.outstanding_balance > 0
                    ? <div className='is-debt'><span>Te debe</span><strong>{money(credit.outstanding_balance)}</strong><small>{credit.overdue_balance > 0 ? `${money(credit.overdue_balance)} vencido` : 'Al día'}</small></div>
                    : <div><span>Última compra</span><strong>{stats.last_sale_date ? shortDate(stats.last_sale_date) : '—'}</strong><small>{sinceLabel(stats.days_since_last_sale)}</small></div>}
            </div>

            {showDebt && credit.credit_enabled && <section className='cus-credit'>
                <div>
                    <b>Crédito: {money(credit.available_credit)} disponible de {money(credit.credit_limit)}</b>
                    <small>Plazo de {credit.default_payment_terms_days} {credit.default_payment_terms_days === 1 ? 'día' : 'días'} · usado {money(credit.outstanding_balance)}</small>
                    <div className={`cus-bar${used >= 100 ? ' is-full' : used >= 80 ? ' is-high' : ''}`}><span style={{ width: `${used}%` }} /></div>
                </div>
            </section>}

            <div className='cus-tabs' role='tablist'>
                {tabs.map((item) => <button key={item.key} type='button' role='tab' aria-selected={tab === item.key} className={tab === item.key ? 'is-active' : ''} onClick={() => setTab(item.key)}>
                    {item.label}{item.count ? <span>{item.count}</span> : null}
                </button>)}
            </div>
            {tab === 'purchases' && <Purchases customerId={customer.id} canOpenSale={canOpenSale} />}
            {tab === 'products' && <Products products={data.top_products} />}
            {tab === 'debt' && <Receivable customerId={customer.id} canCollect={permissions.collect} onChanged={load} />}
            {tab === 'info' && <dl className='cus-info'>
                {[
                    ['Identificación', customer.identification ? `${ID_TYPES[customer.tipo_identificacion] || ''} ${customer.identification}` : '—'],
                    ['Teléfono', customer.phone || '—'],
                    ['Correo', customer.email || '—'],
                    ['Dirección', customer.address || '—'],
                    ['Ciudad', customer.city || '—'],
                    ['País', customer.country || '—'],
                    ['Devoluciones', money(stats.returns_total)],
                    ['Catálogo', customer.has_catalog_account ? 'Tiene acceso' : 'Sin acceso'],
                ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>}
        </div>
        {modal === 'delete' && <DeleteCustomerModal customer={customer} onClose={() => setModal(null)} onDeleted={() => navigate('/app/customers')} />}
        <CustomerPasswordModal show={modal === 'password'} customer={customer} onHide={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />
    </MasterLayout>;
};

export default CustomerDetail;
