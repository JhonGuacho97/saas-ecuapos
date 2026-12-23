import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDispatch, useSelector } from 'react-redux';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import TopProgressBar from '../../shared/components/loaders/TopProgressBar';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import { toastType } from '../../constants';
import useReadOnlyMode from '../../hooks/useReadOnlyMode';
import './bank-transfer-payments.scss';

const initialMeta = { current_page: 1, last_page: 1, from: 0, to: 0, total: 0 };
const emptyFilters = { search: '', start_date: '', end_date: '', reference_state: '', mixed: '' };
const tabs = [
    { key: 'PENDING', label: 'Por revisar', count: 'pending' },
    { key: 'VERIFIED', label: 'Verificadas', count: 'verified' },
    { key: 'OBSERVED', label: 'Observadas', count: 'observed' },
    { key: '', label: 'Todas', count: 'all' },
];
const statuses = {
    PENDING: ['Por revisar', 'is-pending'], VERIFIED: ['Verificada', 'is-verified'], OBSERVED: ['Observada', 'is-observed'],
};
const paymentNames = { 1: 'Efectivo', 2: 'Cheque', 3: 'Transferencia', 4: 'Otro' };

const pad = (n) => String(n).padStart(2, '0');
const localIsoDate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dayLabel = (iso) => {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    if (iso === localIsoDate(today)) return 'Hoy';
    if (iso === localIsoDate(yesterday)) return 'Ayer';
    const [y, m, d] = String(iso).split('-').map(Number);
    const label = new Date(y, m - 1, d).toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long' });
    return label.charAt(0).toUpperCase() + label.slice(1);
};
const timeLabel = (value) => {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit', hour12: false });
};

