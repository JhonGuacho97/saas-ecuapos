import React from "react";
import { DEVOLUCION, maximoDeLinea, montosDeLinea, money, valorUnitarioOriginal } from "./creditNoteLines";

// Productos de la factura para la nota de crédito. Cada línea se marca
// para incluirla; en una devolución se elige cuánto regresa (hasta lo
// disponible) y en los demás conceptos además el valor por unidad.
const formatQty = (value) => {
    const n = Number(value) || 0;
    return Number.isInteger(n) ? String(n) : n.toFixed(2);
};

const CreditNoteItemsTable = ({ lines, edits, concepto, onChange }) => {
    const esDevolucion = concepto === DEVOLUCION;

    const setLinea = (line, cambios) => onChange(line.id, { ...edits[line.id], ...cambios });

    const toggle = (line) => {
        const actual = edits[line.id];
        if (actual?.qty > 0) {
            setLinea(line, { qty: 0 });
            return;
        }
        setLinea(line, { qty: maximoDeLinea(line, concepto) });
    };

    const cambiarCantidad = (line, value) => {
        const max = maximoDeLinea(line, concepto);
        const qty = Math.min(Math.max(Number(value) || 0, 0), max);
        setLinea(line, { qty });
    };

    if (!lines.length) {
        return (
            <div className="credit-empty-state">
                <i className="bi bi-receipt-cutoff" />
                <div><strong>La factura no tiene productos</strong><span>No hay líneas para acreditar.</span></div>
            </div>
        );
    }

    return (
        <div className="credit-lines">
            <table>
                <thead>
                    <tr>
                        <th className="is-check" aria-label="Incluir" />
                        <th>Producto</th>
                        {esDevolucion ? (
                            <>
                                <th className="is-num is-hide-sm">Vendido</th>
                                <th className="is-num is-hide-sm">Devuelto</th>
                                <th className="is-num">Disponible</th>
                            </>
                        ) : (
                            <th className="is-num is-hide-sm">Vendido</th>
                        )}
                        <th className="is-qty">{esDevolucion ? "Devolver" : "Cantidad"}</th>
                        {!esDevolucion && <th className="is-value">Valor unitario</th>}
                        <th className="is-num">Total</th>
                    </tr>
                </thead>
                <tbody>
                    {lines.map((line) => {
                        const edit = edits[line.id] || { qty: 0, valor: valorUnitarioOriginal(line) };
                        const max = maximoDeLinea(line, concepto);
                        const agotada = max <= 0;
                        const incluida = edit.qty > 0;
                        const total = incluida ? montosDeLinea(line, edit, concepto).total : 0;
                        const presentacion = line.product_presentation?.name;

                        return (
                            <tr key={line.id} className={`${incluida ? "is-selected" : ""} ${agotada ? "is-disabled" : ""}`}>
                                <td className="is-check">
                                    <input type="checkbox" className="form-check-input" checked={incluida} disabled={agotada}
                                        aria-label={`Incluir ${line.name}`} onChange={() => toggle(line)} />
                                </td>
                                <td className="is-product">
                                    <strong>{line.name}</strong>
                                    <div className="credit-lines__tags">
                                        <small>{line.code}</small>
                                        {line.variation_name && <span className="is-variant">{line.variation_name}</span>}
                                        {presentacion && <span className="is-presentation">{presentacion}</span>}
                                        <small>{money(valorUnitarioOriginal(line))} c/u</small>
                                    </div>
                                </td>
                                {esDevolucion ? (
                                    <>
                                        <td className="is-num is-hide-sm">{formatQty(line.vendido)}</td>
                                        <td className="is-num is-hide-sm">{formatQty(line.devuelto)}</td>
                                        <td className="is-num is-available">
                                            {agotada ? <span className="credit-lines__done">Ya devuelto</span> : formatQty(line.disponible)}
                                        </td>
                                    </>
                                ) : (
                                    <td className="is-num is-hide-sm">{formatQty(line.vendido)}</td>
                                )}
                                <td className="is-qty">
                                    <div className="credit-stepper">
                                        <button type="button" aria-label="Restar" disabled={agotada || edit.qty <= 0}
                                            onClick={() => cambiarCantidad(line, edit.qty - 1)}>−</button>
                                        <input type="number" min="0" max={max} step="any" value={edit.qty} disabled={agotada}
                                            aria-label={`Cantidad de ${line.name}`}
                                            onChange={(e) => cambiarCantidad(line, e.target.value)} />
                                        <button type="button" aria-label="Sumar" disabled={agotada || edit.qty >= max}
                                            onClick={() => cambiarCantidad(line, edit.qty + 1)}>+</button>
                                    </div>
                                </td>
                                {!esDevolucion && (
                                    <td className="is-value">
                                        <div className="credit-money-input">
                                            <span>$</span>
                                            <input type="number" min="0" step="0.01" value={edit.valor} disabled={!incluida}
                                                aria-label={`Valor unitario de ${line.name}`}
                                                onChange={(e) => setLinea(line, { valor: e.target.value })} />
                                        </div>
                                    </td>
                                )}
                                <td className="is-num is-total">{incluida ? money(total) : "—"}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
};

export default CreditNoteItemsTable;
