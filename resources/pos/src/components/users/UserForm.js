import React, {useEffect, useMemo, useState} from 'react';
import Form from 'react-bootstrap/Form';
import {connect, useDispatch} from 'react-redux';
import {Link, useNavigate} from 'react-router-dom';
import * as EmailValidator from 'email-validator';
import {editUser} from '../../store/action/userAction';
import {addToast} from '../../store/action/toastAction';
import ImagePicker from '../../shared/image-picker/ImagePicker';
import {getAvatarName, getFormattedMessage, placeholderText, numValidate} from '../../shared/sharedMethod';
import user from '../../assets/images/avatar.png';
import ReactSelect from "../../shared/select/reactSelect";
import {fetchAllRoles} from "../../store/action/roleAction";
import apiConfig from "../../config/apiConfig";
import {Tokens, toastType} from "../../constants";
import "./users-form.scss";

/** Sección del formulario donde está cada campo (para llevar al usuario al error). */
const FIELD_SECTIONS = {
    first_name: 'user-section-personal',
    last_name: 'user-section-personal',
    email: 'user-section-personal',
    phone: 'user-section-personal',
    password: 'user-section-password',
    confirm_password: 'user-section-password',
    role_id: 'user-section-role',
    store_ids: 'user-section-stores',
};

const roleIdOf = (role) => {
    if (role && typeof role === 'object') {
        return Array.isArray(role.value) ? role.value[0] : role.value;
    }
    return role;
};

const sameStores = (a, b) => [...a].sort().join(',') === [...b].sort().join(',');

