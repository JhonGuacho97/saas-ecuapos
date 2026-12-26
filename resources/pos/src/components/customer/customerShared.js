import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSelector } from 'react-redux';
import { Tokens } from '../../constants';
import '../finances/finances.scss';
import './customers.scss';

/** Piezas comunes de la lista, la ficha y el formulario de clientes. */

export const ID_TYPES = { '04': 'RUC', '05': 'Cédula', '06': 'Pasaporte', '07': 'Consumidor final', '08': 'Exterior' };

export const useMoney = () => {
    const currency = useSelector((state) => state.frontSetting?.value?.currency_symbol || '$');
    return (value) => `${Number(value || 0) < 0 ? '−' : ''}${currency}${Math.abs(Number(value || 0)).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((word) => word.charAt(0)).join('').toUpperCase() || '?';

/** Teléfono para WhatsApp: 0991234567 → 593991234567. */
export const whatsappNumber = (phone) => {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length < 9) return null;
    return digits.startsWith('0') ? `593${digits.slice(1)}` : digits;
};

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);
export const shortDate = (iso) => {
    if (!iso) return '';
    const [y, m, d] = String(iso).split('-').map(Number);
    return capitalize(new Date(y, m - 1, d).toLocaleDateString('es-EC', { day: 'numeric', month: 'short', year: 'numeric' }));
};

export const sinceLabel = (days) => {
    if (days === null || days === undefined) return 'Sin compras';
    if (days === 0) return 'Compró hoy';
    if (days === 1) return 'Compró ayer';
    if (days < 30) return `Hace ${days} días`;
    if (days < 60) return 'Hace 1 mes';
    if (days < 365) return `Hace ${Math.floor(days / 30)} meses`;
    return days < 730 ? 'Hace 1 año' : `Hace ${Math.floor(days / 365)} años`;
};

export const apiMessage = (error, fallback) => {
    const errors = error?.response?.data?.errors;
    return errors ? Object.values(errors).flat()[0] : (error?.response?.data?.message || fallback);
};

export const CusModal = ({ title, icon, onClose, busy, children }) => createPortal(
    <div className='fin-backdrop' onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
        <section className='fin-modal' role='dialog' aria-modal='true' aria-label={title}>
            <header><span><i className={`bi ${icon}`} />{title}</span><button type='button' className='fin-close' onClick={onClose} disabled={busy} aria-label='Cerrar'><i className='bi bi-x-lg' /></button></header>
            {children}
        </section>
    </div>, document.body);

/** Menú «⋯» que se cierra al hacer clic afuera. */
export const MoreMenu = ({ items, label = 'Más opciones', icon = 'bi-three-dots' , text }) => {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
    useEffect(() => {
        if (!open) return undefined;
        const close = (event) => { if (ref.current && !ref.current.contains(event.target)) setOpen(false); };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);
    const visible = items.filter(Boolean);
    if (!visible.length) return null;
    return <div className='cus-menu' ref={ref}>
        <button type='button' className={text ? 'fin-btn-ghost' : 'cus-icon-btn'} aria-label={label} aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen((value) => !value); }}>
            <i className={`bi ${icon}`} />{text}
        </button>
        {open && <div className='cus-menu-list' role='menu'>
            {visible.map((item) => <button key={item.label} type='button' role='menuitem' className={item.danger ? 'is-danger' : ''}
                onClick={(event) => { event.stopPropagation(); setOpen(false); item.onClick(); }}>
                <i className={`bi ${item.icon}`} />{item.label}
            </button>)}
        </div>}
    </div>;
};

/** Botones de contacto: WhatsApp, llamar y correo. */
export const ContactButtons = ({ phone, email, compact }) => {
    const wa = whatsappNumber(phone);
    const digits = String(phone || '').replace(/\D/g, '');
    const stop = (event) => event.stopPropagation();
    return <span className={`cus-contact${compact ? ' is-compact' : ''}`}>
        {wa && <a href={`https://wa.me/${wa}`} target='_blank' rel='noopener noreferrer' className='is-wa' onClick={stop} title='Escribir por WhatsApp'><i className='bi bi-whatsapp' />{!compact && 'WhatsApp'}</a>}
        {digits && <a href={`tel:${digits}`} onClick={stop} title='Llamar'><i className='bi bi-telephone' />{!compact && 'Llamar'}</a>}
        {email && <a href={`mailto:${email}`} onClick={stop} title='Enviar correo'><i className='bi bi-envelope' />{!compact && 'Correo'}</a>}
    </span>;
};

/** Consulta de cédula/RUC en el SRI (la usan clientes y proveedores). */
export const sriFetch = async (identification) => {
    // fetch y no apiConfig: un 404 del SRI («no encontrado») no debe sacar
    // al usuario de la pantalla, que es lo que hace el interceptor.
    const headers = { Accept: 'application/json' };
    const token = localStorage.getItem(Tokens.ADMIN);
    const storeId = localStorage.getItem(Tokens.CURRENT_STORE_ID);
    if (token) headers.Authorization = `Bearer ${token}`;
    if (storeId) headers['X-Store-Id'] = storeId;
    const response = await fetch(`/api/sri/lookup?identification=${encodeURIComponent(identification)}`, { headers });
    let json = null;
    try { json = await response.json(); } catch { /* respuesta vacía */ }
    if (!response.ok) throw new Error(json?.debug_message || json?.message || 'No se encontró en el SRI.');
    return json || {};
};
