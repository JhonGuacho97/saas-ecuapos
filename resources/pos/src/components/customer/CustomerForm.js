import React, { useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { Link, useNavigate } from 'react-router-dom';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import { Tokens, toastType } from '../../constants';
import { validarIdentificacion } from '../../utils/identificacionValidator';
import { apiMessage } from './customerShared';
import './customer-credit.scss';

/**
 * Formulario de cliente: primero la cédula o el RUC (se reconoce solo por
 * la cantidad de dígitos), los datos del SRI se cargan solos y avisa si
 * el cliente ya existe. El modal del POS usa su propio formulario.
 */

const EMPTY = {
    tipo_identificacion: '05', identification: '', name: '', email: '', phone: '', address: '',
    city: '', country: 'Ecuador', credit_enabled: false, credit_limit: '0.00', default_payment_terms_days: 0,
};

/** 10 dígitos = cédula, 13 = RUC; pasaporte solo si se elige. */
const detectTipo = (value, passport) => {
    if (passport) return '06';
    return String(value || '').length > 10 ? '04' : '05';
};
const isComplete = (tipo, value) => (tipo === '05' && value.length === 10) || (tipo === '04' && value.length === 13);

const sriFetch = async (identification) => {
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

const CustomerForm = ({ customer = null }) => {
    const dispatch = useDispatch();
    const navigate = useNavigate();
    const isEdit = Boolean(customer);
    const walkIn = customer?.tipo_identificacion === '07';
    const lockedId = isEdit && Boolean(customer.identification);
    const [form, setForm] = useState(() => (customer ? {
        ...EMPTY, ...Object.fromEntries(Object.entries(customer).map(([key, value]) => [key, value ?? EMPTY[key] ?? ''])),
        credit_enabled: Boolean(customer.credit_enabled),
    } : EMPTY));
    const [passport, setPassport] = useState(customer?.tipo_identificacion === '06');
    const [errors, setErrors] = useState({});
    const [duplicate, setDuplicate] = useState(null);
    const [sri, setSri] = useState({ loading: false, status: '', message: '' });
    const [extra, setExtra] = useState(Boolean(customer?.city && customer.city !== 'S/N') || false);
    const [saving, setSaving] = useState(false);
    const looked = useRef(customer?.identification || '');
    const nameRef = useRef(null);

    const set = (name, value) => {
        setForm((current) => ({ ...current, [name]: value }));
        setErrors((current) => ({ ...current, [name]: null }));
    };

    const lookupSri = async (identification, manual = false) => {
        setSri({ loading: true, status: '', message: '' });
        try {
            const data = await sriFetch(identification);
            setForm((current) => ({
                ...current,
                name: data.name || current.name,
                email: current.email || data.email || '',
                phone: current.phone || data.phone || '',
                address: data.address || current.address,
                city: data.city || current.city,
                country: data.country || current.country,
            }));
            setSri({ loading: false, status: 'ok', message: data.name ? `Encontrado en el SRI: ${data.name}` : 'Datos cargados del SRI.' });
            setErrors((current) => ({ ...current, name: null, address: null }));
        } catch (error) {
            setSri({ loading: false, status: 'error', message: manual ? error.message : 'No lo encontramos en el SRI. Escribe los datos a mano.' });
            nameRef.current?.focus();
        }
    };

    // Cuando el número queda completo: ¿ya existe? Si no, se buscan sus datos.
    useEffect(() => {
        const value = form.identification.trim();
        const tipo = form.tipo_identificacion;
        if (walkIn || lockedId) return undefined;
        const ready = tipo === '06' ? value.length >= 5 : isComplete(tipo, value) && !validarIdentificacion(tipo, value);
        if (!ready) { setDuplicate(null); return undefined; }
        let active = true;
        const timer = setTimeout(() => {
            apiConfig.get('customers-directory/lookup', { params: { identification: value, except: customer?.id } })
                .then((response) => {
                    if (!active) return;
                    setDuplicate(response.data.exists ? response.data.customer : null);
                    if (!response.data.exists && tipo !== '06' && looked.current !== value && !form.name.trim()) {
                        looked.current = value;
                        lookupSri(value);
                    }
                })
                .catch(() => {});
        }, tipo === '06' ? 500 : 150);
        return () => { active = false; clearTimeout(timer); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [form.identification, form.tipo_identificacion]);

    const changeId = (raw) => {
        const value = passport ? raw.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20) : raw.replace(/\D/g, '').slice(0, 13);
        const tipo = detectTipo(value, passport);
        setForm((current) => ({ ...current, identification: value, tipo_identificacion: tipo }));
        setErrors((current) => ({ ...current, identification: null }));
        setSri({ loading: false, status: '', message: '' });
    };
    const togglePassport = () => {
        const next = !passport;
        setPassport(next);
        setForm((current) => ({ ...current, identification: '', tipo_identificacion: next ? '06' : '05' }));
        setDuplicate(null);
        setSri({ loading: false, status: '', message: '' });
    };

    const idValue = form.identification.trim();
    const idError = walkIn || lockedId ? null : errors.identification || (idValue && (form.tipo_identificacion === '06' || isComplete(form.tipo_identificacion, idValue)) ? validarIdentificacion(form.tipo_identificacion, idValue) : null);
    const idLabel = walkIn ? 'Consumidor final' : passport ? 'Pasaporte' : idValue.length === 0 ? 'Cédula o RUC' : form.tipo_identificacion === '04' ? 'RUC' : 'Cédula';
    const idHint = () => {
        if (walkIn) return 'Cliente del sistema: no lleva identificación.';
        if (lockedId) return 'La identificación no se cambia porque ya puede tener facturas emitidas.';
        if (idError) return idError;
        if (passport) return 'Pasaporte o identificación del exterior (5 a 20 caracteres).';
        if (!idValue) return 'Escribe la cédula (10 dígitos) o el RUC (13 dígitos).';
        if (idValue.length < 10) return `Faltan ${10 - idValue.length} dígitos para la cédula.`;
        if (idValue.length > 10 && idValue.length < 13) return `Faltan ${13 - idValue.length} dígitos para el RUC.`;
        return form.tipo_identificacion === '04' ? 'RUC completo.' : 'Cédula válida. Si es RUC, sigue escribiendo.';
    };

    const validate = () => {
        const next = {};
        if (!form.name.trim()) next.name = 'Escribe el nombre del cliente.';
        if (!form.address.trim()) next.address = 'Escribe la dirección (va en la factura).';
        const checkId = !walkIn && !lockedId;
        // Sin identificación el sistema lo trataría como Consumidor Final.
        if (checkId && !idValue) next.identification = 'Escribe la cédula, el RUC o el pasaporte.';
        if (checkId && idValue && !passport && !isComplete(form.tipo_identificacion, idValue)) next.identification = 'La cédula lleva 10 dígitos y el RUC 13.';
        const idCheck = checkId ? validarIdentificacion(form.tipo_identificacion, idValue) : null;
        if (idCheck) next.identification = idCheck;
        if (form.email && !/^\S+@\S+\.\S+$/.test(form.email.trim())) next.email = 'El correo no parece válido.';
        if (form.credit_enabled && Number(form.credit_limit) < 0) next.credit_limit = 'El cupo no puede ser negativo.';
        if (form.credit_enabled && Number(form.default_payment_terms_days) < 0) next.default_payment_terms_days = 'El plazo no puede ser negativo.';
        setErrors(next);
        return Object.keys(next).length === 0;
    };

    const submit = (event) => {
        event.preventDefault();
        if (saving || !validate()) return;
        if (duplicate) { dispatch(addToast({ text: `Ya está registrado como ${duplicate.name}.`, type: toastType.ERROR })); return; }
        const payload = {
            tipo_identificacion: form.tipo_identificacion,
            identification: idValue || null,
            name: form.name.trim(),
            email: form.email.trim(),
            phone: form.phone.trim(),
            address: form.address.trim(),
            city: form.city.trim(),
            country: form.country.trim(),
            credit_enabled: Boolean(form.credit_enabled),
            credit_limit: form.credit_enabled ? Number(form.credit_limit || 0) : Number(customer?.credit_limit || 0),
            default_payment_terms_days: form.credit_enabled ? Number(form.default_payment_terms_days || 0) : Number(customer?.default_payment_terms_days || 0),
        };
        if (lockedId || walkIn) { delete payload.identification; delete payload.tipo_identificacion; }
        setSaving(true);
        const request = isEdit ? apiConfig.patch(`customers/${customer.id}`, payload) : apiConfig.post('customers', payload);
        request.then((response) => {
            const id = response.data?.data?.id || customer?.id;
            dispatch(addToast({ text: isEdit ? 'Cambios guardados.' : `${payload.name} quedó registrado.` }));
            navigate(id ? `/app/customers/detail/${id}` : '/app/customers');
        }).catch((failure) => {
            const fieldErrors = failure?.response?.data?.errors;
            if (fieldErrors) setErrors(Object.fromEntries(Object.entries(fieldErrors).map(([key, value]) => [key, [].concat(value)[0]])));
            dispatch(addToast({ text: apiMessage(failure, 'No se pudo guardar el cliente.'), type: toastType.ERROR }));
            setSaving(false);
        });
    };

    const field = (name, label, props = {}) => <label className={props.wide ? 'is-wide' : ''}>
        <span>{label}{props.optional && <small> (opcional)</small>}</span>
        <input name={name} ref={props.inputRef} type={props.type || 'text'} value={form[name] ?? ''} onChange={(event) => set(name, event.target.value)}
            placeholder={props.placeholder} maxLength={props.maxLength || 255} inputMode={props.inputMode} autoComplete='off' className={errors[name] ? 'is-invalid' : ''} />
        {errors[name] ? <span className='cus-error'>{errors[name]}</span> : props.help && <span className='cus-help'>{props.help}</span>}
    </label>;

    return <form className='cus-form' onSubmit={submit} noValidate>
        <section className='cus-card'>
            <h2 className='cus-card-title'><i className='bi bi-person-vcard' />Identificación</h2>
            <div className='cus-id'>
                <div className={`cus-id-input${idError ? ' is-invalid' : ''}`}>
                    <input value={walkIn ? '9999999999999' : form.identification} onChange={(event) => changeId(event.target.value)} disabled={walkIn || lockedId}
                        inputMode={passport ? 'text' : 'numeric'} placeholder={passport ? 'Ej. P1234567' : '0912345678 o 0912345678001'} aria-label='Cédula, RUC o pasaporte' autoFocus={!isEdit} autoComplete='off' />
                    <span className={`cus-id-type${idValue || walkIn ? '' : ' is-empty'}`}>{idLabel}</span>
                </div>
                {!walkIn && !lockedId && !passport && <button type='button' className='fin-btn-ghost' disabled={sri.loading || !isComplete(form.tipo_identificacion, idValue) || Boolean(idError)} onClick={() => { looked.current = idValue; lookupSri(idValue, true); }}>
                    {sri.loading ? <span className='spinner-border spinner-border-sm' /> : <i className='bi bi-search' />}Buscar en el SRI
                </button>}
            </div>
            <p className={`cus-id-hint${idError ? ' is-error' : sri.status === 'ok' ? ' is-ok' : ''}`}>
                {sri.loading ? 'Buscando sus datos en el SRI…' : sri.message || idHint()}
            </p>
            {duplicate && <div className='cus-dup'><i className='bi bi-exclamation-triangle' /><span>Ya está registrado como <b>{duplicate.name}</b>.</span><Link to={`/app/customers/detail/${duplicate.id}`}>Ver su ficha</Link></div>}
            {!walkIn && !lockedId && <p className='cus-pass'><button type='button' onClick={togglePassport}>{passport ? '← Usar cédula o RUC' : '¿Es pasaporte o del exterior?'}</button></p>}
        </section>

        <section className='cus-card'>
            <h2 className='cus-card-title'><i className='bi bi-person' />Datos del cliente</h2>
            <div className='cus-fields'>
                {field('name', 'Nombre o razón social', { wide: true, inputRef: nameRef, placeholder: 'Como aparecerá en la factura' })}
                {field('phone', 'Teléfono / WhatsApp', { optional: true, inputMode: 'tel', maxLength: 50, placeholder: '0991234567' })}
                {field('email', 'Correo', { optional: true, type: 'email', placeholder: 'Para enviarle sus facturas' })}
                {field('address', 'Dirección', { wide: true, placeholder: 'Calle, número, referencia' })}
            </div>
            <div className={`customer-extra${extra ? ' is-open' : ''}`} style={{ marginTop: 14 }}>
                <button type='button' className='customer-extra__toggle' onClick={() => setExtra((value) => !value)} aria-expanded={extra}>
                    <span><i className='bi bi-geo-alt' /> Información adicional <small>Ciudad y país (opcional)</small></span>
                    <i className={`bi bi-chevron-${extra ? 'up' : 'down'}`} />
                </button>
                {extra && <div className='cus-fields' style={{ padding: '0 16px 16px' }}>
                    {field('city', 'Ciudad', { help: 'Si la dejas vacía se usa la de tu sucursal.' })}
                    {field('country', 'País')}
                </div>}
            </div>
        </section>

        {!walkIn && <section className={`customer-credit-card ${form.credit_enabled ? 'is-enabled' : ''}`}>
            <div className='customer-credit-card__heading'>
                <div className='customer-credit-card__icon'><i className='bi bi-credit-card-2-front' /></div>
                <div><span>CONDICIONES COMERCIALES</span><h3>Control de crédito</h3><p>Un cupo y un plazo para las ventas que quedan por cobrar.</p></div>
                <label className='customer-credit-switch'><input type='checkbox' checked={Boolean(form.credit_enabled)} onChange={(event) => set('credit_enabled', event.target.checked)} /><span /><b>{form.credit_enabled ? 'Control activo' : 'Sin límite controlado'}</b></label>
            </div>
            {form.credit_enabled && <div className='customer-credit-fields'>
                <label>Cupo máximo<div><span>$</span><input type='number' min='0' step='0.01' value={form.credit_limit} onChange={(event) => set('credit_limit', event.target.value)} /></div>{errors.credit_limit && <small>{errors.credit_limit}</small>}</label>
                <label>Plazo habitual<div><input type='number' min='0' max='3650' value={form.default_payment_terms_days} onChange={(event) => set('default_payment_terms_days', event.target.value)} /><span>días</span></div>{errors.default_payment_terms_days && <small>{errors.default_payment_terms_days}</small>}</label>
                <p><i className='bi bi-info-circle' /> Las ventas a crédito usarán este plazo y no podrán superar el cupo disponible.</p>
            </div>}
        </section>}

        <div className='cus-savebar'>
            <Link className='fin-btn-ghost' to={isEdit ? `/app/customers/detail/${customer.id}` : '/app/customers'}>Cancelar</Link>
            <button type='submit' className='fin-btn-primary' disabled={saving || Boolean(duplicate)}>{saving ? 'Guardando…' : isEdit ? 'Guardar cambios' : 'Guardar cliente'}</button>
        </div>
    </form>;
};

export default CustomerForm;
