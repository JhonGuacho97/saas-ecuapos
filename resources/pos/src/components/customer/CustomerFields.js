import React, { useEffect, useState } from "react";
import { numValidate } from "../../shared/sharedMethod";
import IdentificacionField from "./identificacionField";

const TIPOS = {
    "05": "Cédula",
    "04": "RUC",
    "06": "Pasaporte",
    "07": "Consumidor Final",
};

const FieldError = ({ error }) => (error ? <span className="text-danger d-block fs-small mt-1">{error}</span> : null);

/**
 * Campos del cliente, compartidos por el modal (POS / Crear venta) y la
 * página Clientes. Arriba lo que pide la factura; correo, teléfono, ciudad
 * y país van en "Información adicional", que es opcional.
 */
const CustomerFields = ({
    customerValue,
    errors,
    onChangeInput,
    tipos = ["05", "04", "06", "07"],
    isEdit = false,
    tipoDisabled = false,
    nameDisabled = false,
    sriLoading,
    onSriLookup,
    sriDisabled = false,
    autoFocusName = false,
}) => {
    const [showExtra, setShowExtra] = useState(isEdit);
    const hasExtraError = Boolean(errors.email || errors.phone || errors.city || errors.country);
    const hasContact = Boolean(customerValue.email || customerValue.phone);

    // Se abre sola si hay un error adentro o si la consulta al SRI trajo
    // correo o teléfono, para que no quede nada escondido.
    useEffect(() => {
        if (hasExtraError || hasContact) setShowExtra(true);
    }, [hasExtraError, hasContact]);

    const input = (name, label, props = {}) => (
        <div className="col-md-6 mb-3">
            <label className="form-label">{label}</label>
            <input
                type="text"
                name={name}
                className={`form-control ${errors[name] ? "is-invalid" : ""}`}
                value={customerValue[name] || ""}
                onChange={onChangeInput}
                {...props}
            />
            <FieldError error={errors[name]} />
        </div>
    );

    return (
        <>
            <div className="col-12">
                <p className="customer-form-section">
                    <i className="bi bi-receipt" /> Datos para la factura
                </p>
            </div>

            <div className="col-md-6 mb-3">
                <label className="form-label">Tipo de identificación</label>
                <select
                    name="tipo_identificacion"
                    className="form-select"
                    value={customerValue.tipo_identificacion}
                    onChange={onChangeInput}
                    disabled={tipoDisabled}
                >
                    {(tipos.includes(customerValue.tipo_identificacion) || !TIPOS[customerValue.tipo_identificacion]
                        ? tipos
                        : [...tipos, customerValue.tipo_identificacion]
                    ).map((tipo) => (
                        <option key={tipo} value={tipo}>{TIPOS[tipo]}</option>
                    ))}
                </select>
            </div>

            <IdentificacionField
                tipo={customerValue.tipo_identificacion}
                value={customerValue.identification}
                onChange={onChangeInput}
                error={errors.identification}
                isEdit={isEdit}
                sriLoading={sriLoading}
                onSriLookup={onSriLookup}
                sriDisabled={sriDisabled}
                required={customerValue.tipo_identificacion !== "07"}
            />

            {input("name", <>Nombre o razón social <span className="required" /></>, {
                disabled: nameDisabled,
                autoFocus: autoFocusName,
                placeholder: "Juan Pérez",
            })}
            {input("address", <>Dirección <span className="required" /></>, {
                placeholder: "Av. Malecón y calle 13",
            })}

            <div className="col-12 mb-3">
                <section className={`customer-extra ${showExtra ? "is-open" : ""}`}>
                    <button
                        type="button"
                        className="customer-extra__toggle"
                        onClick={() => setShowExtra((open) => !open)}
                        aria-expanded={showExtra}
                    >
                        <span>
                            <i className="bi bi-person-lines-fill" /> Información adicional
                            <small> · opcional</small>
                        </span>
                        <span className="customer-extra__summary">
                            {!showExtra && (hasContact ? customerValue.email || customerValue.phone : "Correo, teléfono, ciudad y país")}
                            <i className={`bi bi-chevron-${showExtra ? "up" : "down"}`} />
                        </span>
                    </button>
                    {showExtra && (
                        <div className="customer-extra__body row">
                            <div className="col-md-6 mb-3">
                                <label className="form-label">Correo</label>
                                <input
                                    type="text"
                                    name="email"
                                    className={`form-control ${errors.email ? "is-invalid" : ""}`}
                                    value={customerValue.email || ""}
                                    onChange={onChangeInput}
                                    placeholder="cliente@correo.com"
                                />
                                {errors.email
                                    ? <FieldError error={errors.email} />
                                    : <small className="text-muted d-block mt-1">Para enviarle la factura electrónica.</small>}
                            </div>
                            {input("phone", "Teléfono", {
                                placeholder: "0991234567",
                                onKeyPress: (event) => numValidate(event),
                            })}
                            <div className="col-md-6 mb-3 mb-md-0">
                                <label className="form-label">Ciudad</label>
                                <input
                                    type="text"
                                    name="city"
                                    className={`form-control ${errors.city ? "is-invalid" : ""}`}
                                    value={customerValue.city || ""}
                                    onChange={onChangeInput}
                                    placeholder="Manta"
                                />
                                {errors.city
                                    ? <FieldError error={errors.city} />
                                    : <small className="text-muted d-block mt-1">Si la dejas vacía, se usa la de la sucursal.</small>}
                            </div>
                            <div className="col-md-6">
                                <label className="form-label">País</label>
                                <input
                                    type="text"
                                    name="country"
                                    className={`form-control ${errors.country ? "is-invalid" : ""}`}
                                    value={customerValue.country || ""}
                                    onChange={onChangeInput}
                                    placeholder="Ecuador"
                                />
                                <FieldError error={errors.country} />
                            </div>
                        </div>
                    )}
                </section>
            </div>
        </>
    );
};

export default CustomerFields;
