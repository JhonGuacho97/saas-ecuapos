import { useState } from 'react';
import { useDispatch } from 'react-redux';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import { apiMessage, sinceLabel } from '../customer/customerShared';
import './suppliers.scss';

/** Piezas comunes de la lista, la ficha y el formulario de proveedores. */

export const SUPPLIER_ID_TYPES = { '04': 'RUC', '05': 'Cédula', '08': 'Exterior' };
export const BANK_ACCOUNT_TYPES = { AHORROS: 'Ahorros', CORRIENTE: 'Corriente' };

export const idLabel = (supplier) => (supplier.identification
    ? `${SUPPLIER_ID_TYPES[supplier.tipo_identificacion] || 'ID'} ${supplier.identification}`
    : 'Sin RUC');

export const termsLabel = (days) => {
    if (days === null || days === undefined || days === '') return null;
    return Number(days) === 0 ? 'De contado' : `Crédito ${days} días`;
};

/** «Compraste hoy», «Hace 12 días»… según la última compra. */
export const lastBuyLabel = (days) => {
    if (days === 0) return 'Compraste hoy';
    if (days === 1) return 'Compraste ayer';
    return sinceLabel(days);
};

/** Eliminar solo procede si el proveedor no tiene compras ni pagos. */
export const useDeleteSupplier = () => {
    const dispatch = useDispatch();
    const [state, setState] = useState({ busy: false, error: '' });
    const remove = (supplier, onDone) => {
        setState({ busy: true, error: '' });
        apiConfig.delete(`suppliers/${supplier.id}`)
            .then(() => { dispatch(addToast({ text: `${supplier.name} fue eliminado.` })); onDone(); })
            .catch((failure) => setState({ busy: false, error: apiMessage(failure, 'No se pudo eliminar.') }));
    };
    return { ...state, remove, reset: () => setState({ busy: false, error: '' }) };
};
