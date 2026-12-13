import React, { useEffect, useRef, useState } from "react";
import ReportSwitcher from "./ReportSwitcher";

// Encabezado común de los informes: a la izquierda el selector
// «Informes / X ▾», a la derecha los filtros y acciones del informe.
const ReportHeader = ({ current, children }) => (
    <header className="report-hub__header">
        <ReportSwitcher current={current} />
        {children && <div className="report-hub__filters">{children}</div>}
    </header>
);

// Botón «Exportar ▾» con las descargas disponibles. items: [{ label,
// icon, onClick, disabled? }]; title es el encabezado opcional de la lista.
export const ExportMenu = ({ items, title, label = "Exportar" }) => {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);

    useEffect(() => {
        if (!open) return undefined;
        const onOutside = (event) => {
            if (!ref.current?.contains(event.target)) setOpen(false);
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

    if (!items?.length) return null;

    return (
        <div className="report-hub__export" ref={ref}>
            <button
                type="button"
                className="report-hub__button"
                aria-haspopup="true"
                aria-expanded={open}
                onClick={() => setOpen((value) => !value)}
            >
                <i className="bi bi-download" aria-hidden="true" />
                <span>{label}</span>
                <i className="bi bi-chevron-down" aria-hidden="true" />
            </button>
            {open && (
                <div className="report-hub__export-menu" role="menu">
                    {title && <p>{title}</p>}
                    {items.map((item) => (
                        <button
                            key={item.label}
                            type="button"
                            role="menuitem"
                            disabled={item.disabled}
                            onClick={() => {
                                setOpen(false);
                                item.onClick();
                            }}
                        >
                            <i className={`bi ${item.icon}`} aria-hidden="true" />
                            <span>{item.label}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};

export const EXCEL_ICON = "bi-file-earmark-spreadsheet";
export const PDF_ICON = "bi-file-earmark-pdf";

export default ReportHeader;
