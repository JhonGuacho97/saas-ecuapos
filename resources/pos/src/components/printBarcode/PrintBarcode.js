import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useReactToPrint } from 'react-to-print';
import MasterLayout from '../MasterLayout';
import TabTitle from '../../shared/tab-title/TabTitle';
import TopProgressBar from '../../shared/components/loaders/TopProgressBar';
import ProductSearchBox from '../../shared/components/product-search/ProductSearchBox';
import apiConfig from '../../config/apiConfig';
import { currencySymbolHandling } from '../../shared/sharedMethod';
import { fetchFrontSetting } from '../../store/action/frontSettingAction';
import { addToast } from '../../store/action/toastAction';
import { toastType } from '../../constants';
import { A4, DEFAULT_FORMAT_ID, LABEL_FORMATS, findFormat, pageStyleFor } from './labelFormats';
import { Label, LabelPage, expandLabels, paginate } from './LabelSheet';
import PurchasePicker from './PurchasePicker';
import './print-barcode.scss';

const SETTINGS_KEY = 'ecuapos.print-labels.v1';
const PX_PER_MM = 96 / 25.4;
const MAX_PER_LINE = 999;
const ROLL_PREVIEW_LIMIT = 40;

const SHOW_OPTIONS = [
    { key: 'company', label: 'Negocio' },
    { key: 'name', label: 'Nombre' },
    { key: 'variant', label: 'Talla / variante' },
    { key: 'price', label: 'Precio' },
    { key: 'code', label: 'Código en texto' },
];

const DEFAULT_SETTINGS = {
    formatId: DEFAULT_FORMAT_ID,
    warehouseId: '',
    show: { company: true, name: true, variant: true, price: true, code: true },
};

const SAMPLE_LINE = { key: 'sample', name: 'Producto de ejemplo', variant: 'M', code: '7861234567897', symbol: 1, price: 12.5, quantity: 1 };

const loadSettings = () => {
    try {
        const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
        return { ...DEFAULT_SETTINGS, ...saved, show: { ...DEFAULT_SETTINGS.show, ...(saved.show || {}) } };
    } catch (error) {
        return DEFAULT_SETTINGS;
    }
};

/** Precio que paga el cliente: si el producto suma el IVA aparte, se le agrega. */
const finalPrice = (attributes, warehouseId) => {
    const base = Number((warehouseId ? attributes.effective_price : attributes.product_price) ?? attributes.product_price ?? 0);
    const tax = Number(attributes.order_tax || 0);
    const addsTax = Number(attributes.tax_type) === 1 && tax > 0;
    return Math.round((addsTax ? base * (1 + tax / 100) : base) * 100) / 100;
};

/** Stock disponible: el de la sucursal elegida o el total de todas. */
const stockOf = (attributes, warehouseId) =>
    Number((warehouseId ? attributes.stock?.quantity : attributes.in_stock) ?? 0) || 0;

const toLine = (product, warehouseId) => ({
    key: product.id,
    stock: stockOf(product.attributes, warehouseId),
    name: product.attributes.name,
    variant: product.attributes.variation_product?.variation_type_name || '',
    code: product.attributes.code,
    symbol: Number(product.attributes.barcode_symbol) || 1,
    price: finalPrice(product.attributes, warehouseId),
});

const clampQty = (value) => Math.min(MAX_PER_LINE, Math.max(1, Math.floor(Number(value) || 1)));

