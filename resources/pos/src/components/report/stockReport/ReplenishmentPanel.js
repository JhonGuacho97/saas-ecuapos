import React, { Fragment, useEffect, useState } from "react";
import { Modal } from "react-bootstrap-v5";
import apiConfig from "../../../config/apiConfig";
import "./replenishment.scss";

const SETTINGS_KEY = "ecuapos.replenishment.v1";
const SOON_DAYS = 7;

const FILTERS = [
    { key: "to_order", label: "Para pedir", hint: "Lo que hace falta para cubrir los días elegidos" },
    { key: "out_demand", label: "Agotados con demanda", hint: "Tallas o productos en cero que sí se vendieron" },
    { key: "soon", label: "Se acaban pronto", hint: `Les queda stock para menos de ${SOON_DAYS} días` },
    { key: "below_min", label: "Bajo mínimo", hint: "Llegaron al mínimo que configuraste" },
    { key: "idle", label: "Sin movimiento", hint: "Tienen stock pero no se vendieron en el período" },
    { key: "on_way", label: "En camino", hint: "Tienen compras «Ordenada» o «Pendiente» que todavía no llegan" },
    { key: "all", label: "Todos", hint: "Todos los productos de la bodega" },
];

const SORTS = [
    { key: "urgency", label: "Más urgentes primero" },
    { key: "suggested", label: "Más unidades a pedir" },
    { key: "sold", label: "Más vendidos" },
    { key: "stock_cost", label: "Más capital en stock" },
    { key: "name", label: "Nombre" },
];

const EMPTY = { counts: {}, summary: {}, period: null, options: { suppliers: [], brands: [] }, orderSuppliers: [] };

const loadSettings = () => {
    try {
        const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
        return { days: [30, 60, 90].includes(saved.days) ? saved.days : 60, cover: Number(saved.cover) || 30 };
    } catch (error) {
        return { days: 60, cover: 30 };
    }
};

/** "Talla 38" → "38"; "BLANCO TALLA 40" → "Blanco 40". */
const shortLabel = (label) => {
    const text = String(label || "").replace(/talla\s*/i, "").trim();
    return text ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : "—";
};

