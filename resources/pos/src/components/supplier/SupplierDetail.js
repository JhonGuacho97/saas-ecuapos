import React, { useCallback, useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { Link, useNavigate, useParams } from 'react-router-dom';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import TopProgressBar from '../../shared/components/loaders/TopProgressBar';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import { ContactButtons, MoreMenu, initials, shortDate, useMoney } from '../customer/customerShared';
import { RegisterPaymentModal, StatusBadge } from '../payables/payablesShared';
import { DeleteSupplierModal } from './Suppliers';
import { BANK_ACCOUNT_TYPES, SUPPLIER_ID_TYPES, idLabel, lastBuyLabel, termsLabel } from './supplierShared';

/**
 * Ficha del proveedor: quién es, cuánto le compras, a cuánto te vende cada
 * producto y cuánto le debes. Los pagos usan la misma API de «Por pagar».
 */

const Change = ({ value, percent }) => {
    if (value === null || value === undefined) return <span className='sup-same'>Primera vez</span>;
    if (Math.abs(value) < 0.005) return <span className='sup-same'>Igual</span>;
    const up = value > 0;
    return <span className={up ? 'sup-up' : 'sup-down'}><i className={`bi bi-arrow-${up ? 'up' : 'down'}-right`} /> {up ? '+' : '−'}${Math.abs(value).toFixed(2)}{percent !== null && percent !== undefined ? ` (${Math.abs(percent).toFixed(0)}%)` : ''}</span>;
};

const frequency = (days) => {
    if (days === null || days === undefined) return null;
    if (days < 0.75) return `Unas ${Math.round(1 / Math.max(days, 0.01))} compras por día`;
    if (days < 1.5) return 'Casi a diario';
    return `Cada ${Math.round(days)} días aprox.`;
};

const Purchases = ({ supplierId }) => {
    const money = useMoney();
    const [state, setState] = useState({ rows: [], page: 0, last: 1, total: 0, loading: true });
    const load = useCallback((page) => {
        setState((current) => ({ ...current, loading: true }));
        apiConfig.get(`suppliers-directory/${supplierId}/purchases`, { params: { page } })
            .then((response) => setState((current) => ({
                rows: page === 1 ? response.data.data : [...current.rows, ...response.data.data],
                page, last: response.data.meta.last_page, total: response.data.meta.total, loading: false,
            })))
            .catch(() => setState((current) => ({ ...current, loading: false })));
    }, [supplierId]);
    useEffect(() => { load(1); }, [load]);
    if (!state.loading && state.rows.length === 0) return <div className='cus-empty'><i className='bi bi-bag' /><h3>Todavía no le compras</h3><p>Sus compras aparecerán aquí.</p></div>;
    return <>
        <ul className='cus-rows'>
            {state.rows.map((purchase) => <li key={purchase.id}><Link to={`/app/purchases/detail/${purchase.id}`}>
                <span className='cus-row-icon'><i className='bi bi-receipt' /></span>
                <span className='cus-row-text'><b>{purchase.reference_code}</b><small>{shortDate(purchase.date)} · {purchase.items} {purchase.items === 1 ? 'producto' : 'productos'}{purchase.due_date ? ` · pagar hasta ${shortDate(purchase.due_date)}` : ''}</small></span>
                <span className='cus-row-amount'><strong>{money(purchase.total)}</strong><StatusBadge status={purchase.payment_status || 'LEGACY'} /></span>
            </Link></li>)}
        </ul>
        {state.page < state.last && <button type='button' className='fin-btn-ghost cus-more' disabled={state.loading} onClick={() => load(state.page + 1)}>{state.loading ? 'Cargando…' : `Ver más (${state.total - state.rows.length} restantes)`}</button>}
    </>;
};

const Products = ({ products }) => {
    const money = useMoney();
    if (!products.length) return <div className='cus-empty'><i className='bi bi-box-seam' /><h3>Sin productos todavía</h3><p>Aquí verás a cuánto te vende cada producto y si subió o bajó.</p></div>;
    return <div className='sup-costs'>
        <div className='sup-cost is-head'><span /><span>Producto</span><span className='r'>Último costo</span><span className='r'>Cambio</span><span className='r'>Comprado</span></div>
        {products.map((product) => <div key={product.product_id} className='sup-cost'>
            <span className='cus-row-icon'><i className='bi bi-box-seam' /></span>
            <span title={product.name}><b>{product.name}</b><small>{product.variant ? <em className='sup-variant'>{product.variant}</em> : null}{product.times} {product.times === 1 ? 'vez' : 'veces'} · última {shortDate(product.last_date)}</small></span>
            <span className='r'><b>{product.last_cost === null ? '—' : money(product.last_cost)}</b><small>por unidad</small></span>
            <span className='r'><Change value={product.change} percent={product.change_percent} /></span>
            <span className='r'><b>{product.quantity} u.</b><small>{money(product.total)}</small></span>
        </div>)}
    </div>;
};

const SideCards = ({ supplier, lastPurchase }) => {
    const dispatch = useDispatch();
    const money = useMoney();
    const hasBank = supplier.bank_name || supplier.bank_account_number;
    const copy = () => {
        const text = [supplier.bank_name, supplier.bank_account_type ? `Cuenta ${BANK_ACCOUNT_TYPES[supplier.bank_account_type] || supplier.bank_account_type}` : null,
            supplier.bank_account_number, supplier.name, supplier.identification ? idLabel(supplier) : null].filter(Boolean).join('\n');
        navigator.clipboard?.writeText(text).then(() => dispatch(addToast({ text: 'Datos bancarios copiados.' })));
    };
    return <div className='sup-side'>
        <section className='sup-card'>
            <h4><i className='bi bi-bank' />Datos para pagarle</h4>
            {hasBank ? <>
                <dl className='sup-dl'>
                    {supplier.bank_name && <><dt>Banco</dt><dd>{supplier.bank_name}</dd></>}
                    {supplier.bank_account_number && <><dt>Cuenta</dt><dd>{[BANK_ACCOUNT_TYPES[supplier.bank_account_type], supplier.bank_account_number].filter(Boolean).join(' ')}</dd></>}
                    <dt>A nombre de</dt><dd>{supplier.name}</dd>
                    {supplier.identification && <><dt>{SUPPLIER_ID_TYPES[supplier.tipo_identificacion] || 'ID'}</dt><dd>{supplier.identification}</dd></>}
                </dl>
                <button type='button' className='sup-copy' onClick={copy}><i className='bi bi-clipboard' />Copiar datos</button>
            </> : <p className='sup-empty-card'>Sin datos bancarios. <Link to={`/app/suppliers/edit/${supplier.id}`}>Agregarlos</Link> para copiarlos cuando le transfieras.</p>}
        </section>
        {lastPurchase && <section className='sup-card'>
            <h4><i className='bi bi-clock-history' />Última compra</h4>
            <dl className='sup-dl'>
                <dt>Fecha</dt><dd>{shortDate(lastPurchase.date)}</dd>
                <dt>Total</dt><dd><Link to={`/app/purchases/detail/${lastPurchase.id}`}>{money(lastPurchase.total)} · {lastPurchase.reference_code}</Link></dd>
                {lastPurchase.due_date && <><dt>Pagar hasta</dt><dd>{shortDate(lastPurchase.due_date)}</dd></>}
            </dl>
        </section>}
    </div>;
};

const Payables = ({ data, canPay, onPay }) => {
    const money = useMoney();
    const pending = data.payables.pending;
    if (!pending.length) return <div className='cus-empty'><i className='bi bi-check2-circle' /><h3>No le debes nada</h3><p>Todas las compras a este proveedor están pagadas.</p></div>;
    return <>
        <ul className='cus-rows'>
            {pending.map((purchase) => <li key={purchase.id}><Link to={`/app/purchases/detail/${purchase.id}`}>
                <span className='cus-row-icon'><i className='bi bi-hourglass-split' /></span>
                <span className='cus-row-text'><b>{purchase.reference_code}</b><small>{shortDate(purchase.date)}{purchase.due_date ? ` · pagar hasta ${shortDate(purchase.due_date)}` : ''} · total {money(purchase.total)}</small></span>
                <span className='cus-row-amount'><strong>{money(purchase.left)}</strong><StatusBadge status={purchase.status} overdue={purchase.is_overdue} /></span>
            </Link></li>)}
        </ul>
        <div className='cus-more' style={{ gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <Link className='fin-btn-ghost' to={`/app/payables?supplier=${data.supplier.id}`}><i className='bi bi-journal-text' />Estado de cuenta completo</Link>
            {canPay && <button type='button' className='fin-btn-primary' onClick={onPay}><i className='bi bi-cash-coin' />Registrar pago</button>}
        </div>
    </>;
};

const SupplierDetail = () => {
    const { id } = useParams();
    const navigate = useNavigate();
    const money = useMoney();
    const [data, setData] = useState(null);
    const [tab, setTab] = useState(null);
    const [modal, setModal] = useState(null);

    const load = useCallback(() => {
        apiConfig.get(`suppliers-directory/${id}`).then((response) => setData(response.data)).catch(() => setData(false));
    }, [id]);
    useEffect(() => { setData(null); setTab(null); load(); }, [load]);

    if (data === false) return <MasterLayout><div className='fin-page cus-page'><div className='cus-empty'><i className='bi bi-truck' /><h3>No encontramos este proveedor</h3><Link className='fin-btn-primary' to='/app/suppliers'>Volver a proveedores</Link></div></div></MasterLayout>;
    if (!data) return <MasterLayout><TopProgressBar /></MasterLayout>;

    const { supplier, stats, payables } = data;
    const canPurchase = Boolean(data.permissions?.purchase);
    const current = tab || (data.products.length ? 'products' : 'purchases');
    const terms = termsLabel(supplier.payment_terms_days);
    const tabs = [
        { key: 'purchases', label: 'Compras', count: stats.purchases_count },
        { key: 'products', label: 'Lo que le compras', count: data.products.length },
        canPurchase && { key: 'payables', label: 'Por pagar', count: payables.pending.length },
        { key: 'info', label: 'Datos' },
    ].filter(Boolean);
    const subtitle = [supplier.identification ? idLabel(supplier) : 'Sin RUC', supplier.trade_name, supplier.city, supplier.contact_name ? `Contacto: ${supplier.contact_name}` : null].filter(Boolean).join(' · ');
    const pay = () => setModal('pay');

    return <MasterLayout>
        <TabTitle title={supplier.name} />
        <div className='fin-page cus-page sup-page'>
            <Link className='cus-back' to='/app/suppliers'><i className='bi bi-arrow-left' />Proveedores</Link>
            <section className='cus-hero'>
                <span className='cus-avatar'>{initials(supplier.name)}</span>
                <div className='cus-hero-main'>
                    <h1>{supplier.name}</h1>
                    <p>{subtitle}</p>
                    <ContactButtons phone={supplier.phone} email={supplier.email} />
                </div>
                <div className='cus-hero-actions'>
                    <Link className='fin-btn-ghost' to={`/app/suppliers/edit/${supplier.id}`}><i className='bi bi-pencil' />Editar</Link>
                    {canPurchase && <Link className='fin-btn-primary' to={`/app/purchases/create?supplier_id=${supplier.id}`}><i className='bi bi-cart-plus' />Nueva compra</Link>}
                    <MoreMenu items={[
                        data.can_delete && { label: 'Eliminar proveedor', icon: 'bi-trash', danger: true, onClick: () => setModal('delete') },
                    ]} />
                </div>
            </section>

            <div className='cus-stats'>
                <div><span>Total comprado</span><strong>{money(stats.total_bought)}</strong><small>{stats.total_90d > 0 ? `${money(stats.total_90d)} en 90 días` : 'Nada en 90 días'}</small></div>
                <div><span>Compras</span><strong>{stats.purchases_count}</strong><small>{stats.first_purchase_date ? `Desde ${shortDate(stats.first_purchase_date)}` : 'Aún no le compras'}</small></div>
                <div><span>Compra promedio</span><strong>{money(stats.average)}</strong><small>{frequency(stats.every_days) || lastBuyLabel(stats.days_since_last_purchase)}</small></div>
                {canPurchase && payables.owed > 0
                    ? <div className='is-debt'><span>Le debes</span><strong>{money(payables.owed)}</strong><small>{payables.overdue > 0 ? `${money(payables.overdue)} vencido` : 'Nada vencido'}</small></div>
                    : <div><span>Última compra</span><strong>{stats.last_purchase_date ? shortDate(stats.last_purchase_date) : '—'}</strong><small>{stats.last_purchase_date ? lastBuyLabel(stats.days_since_last_purchase) : 'Sin compras'}</small></div>}
            </div>

            {canPurchase && payables.pending.length > 0 && <section className='sup-owe'>
                <span className='cus-strip-icon'><i className='bi bi-hourglass-split' /></span>
                <div>
                    <b>{payables.pending.length} {payables.pending.length === 1 ? 'compra por pagar' : 'compras por pagar'} · {money(payables.owed)}</b>
                    <small>{payables.overdue > 0 ? `${money(payables.overdue)} ya venció` : 'Nada vencido'}{terms ? ` · ${terms.toLowerCase()}` : ''}{payables.credit > 0 ? ` · ${money(payables.credit)} a tu favor` : ''}</small>
                </div>
                <button type='button' className='fin-btn-primary' onClick={pay}><i className='bi bi-cash-coin' />Registrar pago</button>
            </section>}

            <div className='cus-tabs' role='tablist'>
                {tabs.map((item) => <button key={item.key} type='button' role='tab' aria-selected={current === item.key} className={current === item.key ? 'is-active' : ''} onClick={() => setTab(item.key)}>
                    {item.label}{item.count ? <span>{item.count}</span> : null}
                </button>)}
            </div>
            {current === 'purchases' && <Purchases supplierId={supplier.id} />}
            {current === 'products' && <div className='sup-two'><Products products={data.products} /><SideCards supplier={supplier} lastPurchase={data.last_purchase} /></div>}
            {current === 'payables' && <Payables data={data} canPay={canPurchase} onPay={pay} />}
            {current === 'info' && <dl className='cus-info'>
                {[
                    ['Identificación', supplier.identification ? idLabel(supplier) : '—'],
                    ['Nombre comercial', supplier.trade_name || '—'],
                    ['Contacto', supplier.contact_name || '—'],
                    ['Teléfono', supplier.phone || '—'],
                    ['Correo', supplier.email || '—'],
                    ['Dirección', [supplier.address, supplier.city, supplier.country].filter(Boolean).join(', ') || '—'],
                    ['Plazo', terms || '—'],
                    ['Banco', [supplier.bank_name, BANK_ACCOUNT_TYPES[supplier.bank_account_type], supplier.bank_account_number].filter(Boolean).join(' · ') || '—'],
                ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>}
        </div>
        {modal === 'delete' && <DeleteSupplierModal supplier={supplier} onClose={() => setModal(null)} onDeleted={() => navigate('/app/suppliers')} />}
        {modal === 'pay' && <RegisterPaymentModal supplier={{ id: supplier.id, name: supplier.name }} owed={payables.owed} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
    </MasterLayout>;
};

export default SupplierDetail;