/** Mide el ancho disponible para escalar la vista previa. */
const useWidth = () => {
    const ref = useRef(null);
    const [width, setWidth] = useState(0);
    useLayoutEffect(() => {
        if (!ref.current) return undefined;
        const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, []);
    return [ref, width];
};

const Scaled = ({ width, height, scale, children }) => (
    <div style={{ width: width * scale, height: height * scale, flex: '0 0 auto' }}>
        <div style={{ width, height, transform: `scale(${scale})`, transformOrigin: 'top left' }}>{children}</div>
    </div>
);

const PrintBarcode = () => {
    const dispatch = useDispatch();
    const frontSetting = useSelector((state) => state.frontSetting);
    const allConfigData = useSelector((state) => state.allConfigData);
    const [settings, setSettings] = useState(loadSettings);
    const [products, setProducts] = useState([]);
    const [warehouses, setWarehouses] = useState([]);
    const [loading, setLoading] = useState(true);
    const [lines, setLines] = useState([]);
    const [skip, setSkip] = useState(0);
    const [page, setPage] = useState(0);
    const [printing, setPrinting] = useState(false);
    const [flash, setFlash] = useState(null);
    const [pickingPurchase, setPickingPurchase] = useState(false);
    const printRef = useRef(null);
    const [previewRef, previewWidth] = useWidth();

    const format = findFormat(settings.formatId);
    const companyName = frontSetting?.value?.company_name || '';
    const currency = frontSetting?.value?.currency_symbol || '$';
    const formatPrice = useCallback(
        (value) => currencySymbolHandling(allConfigData, currency, Number(value || 0)),
        [allConfigData, currency]
    );

    useEffect(() => {
        dispatch(fetchFrontSetting());
        apiConfig.get('warehouses?page[size]=0')
            .then((response) => setWarehouses(response.data.data || []))
            .catch(() => setWarehouses([]));
    }, []);

    // El catálogo se baja una sola vez (y de nuevo solo si cambian los
    // precios de sucursal), no cada vez que se agrega un producto.
    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        const params = settings.warehouseId ? `&warehouse_id=${settings.warehouseId}` : '';
        apiConfig.get(`products?page[size]=0${params}`)
            .then((response) => {
                if (cancelled) return;
                const list = response.data.data || [];
                setProducts(list);
                const byId = new Map(list.map((product) => [product.id, product]));
                setLines((current) => current.map((line) =>
                    byId.has(line.key) ? { ...line, ...toLine(byId.get(line.key), settings.warehouseId) } : line
                ));
            })
            .catch(() => !cancelled && setProducts([]))
            .finally(() => !cancelled && setLoading(false));
        return () => { cancelled = true; };
    }, [settings.warehouseId]);

    useEffect(() => {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    }, [settings]);

    const searchItems = useMemo(() => products.map((product) => ({
        id: product.id,
        name: product.attributes.name,
        code: product.attributes.code,
        variationLabel: product.attributes.variation_product?.variation_type_name || null,
        price: finalPrice(product.attributes, settings.warehouseId),
    })), [products, settings.warehouseId]);

    useEffect(() => {
        if (!flash) return undefined;
        const timer = setTimeout(() => setFlash(null), 900);
        return () => clearTimeout(timer);
    }, [flash]);

    // Suma etiquetas a la lista: si el producto ya está, se le suman a su
    // cantidad (escanear dos veces el mismo código = 2 etiquetas).
    const mergeLines = (current, additions) => {
        const next = current.map((line) => ({ ...line }));
        additions.forEach(({ product, quantity }) => {
            const existing = next.find((line) => line.key === product.id);
            if (existing) {
                existing.quantity = clampQty((Number(existing.quantity) || 0) + quantity);
            } else {
                next.push({ ...toLine(product, settings.warehouseId), quantity: clampQty(quantity) });
            }
        });
        return next;
    };

    const addProduct = (id) => {
        const product = products.find((item) => item.id === id);
        if (!product) return false;
        setLines((current) => mergeLines(current, [{ product, quantity: 1 }]));
        setFlash({ key: id, at: Date.now() });
        return true;
    };

    const addFromPurchase = (purchase) => {
        const byId = new Map(products.map((product) => [product.id, product]));
        const items = purchase.attributes.purchase_items || [];
        const additions = [];
        let missing = 0;
        items.forEach((item) => {
            const product = byId.get(item.product_id);
            if (product) {
                additions.push({ product, quantity: Math.max(1, Math.floor(Number(item.quantity) || 0)) });
            } else {
                missing++;
            }
        });
        setPickingPurchase(false);
        if (!additions.length) {
            const place = settings.warehouseId ? 'en esta sucursal' : 'en el catálogo';
            dispatch(addToast({ text: `Los productos de esa compra no están ${place}.`, type: toastType.ERROR }));
            return;
        }
        setLines((current) => mergeLines(current, additions));
        const units = additions.reduce((sum, addition) => sum + addition.quantity, 0);
        const place = settings.warehouseId ? 'en esta sucursal' : 'en el catálogo';
        const extra = missing ? ` (${missing} ${missing === 1 ? 'no está' : 'no están'} ${place})` : '';
        dispatch(addToast({
            text: `Compra ${purchase.attributes.reference_code}: ${additions.length} ${additions.length === 1 ? 'producto' : 'productos'}, ${units} ${units === 1 ? 'etiqueta' : 'etiquetas'}${extra}.`,
        }));
    };

    // Una etiqueta por cada unidad en stock. Los que no tienen stock se
    // dejan como estaban.
    const quantityFromStock = () => {
        const withoutStock = lines.filter((line) => Math.floor(line.stock) < 1);
        setLines((current) => current.map((line) => (
            Math.floor(line.stock) >= 1 ? { ...line, quantity: clampQty(line.stock) } : line
        )));
        const where = settings.warehouseId ? ' en esa sucursal' : '';
        if (withoutStock.length) {
            dispatch(addToast({
                text: withoutStock.length === 1
                    ? `${withoutStock[0].name} no tiene stock${where}; quedó con la cantidad que tenía.`
                    : `${withoutStock.length} productos no tienen stock${where}; quedaron con la cantidad que tenían.`,
                type: toastType.WARNING,
            }));
        }
    };

    const addByCode = (text) => {
        const code = text.trim();
        const product = products.find((item) => item.attributes.code === code);
        return product ? addProduct(product.id) : false;
    };

    // Mientras se escribe se deja el campo vacío (para poder borrar y
    // escribir otro número); al salir del campo vuelve a ser al menos 1.
    const setQuantity = (key, value) =>
        setLines((current) => current.map((line) => (
            line.key === key ? { ...line, quantity: value === '' ? '' : clampQty(value) } : line
        )));

    const removeLine = (key) => setLines((current) => current.filter((line) => line.key !== key));

    const updateSettings = (patch) => setSettings((current) => ({ ...current, ...patch }));
    const toggleShow = (key) => setSettings((current) => ({ ...current, show: { ...current.show, [key]: !current.show[key] } }));

    const totalLabels = lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0);
    const effectiveSkip = format.kind === 'sheet' ? Math.min(skip, format.perPage - 1) : 0;
    const labels = useMemo(() => expandLabels(lines, effectiveSkip), [lines, effectiveSkip]);
    const pages = useMemo(() => paginate(labels, format), [labels, format]);
    const labelProps = { show: settings.show, companyName, formatPrice };

    useEffect(() => setPage((current) => Math.min(current, Math.max(0, pages.length - 1))), [pages.length]);

    const handlePrint = useReactToPrint({
        content: () => printRef.current,
        documentTitle: 'Etiquetas',
        pageStyle: pageStyleFor(format),
        onAfterPrint: () => setPrinting(false),
        onPrintError: () => setPrinting(false),
    });

    useEffect(() => {
        if (printing) handlePrint();
    }, [printing]);

    const onPrint = () => {
        if (!totalLabels) {
            dispatch(addToast({ text: 'Agrega al menos un producto para imprimir.', type: toastType.ERROR }));
            return;
        }
        setPrinting(true);
    };

    const renderPreview = () => {
        const available = Math.max(0, previewWidth);
        if (!lines.length) {
            const scale = Math.min(2, (available * 0.6) / (format.width * PX_PER_MM));
            return (
                <div className='blabels__sample'>
                    <Scaled width={format.width * PX_PER_MM} height={format.height * PX_PER_MM} scale={scale}>
                        <Label line={SAMPLE_LINE} format={format} {...labelProps} />
                    </Scaled>
                    <p>Así se verá cada etiqueta. Agrega productos para ver la impresión completa.</p>
                </div>
            );
        }

        if (format.kind === 'roll') {
            const labelWidth = format.width * PX_PER_MM;
            const scale = Math.min(1.5, (available - 12) / 2 / labelWidth);
            const shown = labels.slice(0, ROLL_PREVIEW_LIMIT);
            return (
                <>
                    <div className='blabels__roll'>
                        {shown.map((line, index) => (
                            <Scaled key={index} width={labelWidth} height={format.height * PX_PER_MM} scale={scale}>
                                <Label line={line} format={format} {...labelProps} />
                            </Scaled>
                        ))}
                    </div>
                    {labels.length > shown.length && (
                        <p className='blabels__more'>y {labels.length - shown.length} etiquetas más</p>
                    )}
                </>
            );
        }

        const pageWidth = A4.width * PX_PER_MM;
        const scale = available / pageWidth;
        return (
            <>
                <div className='blabels__sheet'>
                    <Scaled width={pageWidth} height={A4.height * PX_PER_MM} scale={scale}>
                        <LabelPage labels={pages[page] || []} format={format} labelProps={labelProps} last />
                    </Scaled>
                </div>
                {pages.length > 1 && (
                    <div className='blabels__pager'>
                        <button type='button' className='btn btn-sm btn-light' disabled={page === 0} onClick={() => setPage(page - 1)} aria-label='Hoja anterior'>
                            <i className='bi bi-chevron-left' />
                        </button>
                        <span>Hoja {page + 1} de {pages.length}</span>
                        <button type='button' className='btn btn-sm btn-light' disabled={page >= pages.length - 1} onClick={() => setPage(page + 1)} aria-label='Hoja siguiente'>
                            <i className='bi bi-chevron-right' />
                        </button>
                    </div>
                )}
            </>
        );
    };

    const rolls = LABEL_FORMATS.filter((item) => item.kind === 'roll');
    const sheets = LABEL_FORMATS.filter((item) => item.kind === 'sheet');
    const summary = format.kind === 'roll'
        ? `rollo ${format.label}`
        : `${pages.length} ${pages.length === 1 ? 'hoja' : 'hojas'} A4 de ${format.perPage}`;

    return (
        <MasterLayout>
            <TopProgressBar />
            <TabTitle title='Imprimir etiquetas' />
            <div className='blabels'>
                <div className='blabels__side'>
                    <section className='blabels__card'>
                        <div className='blabels__search'>
                            <i className='bi bi-upc-scan' />
                            <ProductSearchBox
                                items={searchItems}
                                onSelect={(item) => addProduct(item.id)}
                                onSearch={addByCode}
                                placeholder={loading ? 'Cargando productos…' : 'Escanea o busca un producto'}
                                autoFocus
                            />
                        </div>
                        <div className='blabels__shortcuts'>
                            <button type='button' className='blabels__chip' onClick={() => setPickingPurchase(true)} disabled={loading}>
                                <i className='bi bi-truck' /> Desde una compra
                            </button>
                            <button type='button' className='blabels__chip' onClick={quantityFromStock} disabled={!lines.length}
                                title='Una etiqueta por cada unidad en stock'>
                                <i className='bi bi-boxes' /> Cantidad = stock
                            </button>
                        </div>
                        {warehouses.length > 1 && (
                            <label className='blabels__select'>
                                Sucursal
                                <select className='form-select form-select-sm' value={settings.warehouseId}
                                    onChange={(event) => updateSettings({ warehouseId: event.target.value })}>
                                    <option value=''>Todas · precio general</option>
                                    {warehouses.map((warehouse) => (
                                        <option key={warehouse.id} value={warehouse.id}>{warehouse.attributes?.name}</option>
                                    ))}
                                </select>
                                <span>Define el precio y el stock que se usan.</span>
                            </label>
                        )}

                        {lines.length ? (
                            <ul className='blabels__lines'>
                                {lines.map((line) => (
                                    <li
                                        // La clave cambia con cada escaneo para que la fila vuelva a iluminarse.
                                        key={flash?.key === line.key ? `${line.key}-${flash.at}` : line.key}
                                        className={flash?.key === line.key ? 'is-flash' : ''}
                                    >
                                        <div className='blabels__product'>
                                            <span className='blabels__pname'>
                                                {line.name}
                                                {line.variant && <span className='blabels__variant'>{line.variant}</span>}
                                            </span>
                                            <span className='blabels__meta'>{line.code} · {formatPrice(line.price)} · Stock {Math.max(0, Math.floor(line.stock))}</span>
                                        </div>
                                        <div className='blabels__qty'>
                                            <button type='button' onClick={() => setQuantity(line.key, Number(line.quantity) - 1)} aria-label='Una etiqueta menos'>−</button>
                                            <input
                                                type='number'
                                                min='1'
                                                max={MAX_PER_LINE}
                                                step='1'
                                                value={line.quantity}
                                                onChange={(event) => setQuantity(line.key, event.target.value)}
                                                onFocus={(event) => event.target.select()}
                                                onBlur={() => line.quantity === '' && setQuantity(line.key, 1)}
                                                aria-label={`Etiquetas de ${line.name}`}
                                            />
                                            <button type='button' onClick={() => setQuantity(line.key, Number(line.quantity) + 1)} aria-label='Una etiqueta más'>+</button>
                                        </div>
                                        <button type='button' className='blabels__remove' onClick={() => removeLine(line.key)} aria-label={`Quitar ${line.name}`}>
                                            <i className='bi bi-x-lg' />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <div className='blabels__empty'>
                                <i className='bi bi-tags' />
                                <span>Escanea un código o busca un producto para empezar.</span>
                            </div>
                        )}

                        {lines.length > 0 && (
                            <div className='blabels__total'>
                                <span>{lines.length} {lines.length === 1 ? 'producto' : 'productos'} · <strong>{totalLabels}</strong> {totalLabels === 1 ? 'etiqueta' : 'etiquetas'}</span>
                                <button type='button' className='btn btn-link btn-sm p-0' onClick={() => setLines([])}>Vaciar lista</button>
                            </div>
                        )}
                    </section>

                    <section className='blabels__card'>
                        <h3 className='blabels__title'>Formato de etiqueta</h3>
                        <p className='blabels__group'>Rollo térmico</p>
                        <div className='blabels__chips'>
                            {rolls.map((item) => (
                                <button key={item.id} type='button' title={item.hint || ''}
                                    className={`blabels__chip ${item.id === format.id ? 'is-on' : ''}`}
                                    onClick={() => updateSettings({ formatId: item.id })}>
                                    {item.label}
                                </button>
                            ))}
                        </div>
                        <p className='blabels__group'>Hoja adhesiva A4</p>
                        <div className='blabels__chips'>
                            {sheets.map((item) => (
                                <button key={item.id} type='button' title={`Etiqueta de ${item.hint}`}
                                    className={`blabels__chip ${item.id === format.id ? 'is-on' : ''}`}
                                    onClick={() => updateSettings({ formatId: item.id })}>
                                    {item.label}
                                </button>
                            ))}
                        </div>
                        <p className='blabels__hint'>
                            Etiqueta de {format.kind === 'roll' ? format.label : format.hint}
                            {format.kind === 'sheet' ? ` · ${format.columns} columnas × ${format.rows} filas` : ''}
                        </p>
                        {format.kind === 'sheet' && (
                            <label className='blabels__skip'>
                                Empezar en la etiqueta
                                <input type='number' min='1' max={format.perPage} value={effectiveSkip + 1}
                                    onChange={(event) => setSkip(Math.min(format.perPage, Math.max(1, Number(event.target.value) || 1)) - 1)} />
                                <span>para aprovechar una hoja ya usada</span>
                            </label>
                        )}
                    </section>

                    <section className='blabels__card'>
                        <h3 className='blabels__title'>Mostrar en la etiqueta</h3>
                        <div className='blabels__chips'>
                            {SHOW_OPTIONS.map((option) => (
                                <button key={option.key} type='button' aria-pressed={!!settings.show[option.key]}
                                    className={`blabels__chip ${settings.show[option.key] ? 'is-on' : ''}`}
                                    onClick={() => toggleShow(option.key)}>
                                    {settings.show[option.key] && <i className='bi bi-check2' />} {option.label}
                                </button>
                            ))}
                        </div>
                        {settings.show.price && <p className='blabels__hint'>El precio sale con IVA incluido.</p>}
                        
                    </section>
                </div>

                <section className='blabels__card blabels__preview'>
                    <header className='blabels__phead'>
                        <div>
                            <h3 className='blabels__title mb-0'>Vista previa</h3>
                            <span className='blabels__hint'>
                                {lines.length ? `${totalLabels} ${totalLabels === 1 ? 'etiqueta' : 'etiquetas'} · ${summary}` : summary}
                            </span>
                        </div>
                        <button type='button' className='btn btn-primary' onClick={onPrint} disabled={printing}>
                            <i className='bi bi-printer me-2' />Imprimir
                        </button>
                    </header>
                    <div ref={previewRef} className='blabels__canvas'>{renderPreview()}</div>
                </section>
            </div>

            <PurchasePicker
                show={pickingPurchase}
                onHide={() => setPickingPurchase(false)}
                onPick={addFromPurchase}
                showWarehouse={warehouses.length > 1}
            />

            {printing && (
                <div className='blabels__print-source'>
                    <div ref={printRef} className='blabels-print'>
                        {pages.map((items, index) => (
                            <LabelPage key={index} labels={items} format={format} labelProps={labelProps} last={index === pages.length - 1} />
                        ))}
                    </div>
                </div>
            )}
        </MasterLayout>
    );
};

export default PrintBarcode;