const ReplenishmentPanel = ({ warehouseId, warehouseSelect, productCategories = [], money, number, downloadExcel }) => {
    const [settings, setSettings] = useState(loadSettings);
    const [search, setSearch] = useState("");
    const [categoryId, setCategoryId] = useState("");
    const [brandId, setBrandId] = useState("");
    const [supplierId, setSupplierId] = useState("");
    const [filter, setFilter] = useState("to_order");
    const [sort, setSort] = useState("urgency");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [rows, setRows] = useState([]);
    const [info, setInfo] = useState(EMPTY);
    const [meta, setMeta] = useState({ current_page: 1, last_page: 1, total: 0 });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [open, setOpen] = useState({});
    const [picker, setPicker] = useState(false);
    const [creating, setCreating] = useState(false);

    useEffect(() => {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    }, [settings]);

    const params = () => ({
        warehouse_id: warehouseId,
        days: settings.days,
        cover: settings.cover,
        search: search || undefined,
        category_id: categoryId || undefined,
        brand_id: brandId || undefined,
        supplier_id: supplierId || undefined,
    });

    useEffect(() => {
        if (!warehouseId) return undefined;
        const timer = setTimeout(async () => {
            setLoading(true);
            setError("");
            try {
                const response = await apiConfig.get("stock-replenishment", {
                    params: { ...params(), filter, sort, "page[size]": pageSize, "page[number]": page },
                });
                setRows(response.data.data || []);
                setInfo({
                    counts: response.data.counts || {},
                    summary: response.data.summary || {},
                    period: response.data.period || null,
                    options: response.data.options || EMPTY.options,
                    orderSuppliers: response.data.order_suppliers || [],
                });
                setMeta(response.data.meta || { current_page: 1, last_page: 1, total: 0 });
            } catch (requestError) {
                setError(requestError?.response?.data?.message || "No se pudo calcular qué pedir.");
                setRows([]);
            } finally {
                setLoading(false);
            }
        }, search ? 320 : 0);
        return () => clearTimeout(timer);
    }, [warehouseId, settings.days, settings.cover, search, categoryId, brandId, supplierId, filter, sort, page, pageSize]);

    const change = (setter) => (event) => { setter(event.target.value); setPage(1); };
    const changeSetting = (key) => (event) => { setSettings((current) => ({ ...current, [key]: Number(event.target.value) })); setPage(1); };
    const pickFilter = (key) => { setFilter(key); setPage(1); };
    const toggle = (key) => setOpen((current) => ({ ...current, [key]: !current[key] }));
    const reset = () => { setSearch(""); setCategoryId(""); setBrandId(""); setSupplierId(""); setFilter("to_order"); setSort("urgency"); setPage(1); };

    const exportOrder = () => {
        const query = new URLSearchParams();
        Object.entries(params()).forEach(([key, value]) => value !== undefined && value !== "" && query.set(key, value));
        downloadExcel(`stock-replenishment-excel?${query.toString()}`, "replenishment_excel_url");
    };

    /** Abre «Nueva compra» con lo sugerido del proveedor, como «Ordenada». */
    const createOrder = async (supplier) => {
        setCreating(true);
        setError("");
        try {
            const response = await apiConfig.get("stock-replenishment", {
                params: { ...params(), supplier_id: supplier.id || "none", filter: "to_order", order_items: 1, "page[size]": 5 },
            });
            const items = response.data.order_items || [];
            if (!items.length) {
                setError("Ese proveedor ya no tiene nada sugerido para pedir.");
                return;
            }
            const query = new URLSearchParams({ warehouse_id: warehouseId, status: 3, from: "reorder" });
            if (supplier.id) query.set("supplier_id", supplier.id);
            query.set("items", items.map((item) => `${item.product_id}:${item.quantity}`).join(","));
            window.location.hash = `#/app/purchases/create?${query.toString()}`;
        } catch (requestError) {
            setError(requestError?.response?.data?.message || "No se pudo armar la orden de compra.");
        } finally {
            setCreating(false);
            setPicker(false);
        }
    };

    const startOrder = () => {
        if (supplierId) {
            const chosen = info.orderSuppliers.find((item) => String(item.id ?? "none") === String(supplierId));
            createOrder(chosen || { id: supplierId === "none" ? null : supplierId });
        } else if (info.orderSuppliers.length === 1) {
            createOrder(info.orderSuppliers[0]);
        } else {
            setPicker(true);
        }
    };

    const { counts, summary } = info;
    const days = settings.days;
    const kpis = [
        { key: "to_order", label: "Productos para pedir", value: counts.to_order ?? 0, detail: `${number(summary.to_order_units)} unidades · ${money(summary.to_order_cost)} a costo`, tone: "blue", icon: "bi-cart-plus" },
        { key: "out_demand", label: "Agotados que sí se venden", value: counts.out_demand ?? 0, detail: "Ventas que se pueden perder", tone: "red", icon: "bi-exclamation-octagon" },
        { key: "soon", label: "Se acaban pronto", value: counts.soon ?? 0, detail: `Stock para menos de ${SOON_DAYS} días`, tone: "amber", icon: "bi-hourglass-split" },
        { key: "idle", label: "Capital quieto", value: money(summary.idle_cost), detail: `${counts.idle ?? 0} productos sin ventas en ${days} días`, tone: "purple", icon: "bi-pause-circle" },
    ];

    return <>
        <section className="inventory-kpis">{kpis.map((item) => <button type="button" key={item.key}
            className={`inventory-kpi inventory-kpi--${item.tone} ${filter === item.key ? "is-active" : ""}`} onClick={() => pickFilter(item.key)}>
            <span className="inventory-kpi__icon"><i className={`bi ${item.icon}`} /></span>
            <span className="inventory-kpi__copy"><small>{item.label}</small><strong>{item.value}</strong><em>{item.detail}</em></span>
        </button>)}</section>

        <section className="inventory-panel reorder-filters">
            <div className="reorder-filters__row">
                <div className="inventory-filter inventory-filter--search"><label>Buscar producto</label><div><i className="bi bi-search" /><input value={search} onChange={change(setSearch)} placeholder="Nombre, talla, SKU o código de barras" />{search && <button type="button" onClick={() => { setSearch(""); setPage(1); }} aria-label="Borrar búsqueda"><i className="bi bi-x" /></button>}</div></div>
                {warehouseSelect}
                <div className="inventory-filter"><label>Proveedor</label><select value={supplierId} onChange={change(setSupplierId)}><option value="">Todos</option>{info.options.suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}<option value="none">Sin compras registradas</option></select></div>
                <div className="inventory-filter"><label>Marca</label><select value={brandId} onChange={change(setBrandId)}><option value="">Todas</option>{info.options.brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}</select></div>
                <div className="inventory-filter"><label>Categoría</label><select value={categoryId} onChange={change(setCategoryId)}><option value="">Todas</option>{productCategories.map((category) => <option key={category.id} value={category.id}>{category.attributes?.name || category.name}</option>)}</select></div>
                <button type="button" className="inventory-filter-reset" onClick={reset}><i className="bi bi-arrow-counterclockwise" /><span>Limpiar</span></button>
            </div>
            <div className="reorder-filters__chips">
                {FILTERS.map((item) => <button type="button" key={item.key} title={item.hint}
                    className={`reorder-chip ${filter === item.key ? "is-on" : ""}`} onClick={() => pickFilter(item.key)}>
                    {item.label}<em>{counts[item.key] ?? 0}</em>
                </button>)}
                <div className="reorder-filters__basis">
                    <label>Ventas de los últimos <select value={settings.days} onChange={changeSetting("days")}>{[30, 60, 90].map((value) => <option key={value} value={value}>{value} días</option>)}</select></label>
                    <label>Stock para <select value={settings.cover} onChange={changeSetting("cover")}>{[7, 15, 30, 45, 60, 90].map((value) => <option key={value} value={value}>{value} días</option>)}</select></label>
                </div>
            </div>
        </section>

        {error && <div className="inventory-error"><i className="bi bi-exclamation-circle" /><span>{error}</span></div>}

        <section className="inventory-panel inventory-table-panel">
            <div className="inventory-panel__heading">
                <div><span>QUÉ PEDIR</span><h2>{FILTERS.find((item) => item.key === filter)?.label}</h2></div>
                <div className="inventory-panel__tools">
                    <select value={sort} onChange={change(setSort)} aria-label="Ordenar">{SORTS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select>
                    <select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} aria-label="Filas por página">{[20, 50, 100].map((size) => <option key={size} value={size}>{size} filas</option>)}</select>
                    <button type="button" className="inventory-button inventory-button--light reorder-export" onClick={exportOrder} disabled={!warehouseId || loading || !counts.to_order}>
                        <i className="bi bi-file-earmark-excel" /> Excel por proveedor
                    </button>
                    <button type="button" className="inventory-button inventory-button--primary reorder-export" onClick={startOrder} disabled={!warehouseId || loading || creating || !counts.to_order}>
                        <i className="bi bi-cart-check" /> {creating ? "Armando orden…" : "Crear orden de compra"}
                    </button>
                </div>
            </div>
            <div className={`inventory-table-wrap ${loading ? "is-loading" : ""}`}>
                {loading && <div className="inventory-loading"><span /><small>Calculando qué pedir…</small></div>}
                <table className="inventory-table reorder-table">
                    <thead><tr><th>Producto</th><th>Stock</th><th>Vendido ({days} días)</th><th>Alcanza para</th><th>Pedir</th><th /></tr></thead>
                    <tbody>{!loading && !rows.length ? <tr><td colSpan="6"><EmptyState filter={filter} /></td></tr> : rows.map((row) => <Fragment key={row.key}>
                        <tr className={open[row.key] ? "is-open" : ""}>
                            <td data-label="Producto"><div className="inventory-product"><span>{(row.name || "P").charAt(0)}</span><div>
                                <strong title={row.name}>{row.name}</strong>
                                <small>{[row.category, row.brand, row.supplier?.name || "Sin compras registradas"].filter(Boolean).join(" · ")}</small>
                            </div></div></td>
                            <td data-label="Stock"><span className="reorder-stock">
                                <span><strong className={row.stock <= 0 ? "is-negative" : "inventory-quantity"}>{number(row.stock)}</strong> <small>{row.unit_name}</small></span>
                                {row.on_way > 0 && <small className="reorder-onway"><i className="bi bi-truck" /> +{number(row.on_way)} en camino</small>}
                            </span></td>
                            <td data-label={`Vendido (${days} días)`}><strong>{number(row.sold)}</strong> <small>{row.sold > 0 ? `≈ ${number(Math.round(row.daily * 7 * 10) / 10)} por semana` : ""}</small></td>
                            <td data-label="Alcanza para"><Coverage row={row} cover={settings.cover} /></td>
                            <td data-label="Pedir">{row.suggested > 0
                                ? <span className="reorder-suggested"><strong>{number(row.suggested)}</strong><small>{money(row.suggested_cost)}</small></span>
                                : row.flags?.idle ? <span className="reorder-idle" title="Costo del stock que no se vendió">{money(row.stock_cost)}<small>quieto</small></span> : <span className="reorder-zero">—</span>}</td>
                            <td className="inventory-row-actions"><button type="button" onClick={() => toggle(row.key)} aria-expanded={!!open[row.key]}>
                                {row.has_variants ? "Tallas" : "Detalle"} <i className={`bi bi-chevron-${open[row.key] ? "up" : "down"}`} />
                            </button></td>
                        </tr>
                        {open[row.key] && <tr className="reorder-detail"><td colSpan="6"><Detail row={row} days={days} cover={settings.cover} number={number} /></td></tr>}
                    </Fragment>)}</tbody>
                </table>
            </div>
            <footer className="inventory-pagination"><span>Mostrando <strong>{meta.total || 0}</strong> productos</span><div>
                <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}><i className="bi bi-chevron-left" /> Anterior</button>
                <small>Página {meta.current_page || page} de {meta.last_page || 1}</small>
                <button type="button" disabled={page >= (meta.last_page || 1)} onClick={() => setPage(page + 1)}>Siguiente <i className="bi bi-chevron-right" /></button>
            </div></footer>
        </section>

        <Modal show={picker} onHide={() => setPicker(false)} centered className="reorder-picker">
            <Modal.Header closeButton><Modal.Title>¿A qué proveedor le pides?</Modal.Title></Modal.Header>
            <Modal.Body>
                <p className="reorder-picker__hint">Se abre «Nueva compra» con lo sugerido, en estado «Ordenada». Revisas cantidades y costos antes de guardar.</p>
                <ul>{info.orderSuppliers.map((supplier) => <li key={supplier.id ?? "none"}>
                    <button type="button" onClick={() => createOrder(supplier)} disabled={creating}>
                        <span><strong>{supplier.name}</strong><small>{supplier.models} {supplier.models === 1 ? "producto" : "productos"} · {number(supplier.units)} {supplier.units === 1 ? "unidad" : "unidades"}</small></span>
                        <em>{money(supplier.cost)}</em>
                        <i className="bi bi-chevron-right" />
                    </button>
                </li>)}</ul>
            </Modal.Body>
        </Modal>
    </>;
};

