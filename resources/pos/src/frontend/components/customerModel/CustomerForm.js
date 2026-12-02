// src/components/pos/CustomerForm.jsx

import React, { useEffect } from 'react';
import Modal from 'react-bootstrap/Modal';
import Form from 'react-bootstrap/Form';
import { connect } from 'react-redux';
import { editCustomer } from '../../../store/action/customerAction';
import { addCustomer } from '../../../store/action/pos/customerAction';
import ModelFooter from '../../../shared/components/modelFooter';
import { getFormattedMessage } from '../../../shared/sharedMethod';
import CustomerFields from '../../../components/customer/CustomerFields';
import { useCustomerForm } from '../../../hooks/useCustomerFom';
import '../../../components/customer/customer-credit.scss';

const CustomerForm = (props) => {
    const { show, hide, singleCustomer, offlineMode, onCustomerCreated, initialValues, onEditSubmit } = props;

    const createCustomer = async (values) => {
        const customer = await props.addCustomer(values, hide, { offlineMode });
        if (!customer) return;
        onCustomerCreated?.({
            value: customer.id,
            label: customer.attributes?.name || values.name,
            offlineCustomerUuid: customer.attributes?.offline_client_uuid || null,
            offlineStatus: customer.attributes?.offline_status || null,
        });
    };

    const {
        customerData,
        customerValue,
        errors,
        sriLoading,
        isDisabled,
        onChangeInput,
        onSubmit,
        handleSriLookup,
    } = useCustomerForm({
        singleCustomer,
        addCustomerData: createCustomer,
        // En el POS la edición guarda sin salir de la venta (onEditSubmit).
        editCustomer: onEditSubmit || props.editCustomer,
        id: singleCustomer?.[0]?.id,
        initialValues,
    });

    // Si llega una cédula/RUC desde el buscador del POS, se consultan sus
    // datos en el SRI de una vez para no tener que escribirlos.
    useEffect(() => {
        const identification = initialValues?.identification || '';
        const tipo = initialValues?.tipo_identificacion;
        const complete = (tipo === '05' && identification.length === 10) || (tipo === '04' && identification.length === 13);
        if (complete && !offlineMode && !singleCustomer) handleSriLookup();
    }, []);

    return (
        <Modal show={show} onHide={() => hide(false)} keyboard={true} size="lg">
            <Modal.Header closeButton>
                <Modal.Title>
                    {getFormattedMessage(singleCustomer ? 'customer.edit.title' : 'customer.create.title')}
                </Modal.Title>
            </Modal.Header>
            <Modal.Body className="p-0">
                <div className="card">
                    <div className="card-body">
                        {offlineMode && (
                            <div className="alert alert-warning d-flex align-items-center gap-2 mb-4" role="status">
                                <i className="bi bi-cloud-slash" />
                                <span>Se guardará en este dispositivo y se sincronizará automáticamente.</span>
                            </div>
                        )}
                        <Form onSubmit={onSubmit}>
                            <div className="row">

                                <CustomerFields
                                    customerValue={customerValue}
                                    errors={errors}
                                    onChangeInput={onChangeInput}
                                    isEdit={Boolean(singleCustomer)}
                                    nameDisabled={Boolean(singleCustomer)}
                                    sriLoading={sriLoading}
                                    onSriLookup={handleSriLookup}
                                    sriDisabled={offlineMode}
                                    autoFocusName
                                />

                                {!offlineMode && <div className="col-12">
                                <section className={`customer-credit-card ${customerValue.credit_enabled ? "is-enabled" : ""}`}>
                                    <div className="customer-credit-card__heading">
                                        <div className="customer-credit-card__icon"><i className="bi bi-credit-card-2-front" /></div>
                                        <div><span>CRÉDITO</span><h3>Condiciones comerciales</h3><p>Opcional: controla cupo y plazo para ventas pendientes.</p></div>
                                        <label className="customer-credit-switch"><input type="checkbox" name="credit_enabled" checked={Boolean(customerValue.credit_enabled)} onChange={onChangeInput} /><span /><b>{customerValue.credit_enabled ? "Activo" : "Sin control"}</b></label>
                                    </div>
                                    {customerValue.credit_enabled && <div className="customer-credit-fields">
                                        <label>Cupo máximo<div><span>$</span><input type="number" min="0" step="0.01" name="credit_limit" value={customerValue.credit_limit} onChange={onChangeInput} /></div></label>
                                        <label>Plazo habitual<div><input type="number" min="0" max="3650" name="default_payment_terms_days" value={customerValue.default_payment_terms_days} onChange={onChangeInput} /><span>días</span></div></label>
                                    </div>}
                                </section>
                                </div>}

                                <ModelFooter
                                    onEditRecord={customerData}
                                    onSubmit={onSubmit}
                                    editDisabled={isDisabled}
                                    addDisabled={!customerValue.name}
                                    clearField={hide}
                                />
                            </div>
                        </Form>
                    </div>
                </div>
            </Modal.Body>
        </Modal>
    );
};

export default connect(null, { editCustomer, addCustomer })(CustomerForm);
