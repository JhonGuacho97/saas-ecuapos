import React from "react";
import {
    maxLengthPorTipo,
    placeholderPorTipo,
    labelPorTipo,
} from "../../utils/identificacionValidator";

const longitudRequeridaPorTipo = (tipo) => (tipo === "04" ? 13 : 10);

const IdentificacionField = ({ tipo, value, onChange, error, isEdit, sriLoading, onSriLookup, sriDisabled = false, required = false }) => (
    <div className="col-md-6 mb-3">
        <label className="form-label">{labelPorTipo(tipo)}{required && <span className="required" />}</label>
        <div className="input-group">
            <input
                type="text"
                name="identification"
                className={`form-control ${error ? "is-invalid" : ""}`}
                maxLength={maxLengthPorTipo(tipo)}
                value={value || ""}
                onChange={onChange}
                disabled={tipo === "07" || isEdit}
                placeholder={placeholderPorTipo(tipo)}
            />
            {!isEdit && (tipo === "05" || tipo === "04") && (
                <button
                    type="button"
                    className="btn btn-primary"
                    disabled={sriDisabled || sriLoading || (value || "").length !== longitudRequeridaPorTipo(tipo)}
                    title={sriDisabled ? "Consulta SRI disponible con conexión" : "Consultar en el SRI"}
                    onClick={onSriLookup}
                >
                    {sriLoading ? "..." : "SRI"}
                </button>
            )}
        </div>
        {error && (
            <span className="text-danger" style={{ fontSize: "0.85rem" }}>
                {error}
            </span>
        )}
    </div>
);

export default IdentificacionField;