const Coverage = ({ row, cover }) => {
    if (row.stock <= 0) return <span className="reorder-pill reorder-pill--red">{row.sold > 0 ? "Agotado" : "Sin stock"}</span>;
    if (row.coverage_days === null || row.coverage_days === undefined) return <span className="reorder-pill reorder-pill--gray">Sin ventas</span>;
    const daysLeft = Math.floor(row.coverage_days);
    const text = daysLeft > 365 ? "Más de 1 año" : `${daysLeft} ${daysLeft === 1 ? "día" : "días"}`;
    const tone = daysLeft < SOON_DAYS ? "red" : daysLeft < cover ? "amber" : "green";
    return <span className="reorder-coverage">
        <span className={`reorder-pill reorder-pill--${tone}`}>{text}</span>
        {row.flags?.out_demand && <small className="reorder-gap"><i className="bi bi-exclamation-circle" /> {row.has_variants ? "Faltan tallas que se venden" : "Faltan productos que se venden"}</small>}
    </span>;
};

/** Explica el número y, si tiene tallas, muestra la curva. */
const Detail = ({ row, days, cover, number }) => {
    const onWay = row.on_way > 0 ? ` y vienen ${number(row.on_way)} en camino` : "";
    const explanation = row.sold > 0
        ? `Vendiste ${number(row.sold)} en ${days} días (${number(Math.round(row.daily * 100) / 100)} por día). Para ${cover} días necesitas ${number(row.need)}; tienes ${number(row.stock)}${onWay}.`
        : `No se vendió en los últimos ${days} días${onWay ? `; vienen ${number(row.on_way)} en camino` : ""}.`;
    const extra = [];
    if (row.has_variants && row.suggested > Math.max(0, row.need - row.stock - (row.on_way || 0))) extra.push("El pedido va a las tallas que se venden y no tienen stock, aunque otras tallas tengan de sobra.");
    if (row.flags?.below_min) extra.push("Incluye lo necesario para llegar al mínimo configurado.");

    return <div className="reorder-curve">
        <p>{explanation} {row.suggested > 0 ? <strong>Sugerido: {number(row.suggested)}.</strong> : "No hace falta pedir."} {extra.join(" ")}</p>
        {row.has_variants || row.items.length > 1 ? <div className="reorder-curve__scroll"><table>
            <thead><tr><th>{row.has_variants ? "Talla" : "Producto"}</th>{row.items.map((item) => <th key={item.product_id} title={item.label || item.name}>{row.has_variants ? shortLabel(item.label) : item.name}</th>)}</tr></thead>
            <tbody>
                <tr><th>Stock</th>{row.items.map((item) => <td key={item.product_id} className={item.stock <= 0 ? (item.sold > 0 ? "is-out" : "is-empty") : ""}>{number(item.stock)}</td>)}</tr>
                {row.on_way > 0 && <tr><th>En camino</th>{row.items.map((item) => <td key={item.product_id} className={item.on_way > 0 ? "is-onway" : "is-empty"}>{item.on_way > 0 ? number(item.on_way) : "—"}</td>)}</tr>}
                <tr><th>Vendido</th>{row.items.map((item) => <td key={item.product_id}>{number(item.sold)}</td>)}</tr>
                <tr><th>Pedir</th>{row.items.map((item) => <td key={item.product_id} className={item.suggested > 0 ? "is-order" : ""}>{item.suggested > 0 ? number(item.suggested) : "—"}</td>)}</tr>
            </tbody>
        </table></div> : <div className="reorder-curve__single">
            <span>Código {row.items[0]?.code}</span>
            {row.items[0]?.stock_alert > 0 && <span>Mínimo {number(row.items[0].stock_alert)}</span>}
            {row.on_way > 0 && <span>En camino {number(row.on_way)}</span>}
            <a href={`#/app/report/report-detail-stock/${row.items[0]?.product_id}`}>Ver movimientos <i className="bi bi-arrow-right" /></a>
        </div>}
    </div>;
};

const EmptyState = ({ filter }) => {
    const messages = {
        to_order: ["No hace falta pedir nada", "Con las ventas del período, el stock alcanza para los días elegidos."],
        out_demand: ["No hay agotados que se estén vendiendo", "Todo lo que se vendió en el período tiene stock."],
        soon: ["Nada se acaba esta semana", "Ningún producto tiene stock para menos de 7 días."],
        below_min: ["Nada está bajo el mínimo", "Puedes configurar mínimos en cada producto."],
        idle: ["No hay capital quieto", "Todo lo que tiene stock se vendió en el período."],
        on_way: ["No hay nada en camino", "Las compras «Ordenada» o «Pendiente» aparecen acá hasta que las marques como recibidas."],
    };
    const [title, text] = messages[filter] || ["No encontramos productos", "Prueba cambiando los filtros."];
    return <div className="inventory-empty inventory-empty--success"><span><i className="bi bi-check2-circle" /></span><strong>{title}</strong><small>{text}</small></div>;
};

export default ReplenishmentPanel;