const BankTransferPayments = () => {
    const dispatch = useDispatch();
    const currency = useSelector((state) => state.frontSetting?.value?.currency_symbol || '$');
    const permissions = useSelector((state) => Array.isArray(state.config) ? state.config : []);
    const readOnly = useReadOnlyMode();
    const canReconcile = !readOnly && (permissions.includes('reconcile_bank_transfer_payments') || permissions.includes('manage_sale'));
    const [rows, setRows] = useState([]);
    const [summary, setSummary] = useState({});
    const [days, setDays] = useState([]);
    const [meta, setMeta] = useState(initialMeta);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(null);
    const [tab, setTab] = useState('PENDING');
    const [page, setPage] = useState(1);
    const [filters, setFilters] = useState(emptyFilters);
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [selectedIds, setSelectedIds] = useState([]);
    const [observing, setObserving] = useState(null);
    const [observeNote, setObserveNote] = useState('');
    const [confirmDuplicate, setConfirmDuplicate] = useState(null);
    const [detail, setDetail] = useState(null);
    const requestVersion = useRef(0);

    const hasNarrowingFilters = Boolean(debouncedSearch || filters.reference_state || filters.mixed);
    const hasFilters = hasNarrowingFilters || Boolean(filters.start_date || filters.end_date);

    const query = useMemo(() => {
        const params = new URLSearchParams({ page: String(page), per_page: tab === 'PENDING' ? '100' : '25' });
        if (tab) params.set('status', tab);
        Object.entries({ ...filters, search: debouncedSearch }).forEach(([key, value]) => value !== '' && params.set(key, value));
        return params.toString();
    }, [tab, page, filters.start_date, filters.end_date, filters.reference_state, filters.mixed, debouncedSearch]);

    useEffect(() => {
        const timeout = window.setTimeout(() => {
            setPage(1);
            setDebouncedSearch(filters.search.trim());
        }, 350);
        return () => window.clearTimeout(timeout);
    }, [filters.search]);

    const load = useCallback(async () => {
        const version = ++requestVersion.current;
        setLoading(true);
        try {
            const response = await apiConfig.get(`bank-transfer-payments?${query}`);
            if (version !== requestVersion.current) return;
            setRows(response.data.data || []);
            setSummary(response.data.summary || {});
            setDays(response.data.days || []);
            setMeta({ ...initialMeta, ...(response.data.meta || {}) });
            setSelectedIds((ids) => ids.filter((id) => (response.data.data || []).some((row) => row.id === id)));
        } catch (error) {
            if (version !== requestVersion.current) return;
            dispatch(addToast({ text: error?.response?.data?.message || 'No se pudieron cargar las transferencias.', type: toastType.ERROR }));
        } finally {
            if (version === requestVersion.current) setLoading(false);
        }
    }, [dispatch, query]);

    useEffect(() => { load(); }, [load]);

    useEffect(() => {
        if (!detail) return undefined;
        const old = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const close = (event) => event.key === 'Escape' && !busy && setDetail(null);
        document.addEventListener('keydown', close);
        return () => { document.body.style.overflow = old; document.removeEventListener('keydown', close); };
    }, [detail, busy]);

    const money = (value) => `${currency}${Number(value || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const changeTab = (key) => { setTab(key); setPage(1); setSelectedIds([]); setObserving(null); };
    const updateFilter = (key, value) => { setPage(1); setFilters((current) => ({ ...current, [key]: value })); };
    const toggleChip = (key, value) => updateFilter(key, filters[key] === value ? '' : value);
    const clearFilters = () => { setFilters(emptyFilters); setDebouncedSearch(''); setPage(1); };
    const errorText = (error, fallback) => {
        const errors = error?.response?.data?.errors;
        return errors ? Object.values(errors).flat()[0] : (error?.response?.data?.message || fallback);
    };

    const undo = async (ids) => {
        try {
            const response = await apiConfig.patch('bank-transfer-payments/reconciliation', { status: 'PENDING', ids });
            dispatch(addToast({ text: response.data.message }));
        } catch (error) {
            dispatch(addToast({ text: errorText(error, 'No se pudo deshacer.'), type: toastType.ERROR }));
        }
        load();
    };

    const notifyVerified = (message, ids) => dispatch(addToast({
        text: message, actionLabel: 'Deshacer', onAction: () => undo(ids),
    }));

    const setStatus = async (row, status, note = '') => {
        setBusy(`row-${row.id}`);
        try {
            const response = await apiConfig.patch(`bank-transfer-payments/${row.id}/reconciliation`, { status, note });
            if (status === 'VERIFIED') {
                notifyVerified(response.data.message, [row.id]);
            } else {
                dispatch(addToast({ text: response.data.message }));
            }
            setObserving(null);
            setConfirmDuplicate(null);
            setDetail((current) => current && current.id === row.id ? response.data.data : current);
            await load();
        } catch (error) {
            dispatch(addToast({ text: errorText(error, 'No se pudo actualizar.'), type: toastType.ERROR }));
        } finally { setBusy(null); }
    };

    const verify = (row) => {
        if (row.duplicate_count > 1 && confirmDuplicate !== row.id) {
            setConfirmDuplicate(row.id);
            return;
        }
        setStatus(row, 'VERIFIED');
    };

    const startObserve = (row) => { setObserving(row.id); setObserveNote(row.reconciliation_note || ''); setConfirmDuplicate(null); };
    const saveObserve = (event, row) => {
        event.preventDefault();
        if (!observeNote.trim()) {
            dispatch(addToast({ text: 'Indica el motivo de la observación.', type: toastType.ERROR }));
            return;
        }
        setStatus(row, 'OBSERVED', observeNote.trim());
    };

    const verifyMany = async (payload, busyKey) => {
        setBusy(busyKey);
        try {
            const response = await apiConfig.patch('bank-transfer-payments/reconciliation', { status: 'VERIFIED', ...payload });
            notifyVerified(response.data.message, response.data.ids || []);
            setSelectedIds([]);
            await load();
        } catch (error) {
            dispatch(addToast({ text: errorText(error, 'No se pudieron verificar.'), type: toastType.ERROR }));
            if (error?.response?.status === 409) load();
        } finally { setBusy(null); }
    };

    const selectable = (row) => canReconcile && row.reconciliation_status !== 'VERIFIED';
    const toggleSelected = (id) => setSelectedIds((ids) => ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]);
    const selectedRows = rows.filter((row) => selectedIds.includes(row.id));
    const selectedAmount = selectedRows.reduce((sum, row) => sum + Number(row.amount || 0), 0);

    const groups = useMemo(() => {
        if (tab !== 'PENDING') return [{ date: null, rows }];
        const map = new Map();
        rows.forEach((row) => {
            if (!map.has(row.payment_date)) map.set(row.payment_date, []);
            map.get(row.payment_date).push(row);
        });
        return Array.from(map.entries()).map(([date, items]) => ({ date, rows: items, day: days.find((day) => day.date === date) }));
    }, [rows, days, tab]);

    const renderActions = (row) => {
        if (!canReconcile) return null;
        const working = busy === `row-${row.id}`;
        const status = row.reconciliation_status;
        return <div className="bt-row-actions" onClick={(event) => event.stopPropagation()}>
            {status !== 'VERIFIED' && <button type="button" className={`bt-btn-verify${confirmDuplicate === row.id ? ' is-confirm' : ''}`} disabled={working} onClick={() => verify(row)}>
                <i className="bi bi-check-lg" /> {confirmDuplicate === row.id ? 'Verificar igual' : 'Verificar'}
            </button>}
            {status === 'PENDING' && <button type="button" className="bt-btn-ghost" disabled={working} onClick={() => startObserve(row)}>Observar</button>}
            {status !== 'PENDING' && <button type="button" className="bt-btn-ghost" disabled={working} onClick={() => setStatus(row, 'PENDING')}>Reabrir</button>}
        </div>;
    };

    const renderRow = (row) => {
        const status = statuses[row.reconciliation_status] || statuses.PENDING;
        const isDuplicate = row.duplicate_count > 1;
        const transfer = row.sale.payments.filter((payment) => payment.payment_type !== 3);
        return <div key={row.id} className={`bt-row${selectedIds.includes(row.id) ? ' is-selected' : ''}`}>
            <div className="bt-row-main" role="button" tabIndex={0} onClick={() => setDetail(row)} onKeyDown={(event) => event.key === 'Enter' && setDetail(row)}>
                {selectable(row)
                    ? <label className="bt-check" onClick={(event) => event.stopPropagation()}><input type="checkbox" checked={selectedIds.includes(row.id)} onChange={() => toggleSelected(row.id)} aria-label={`Seleccionar transferencia de ${money(row.amount)}`} /></label>
                    : <span className="bt-check" />}
                <div className="bt-time"><strong>{timeLabel(row.created_at) || '—'}</strong>{tab !== 'PENDING' && <small>{dayLabel(row.payment_date)}</small>}</div>
                <div className="bt-money"><strong>{money(row.amount)}</strong>{row.sale.is_mixed && <small>de {money(row.sale.grand_total)}</small>}</div>
                <div className="bt-who">
                    <strong>{row.sale.customer?.name || 'Sin cliente'}</strong>
                    <small>
                        {row.reference ? <span className="bt-ref">Ref. {row.reference}</span> : <span className="bt-ref is-empty">Sin referencia</span>}
                        <span>{row.sale.reference_code}{row.sale.cashier ? ` · ${row.sale.cashier}` : ''}</span>
                    </small>
                    <div className="bt-tags">
                        {isDuplicate && <span className="bt-tag is-danger"><i className="bi bi-exclamation-triangle" /> Referencia repetida ({row.duplicate_count})</span>}
                        {row.sale.is_mixed && <span className="bt-tag">Pago mixto{transfer.length ? `: ${transfer.map((payment) => `${paymentNames[payment.payment_type]} ${money(payment.amount)}`).join(' + ')}` : ''}</span>}
                        {tab !== 'PENDING' && <span className={`bt-status ${status[1]}`}>{status[0]}</span>}
                        {row.reconciliation_status === 'OBSERVED' && row.reconciliation_note && <span className="bt-tag is-note">{row.reconciliation_note}</span>}
                        {row.reconciliation_status === 'VERIFIED' && row.reconciled_by && <span className="bt-tag is-muted">por {row.reconciled_by}</span>}
                    </div>
                </div>
                {renderActions(row)}
            </div>
            {confirmDuplicate === row.id && <div className="bt-inline-warning"><i className="bi bi-exclamation-triangle" /> Esta referencia y este monto aparecen en {row.duplicate_count} cobros. Revisa en el banco que sean transferencias distintas y pulsa «Verificar igual».</div>}
            {observing === row.id && <form className="bt-observe" onSubmit={(event) => saveObserve(event, row)}>
                <input autoFocus value={observeNote} maxLength={1000} onChange={(event) => setObserveNote(event.target.value)} placeholder="¿Qué pasó? Ej. no aparece en el banco, monto distinto…" />
                <button type="submit" className="bt-btn-warn" disabled={busy === `row-${row.id}`}>Observar</button>
                <button type="button" className="bt-btn-ghost" onClick={() => setObserving(null)}>Cancelar</button>
            </form>}
        </div>;
    };

    const pendingTotal = Number(summary.pending_total || 0);

    return <MasterLayout>
        <TabTitle title="Cobros por transferencia" />
        {loading && <TopProgressBar force />}
        <main className="bt-module">
            <header className="bt-heading">
                <div>
                    <h1>Cobros por transferencia</h1>
                    <p className="bt-summary-line">
                        {pendingTotal > 0
                            ? <><b className="is-pending">{pendingTotal} por revisar · {money(summary.pending_amount)}</b><span>·</span></>
                            : <><b className="is-ok"><i className="bi bi-check-circle" /> Todo al día</b><span>·</span></>}
                        {summary.verified_month || 0} verificadas este mes
                    </p>
                </div>
                <button className="bt-refresh" type="button" onClick={load} disabled={loading}><i className="bi bi-arrow-clockwise" /> Actualizar</button>
            </header>

            <section className="bt-card">
                <nav className="bt-tabs" role="tablist">
                    {tabs.map((item) => <button key={item.key || 'all'} type="button" role="tab" aria-selected={tab === item.key} className={tab === item.key ? 'is-active' : ''} onClick={() => changeTab(item.key)}>
                        {item.label}<span>{summary[item.count] ?? 0}</span>
                    </button>)}
                </nav>

                <div className="bt-toolbar">
                    <label className="bt-search"><i className="bi bi-search" /><input value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} placeholder="Buscar referencia, venta o cliente" aria-label="Buscar" /></label>
                    <div className="bt-dates">
                        <input type="date" value={filters.start_date} onChange={(event) => updateFilter('start_date', event.target.value)} aria-label="Desde" />
                        <span>a</span>
                        <input type="date" value={filters.end_date} onChange={(event) => updateFilter('end_date', event.target.value)} aria-label="Hasta" />
                    </div>
                    <div className="bt-chips">
                        <button type="button" className={filters.reference_state === 'duplicate' ? 'is-active' : ''} onClick={() => toggleChip('reference_state', 'duplicate')}>Posible duplicada</button>
                        <button type="button" className={filters.reference_state === 'missing' ? 'is-active' : ''} onClick={() => toggleChip('reference_state', 'missing')}>Sin referencia</button>
                        <button type="button" className={filters.mixed === '1' ? 'is-active' : ''} onClick={() => toggleChip('mixed', '1')}>Pago mixto</button>
                        {hasFilters && <button type="button" className="bt-clear" onClick={clearFilters}>Limpiar</button>}
                    </div>
                </div>

                {!loading && rows.length === 0 && <div className="bt-empty">
                    {tab === 'PENDING' && !hasFilters
                        ? <><i className="bi bi-check2-circle is-ok" /><strong>Todo al día</strong><span>No hay transferencias por revisar.</span></>
                        : <><i className="bi bi-bank" /><strong>No hay transferencias con estos filtros</strong><span>Prueba cambiando las fechas o la búsqueda.</span></>}
                </div>}

                {groups.filter((group) => group.rows.length > 0).map((group) => <section key={group.date || 'list'} className="bt-group">
                    {group.date && <header className="bt-day">
                        <div>
                            <strong>{dayLabel(group.date)}</strong>
                            <span>{group.day ? `${group.day.count} ${group.day.count === 1 ? 'transferencia' : 'transferencias'} · ${money(group.day.amount)}` : ''}</span>
                            {group.day && group.rows.length < group.day.count && <small>Mostrando {group.rows.length} de {group.day.count}</small>}
                        </div>
                        {canReconcile && group.day && !hasNarrowingFilters && <button type="button" className="bt-btn-day" disabled={busy === `day-${group.date}`}
                            onClick={() => verifyMany({ date: group.date, expected_count: group.day.count, expected_amount: group.day.amount }, `day-${group.date}`)}>
                            <i className="bi bi-check2-all" /> {busy === `day-${group.date}` ? 'Verificando…' : `Verificar el día (${money(group.day.amount)})`}
                        </button>}
                    </header>}
                    {group.rows.map(renderRow)}
                </section>)}

                {meta.last_page > 1 && <footer className="bt-pagination"><span>{meta.from || 0}–{meta.to || 0} de {meta.total || 0}</span><div><button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Página anterior"><i className="bi bi-chevron-left" /></button><b>Página {page} de {meta.last_page}</b><button type="button" disabled={page >= meta.last_page} onClick={() => setPage((p) => p + 1)} aria-label="Página siguiente"><i className="bi bi-chevron-right" /></button></div></footer>}
            </section>

            {tab === 'PENDING' && pendingTotal > 0 && <p className="bt-tip"><i className="bi bi-lightbulb" /> Abre la app del banco: si el total del día coincide, pulsa «Verificar el día». Si no, compara por hora y monto, y marca «Observar» la que no aparezca.</p>}
        </main>

        {selectedRows.length > 0 && <div className="bt-selection-bar">
            <span><b>{selectedRows.length}</b> {selectedRows.length === 1 ? 'seleccionada' : 'seleccionadas'} · {money(selectedAmount)}</span>
            <button type="button" className="bt-btn-verify" disabled={busy === 'bulk'} onClick={() => verifyMany({ ids: selectedRows.map((row) => row.id) }, 'bulk')}><i className="bi bi-check-lg" /> {busy === 'bulk' ? 'Verificando…' : `Verificar seleccionadas (${selectedRows.length})`}</button>
            <button type="button" className="bt-btn-ghost" onClick={() => setSelectedIds([])}>Quitar selección</button>
        </div>}

        {detail && createPortal(<div className="bt-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !busy && setDetail(null)}><section className="bt-modal" role="dialog" aria-modal="true" aria-labelledby="bt-detail-title">
            <header><div className="bt-modal-icon"><i className="bi bi-bank" /></div><div><span className={`bt-status ${(statuses[detail.reconciliation_status] || statuses.PENDING)[1]}`}>{(statuses[detail.reconciliation_status] || statuses.PENDING)[0]}</span><h2 id="bt-detail-title">{money(detail.amount)} · {timeLabel(detail.created_at)}</h2><p>{dayLabel(detail.payment_date)} · {detail.sale.reference_code} · {detail.sale.customer?.name || 'Sin cliente'}</p></div><button type="button" onClick={() => setDetail(null)} disabled={Boolean(busy)} aria-label="Cerrar"><i className="bi bi-x-lg" /></button></header>
            <div className="bt-modal-body">
                <div className="bt-detail-grid">
                    <article><span>Referencia</span><strong>{detail.reference || 'Sin referencia'}</strong></article>
                    <article><span>Total de la venta</span><strong>{money(detail.sale.grand_total)}</strong>{detail.sale.electronic_document && <small>Factura {detail.sale.electronic_document}</small>}</article>
                    <article><span>Sucursal</span><strong>{detail.sale.warehouse?.name || '—'}</strong></article>
                    <article><span>Cajero</span><strong>{detail.sale.cashier || '—'}</strong></article>
                </div>
                <div className="bt-breakdown"><h3>Cómo se cobró la venta</h3>{detail.sale.payments.map((payment, index) => <div key={index}><span><i className={`bi ${payment.payment_type === 3 ? 'bi-bank' : 'bi-cash-stack'}`} /> {paymentNames[payment.payment_type]}{payment.reference ? <small>Ref. {payment.reference}</small> : null}</span><strong>{money(payment.amount)}</strong></div>)}</div>
                {detail.duplicate_count > 1 && <div className="bt-warning"><i className="bi bi-exclamation-triangle" /><span><strong>Referencia repetida</strong>Esta referencia y este monto aparecen en {detail.duplicate_count} cobros en menos de 30 días. Revisa en el banco que sean transferencias distintas.</span></div>}
                {detail.reconciliation_status !== 'PENDING' && <div className="bt-review-info"><strong>{detail.reconciliation_status === 'VERIFIED' ? 'Verificada' : 'Observada'}{detail.reconciled_by ? ` por ${detail.reconciled_by}` : ''}</strong>{detail.reconciled_at && <small>{new Date(detail.reconciled_at).toLocaleString('es-EC')}</small>}{detail.reconciliation_note && <p>{detail.reconciliation_note}</p>}</div>}
                {canReconcile && <div className="bt-modal-actions">
                    {observing === detail.id
                        ? <form className="bt-observe is-modal" onSubmit={(event) => saveObserve(event, detail)}>
                            <input autoFocus value={observeNote} maxLength={1000} onChange={(event) => setObserveNote(event.target.value)} placeholder="¿Qué pasó? Ej. no aparece en el banco" />
                            <button type="submit" className="bt-btn-warn" disabled={Boolean(busy)}>Observar</button>
                            <button type="button" className="bt-btn-ghost" onClick={() => setObserving(null)}>Cancelar</button>
                        </form>
                        : <>
                            {detail.reconciliation_status !== 'VERIFIED' && <button type="button" className={`bt-btn-verify${confirmDuplicate === detail.id ? ' is-confirm' : ''}`} disabled={Boolean(busy)} onClick={() => verify(detail)}><i className="bi bi-check-lg" /> {confirmDuplicate === detail.id ? 'Verificar igual' : 'Verificar'}</button>}
                            {detail.reconciliation_status === 'PENDING' && <button type="button" className="bt-btn-ghost" disabled={Boolean(busy)} onClick={() => startObserve(detail)}>Observar</button>}
                            {detail.reconciliation_status !== 'PENDING' && <button type="button" className="bt-btn-ghost" disabled={Boolean(busy)} onClick={() => setStatus(detail, 'PENDING')}>Reabrir</button>}
                        </>}
                </div>}
            </div>
        </section></div>, document.body)}
    </MasterLayout>;
};

export default BankTransferPayments;