const UserForm = (props) => {
    const {addUserData, id, singleUser, isEdit, isCreate, fetchAllRoles, roles, isSaving} = props;
    const Dispatch = useDispatch()
    const navigate = useNavigate();
    const original = singleUser ? singleUser[0] : null;
    const currentStoreId = Number(localStorage.getItem(Tokens.CURRENT_STORE_ID)) || null;

    const [userValue, setUserValue] = useState({
        first_name: original ? original.first_name : '',
        last_name: original ? original.last_name : '',
        email: original ? original.email : '',
        phone: original ? original.phone : '',
        password: '',
        confirm_password: '',
        role_id: original ? original.role_id : '',
        image: original ? original.image : '',
        // Al crear, arranca marcada la tienda donde se está trabajando.
        store_ids: original
            ? (original.store_ids || []).map(storeId => +storeId)
            : (currentStoreId ? [currentStoreId] : []),
        // Bodega elegida en cada tienda; vacío = todas las bodegas.
        store_warehouses: original && original.store_warehouses ? {...original.store_warehouses} : {},
    });
    const [errors, setErrors] = useState({});
    const [showPassword, setShowPassword] = useState(false);
    const [assignable, setAssignable] = useState({stores: [], unrestricted_role_ids: [], loaded: false});

    const avatarName = getAvatarName(original && original.image === '' && original.first_name && original.last_name && original.first_name + ' ' + original.last_name)
    const newImg = original && original.image && original.image === null && avatarName;
    const [imagePreviewUrl, setImagePreviewUrl] = useState(newImg && newImg);
    const [selectImg, setSelectImg] = useState(null);

    const [selectedRole] = useState(original ? ([{
        label: original.role_id.label[0], value: original.role_id.value[0]
    }]) : null);

    useEffect(() => {
        fetchAllRoles()
        setImagePreviewUrl(original ? original.image && original.image : user);
        apiConfig.get('user-assignable-stores')
            .then(({data}) => {
                const payload = data.data || {};
                setAssignable({
                    stores: payload.stores || [],
                    unrestricted_role_ids: (payload.unrestricted_role_ids || []).map(Number),
                    loaded: true,
                });
            })
            .catch(({response}) => {
                setAssignable(prev => ({...prev, loaded: true}));
                Dispatch(addToast({
                    text: response?.data?.message || 'No se pudieron cargar las tiendas.',
                    type: toastType.ERROR,
                }));
            });
    }, []);

    const availableStores = assignable.stores;
    const isAdminRole = assignable.unrestricted_role_ids.includes(Number(roleIdOf(userValue.role_id)));

    const disabled = useMemo(() => {
        if (!original || selectImg) {
            return false;
        }
        const warehousesOf = (map, storeIds) => storeIds.map(storeId => `${storeId}:${map?.[storeId] || ''}`).sort().join(',');
        const originalStores = (original.store_ids || []).map(storeId => +storeId);
        return original.first_name === userValue.first_name
            && original.last_name === userValue.last_name
            && original.email === userValue.email
            && original.phone === userValue.phone
            && original.image === userValue.image
            && String(roleIdOf(original.role_id)) === String(roleIdOf(userValue.role_id))
            && sameStores(originalStores, userValue.store_ids)
            && warehousesOf(original.store_warehouses, originalStores) === warehousesOf(userValue.store_warehouses, userValue.store_ids);
    }, [original, selectImg, userValue]);

    const onRolesChange = (obj) => {
        setUserValue(prev => ({...prev, role_id: obj}))
        setErrors({});
    };

    const onStoreToggle = (storeId) => {
        setUserValue(prev => {
            const alreadyChecked = prev.store_ids.includes(storeId);
            const storeWarehouses = {...prev.store_warehouses};
            if (alreadyChecked) {
                delete storeWarehouses[storeId];
            }
            return {
                ...prev,
                store_ids: alreadyChecked
                    ? prev.store_ids.filter(id => id !== storeId)
                    : [...prev.store_ids, storeId],
                store_warehouses: storeWarehouses,
            };
        });
        setErrors({});
    };

    const onSelectAllStores = (e) => {
        setUserValue(prev => ({
            ...prev,
            store_ids: e.target.checked ? availableStores.map(store => store.id) : [],
            store_warehouses: e.target.checked ? prev.store_warehouses : {},
        }));
        setErrors({});
    };

    const onStoreWarehouseChange = (storeId, warehouseId) => {
        setUserValue(prev => ({
            ...prev,
            store_warehouses: {...prev.store_warehouses, [storeId]: warehouseId ? Number(warehouseId) : ''},
        }));
    };

    const handleValidation = () => {
        let errorss = {};
        if (!userValue['first_name']) {
            errorss['first_name'] = getFormattedMessage("user.input.first-name.validate.label");
        } else if (!userValue['last_name']) {
            errorss['last_name'] = getFormattedMessage("user.input.last-name.validate.label");
        } else if (!EmailValidator.validate(userValue['email'])) {
            if (!userValue['email']) {
                errorss['email'] = getFormattedMessage("user.input.email.validate.label");
            } else {
                errorss['email'] = getFormattedMessage("user.input.email.valid.validate.label");
            }
        } else if (!userValue['phone']) {
            errorss['phone'] = getFormattedMessage("user.input.phone-number.validate.label");
        } else if (!isEdit && !userValue['password']) {
            errorss['password'] = 'Escribe una contraseña.';
        } else if (!isEdit && userValue['password'] !== userValue['confirm_password']) {
            errorss['confirm_password'] = 'Las contraseñas no coinciden.';
        } else if (!userValue['role_id']) {
            errorss['role_id'] = getFormattedMessage("user.input.role.validate.label");
        } else if (userValue.store_ids.length === 0) {
            errorss['store_ids'] = 'Elige al menos una tienda.';
        }
        setErrors(errorss);

        const field = Object.keys(errorss)[0];
        if (field) {
            Dispatch(addToast({text: 'Revisa el campo marcado en rojo.', type: toastType.ERROR}));
            document.getElementById(FIELD_SECTIONS[field])?.scrollIntoView({behavior: 'smooth', block: 'start'});
            return false;
        }
        return true;
    };

    const onChangeInput = (e) => {
        e.preventDefault();
        setUserValue(inputs => ({...inputs, [e.target.name]: e.target.value}))
        setErrors({});
    };

    const handleImageChanges = (e) => {
        e.preventDefault();
        if (e.target.files.length > 0) {
            const file = e.target.files[0];
            if (file.type === 'image/jpeg' || file.type === 'image/png') {
                setSelectImg(file);
                const fileReader = new FileReader();
                fileReader.onloadend = () => {
                    setImagePreviewUrl(fileReader.result);
                };
                fileReader.readAsDataURL(file);
                setErrors({});
            }
        }
    };

    const prepareFormData = (data) => {
        const formData = new FormData();
        formData.append('first_name', data.first_name);
        formData.append('last_name', data.last_name);
        formData.append('email', data.email);
        formData.append('phone', data.phone);
        if (!isEdit) {
            formData.append('password', data.password);
            formData.append('confirm_password', data.confirm_password);
        }
        formData.append('role_id', roleIdOf(data.role_id));
        if (selectImg) {
            formData.append('image', data.image);
        }
        (data.store_ids || []).forEach(storeId => {
            formData.append('store_ids[]', storeId);
            // Los administradores ven todas las bodegas: no se les limita.
            formData.append(`store_warehouses[${storeId}]`, isAdminRole ? '' : (data.store_warehouses[storeId] || ''));
        });
        return formData;
    };

    const onSubmit = (event) => {
        event.preventDefault();
        userValue.image = selectImg;
        const valid = handleValidation();
        if (original && valid) {
            if (!disabled) {
                userValue.image = selectImg;
                Dispatch(editUser(id, prepareFormData(userValue), navigate));
            }
        } else if (valid) {
            setUserValue(userValue);
            addUserData(prepareFormData(userValue));
            setImagePreviewUrl(imagePreviewUrl ? imagePreviewUrl : user);
        }
    };

    const errorText = (field) => (
        errors[field] ? <span className='uf-error'>{errors[field]}</span> : null
    );

    const fieldClass = (field) => `uf-field${errors[field] ? ' has-error' : ''}`;

    const roleLabel = (() => {
        const role = userValue.role_id;
        if (!role || typeof role !== 'object') {
            return null;
        }
        return Array.isArray(role.label) ? role.label[0] : role.label;
    })();

    const selectedStores = availableStores.filter(store => userValue.store_ids.includes(store.id));
    const storeCountLabel = `${selectedStores.length} ${selectedStores.length === 1 ? 'tienda' : 'tiendas'}`;
    const warehouseLabel = (store) => {
        if (isAdminRole) {
            return 'todas las bodegas';
        }
        const warehouse = store.warehouses.find(item => item.id === Number(userValue.store_warehouses[store.id]));
        return warehouse ? warehouse.name : 'todas las bodegas';
    };

    const passwordInput = (name, placeholder) => (
        <div className='uf-password'>
            <input type={showPassword ? 'text' : 'password'} name={name} autoComplete='new-password'
                   placeholder={placeholder} className='form-control' value={userValue[name]}
                   onChange={(e) => onChangeInput(e)}/>
            <button type='button' className='uf-password-toggle'
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    onClick={() => setShowPassword(value => !value)}>
                <i className={`bi ${showPassword ? 'bi-eye-slash' : 'bi-eye'}`}/>
            </button>
        </div>
    );

    const sectionHeading = (icon, step, title, subtitle) => (
        <div className='uf-section-heading'>
            <span className='uf-section-icon'><i className={`bi ${icon}`}/></span>
            <div>
                <span className='uf-section-step'>{step}</span>
                <h2>{title}</h2>
                {subtitle && <p>{subtitle}</p>}
            </div>
        </div>
    );

    let step = 0;
    const nextStep = (name) => `${String(++step).padStart(2, '0')} · ${name}`;

    return (
        <main className='user-form-v2'>
            <header className='uf-hero'>
                <div>
                    <span className='uf-eyebrow'>Equipo y accesos</span>
                    <h1>{isEdit ? 'Editar usuario' : 'Nuevo usuario'}</h1>
                    <p>Datos, rol y en qué tiendas y bodegas puede trabajar.</p>
                </div>
                <div className='uf-hero-badge'>
                    <i className='bi bi-person-badge'/>
                    {roleLabel || 'Sin rol'} · {storeCountLabel}
                </div>
            </header>

            <div className='uf-card'>
                <Form className='uf-body' onSubmit={onSubmit}>
                    <section className='uf-section' id='user-section-personal'>
                        {sectionHeading('bi-person-vcard', nextStep('Perfil'), 'Datos personales',
                            'Así aparecerá en ventas, cajas y reportes.')}
                        <div className='uf-profile'>
                            <div className='uf-avatar'>
                                <ImagePicker user={user} isCreate={isCreate} avtarName={avatarName}
                                             imageTitle={placeholderText("globally.input.change-image.tooltip")}
                                             imagePreviewUrl={imagePreviewUrl} handleImageChange={handleImageChanges}/>
                                <span className='uf-avatar-caption'>Foto opcional</span>
                            </div>
                            <div className='uf-grid'>
                                <div className={fieldClass('first_name')}>
                                    <label className='form-label'>
                                        {getFormattedMessage("user.input.first-name.label")}<span className='required'/>
                                    </label>
                                    <input type='text' name='first_name' value={userValue.first_name}
                                           placeholder={placeholderText("user.input.first-name.placeholder.label")}
                                           className='form-control' autoFocus={true}
                                           onChange={(e) => onChangeInput(e)}/>
                                    {errorText('first_name')}
                                </div>
                                <div className={fieldClass('last_name')}>
                                    <label className='form-label'>
                                        {getFormattedMessage("user.input.last-name.label")}<span className='required'/>
                                    </label>
                                    <input type='text' name='last_name' className='form-control'
                                           placeholder={placeholderText("user.input.last-name.placeholder.label")}
                                           onChange={(e) => onChangeInput(e)}
                                           value={userValue.last_name}/>
                                    {errorText('last_name')}
                                </div>
                                <div className={fieldClass('email')}>
                                    <label className='form-label'>
                                        {getFormattedMessage("user.input.email.label")}<span className='required'/>
                                    </label>
                                    <input type='email' name='email' className='form-control' autoComplete='off'
                                           placeholder={placeholderText("user.input.email.placeholder.label")}
                                           onChange={(e) => onChangeInput(e)}
                                           value={userValue.email}/>
                                    {errorText('email')}
                                </div>
                                <div className={fieldClass('phone')}>
                                    <label className='form-label'>
                                        {getFormattedMessage("user.input.phone-number.label")}<span className='required'/>
                                    </label>
                                    <input type='text' name='phone' value={userValue.phone} inputMode='numeric'
                                           placeholder={placeholderText("user.input.phone-number.placeholder.label")}
                                           className='form-control' pattern='[0-9]*' min={0}
                                           onKeyPress={(event) => numValidate(event)}
                                           onChange={(e) => onChangeInput(e)}/>
                                    {errorText('phone')}
                                </div>
                            </div>
                        </div>
                    </section>

                    {isEdit ? null :
                        <section className='uf-section' id='user-section-password'>
                            {sectionHeading('bi-shield-lock', nextStep('Acceso'), 'Contraseña',
                                'Con su correo y esta contraseña entra al sistema.')}
                            <div className='uf-grid'>
                                <div className={fieldClass('password')}>
                                    <label className='form-label'>
                                        {getFormattedMessage("user.input.password.label")}<span className='required'/>
                                    </label>
                                    {passwordInput('password', placeholderText("user.input.password.placeholder.label"))}
                                    {errorText('password')}
                                </div>
                                <div className={fieldClass('confirm_password')}>
                                    <label className='form-label'>
                                        {getFormattedMessage("user.input.confirm-password.label")}<span className='required'/>
                                    </label>
                                    {passwordInput('confirm_password', placeholderText("user.input.confirm-password.placeholder.label"))}
                                    {errorText('confirm_password')}
                                </div>
                            </div>
                        </section>}

                    <section className='uf-section' id='user-section-role'>
                        {sectionHeading('bi-person-gear', nextStep('Permisos'), 'Rol',
                            'Define qué puede hacer. Se usa el mismo rol en todas sus tiendas.')}
                        <div className='uf-grid'>
                            <div>
                                <ReactSelect title={getFormattedMessage("user.input.role.label")}
                                             placeholder={placeholderText("user.input.role.placeholder.label")}
                                             defaultValue={selectedRole}
                                             data={roles} onChange={onRolesChange} errors={errors['role_id']}/>
                            </div>
                            {isAdminRole &&
                                <div className='uf-admin-note align-self-end'>
                                    <i className='bi bi-stars'/>
                                    Rol de administrador: ve todas las bodegas de sus tiendas.
                                </div>}
                        </div>
                    </section>

                    <section className='uf-section' id='user-section-stores'>
                        {sectionHeading('bi-shop', nextStep('Tiendas y bodegas'), 'Dónde trabaja',
                            'Al iniciar sesión solo verá las tiendas que marques. En cada una puedes limitarlo a una bodega.')}
                        {availableStores.length > 1 &&
                            <div className='uf-stores-toolbar'>
                                <span className='uf-hint m-0'>{storeCountLabel} de {availableStores.length}</span>
                                <button type='button' className='uf-link-button'
                                        onClick={() => onSelectAllStores({target: {checked: userValue.store_ids.length !== availableStores.length}})}>
                                    {userValue.store_ids.length === availableStores.length ? 'Quitar todas' : 'Marcar todas'}
                                </button>
                            </div>}
                        {!assignable.loaded && <p className='uf-hint'>Cargando tiendas...</p>}
                        <div className='uf-stores'>
                            {availableStores.map(store => {
                                const checked = userValue.store_ids.includes(store.id);
                                return (
                                    <div key={store.id} className={`uf-store${checked ? ' is-selected' : ''}`}>
                                        <button type='button' className='uf-store-toggle' aria-pressed={checked}
                                                onClick={() => onStoreToggle(store.id)}>
                                            <span className='uf-store-icon'><i className='bi bi-shop'/></span>
                                            <span className='uf-store-name'>{store.name}</span>
                                            {!store.is_active && <span className='uf-store-badge'>Desactivada</span>}
                                            <i className={`uf-store-check bi ${checked ? 'bi-check-circle-fill' : 'bi-circle'}`}/>
                                        </button>
                                        {!checked ? (
                                            <span className='uf-store-detail'>Toca para darle acceso a esta tienda.</span>
                                        ) : isAdminRole ? (
                                            <span className='uf-store-detail'>Todas las bodegas</span>
                                        ) : store.warehouses.length === 0 ? (
                                            <span className='uf-store-detail'>Esta tienda no tiene bodegas activas.</span>
                                        ) : (
                                            <div>
                                                <label className='form-label' htmlFor={`store-warehouse-${store.id}`}>Bodega</label>
                                                <select id={`store-warehouse-${store.id}`} className='form-select'
                                                        value={userValue.store_warehouses[store.id] || ''}
                                                        onChange={(e) => onStoreWarehouseChange(store.id, e.target.value)}>
                                                    <option value=''>Todas las bodegas</option>
                                                    {store.warehouses.map(warehouse => (
                                                        <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
                                                    ))}
                                                </select>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                        {errorText('store_ids')}
                    </section>

                    <div className='uf-save-bar'>
                        <div className='uf-summary'>
                            <i className='bi bi-box-arrow-in-right'/>
                            <span>
                                {selectedStores.length === 0 ? 'Marca al menos una tienda.' : <>
                                    Al entrar verá:{' '}
                                    {selectedStores.map((store, index) => (
                                        <React.Fragment key={store.id}>
                                            {index > 0 && ', '}
                                            <strong>{store.name}</strong> · {warehouseLabel(store)}
                                        </React.Fragment>
                                    ))}
                                </>}
                            </span>
                        </div>
                        <div className='uf-actions'>
                            <Link to='/app/users' className='uf-cancel'>{getFormattedMessage("globally.cancel-btn")}</Link>
                            <button type='submit' className='uf-save'
                                    disabled={isSaving || (original ? disabled : !userValue.first_name)}>
                                {isSaving ? placeholderText("globally-saving-btn-label")
                                    : original ? 'Guardar cambios' : 'Crear usuario'}
                            </button>
                        </div>
                    </div>
                </Form>
            </div>
        </main>
    )
};

const mapStateToProps = (state) => {
    const {roles, isSaving} = state;
    return {roles, isSaving}
};

export default connect(mapStateToProps, {fetchAllRoles})(UserForm);
