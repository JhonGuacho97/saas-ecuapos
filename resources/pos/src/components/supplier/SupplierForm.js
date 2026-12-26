import React, { useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { Link, useNavigate } from 'react-router-dom';
import apiConfig from '../../config/apiConfig';
import { addToast } from '../../store/action/toastAction';
import { toastType } from '../../constants';
import { validarIdentificacion } from '../../utils/identificacionValidator';
import { apiMessage, sriFetch } from '../customer/customerShared';
import { BANK_ACCOUNT_TYPES } from './supplierShared';

/**
 * Formulario de proveedor: primero el RUC (o la cédula), los datos del SRI
 * se cargan solos y avisa si ya existe. Solo el nombre es obligatorio.
 */

const EMPTY = {
    tipo_identificacion: '', identification: '', name: '', trade_name: '', contact_name: '', email: '', phone: '',
    address: '', city: '', country: 'Ecuador', payment_terms_days: '', bank_name: '', bank_account_type: '', bank_account_number: '',
};
const TERMS = [0, 15, 30, 45, 60];
const MODES = [
    { value: 'id', label: 'RUC o cédula' },
    { value: 'foreign', label: 'Del exterior' },
    { value: 'none', label: 'Sin identificación' },
];
const tipoFor = (digits) => (digits.length > 10 ? '04' : '05');
const isComplete = (tipo, value) => (tipo === '05' && value.length === 10) || (tipo === '04' && value.length === 13);
const SRI_FIELDS = ['name', 'trade_name', 'address', 'city'];

const SupplierForm = ({ supplier = null }) => {
    const dispatch = useDispatch();
    const navigate = useNavigate();
    const isEdit = Boolean(supplier);
    const [form, setForm] = useState(() => (supplier
        ? { ...EMPTY, ...Object.fromEntries(Object.entries(supplier).map(([key, value]) => [key, value ?? EMPTY[key] ?? ''])) }
        : EMPTY));
    const [mode, setMode] = useState(() => (supplier?.tipo_identificacion === '08' ? 'foreign' : supplier && !supplier.identification ? 'none' : 'id'));
    const [errors, setErrors] = useState({});
    const [duplicate, setDuplicate] = useState(null);
    const [sri, setSri] = useState({ loading: false, status: '', data: null, message: '' });
    const [autoFields, setAutoFields] = useState([]);
    const [customTerms, setCustomTerms] = useState(() => supplier?.payment_terms_days !== null && supplier?.payment_terms_days !== undefined && !TERMS.includes(Number(supplier.payment_terms_days)));
    const [saving, setSaving] = useState(false);
    const looked = useRef(supplier?.identification || '');
    const nameRef = useRef(null);

    const set = (name, value) => {
        setForm((current) => ({ ...current, [name]: value }));
        setErrors((current) => ({ ...current, [name]: null }));
        if (SRI_FIELDS.includes(name)) setAutoFields((current) => current.filter((field) => field !== name));
    };
    const idValue = form.identification.trim();
    const tipo = mode === 'foreign' ? '08' : mode === 'id' && idValue ? tipoFor(idValue) : '';

    const lookupSri = async (identification, manual = false) => {
        setSri({ loading: true, status: '', data: null, message: '' });
        try {
            const data = await sriFetch(identification);
            const filled = [];
            setForm((current) => {
                const next = { ...current };
                const put = (key, value) => { if (value) { next[key] = key === 'city' ? String(value) : value; filled.push(key); } };
                put('name', data.name);
                if (!current.trade_name) put('trade_name', data.trade_name);
                put('address', data.address);
                if (!current.city) put('city', data.city ? String(data.city).replace(/^\w/, (c) => c.toUpperCase()) : null);
                return next;
            });
            setAutoFields(filled);
            setErrors((current) => ({ ...current, name: null }));
            setSri({ loading: false, status: 'ok', data, message: '' });
        } catch (error) {
            setSri({ loading: false, status: 'error', data: null, message: manual ? error.message : 'No lo encontramos en el SRI. Escribe los datos a mano.' });
            nameRef.current?.focus();
        }
    };

    // Con el número completo: ¿ya existe? Si no, se buscan sus datos en el SRI.
    useEffect(() => {
        if (mode === 'none' || !idValue) { setDuplicate(null); return undefined; }
        const ready = mode === 'foreign' ? idValue.length >= 5 : isComplete(tipo, idValue) && !validarIdentificacion(tipo, idValue);
        if (!ready) { setDuplicate(null); return undefined; }
        let active = true;
        const timer = setTimeout(() => {
            apiConfig.get('suppliers-directory/lookup', { params: { identification: idValue, except: supplier?.id } })
                .then((response) => {
                    if (!active) return;
                    setDuplicate(response.data.exists ? response.data.supplier : null);
                    if (!response.data.exists && mode === 'id' && looked.current !== idValue && !form.name.trim()) {
                        looked.current = idValue;
                        lookupSri(idValue);
                    }
                })
                .catch(() => {});
        }, mode === 'foreign' ? 500 : 150);
        return () => { active = false; clearTimeout(timer); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [idValue, mode]);

    const changeId = (raw) => {
        const value = mode === 'foreign' ? raw.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20) : raw.replace(/\D/g, '').slice(0, 13);
        setForm((current) => ({ ...current, identification: value }));
        setErrors((current) => ({ ...current, identification: null }));
        if (sri.status) setSri({ loading: false, status: '', data: null, message: '' });
    };
    const changeMode = (next) => {
        setMode(next);
        setForm((current) => ({ ...current, identification: '' }));
        setDuplicate(null);
        setSri({ loading: false, status: '', data: null, message: '' });
        setErrors((current) => ({ ...current, identification: null }));
    };

    const complete = mode === 'id' && isComplete(tipo, idValue);
    const idError = errors.identification || (complete ? validarIdentificacion(tipo, idValue) : null);
    const typeLabel = mode === 'foreign' ? 'Exterior' : !idValue ? 'RUC o cédula' : tipo === '04' ? 'RUC' : 'Cédula';
    const hint = () => {
        if (idError) return idError;
        if (mode === 'foreign') return 'Identificación tributaria del exterior (5 a 20 caracteres).';
        if (!idValue) return 'Escribe el RUC (13 dígitos) o la cédula (10). Puedes dejarlo vacío.';
        if (idValue.length < 10) return `Faltan ${10 - idValue.length} dígitos para la cédula.`;
        if (idValue.length > 10 && idValue.length < 13) return `Faltan ${13 - idValue.length} dígitos para el RUC.`;
        return tipo === '04' ? 'RUC completo.' : 'Cédula válida. Si es RUC, sigue escribiendo.';
    };

    const validate = () => {
        const next = {};
        if (!form.name.trim()) next.name = 'Escribe el nombre del proveedor.';
        if (mode === 'id' && idValue) {
            if (!isComplete(tipo, idValue)) next.identification = 'El RUC lleva 13 dígitos y la cédula 10.';
            else if (validarIdentificacion(tipo, idValue)) next.identification = validarIdentificacion(tipo, idValue);
        }
        if (mode === 'foreign' && idValue && idValue.length < 5) next.identification = 'Escribe al menos 5 caracteres.';
        if (form.email && !/^\S+@\S+\.\S+$/.test(form.email.trim())) next.email = 'El correo no parece válido.';
        if (form.payment_terms_days !== '' && (Number(form.payment_terms_days) < 0 || Number(form.payment_terms_days) > 365)) next.payment_terms_days = 'Entre 0 y 365 días.';
        setErrors(next);
        return Object.keys(next).length === 0;
    };

    const submit = (event) => {
        event.preventDefault();
        if (saving || !validate()) return;
        if (duplicate) { dispatch(addToast({ text: `Ya está registrado como ${duplicate.name}.`, type: toastType.ERROR })); return; }
        const text = (key) => String(form[key] ?? '').trim();
        const payload = {
            tipo_identificacion: mode === 'none' || !idValue ? null : tipo,
            identification: mode === 'none' ? null : idValue || null,
            name: text('name'), trade_name: text('trade_name'), contact_name: text('contact_name'),
            email: text('email'), phone: text('phone'), address: text('address'), city: text('city'), country: text('country'),
            payment_terms_days: form.payment_terms_days === '' ? null : Number(form.payment_terms_days),
            bank_name: text('bank_name'), bank_account_type: form.bank_account_type || null, bank_account_number: text('bank_account_number'),
        };
        setSaving(true);
        const request = isEdit ? apiConfig.patch(`suppliers/${supplier.id}`, payload) : apiConfig.post('suppliers', payload);
        request.then((response) => {
            const id = response.data?.data?.id || supplier?.id;
            dispatch(addToast({ text: isEdit ? 'Cambios guardados.' : `${payload.name} quedó registrado.` }));
            navigate(id ? `/app/suppliers/detail/${id}` : '/app/suppliers');
        }).catch((failure) => {
            const fieldErrors = failure?.response?.data?.errors;
            if (fieldErrors) setErrors(Object.fromEntries(Object.entries(fieldErrors).map(([key, value]) => [key, [].concat(value)[0]])));
            dispatch(addToast({ text: apiMessage(failure, 'No se pudo guardar el proveedor.'), type: toastType.ERROR }));
            setSaving(false);
        });
    };

    const field = (name, label, props = {}) => <label className={props.wide ? 'is-wide' : ''}>
        <span>{label}{props.optional !== false && <small> (opcional)</small>}{autoFields.includes(name) && <small className='sup-sri'> · del SRI</small>}</span>
        <input name={name} ref={props.inputRef} type={props.type || 'text'} value={form[name] ?? ''} onChange={(event) => set(name, event.target.value)}
            placeholder={props.placeholder} maxLength={props.maxLength || 255} inputMode={props.inputMode} autoComplete='off'
            className={`${errors[name] ? 'is-invalid' : ''}${autoFields.includes(name) ? ' is-auto' : ''}`} />
        {errors[name] ? <span className='cus-error'>{errors[name]}</span> : props.help && <span className='cus-help'>{props.help}</span>}
    </label>;
    const termsValue = form.payment_terms_days === '' ? null : Number(form.payment_terms_days);

    return <form className='cus-form' onSubmit={submit} noValidate>
        <p className='sup-req'><span><i className='bi bi-asterisk' />Solo el <b>nombre</b> es obligatorio</span><span><i className='bi bi-check2-circle' />Lo demás lo completas cuando lo tengas</span></p>

        <section className='cus-card'>
            <h2 className='cus-card-title'><i className='bi bi-building' />Identificación</h2>
            <div className='sup-seg' role='tablist'>
                {MODES.map((item) => <button key={item.value} type='button' role='tab' aria-selected={mode === item.value} className={mode === item.value ? 'is-active' : ''} onClick={() => changeMode(item.value)}>{item.label}</button>)}
            </div>
            {mode !== 'none' && <>
                <div className='cus-id'>
                    <div className={`cus-id-input${idError ? ' is-invalid' : ''}`}>
                        <input value={form.identification} onChange={(event) => changeId(event.target.value)} inputMode={mode === 'foreign' ? 'text' : 'numeric'}
                            placeholder={mode === 'foreign' ? 'Ej. 20512345678' : '1791234567001'} aria-label={mode === 'foreign' ? 'Identificación del exterior' : 'RUC o cédula'} autoFocus={!isEdit} autoComplete='off' />
                        <span className={`cus-id-type${idValue || mode === 'foreign' ? '' : ' is-empty'}`}>{typeLabel}</span>
                    </div>
                    {mode === 'id' && <button type='button' className='fin-btn-ghost' disabled={sri.loading || !complete || Boolean(idError)} onClick={() => { looked.current = idValue; lookupSri(idValue, true); }}>
                        {sri.loading ? <span className='spinner-border spinner-border-sm' /> : <i className={`bi ${sri.status === 'ok' ? 'bi-arrow-clockwise' : 'bi-search'}`} />}{sri.status === 'ok' ? 'Volver a buscar' : 'Buscar en el SRI'}
                    </button>}
                </div>
                {sri.status === 'ok' && sri.data
                    ? <div className='sup-found'><i className='bi bi-patch-check' /><span><b>Encontrado en el SRI: {sri.data.name}</b><small>{[sri.data.status ? `Contribuyente ${String(sri.data.status).toLowerCase()}` : null, sri.data.taxpayer_type ? String(sri.data.taxpayer_type).toLowerCase() : null].filter(Boolean).join(' · ') || 'Datos cargados en el formulario'}</small></span><em>Datos cargados</em></div>
                    : <p className={`cus-id-hint${idError || sri.status === 'error' ? ' is-error' : ''}`}>{sri.loading ? 'Buscando sus datos en el SRI…' : sri.message || hint()}</p>}
                {duplicate && <div className='cus-dup'><i className='bi bi-exclamation-triangle' /><span>Ya está registrado como <b>{duplicate.name}</b>.</span><Link to={`/app/suppliers/detail/${duplicate.id}`}>Ver su ficha</Link></div>}
            </>}
            {mode === 'none' && <p className='cus-id-hint'>Puedes agregar el RUC después desde Editar. Lo necesitarás para compras con factura.</p>}
        </section>

        <section className='cus-card'>
            <h2 className='cus-card-title'><i className='bi bi-shop' />Datos del proveedor</h2>
            <div className='cus-fields'>
                {field('name', 'Razón social o nombre', { wide: true, optional: false, inputRef: nameRef, placeholder: 'Como aparece en sus facturas' })}
                {field('trade_name', 'Nombre comercial', { placeholder: 'Ej. Pacífico Shoes' })}
                {field('contact_name', 'Persona de contacto', { placeholder: 'Vendedor o encargado' })}
                {field('phone', 'Teléfono / WhatsApp', { inputMode: 'tel', maxLength: 50, placeholder: '0991234567' })}
                {field('email', 'Correo', { type: 'email', placeholder: 'Para enviarle pedidos' })}
                {field('address', 'Dirección', { wide: true, maxLength: 1000, placeholder: 'Calle, número, referencia' })}
                {field('city', 'Ciudad')}
                {field('country', 'País')}
            </div>
        </section>

        <section className='cus-card'>
            <h2 className='cus-card-title'><i className='bi bi-calendar2-check' />Cómo le pagas <small style={{ marginLeft: 'auto', textTransform: 'none', letterSpacing: 0, fontWeight: 650, color: '#a3adbd' }}>Opcional</small></h2>
            <div className='cus-fields'>
                <div className='is-wide' style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <span style={{ fontSize: '12.5px', fontWeight: 750, color: '#5b6679' }}>Plazo habitual de crédito</span>
                    <div className='sup-terms'>
                        {TERMS.map((days) => <button key={days} type='button' className={!customTerms && termsValue === days ? 'is-active' : ''} onClick={() => { setCustomTerms(false); set('payment_terms_days', termsValue === days && !customTerms ? '' : days); }}>{days === 0 ? 'De contado' : `${days} días`}</button>)}
                        <button type='button' className={customTerms ? 'is-active' : ''} onClick={() => { setCustomTerms(true); set('payment_terms_days', ''); }}>Otro…</button>
                        {customTerms && <input type='number' min='0' max='365' value={form.payment_terms_days} onChange={(event) => set('payment_terms_days', event.target.value)} placeholder='Días' aria-label='Días de crédito' autoFocus />}
                    </div>
                    {errors.payment_terms_days ? <span className='cus-error'>{errors.payment_terms_days}</span> : <span className='cus-help'>Al registrar una compra «A crédito», la fecha límite se llena sola con este plazo.</span>}
                </div>
            </div>
            <div className='cus-fields sup-bank'>
                {field('bank_name', 'Banco', { maxLength: 100, placeholder: 'Ej. Banco Pichincha' })}
                <label><span>Tipo de cuenta</span>
                    <select value={form.bank_account_type || ''} onChange={(event) => set('bank_account_type', event.target.value)}>
                        <option value=''>—</option>
                        {Object.entries(BANK_ACCOUNT_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                </label>
                {field('bank_account_number', 'Número de cuenta', { maxLength: 40, inputMode: 'numeric', placeholder: 'Para copiarlo al transferirle' })}
            </div>
        </section>

        <div className='cus-savebar'>
            <Link className='fin-btn-ghost' to={isEdit ? `/app/suppliers/detail/${supplier.id}` : '/app/suppliers'}>Cancelar</Link>
            <button type='submit' className='fin-btn-primary' disabled={saving || Boolean(duplicate)}>{saving ? 'Guardando…' : isEdit ? 'Guardar cambios' : 'Guardar proveedor'}</button>
        </div>
    </form>;
};

export default SupplierForm;
