import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import "../../../components/report/report-hub.scss";

// Todos los informes, agrupados. Reemplaza a la fila de pestañas que
// había en la barra superior: el título de la página abre esta lista.
export const REPORT_GROUPS = [
    {
        label: "Movimiento",
        items: [
            { label: "Almacén", to: "/app/report/report-warehouse", icon: "bi-shop" },
            { label: "Ventas", to: "/app/report/report-sale", icon: "bi-receipt" },
            { label: "Compras", to: "/app/report/report-purchase", icon: "bi-bag" },
            { label: "Caja", to: "/app/report/register", icon: "bi-cash-stack" },
        ],
    },
    {
        label: "Inventario",
        items: [
            { label: "Existencias", to: "/app/report/report-stock", icon: "bi-box-seam" },
            { label: "Stock bajo", to: "/app/report/report-product-quantity", icon: "bi-exclamation-triangle" },
            { label: "Más vendidos", to: "/app/report/report-top-selling-products", icon: "bi-graph-up-arrow" },
        ],
    },
    {
        label: "Personas y resultados",
        items: [
            { label: "Clientes", to: "/app/report/customers", icon: "bi-people" },
            { label: "Mejores clientes", to: "/app/report/best-customers", icon: "bi-star" },
            { label: "Proveedores", to: "/app/report/suppliers", icon: "bi-truck" },
            { label: "Pérdidas y ganancias", to: "/app/report/profit-loss", icon: "bi-graph-up" },
        ],
    },
];

// Todos los informes (y sus detalles) usan este selector, así que en
// ellos la barra superior no repite las pestañas (ver asideTopSubMenuItem).
export const isReportRoute = (pathname) => (pathname || "").startsWith("/app/report/");

const ReportSwitcher = ({ current }) => {
    const [open, setOpen] = useState(false);
    const wrapperRef = useRef(null);
    const currentItem = REPORT_GROUPS.flatMap((group) => group.items).find((item) => item.to === current);

    useEffect(() => {
        if (!open) return undefined;
        const onOutside = (event) => {
            if (!wrapperRef.current?.contains(event.target)) setOpen(false);
        };
        const onEscape = (event) => {
            if (event.key === "Escape") setOpen(false);
        };
        document.addEventListener("mousedown", onOutside);
        window.addEventListener("keydown", onEscape);
        return () => {
            document.removeEventListener("mousedown", onOutside);
            window.removeEventListener("keydown", onEscape);
        };
    }, [open]);

    return (
        <div className="report-switcher" ref={wrapperRef}>
            <button
                type="button"
                className="report-switcher__trigger"
                aria-haspopup="true"
                aria-expanded={open}
                onClick={() => setOpen((value) => !value)}
            >
                <span className="report-switcher__crumb">Informes /</span>
                <span className="report-switcher__title">{currentItem?.label || "Informes"}</span>
                <i className={`bi bi-chevron-down report-switcher__chevron ${open ? "is-open" : ""}`} aria-hidden="true" />
            </button>
            {open && (
                <div className="report-switcher__menu" role="menu">
                    {REPORT_GROUPS.map((group) => (
                        <div key={group.label} className="report-switcher__group">
                            <p>{group.label}</p>
                            {group.items.map((item) => (
                                <Link
                                    key={item.to}
                                    to={item.to}
                                    role="menuitem"
                                    className={`report-switcher__item ${item.to === current ? "is-current" : ""}`}
                                    onClick={() => setOpen(false)}
                                >
                                    <i className={`bi ${item.icon}`} aria-hidden="true" />
                                    <span>{item.label}</span>
                                    {item.to === current && <i className="bi bi-check2 ms-auto" aria-hidden="true" />}
                                </Link>
                            ))}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default ReportSwitcher;
