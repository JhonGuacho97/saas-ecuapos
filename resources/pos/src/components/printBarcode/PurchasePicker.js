import React, { useEffect, useRef, useState } from 'react';
import { Modal } from 'react-bootstrap-v5';
import apiConfig from '../../config/apiConfig';

const STATUS = {
    1: { label: 'Recibida', className: 'is-received' },
    2: { label: 'Pendiente', className: 'is-pending' },
    3: { label: 'Ordenada', className: 'is-ordered' },
};

const PAGE_SIZE = 10;

const formatDate = (value) => {
    if (!value) return '';
    const [year, month, day] = String(value).slice(0, 10).split('-');
    return `${day}/${month}/${year}`;
};

const unitsOf = (purchase) =>
    (purchase.attributes.purchase_items || []).reduce((sum, item) => sum + Math.max(1, Math.floor(Number(item.quantity) || 0)), 0);

/**
 * Elige una compra para sacar sus etiquetas: las más recientes primero,
 * con búsqueda por referencia, proveedor o bodega.
 */
const PurchasePicker = ({ show, onHide, onPick, showWarehouse }) => {
    const [search, setSearch] = useState('');
    const [purchases, setPurchases] = useState([]);
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    const timer = useRef(null);
    const request = useRef(0);

    const load = (text) => {
        const current = ++request.current;
        setLoading(true);
        setFailed(false);
        const query = text.trim() ? `&filter[search]=${encodeURIComponent(text.trim())}` : '';
        apiConfig.get(`purchases?sort=-created_at&page[size]=${PAGE_SIZE}${query}`)
            .then((response) => current === request.current && setPurchases(response.data.data || []))
            .catch(() => current === request.current && (setPurchases([]), setFailed(true)))
            .finally(() => current === request.current && setLoading(false));
    };

    useEffect(() => {
        if (show) {
            setSearch('');
            load('');
        }
        return () => clearTimeout(timer.current);
    }, [show]);

    const onSearch = (event) => {
        const value = event.target.value;
        setSearch(value);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => load(value), 300);
    };

    return (
        <Modal show={show} onHide={onHide} centered size='lg' className='bpurchases'>
            <Modal.Header closeButton>
                <Modal.Title>Agregar desde una compra</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                <div className='bpurchases__search'>
                    <i className='bi bi-search' />
                    <input
                        type='text'
                        value={search}
                        onChange={onSearch}
                        placeholder='Busca por referencia, proveedor o bodega'
                        autoFocus
                    />
                </div>
                <p className='bpurchases__hint'>Se agrega una etiqueta por cada unidad comprada. Después puedes cambiar las cantidades.</p>

                {loading && !purchases.length ? (
                    <div className='bpurchases__state'>Cargando compras…</div>
                ) : failed ? (
                    <div className='bpurchases__state'>No se pudieron cargar las compras. Intenta de nuevo.</div>
                ) : !purchases.length ? (
                    <div className='bpurchases__state'>{search.trim() ? 'No hay compras que coincidan con la búsqueda.' : 'Todavía no hay compras registradas.'}</div>
                ) : (
                    <ul className={`bpurchases__list ${loading ? 'is-loading' : ''}`}>
                        {purchases.map((purchase) => {
                            const attributes = purchase.attributes;
                            const items = attributes.purchase_items || [];
                            const status = STATUS[attributes.status] || STATUS[1];
                            const units = unitsOf(purchase);
                            return (
                                <li key={purchase.id}>
                                    <button type='button' onClick={() => onPick(purchase)}>
                                        <span className='bpurchases__main'>
                                            <span className='bpurchases__ref'>{attributes.reference_code}</span>
                                            <span className='bpurchases__supplier'>
                                                {attributes.supplier_name}
                                                {showWarehouse && attributes.warehouse_name ? ` · ${attributes.warehouse_name}` : ''}
                                            </span>
                                        </span>
                                        <span className='bpurchases__date'>{formatDate(attributes.date)}</span>
                                        <span className={`bpurchases__status ${status.className}`}>{status.label}</span>
                                        <span className='bpurchases__count'>
                                            {items.length} {items.length === 1 ? 'producto' : 'productos'}
                                            <small>{units} {units === 1 ? 'etiqueta' : 'etiquetas'}</small>
                                        </span>
                                        <i className='bi bi-chevron-right' />
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </Modal.Body>
        </Modal>
    );
};

export default PurchasePicker;
