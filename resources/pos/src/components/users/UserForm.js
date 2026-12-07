import React, {useEffect, useMemo, useState} from 'react';
import Form from 'react-bootstrap/Form';
import {connect, useDispatch} from 'react-redux';
import {useNavigate} from 'react-router-dom';
import * as EmailValidator from 'email-validator';
import {editUser} from '../../store/action/userAction';
import {addToast} from '../../store/action/toastAction';
import ImagePicker from '../../shared/image-picker/ImagePicker';
import {getAvatarName, getFormattedMessage, placeholderText, numValidate} from '../../shared/sharedMethod';
import user from '../../assets/images/avatar.png';
import ModelFooter from '../../shared/components/modelFooter';
import ReactSelect from "../../shared/select/reactSelect";
import {fetchAllRoles} from "../../store/action/roleAction";
import apiConfig from "../../config/apiConfig";
import {Tokens, toastType} from "../../constants";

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

const SectionTitle = ({title, subtitle}) => (
    <div className='col-12 mb-3'>
        <h4 className='mb-1'>{title}</h4>
        {subtitle && <p className='text-muted fs-small mb-0'>{subtitle}</p>}
    </div>
);

const UserForm = (props) => {
    const {addUserData, id, singleUser, isEdit, isCreate, fetchAllRoles, roles} = props;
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
        <span className='text-danger d-block fw-400 fs-small mt-2'>{errors[field] ? errors[field] : null}</span>
    );

    return (
        <div className='card'>
            <div className='card-body'>
                <Form>
                    <div className='row' id='user-section-personal'>
                        <SectionTitle title='Datos personales'/>
                        <div className='mb-4'>
                            <ImagePicker user={user} isCreate={isCreate} avtarName={avatarName}
                                         imageTitle={placeholderText("globally.input.change-image.tooltip")}
                                         imagePreviewUrl={imagePreviewUrl} handleImageChange={handleImageChanges}/>
                        </div>
                        <div className='col-md-6 mb-3'>
                            <label className="form-label">
                                {getFormattedMessage("user.input.first-name.label")}:<span className="required"/>
                            </label>
                            <input type='text' name='first_name' value={userValue.first_name}
                                   placeholder={placeholderText("user.input.first-name.placeholder.label")}
                                   className='form-control' autoFocus={true}
                                   onChange={(e) => onChangeInput(e)}/>
                            {errorText('first_name')}
                        </div>
                        <div className='col-md-6 mb-3'>
                            <label className='form-label'>
                                {getFormattedMessage("user.input.last-name.label")}:<span className='required'/>
                            </label>
                            <input type='text' name='last_name' className='form-control'
                                   placeholder={placeholderText("user.input.last-name.placeholder.label")}
                                   onChange={(e) => onChangeInput(e)}
                                   value={userValue.last_name}/>
                            {errorText('last_name')}
                        </div>
                        <div className='col-md-6 mb-3'>
                            <label className='form-label'>
                                {getFormattedMessage("user.input.email.label")}:<span className='required'/>
                            </label>
                            <input type='text' name='email' className='form-control'
                                   placeholder={placeholderText("user.input.email.placeholder.label")}
                                   onChange={(e) => onChangeInput(e)}
                                   value={userValue.email}/>
                            {errorText('email')}
                        </div>
                        <div className='col-md-6 mb-3'>
                            <label className='form-label'>
                                {getFormattedMessage("user.input.phone-number.label")}:<span className='required'/>
                            </label>
                            <input type='text' name='phone' value={userValue.phone}
                                   placeholder={placeholderText("user.input.phone-number.placeholder.label")}
                                   className='form-control' pattern='[0-9]*' min={0}
                                   onKeyPress={(event) => numValidate(event)}
                                   onChange={(e) => onChangeInput(e)}/>
                            {errorText('phone')}
                        </div>
                    </div>

                    {isEdit ? null :
                        <div className='row border-top pt-4 mt-2' id='user-section-password'>
                            <SectionTitle title='Contraseña' subtitle='Con esta contraseña y su correo entra al sistema.'/>
                            <div className='col-md-6 mb-3'>
                                <label className='form-label'>
                                    {getFormattedMessage("user.input.password.label")}:<span className='required'/>
                                </label>
                                <input type='password' name='password' autoComplete='new-password'
                                       placeholder={placeholderText("user.input.password.placeholder.label")}
                                       className='form-control' value={userValue.password}
                                       onChange={(e) => onChangeInput(e)}/>
                                {errorText('password')}
                            </div>
                            <div className='col-md-6 mb-3'>
                                <label className='form-label'>
                                    {getFormattedMessage("user.input.confirm-password.label")}:<span className='required'/>
                                </label>
                                <input type='password' name='confirm_password' className='form-control'
                                       autoComplete='new-password'
                                       placeholder={placeholderText("user.input.confirm-password.placeholder.label")}
                                       onChange={(e) => onChangeInput(e)}
                                       value={userValue.confirm_password}/>
                                {errorText('confirm_password')}
                            </div>
                        </div>}

                    <div className='row border-top pt-4 mt-2' id='user-section-role'>
                        <SectionTitle title='Rol'
                                      subtitle='Define qué puede hacer. Se usa el mismo rol en todas sus tiendas.'/>
                        <div className='col-md-6 mb-3'>
                            <ReactSelect title={getFormattedMessage("user.input.role.label")}
                                         placeholder={placeholderText("user.input.role.placeholder.label")}
                                         defaultValue={selectedRole}
                                         data={roles} onChange={onRolesChange} errors={errors['role_id']}/>
                            {isAdminRole &&
                                <span className='text-muted d-block fs-small mt-2'>
                                    Es un rol de administrador: ve todas las bodegas de sus tiendas.
                                </span>}
                        </div>
                    </div>

                    <div className='row border-top pt-4 mt-2' id='user-section-stores'>
                        <SectionTitle title='Tiendas y bodegas'
                                      subtitle='Al iniciar sesión solo verá las tiendas que marques. En cada tienda puedes limitarlo a una bodega.'/>
                        <div className='col-12 mb-3'>
                            {availableStores.length > 1 &&
                                <div className='form-check mb-3'>
                                    <input type='checkbox' className='form-check-input' id='select-all-stores'
                                           checked={userValue.store_ids.length === availableStores.length}
                                           onChange={onSelectAllStores}/>
                                    <label className='form-check-label' htmlFor='select-all-stores'>
                                        {getFormattedMessage("user.input.stores.select-all.label")}
                                    </label>
                                </div>}
                            {!assignable.loaded && <p className='text-muted mb-0'>Cargando tiendas...</p>}
                            {availableStores.map(store => {
                                const checked = userValue.store_ids.includes(store.id);
                                return (
                                    <div key={store.id}
                                         className={`d-flex flex-wrap align-items-center gap-3 border rounded p-3 mb-2 ${checked ? 'border-primary' : ''}`}>
                                        <div className='form-check mb-0 flex-grow-1'>
                                            <input type='checkbox' className='form-check-input' id={`store-${store.id}`}
                                                   checked={checked}
                                                   onChange={() => onStoreToggle(store.id)}/>
                                            <label className='form-check-label fw-bold' htmlFor={`store-${store.id}`}>
                                                {store.name}
                                                {!store.is_active && <span className='badge bg-secondary ms-2'>Desactivada</span>}
                                            </label>
                                        </div>
                                        {checked && (
                                            <div style={{minWidth: 260}}>
                                                {isAdminRole ? (
                                                    <span className='text-muted fs-small'>Todas las bodegas</span>
                                                ) : store.warehouses.length === 0 ? (
                                                    <span className='text-muted fs-small'>Esta tienda no tiene bodegas activas</span>
                                                ) : (
                                                    <select className='form-select' aria-label={`Bodega en ${store.name}`}
                                                            value={userValue.store_warehouses[store.id] || ''}
                                                            onChange={(e) => onStoreWarehouseChange(store.id, e.target.value)}>
                                                        <option value=''>Todas las bodegas</option>
                                                        {store.warehouses.map(warehouse => (
                                                            <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
                                                        ))}
                                                    </select>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                            {errorText('store_ids')}
                        </div>
                    </div>

                    <div className='row'>
                        <ModelFooter onEditRecord={singleUser} onSubmit={onSubmit} editDisabled={disabled}
                                     link='/app/users' addDisabled={!userValue.first_name}/>
                    </div>
                </Form>
            </div>
        </div>
    )
};

const mapStateToProps = (state) => {
    const {roles} = state;
    return {roles}
};

export default connect(mapStateToProps, {fetchAllRoles})(UserForm);
