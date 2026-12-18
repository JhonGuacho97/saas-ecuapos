import React, { useEffect, useState } from "react";
import { connect, useDispatch, useSelector } from "react-redux";
import { Link, useNavigate } from "react-router-dom";
import Form from "react-bootstrap/Form";
import { InputGroup, Button } from "react-bootstrap-v5";
import MultipleImage from "./MultipleImage";
import { fetchUnits } from "../../store/action/unitsAction";
import { fetchAllProductCategories } from "../../store/action/productCategoryAction";
import { fetchAllBrands } from "../../store/action/brandsAction";
import { editMainProduct, fetchProduct } from "../../store/action/productAction";
import { productUnitDropdown } from "../../store/action/productUnitAction";
import {
    decimalValidate,
    getFormattedMessage,
    getFormattedOptions,
} from "../../shared/sharedMethod";
import taxes from "../../shared/option-lists/taxType.json";
import barcodes from "../../shared/option-lists/barcode.json";
import ReactSelect from "../../shared/select/reactSelect";
import { saleStatusOptions } from "../../constants";
import { fetchAllWarehouses } from "../../store/action/warehouseAction";
import { fetchAllSuppliers } from "../../store/action/supplierAction";
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import isoWeek from 'dayjs/plugin/isoWeek';
import relativeTime from 'dayjs/plugin/relativeTime';
dayjs.extend(utc);
dayjs.extend(localizedFormat);
dayjs.extend(isoWeek);
dayjs.extend(relativeTime);
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBarcode, faPlus } from "@fortawesome/free-solid-svg-icons";
import UnitsForm from "../units/UnitsForm";
import { addUnit } from "../../store/action/unitsAction";
import { fetchAllVariations } from "../../store/action/variationAction";
import ReactMultiSelect from "../../shared/select/ReactMultiSelect";
import PresentationsSection from "./sections/PresentationsSection";
import ChipPicker from "../../shared/components/chip-picker/ChipPicker";
import { fetchAllBaseUnits } from "../../store/action/baseUnitsAction";
import apiConfig from "../../config/apiConfig";
import { apiBaseURL } from "../../constants";
import "../../assets/scss/custom/pages/sales-form.scss";
import "../../assets/scss/custom/pages/product-form.scss";

const normalizeBoolean = (value, fallback = false) => {
    if (value === undefined || value === null || value === "") {
        return fallback;
    }

    if (typeof value === "string") {
        return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
    }

    return value === true || value === 1;
};

const CODE_128 = { label: "Code 128", value: "1" };
const SINGLE_TYPE = { value: 1, label: "Único" };
const VARIANT_TYPE = { value: 2, label: "Con variantes" };
// tax_type 1 = se suma el IVA al precio; 2 = el precio ya lo incluye.
const TAX_ADDED = { value: 1, label: "No, agregar IVA al precio" };
const TAX_INCLUDED = { value: 2, label: "Sí, el precio ya incluye IVA" };
const DEFAULT_TAX = "15";
const TAX_PRESETS = ["15", "0"];

const FieldLabel = ({ children, required, htmlFor }) => (
    <label className="form-label" htmlFor={htmlFor}>
        {children}
        {required && <span className="required" />}
    </label>
);

const FieldError = ({ children }) => (
    <span className="text-danger d-block fw-400 fs-small mt-2">{children || null}</span>
);

const formatMoney = (value, currency) => `${currency || "$"} ${Number(value || 0).toFixed(2)}`;

// IVA con botones 15% / 0% / Otro y un interruptor "El precio ya incluye IVA".
const TaxControl = ({ orderTax, taxType, onOrderTaxChange, onTaxTypeChange, error }) => {
    const value = orderTax === null || orderTax === undefined ? "" : String(orderTax);
    const [otherMode, setOtherMode] = useState(() => value !== "" && !TAX_PRESETS.includes(value));
    const active = otherMode ? "other" : value;
    const includesTax = Number(taxType?.value) === 2;

    return (
        <div className="product-tax-control">
            <FieldLabel>IVA</FieldLabel>
            <div className="product-tax-control__row">
                <div className="product-tax-control__options" role="group" aria-label="Porcentaje de IVA">
                    {TAX_PRESETS.map((preset) => (
                        <button
                            type="button"
                            key={preset}
                            className={active === preset ? "is-active" : ""}
                            aria-pressed={active === preset}
                            onClick={() => {
                                setOtherMode(false);
                                onOrderTaxChange(preset);
                            }}
                        >
                            {preset}%
                        </button>
                    ))}
                    <button
                        type="button"
                        className={active === "other" ? "is-active" : ""}
                        aria-pressed={active === "other"}
                        onClick={() => {
                            setOtherMode(true);
                            if (TAX_PRESETS.includes(value)) {
                                onOrderTaxChange("");
                            }
                        }}
                    >
                        Otro
                    </button>
                </div>
                {otherMode && (
                    <InputGroup className="product-tax-control__other">
                        <input
                            type="text"
                            inputMode="decimal"
                            className="form-control"
                            aria-label="Otro porcentaje de IVA"
                            placeholder="Ej. 5"
                            value={value}
                            autoFocus
                            onKeyPress={(event) => decimalValidate(event)}
                            onChange={(event) => onOrderTaxChange(event.target.value)}
                        />
                        <InputGroup.Text>%</InputGroup.Text>
                    </InputGroup>
                )}
                <label className={`product-switch ${includesTax ? "is-on" : ""}`}>
                    <input
                        type="checkbox"
                        checked={includesTax}
                        onChange={(event) => onTaxTypeChange(event.target.checked ? TAX_INCLUDED : TAX_ADDED)}
                    />
                    <span className="product-switch__track" aria-hidden="true"><i /></span>
                    <span>El precio ya incluye IVA</span>
                </label>
            </div>
            <FieldError>{error}</FieldError>
        </div>
    );
};

// Muestra al momento cuánto es la base, el IVA, lo que paga el cliente y la ganancia.
const TaxPreview = ({ price, cost, orderTax, taxType, currency, hideProfit = false }) => {
    const priceValue = parseFloat(price);
    if (!(priceValue > 0)) {
        return <p className="product-tax-preview is-empty">{hideProfit ? "Escribe el precio para ver el IVA." : "Escribe el precio para ver el IVA y la ganancia."}</p>;
    }
    const rate = Math.max(parseFloat(orderTax) || 0, 0) / 100;
    const base = Number(taxType?.value) === 2 ? priceValue / (1 + rate) : priceValue;
    const tax = base * rate;
    const costValue = parseFloat(cost);
    const profit = Number.isFinite(costValue) ? base - costValue : null;

    return (
        <div className={`product-tax-preview${hideProfit ? " is-service" : ""}`}>
            <div><small>Sin IVA</small><strong>{formatMoney(base, currency)}</strong></div>
            <div><small>IVA</small><strong>{formatMoney(tax, currency)}</strong></div>
            <div><small>Cliente paga</small><strong>{formatMoney(base + tax, currency)}</strong></div>
            {!hideProfit && (
                <div className={profit !== null && profit < 0 ? "is-loss" : "is-profit"}>
                    <small>Ganancia</small>
                    <strong>{profit === null ? "—" : formatMoney(profit, currency)}</strong>
                </div>
            )}
        </div>
    );
};

const ProductForm = (props) => {
    const {
        addProductData,
        warehouses,
        suppliers,
        id,
        editMainProduct,
        singleProduct,
        brands,
        fetchAllBrands,
        fetchAllProductCategories,
        productCategories,
        fetchUnits,
        productUnits,
        productUnitDropdown,
        frontSetting,
        fetchAllWarehouses,
        fetchAllSuppliers,
        addUnit,
        baseUnits,
        productUnit,
    } = props;

    const dispatch = useDispatch();
    const navigate = useNavigate();
    const variations = useSelector((state) => state.variations);
    const [productValue, setProductValue] = useState({
        date: new Date(),
        name: "",
        code: "",
        product_category_id: "",
        brand_id: "",
        // Code 128 sirve para casi todo; se cambia en "Más opciones".
        barcode_symbol: CODE_128,
        product_unit: "",
        sale_unit: "",
        purchase_unit: "",
        sale_quantity_limit: "",
        notes: "",
        catalog_visible: true,
        catalog_featured: false,
        catalog_description: "",
        images: [],
        warehouse_id: "",
        supplier_id: "",
        product_type: SINGLE_TYPE,
        variation: "",
        variation_type: [],
        status_id: {
            label: getFormattedMessage("status.filter.received.label"),
            value: 1,
        },
        isEdit: false,
    });
    const [variationTypesData, setVariationTypesData] = useState([]);
    const [singleProductTypeData, setSingleProductTypeData] = useState({
        product_cost: "",
        product_price: "",
        stock_alert: "",
        order_tax: DEFAULT_TAX,
        tax_type: TAX_ADDED,
        add_stock: "",
    });

    const [unitModel, setUnitModel] = useState(false);
    const [managePresentations, setManagePresentations] = useState(false);
    const [presentations, setPresentations] = useState([]);
    const [presentationFamilies, setPresentationFamilies] = useState([]);
    const [selectedPresentationFamilyId, setSelectedPresentationFamilyId] = useState(null);
    const [removedImage, setRemovedImage] = useState([]);
    const [isClearDropdown, setIsClearDropdown] = useState(true);
    const [isDropdown, setIsDropdown] = useState(true);
    const [multipleFiles, setMultipleFiles] = useState([]);
    const [errors, setErrors] = useState({});
    const [catalogDetailsOpen, setCatalogDetailsOpen] = useState(false);
    const [moreOpen, setMoreOpen] = useState(false);
    // Servicio (corte, reparación, tatuaje): sin inventario ni costo de
    // compra. Se elige al crear y no cambia después.
    const [isService, setIsService] = useState(Boolean(singleProduct?.[0]?.is_service));
    const [openPrice, setOpenPrice] = useState(Boolean(singleProduct?.[0]?.open_price));
    const isSaving = useSelector((state) => state.isSaving);
    const permissions = useSelector((state) => state.config);
    const can = (permission) => Array.isArray(permissions) && permissions.includes(permission);

    // ── Categoría, marca y unidad con botones ──────────────────────
    // Las opciones se ven a la vista (las más usadas primero) y se pueden
    // crear en el mismo lugar, sin salir del formulario.
    const toOptions = (list, countKey) =>
        (Array.isArray(list) ? list : []).map((item) => ({
            value: item.id,
            label: item.attributes?.name,
            count: item.attributes?.[countKey],
        }));
    const categoryOptions = toOptions(productCategories, "products_count");
    const brandOptions = toOptions(brands, "product_count");
    // "Servicio" es la unidad de los servicios; no se elige a mano.
    const unitOptions = toOptions(baseUnits).filter((option) => option.label !== "Servicio");

    const apiError = (error, fallback) =>
        new Error(error?.response?.data?.message || fallback);

    const createCategory = async (name) => {
        const formData = new FormData();
        formData.append("name", name);
        let created;
        try {
            const { data } = await apiConfig.post("product-categories", formData);
            created = { value: data.data.id, label: data.data.attributes.name };
        } catch (error) {
            throw apiError(error, "No se pudo crear la categoría.");
        }
        // fetchAllProductCategories ya viene conectada (props): se llama
        // directo, sin envolverla en dispatch. Refrescar la lista nunca
        // debe hacer fallar la creación, que ya ocurrió.
        Promise.resolve(fetchAllProductCategories()).catch(() => null);
        return created;
    };

    const createBrand = async (name) => {
        const formData = new FormData();
        formData.append("name", name);
        let created;
        try {
            const { data } = await apiConfig.post("brands", formData);
            created = { value: data.data.id, label: data.data.attributes.name };
        } catch (error) {
            throw apiError(error, "No se pudo crear la marca.");
        }
        Promise.resolve(fetchAllBrands()).catch(() => null);
        return created;
    };

    // Una unidad nueva necesita su unidad base y una unidad de venta con
    // el mismo nombre, para que venta y compra se llenen solas.
    const createUnit = async (name) => {
        let baseUnit;
        try {
            const { data } = await apiConfig.post(apiBaseURL.BASE_UNITS, { name });
            baseUnit = data.data;
        } catch (error) {
            throw apiError(error, "No se pudo crear la unidad.");
        }
        const shortName = name.replace(/\s+/g, "").slice(0, 4).toLowerCase() || name;
        await apiConfig
            .post(apiBaseURL.UNITS, { name, short_name: shortName, base_unit: baseUnit.id })
            .catch(() => null);
        Promise.resolve(dispatch(fetchAllBaseUnits())).catch(() => null);
        return { value: baseUnit.id, label: baseUnit.attributes.name };
    };

    useEffect(() => {
        fetchAllBrands();
        fetchAllProductCategories();
        fetchUnits();
        fetchAllWarehouses();
        fetchAllSuppliers();
        dispatch(fetchAllVariations());
    }, []);

    useEffect(() => {
        apiConfig.get(apiBaseURL.PRESENTATION_CATALOG).then(({ data }) => {
            const families = data?.data || [];
            setPresentationFamilies(families);
            setSelectedPresentationFamilyId((current) => current || families.find((family) => family.slug === "general")?.id || families[0]?.id || null);
        });
    }, []);

    useEffect(() => {
        if (singleProduct && productUnit) {
            productUnitDropdown(productUnit[0]?.id);
        }
    }, []);

    useEffect(() => {
        if (productValue.variation !== "" && productValue.isEdit === false) {
            setProductValue((prev) => ({
                ...prev,
                variation_type: "",
            }));
            setVariationTypesData([]);
        }
    }, [productValue.variation]);

    const variationsOptions =
        variations?.length > 0
            ? variations?.map((variation) => ({
                id: variation.id,
                name: variation.attributes.name,
            }))
            : [];

    const variationTypesOptions = variations
        ?.filter(
            (variation) => variation?.id === productValue.variation?.value
        )[0]
        ?.attributes?.variation_types?.map((variationType) => ({
            value: variationType.id,
            label: variationType.name,
        }));

    const newTax =
        singleProduct &&
        taxes.filter((tax) => singleProduct[0].tax_type === tax.value);

    const newBarcode =
        singleProduct &&
        barcodes.filter(
            (barcode) =>
                singleProduct[0].barcode_symbol.toString() === barcode.value
        );
    const disabled =
        multipleFiles.length !== 0
            ? false
            : singleProduct &&
            productValue.product_unit[0] &&
            productValue.product_unit[0].value ===
            singleProduct[0].product_unit &&
            productValue.barcode_symbol[0] &&
            productValue.barcode_symbol[0].value ===
            singleProduct[0].barcode_symbol.toString() &&
            singleProduct[0].name === productValue.name &&
            singleProduct[0].notes === productValue.notes &&
            singleProduct[0].product_price === productValue.product_price &&
            singleProduct[0]?.stock_alert?.toString() ===
            productValue.stock_alert &&
            singleProduct[0].product_cost === productValue.product_cost &&
            singleProduct[0].code === productValue.code &&
            JSON.stringify(singleProduct[0].order_tax) ===
            productValue.order_tax &&
            singleProduct[0].quantity_limit ===
            productValue.sale_quantity_limit &&
            singleProduct[0].brand_id.value === productValue.brand_id.value &&
            newTax.length === productValue.tax_type.length &&
            singleProduct[0].product_category_id.value ===
            productValue.product_category_id.value &&
            JSON.stringify(singleProduct[0].images.imageUrls) ===
            JSON.stringify(removedImage);

    const [selectedBrand] = useState(
        singleProduct && singleProduct[0]
            ? [
                {
                    label: singleProduct[0].brand_id.label,
                    value: singleProduct[0].brand_id.value,
                },
            ]
            : null
    );

    const [selectedBarcode] = useState(
        newBarcode && newBarcode[0]
            ? [
                {
                    label: newBarcode[0].label,
                    value: newBarcode[0].value,
                },
            ]
            : null
    );

    const [selectedProductCategory] = useState(
        singleProduct && singleProduct[0]
            ? [
                {
                    label: singleProduct[0].product_category_id.label,
                    value: singleProduct[0].product_category_id.value,
                },
            ]
            : null
    );

    const saleUnitOption =
        productUnits &&
        productUnits.length &&
        productUnits.map((productUnit) => {
            return {
                value: productUnit?.id,
                label: productUnit.attributes.name,
            };
        });

    // Al elegir la unidad del producto, la de venta y la de compra se
    // llenan solas con esa misma unidad (se pueden cambiar en "Más opciones").
    useEffect(() => {
        if (isClearDropdown || !productValue.product_unit?.value || !productUnits?.length) {
            return;
        }
        const baseUnitId = String(productValue.product_unit.value);
        const units = productUnits.filter(
            (unit) => unit.attributes?.base_unit === undefined || String(unit.attributes.base_unit) === baseUnitId
        );
        if (!units.length) {
            return;
        }
        const baseName = String(productValue.product_unit.label || "").trim().toLowerCase();
        const unit = units.find((item) => String(item.attributes.name).trim().toLowerCase() === baseName) || units[0];
        const option = { value: unit.id, label: unit.attributes.name };
        setProductValue((current) => ({ ...current, sale_unit: option, purchase_unit: option }));
        setIsClearDropdown(true);
        setIsDropdown(true);
    }, [productUnits]);

    // Si falla un campo de "Más opciones", se abre; y se lleva la vista al error.
    useEffect(() => {
        if (!Object.keys(errors).length) {
            return;
        }
        if (errors.barcode_symbol || errors.sale_unit || errors.purchase_unit || errors.notes) {
            setMoreOpen(true);
        }
        const timer = setTimeout(() => {
            const firstError = document.querySelector(".product-form-v2 .text-danger:not(:empty)");
            firstError?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 60);
        return () => clearTimeout(timer);
    }, [errors]);

    useEffect(() => {
        if (singleProduct) {
            setProductValue({
                name: singleProduct ? singleProduct[0].name : "",
                code: singleProduct ? singleProduct[0].code : "",
                product_category_id: singleProduct
                    ? singleProduct[0].product_category_id
                    : "",
                brand_id: singleProduct ? singleProduct[0].brand_id : "",
                barcode_symbol: selectedBarcode,
                product_unit: singleProduct
                    ? {
                        value: productUnit[0]?.id,
                        label: productUnit[0]?.attributes.name,
                    }
                    : "",
                sale_unit: singleProduct ? singleProduct[0].sale_unit : "",
                purchase_unit: singleProduct
                    ? singleProduct[0].purchase_unit &&
                    singleProduct[0].purchase_unit
                    : "",
                stock_alert: singleProduct
                    ? singleProduct[0].stock_alert
                        ? singleProduct[0].stock_alert
                        : 0
                    : 0,
                sale_quantity_limit: singleProduct
                    ? singleProduct[0].quantity_limit
                        ? singleProduct[0].quantity_limit
                        : ""
                    : "",
                notes: singleProduct ? singleProduct[0].notes : "",
                catalog_visible: singleProduct
                    ? normalizeBoolean(singleProduct[0].catalog_visible, true)
                    : true,
                catalog_featured: singleProduct
                    ? normalizeBoolean(singleProduct[0].catalog_featured)
                    : false,
                catalog_description: singleProduct ? singleProduct[0].catalog_description || "" : "",
                images: singleProduct ? singleProduct[0].images : "",
                isEdit: singleProduct ? singleProduct[0].is_Edit : false,
            });
        }
    }, []);

    const onChangeFiles = (file) => {
        setMultipleFiles(file);
    };

    const transferImage = (item) => {
        setRemovedImage(item);
        setMultipleFiles([]);
    };

    const handleProductUnitChange = (obj) => {
        productUnitDropdown(obj.value);
        setIsClearDropdown(false);
        setIsDropdown(false);
        setProductValue({ ...productValue, product_unit: obj });
        setErrors({});
    };

    const handleSaleUnitChange = (obj) => {
        setIsClearDropdown(true);
        setProductValue({ ...productValue, sale_unit: obj });
        setErrors({});
    };

    const handlePurchaseUnitChange = (obj) => {
        setIsDropdown(true);
        setProductValue({ ...productValue, purchase_unit: obj });
        setErrors({});
    };

    const onBrandChange = (obj) => {
        setProductValue((productValue) => ({ ...productValue, brand_id: obj }));
        setErrors({});
    };

    const onBarcodeChange = (obj) => {
        setProductValue((productValue) => ({
            ...productValue,
            barcode_symbol: obj,
        }));
        setErrors({});
    };

    const onProductCategoryChange = (obj) => {
        setProductValue((productValue) => ({
            ...productValue,
            product_category_id: obj,
        }));
        setErrors({});

        const categoryName = (obj?.label || "").toLowerCase();
        const suggestedSlug = /cigar|tabac/.test(categoryName)
            ? "tabaco"
            : /cervez|bebid|licor|vino|gaseosa/.test(categoryName)
                ? "bebidas"
                : /farmac|medic|salud/.test(categoryName)
                    ? "farmacia"
                    : /ferret|herram|tornill|cable/.test(categoryName)
                        ? "ferreteria"
                        : "general";
        const suggestedFamily = presentationFamilies.find((family) => family.slug === suggestedSlug);
        if (suggestedFamily && presentations.every((presentation) => !presentation.presentation_type_id)) {
            setSelectedPresentationFamilyId(suggestedFamily.id);
        }
    };

    const onTaxTypeChange = (obj, variation_type_id) => {
        if (variation_type_id) {
            setVariationTypesData((prev) =>
                prev.map((variationTypeData) => {
                    if (
                        variationTypeData.variation_type_id ===
                        variation_type_id
                    ) {
                        return {
                            ...variationTypeData,
                            tax_type: obj,
                        };
                    } else {
                        return variationTypeData;
                    }
                })
            );
        } else {
            setSingleProductTypeData((prev) => ({
                ...prev,
                tax_type: obj,
            }));
        }
        setErrors({});
    };

    const onProductTypeChange = (obj) => {
        setProductValue((productValue) => ({
            ...productValue,
            product_type: obj,
        }));
        if (obj.value === 2) {
            dispatch(fetchAllVariations());
        }
        setErrors({});
    };

    const onVariationChange = (obj) => {
        setProductValue((productValue) => ({
            ...productValue,
            variation: obj,
        }));
        setErrors({});
    };

    const onVariationTypesChange = (array) => {
        setProductValue((productValue) => ({
            ...productValue,
            variation_type: array,
        }));
        if (variationTypesData.length <= 0) {
            setVariationTypesData(
                array?.map((variationType) => ({
                    variation_id: productValue.variation?.value,
                    variation_type_id: variationType?.value,
                    variation_type: variationType?.label,
                    code: productValue.code
                        ? `${productValue.code}-${String(variationType?.label || "").toUpperCase()}`
                        : "",
                    product_cost: "",
                    product_price: "",
                    stock_alert: 0,
                    order_tax: DEFAULT_TAX,
                    tax_type: TAX_ADDED,
                    add_stock: "",
                }))
            );
        } else {
            const foundVariationTypeId = array.map((item) => item.value);
            const commonVariationTypes = variationTypesData.filter((item) =>
                foundVariationTypeId.includes(item.variation_type_id)
            );
            const commonVariationTypesIds = commonVariationTypes.map(
                (item) => item.variation_type_id
            );
            const newVariationType = array.filter(
                (variationType) =>
                    !commonVariationTypesIds.includes(variationType.value)
            );
            if (newVariationType.length > 0) {
                setVariationTypesData([
                    ...commonVariationTypes,
                    {
                        variation_id: productValue.variation?.value,
                        variation_type_id: newVariationType[0]?.value,
                        variation_type: newVariationType[0]?.label,
                        code: productValue.code
                            ? `${productValue.code}-${String(newVariationType[0]?.label || "").toUpperCase()}`
                            : "",
                        product_cost: "",
                        product_price: "",
                        stock_alert: 0,
                        order_tax: DEFAULT_TAX,
                        tax_type: TAX_ADDED,
                        add_stock: "",
                    },
                ]);
            } else {
                setVariationTypesData(commonVariationTypes);
            }
        }

        setErrors({});
    };

    const onWarehouseChange = (obj) => {
        setProductValue((inputs) => ({ ...inputs, warehouse_id: obj }));
        setErrors({});
    };

    const onSupplierChange = (obj) => {
        setProductValue((inputs) => ({ ...inputs, supplier_id: obj }));
        setErrors({});
    };

    const onStatusChange = (obj) => {
        setProductValue((inputs) => ({ ...inputs, status_id: obj }));
    };

    const statusFilterOptions = getFormattedOptions(saleStatusOptions);

    const validateVariationTypesData = () => {
        let invalid = true;
        let error = {};
        variationTypesData.map((variationType) => {
            if (
                Object.keys(error).length <= 0 &&
                (!variationType.code || variationType.code.trim() === "")
            ) {
                error[`${variationType.variation_type_id}_code`] =
                    getFormattedMessage(
                        "product.input.variation-code.validate.label"
                    );
            } else if (
                !isService &&
                Object.keys(error).length <= 0 &&
                (!variationType.product_cost ||
                    variationType.product_cost === "")
            ) {
                error[`${variationType.variation_type_id}_product_cost`] =
                    getFormattedMessage(
                        "product.input.product-cost.validate.label"
                    );
            } else if (
                Object.keys(error).length <= 0 &&
                (!variationType.product_price ||
                    variationType.product_price === "")
            ) {
                error[`${variationType.variation_type_id}_product_price`] =
                    getFormattedMessage(
                        "product.input.product-price.validate.label"
                    );
            } else if (
                Object.keys(error).length <= 0 &&
                (!variationType.tax_type || variationType.tax_type === "")
            ) {
                error[`${variationType.variation_type_id}_tax_type`] =
                    getFormattedMessage(
                        "product.input.tax-type.validate.label"
                    );
            } else if (
                !isService &&
                Object.keys(error).length <= 0 &&
                (!variationType.add_stock || variationType.add_stock === "")
            ) {
                error[`${variationType.variation_type_id}_add_stock`] =
                    getFormattedMessage(
                        "purchase.product.quantity.validate.label"
                    );
            } else if (Object.keys(error).length <= 0 && variationType.order_tax > 100) {
                error[`${variationType.variation_type_id}_order_tax`] = getFormattedMessage('product.input.order-tax.valid.validate.label');
            }
        });

        if (Object.keys(error).length <= 0) {
            invalid = false;
        }

        // Don't Remove thi setTimeout. !!! SetTimeout is placed here because js uses synchronously and so the set function cannot wait until the map loop on the array, so by putting setTimeout the set method is made a bit slower than the loop.
        setTimeout(() => {
            setErrors(error);
        }, 0);

        return invalid;
    };

    const handleValidation = () => {
        let errorss = {};
        let isValid = false;
        const codeRegex = /^[A-Z0-9]+$/;
        if (!productValue["name"] || productValue["name"].trim() === "") {
            errorss["name"] = getFormattedMessage(
                "globally.input.name.validate.label"
            );
        } else if (!productValue["code"]) {
            errorss["code"] = getFormattedMessage(
                "product.input.code.validate.label"
            );
        } else if (!productValue["product_category_id"]) {
            errorss["product_category_id"] = getFormattedMessage(
                "product.input.product-category.validate.label"
            );
        } else if (!productValue["barcode_symbol"]) {
            errorss["barcode_symbol"] = getFormattedMessage(
                "product.input.barcode-symbology.validate.label"
            );
        } else if (productValue && productValue["code"] && productValue.barcode_symbol?.value == 2 && !codeRegex.test(productValue["code"])) {
            errorss["code"] = getFormattedMessage("barcode-symbol-uppercase-validation-message");
        } else if (!isService && !productValue["product_unit"]) {
            errorss["product_unit"] = getFormattedMessage(
                "product.input.product-unit.validate.label"
            );
        } else if (!isService && !productValue["sale_unit"]) {
            errorss["sale_unit"] = getFormattedMessage(
                "product.input.sale-unit.validate.label"
            );
        } else if (!isService && isClearDropdown === false) {
            errorss["sale_unit"] = getFormattedMessage(
                "product.input.sale-unit.validate.label"
            );
        } else if (!isService && !productValue["purchase_unit"]) {
            errorss["purchase_unit"] = getFormattedMessage(
                "product.input.purchase-unit.validate.label"
            );
        } else if (!isService && isDropdown === false) {
            errorss["purchase_unit"] = getFormattedMessage(
                "product.input.purchase-unit.validate.label"
            );
        } else if (
            productValue["notes"] &&
            productValue["notes"].length > 100
        ) {
            errorss["notes"] = getFormattedMessage(
                "globally.input.notes.validate.label"
            );
        } else if (productValue["isEdit"] === false) {
            if (
                productValue.product_type === "" &&
                !productValue.product_type.label
            ) {
                errorss["product_type"] = getFormattedMessage(
                    "product.type.input.validation.error"
                );
            } else if (
                productValue.product_type.value === 2 &&
                productValue.variation === "" &&
                !productValue.variation.label
            ) {
                errorss["variation"] = getFormattedMessage(
                    "variation.select.validation.error.message"
                );
            } else if (
                productValue.product_type.value === 2 &&
                productValue.variation_type === "" &&
                !productValue.variation_type.label
            ) {
                errorss["variation_type"] = getFormattedMessage(
                    "variation.type.select.validate.error.message"
                );
            } else if (
                productValue.product_type.value === 2 &&
                validateVariationTypesData()
            ) {
            } else if (
                !isService &&
                productValue.product_type.value === 1 &&
                managePresentations &&
                !presentations.find((p) => p.is_base_unit)?.cost
            ) {
                errorss["product_cost"] = "Ingresa el costo en la presentación \"Unidad\" -- es la base para calcular el margen del resto de presentaciones.";
            } else if (
                !isService &&
                productValue.product_type.value === 1 &&
                !managePresentations &&
                (!singleProductTypeData.product_cost ||
                    singleProductTypeData.product_cost === "")
            ) {
                errorss["product_cost"] = getFormattedMessage(
                    "product.input.product-cost.validate.label"
                );
            } else if (
                productValue.product_type.value === 1 &&
                !managePresentations &&
                (!singleProductTypeData.product_price ||
                    singleProductTypeData.product_price === "")
            ) {
                errorss["product_price"] = getFormattedMessage(
                    "product.input.product-price.validate.label"
                );
            } else if (
                productValue.product_type.value === 1 &&
                (!singleProductTypeData.tax_type ||
                    singleProductTypeData.tax_type === "")
            ) {
                errorss["tax_type"] = getFormattedMessage(
                    "product.input.tax-type.validate.label"
                );
            } else if (
                productValue.product_type.value === 1 &&
                (singleProductTypeData.order_tax &&
                    singleProductTypeData.order_tax > 100)
            ) {
                errorss["order_tax"] = getFormattedMessage('product.input.order-tax.valid.validate.label');
            } else if (!isService && !productValue["warehouse_id"]) {
                errorss["warehouse_id"] = getFormattedMessage(
                    "purchase.select.warehouse.validate.label"
                );
            } else if (
                !isService &&
                productValue.product_type.value === 1 &&
                (!singleProductTypeData.add_stock ||
                    singleProductTypeData.add_stock === "")
            ) {
                errorss["add_stock"] = getFormattedMessage(
                    "purchase.product.quantity.validate.label"
                );
            } else if (!isService && !productValue["supplier_id"]) {
                errorss["supplier_id"] = getFormattedMessage(
                    "purchase.select.supplier.validate.label"
                );
            } else if (!isService && !productValue["status_id"]) {
                errorss["status_id"] = getFormattedMessage(
                    "globally.status.validate.label"
                );
            } else {
                isValid = true;
            }
        } else {
            isValid = true;
        }
        setErrors(errorss);
        return isValid;
    };

    const onChangeInput = (e) => {
        e.preventDefault();
        const { value } = e.target;
        if (value.match(/\./g)) {
            const [, decimal] = value.split(".");
            if (decimal?.length > 2) {
                return;
            }
        }
        setProductValue((inputs) => ({ ...inputs, [e.target.name]: value }));
        setErrors({});
    };

    const onChangeVariationTypesData = (e, variation_type_id) => {
        setErrors({});
        setVariationTypesData((prev) =>
            prev.map((variationTypeData) => {
                if (variationTypeData.variation_type_id === variation_type_id) {
                    return {
                        ...variationTypeData,
                        [e.target.name]: e.target.value,
                    };
                } else {
                    return variationTypeData;
                }
            })
        );
    };

    const generateRandomCodeForVariation = (variation_type_id) => {
        const chars = "0123456789";
        const randomPart = Array.from({ length: 8 }, () =>
            chars.charAt(Math.floor(Math.random() * chars.length))
        ).join("");

        setVariationTypesData((prev) =>
            prev.map((variationTypeData) =>
                variationTypeData.variation_type_id === variation_type_id
                    ? { ...variationTypeData, code: randomPart }
                    : variationTypeData
            )
        );
    };

    const onSingleProductDataChange = (e) => {
        setSingleProductTypeData((prev) => ({
            ...prev,
            [e.target.name]: e.target.value,
        }));
        setErrors({});
    };

    const showUnitModel = (val) => {
        setUnitModel(val);
    };

    const addUnitsData = (productValue) => {
        addUnit(productValue);
    };

    const prepareFormData = () => {
        const formData = new FormData();
        formData.append("name", productValue.name);
        formData.append("product_code", productValue.code);
        formData.append("product_type", productValue.product_type?.value);
        formData.append(
            "product_category_id",
            productValue.product_category_id.value
        );
        if (productValue.brand_id?.value) {
            formData.append("brand_id", productValue.brand_id.value);
        }
        if (productValue.barcode_symbol[0]) {
            formData.append(
                "barcode_symbol",
                productValue.barcode_symbol[0].value
            );
        } else {
            formData.append(
                "barcode_symbol",
                productValue.barcode_symbol.value
            );
        }
        // Un servicio nuevo usa la unidad "Servicio" que pone el servidor.
        if (!isService || singleProduct) {
            formData.append(
                "product_unit",
                productValue.product_unit && productValue.product_unit[0]
                    ? productValue.product_unit[0].value
                    : productValue.product_unit.value
            );
            formData.append(
                "sale_unit",
                productValue.sale_unit && productValue.sale_unit[0]
                    ? productValue.sale_unit[0].value
                    : productValue.sale_unit.value
            );
            formData.append(
                "purchase_unit",
                productValue.purchase_unit && productValue.purchase_unit[0]
                    ? productValue.purchase_unit[0].value
                    : productValue.purchase_unit.value
            );
        }
        formData.append(
            "quantity_limit",
            productValue.sale_quantity_limit
                ? productValue.sale_quantity_limit
                : ""
        );

        formData.append("notes", productValue.notes);
        formData.append("catalog_visible", productValue.catalog_visible ? "1" : "0");
        formData.append("catalog_featured", productValue.catalog_featured ? "1" : "0");
        formData.append("catalog_description", productValue.catalog_description || "");
        formData.append("is_service", isService ? "1" : "0");
        formData.append("open_price", isService && openPrice ? "1" : "0");
        if (productValue.isEdit === false) {
            // Un servicio no tiene existencia inicial ni compra.
            if (!isService) {
                formData.append(
                    "purchase_supplier_id",
                    productValue.supplier_id.value
                );
                formData.append(
                    "purchase_warehouse_id",
                    productValue.warehouse_id.value
                );
                formData.append(
                    "purchase_date",
                    dayjs(productValue.date).format("YYYY-MM-DD")
                );

                formData.append("purchase_status", productValue.status_id.value);
            }

            if (productValue.product_type.value === 1) {
                formData.append("code", productValue.code);
                // Si se manejan presentaciones, la fila "Unidad" (base) es
                // la fuente real de costo/precio -- los campos de arriba
                // quedan ocultos y ya no se llenan por separado.
                const baseUnitPresentation = managePresentations
                    ? presentations.find((p) => p.is_base_unit)
                    : null;
                formData.append(
                    "product_cost",
                    isService
                        ? 0
                        : baseUnitPresentation
                            ? baseUnitPresentation.cost || singleProductTypeData.product_cost
                            : singleProductTypeData.product_cost
                );
                formData.append(
                    "product_price",
                    baseUnitPresentation
                        ? baseUnitPresentation.price
                        : singleProductTypeData.product_price
                );
                formData.append(
                    "stock_alert",
                    singleProductTypeData.stock_alert
                        ? singleProductTypeData.stock_alert
                        : ""
                );
                formData.append(
                    "order_tax",
                    singleProductTypeData.order_tax
                        ? singleProductTypeData.order_tax
                        : ""
                );
                formData.append(
                    "tax_type",
                    singleProductTypeData.tax_type.value
                        ? singleProductTypeData.tax_type.value
                        : 1
                );
                if (!isService) {
                    formData.append(
                        "purchase_quantity",
                        singleProductTypeData.add_stock
                    );
                }

                formData.append(
                    "manage_presentations",
                    managePresentations && !isService ? "1" : "0"
                );
                if (managePresentations && !isService) {
                    formData.append(
                        "presentations",
                        JSON.stringify(
                            presentations.map((p) => ({
                                presentation_type_id: p.presentation_type_id,
                                variation_type_id: p.variation_type_id,
                                equivalence: p.equivalence,
                                price: p.price,
                                cost: p.cost || null,
                                is_base_unit: p.is_base_unit,
                                is_default: p.is_default,
                            }))
                        )
                    );
                }
            } else {
                formData.append(
                    "variation_data",
                    JSON.stringify(variationTypesData.map((variationType) => ({
                        ...variationType,
                        tax_type: variationType.tax_type.value,
                        product_cost: isService ? 0 : variationType.product_cost,
                        purchase_quantity: isService ? undefined : variationType.add_stock,
                        code: variationType.code,
                    })))
                );
            }

        }
        if (multipleFiles) {
            multipleFiles.forEach((image, index) => {
                formData.append(`images[${index}]`, image);
            });
        }

        return formData;
    };

    const onSubmit = (event) => {
        event.preventDefault();
        const valid = handleValidation();
        productValue.images = multipleFiles;
        if (
            singleProduct &&
            valid &&
            isClearDropdown === true &&
            isDropdown === true
        ) {
            if (!disabled) {
                editMainProduct(id, prepareFormData(), navigate);
            }
        } else {
            if (valid) {
                productValue.images = multipleFiles;
                setProductValue(productValue);
                addProductData(prepareFormData());
            }
        }
    };

    // Función generadora de código aleatorio
    const generateRandomCode = () => {
        const chars = "0123456789";
        const randomPart = Array.from({ length: 8 }, () =>
            chars.charAt(Math.floor(Math.random() * chars.length))
        ).join("");
        const code = `${randomPart}`;

        // Actualiza el estado directamente en lugar de simular un evento
        setProductValue((inputs) => ({
            ...inputs,
            code: code,
        }));
    };

    const currency = frontSetting?.value?.currency_symbol;
    const isCreate = !singleProduct;
    const productType = productValue.product_type?.value;
    const isSingleType = isCreate && productType === 1;
    const isVariantType = isCreate && productType === 2;
    const basePresentation = managePresentations ? presentations.find((p) => p.is_base_unit) : null;
    const previewPrice = basePresentation ? basePresentation.price : singleProductTypeData.product_price;
    const previewCost = basePresentation ? basePresentation.cost || singleProductTypeData.product_cost : singleProductTypeData.product_cost;
    const saveDisabled = (singleProduct ? disabled : !productValue.name) || isSaving;

    const onSingleTaxChange = (value) => {
        setSingleProductTypeData((prev) => ({ ...prev, order_tax: value }));
        setErrors({});
    };

    const onVariantTaxChange = (value, variationTypeId) =>
        onChangeVariationTypesData({ target: { name: "order_tax", value } }, variationTypeId);

    return (
        <div className="sale-form-v2 product-form-v2">
            <div className="product-form-shell">
                <div className="sale-form-heading">
                    <div>
                        <span className="sale-form-eyebrow">Catálogo</span>
                        <h1>{singleProduct ? "Editar producto" : "Nuevo producto"}</h1>
                        <p>Lo marcado con * es obligatorio; lo demás puedes dejarlo como está.</p>
                    </div>
                    <div className="sale-form-heading-status">
                        <span className="sale-status-dot" />
                        {singleProduct ? "Edición en curso" : "Borrador"}
                    </div>
                </div>
                <Form className="product-form-content">
                    <div className="row g-4 product-form-grid">
                        <div className="col-xl-8 product-form-main">
                            <section className="sale-panel product-basic-panel">
                                <div className="sale-panel-heading">
                                    <div className="sale-panel-icon"><i className="bi bi-box-seam" /></div>
                                    <div><h2>Datos básicos</h2></div>
                                </div>
                                <div className="row product-fields">
                                    {isCreate ? (
                                        <div className="col-12">
                                            <FieldLabel>¿Qué vas a registrar?</FieldLabel>
                                            <div className="product-kind-toggle" role="group" aria-label="Producto o servicio">
                                                <button
                                                    type="button"
                                                    className={!isService ? "is-active" : ""}
                                                    aria-pressed={!isService}
                                                    onClick={() => { setIsService(false); setErrors({}); }}
                                                >
                                                    <i className="bi bi-box-seam" aria-hidden="true" />
                                                    <span><strong>Producto</strong><small>Tiene stock y se compra a un proveedor</small></span>
                                                </button>
                                                <button
                                                    type="button"
                                                    className={isService ? "is-active" : ""}
                                                    aria-pressed={isService}
                                                    onClick={() => { setIsService(true); setManagePresentations(false); setErrors({}); }}
                                                >
                                                    <i className="bi bi-tools" aria-hidden="true" />
                                                    <span><strong>Servicio</strong><small>Corte, reparación, sesión… nunca se agota</small></span>
                                                </button>
                                            </div>
                                        </div>
                                    ) : isService && (
                                        <div className="col-12">
                                            <p className="product-form-note">
                                                <i className="bi bi-tools" aria-hidden="true" /> Es un servicio: no maneja inventario ni costo de compra.
                                            </p>
                                            <label className="product-open-price">
                                                <input type="checkbox" checked={openPrice} onChange={(event) => setOpenPrice(event.target.checked)} />
                                                <span><strong>El precio se define al cobrar</strong><small>En el POS se pide el precio al agregarlo, sin permiso de cambio de precio.</small></span>
                                            </label>
                                        </div>
                                    )}
                                    <div className="col-md-7">
                                        <FieldLabel htmlFor="product-name" required>Nombre</FieldLabel>
                                        <input
                                            id="product-name"
                                            type="text"
                                            name="name"
                                            value={productValue.name}
                                            placeholder={isService ? "Ej. Corte de cabello" : "Ej. Camiseta deportiva azul"}
                                            className="form-control"
                                            autoFocus={true}
                                            onChange={(e) => onChangeInput(e)}
                                        />
                                        <FieldError>{errors["name"]}</FieldError>
                                    </div>
                                    <div className="col-md-5">
                                        <FieldLabel htmlFor="product-code" required>Código</FieldLabel>
                                        <InputGroup className="flex-nowrap dropdown-side-btn">
                                            <input
                                                id="product-code"
                                                type="text"
                                                name="code"
                                                className="form-control position-relative"
                                                placeholder="Escribe o genera uno"
                                                onChange={(e) => onChangeInput(e)}
                                                value={productValue.code}
                                            />
                                            <Button onClick={generateRandomCode} title="Generar código" aria-label="Generar código">
                                                <FontAwesomeIcon icon={faBarcode} />
                                            </Button>
                                        </InputGroup>
                                        <FieldError>{errors["code"]}</FieldError>
                                    </div>
                                    <div className="col-12">
                                        <FieldLabel required>Categoría</FieldLabel>
                                        <ChipPicker
                                            ariaLabel="Categoría"
                                            options={categoryOptions}
                                            value={productValue.product_category_id}
                                            onChange={(option) => option && onProductCategoryChange(option)}
                                            onCreate={can("manage_product_categories") ? createCategory : undefined}
                                            createLabel="Nueva categoría"
                                            searchPlaceholder="Buscar categoría"
                                            limit={10}
                                            error={errors["product_category_id"]}
                                        />
                                        <FieldError>{errors["product_category_id"]}</FieldError>
                                    </div>
                                    <div className="col-12">
                                        <FieldLabel>Marca</FieldLabel>
                                        <ChipPicker
                                            ariaLabel="Marca"
                                            options={brandOptions}
                                            value={productValue.brand_id}
                                            onChange={(option) => onBrandChange(option || "")}
                                            onCreate={can("manage_brands") ? createBrand : undefined}
                                            allowClear
                                            createLabel="Nueva marca"
                                            searchPlaceholder="Buscar o crear marca"
                                            limit={6}
                                            error={errors["brand_id"]}
                                        />
                                        <p className="product-field-hint">Opcional: si no eliges una, queda «Sin marca».</p>
                                    </div>
                                    {!isService && (
                                    <div className="col-12">
                                        <FieldLabel required>Unidad</FieldLabel>
                                        <ChipPicker
                                            ariaLabel="Unidad"
                                            options={unitOptions}
                                            value={productValue.product_unit}
                                            onChange={(option) => option && handleProductUnitChange(option)}
                                            onCreate={can("manage_units") ? createUnit : undefined}
                                            createLabel="Nueva unidad"
                                            searchPlaceholder="Buscar unidad"
                                            limit={8}
                                            error={errors["product_unit"]}
                                        />
                                        <FieldError>{errors["product_unit"]}</FieldError>
                                    </div>
                                    )}
                                    {isCreate && (
                                        <div className="col-md-6">
                                            <FieldLabel>Tipo de producto</FieldLabel>
                                            <div className="product-type-toggle" role="group" aria-label="Tipo de producto">
                                                {[SINGLE_TYPE, VARIANT_TYPE].map((type) => (
                                                    <button
                                                        type="button"
                                                        key={type.value}
                                                        className={productType === type.value ? "is-active" : ""}
                                                        aria-pressed={productType === type.value}
                                                        onClick={() => onProductTypeChange(type)}
                                                    >
                                                        <i className={`bi ${type.value === 1 ? "bi-box" : "bi-layers"}`} />
                                                        {type.label}
                                                    </button>
                                                ))}
                                            </div>
                                            <FieldError>{errors["product_type"]}</FieldError>
                                        </div>
                                    )}
                                    {isVariantType && (
                                        <>
                                            <div className="col-md-6">
                                                <FieldLabel required>Variación</FieldLabel>
                                                <ChipPicker
                                                    ariaLabel="Variación"
                                                    options={variationsOptions.map((variation) => ({ value: variation.id, label: variation.name }))}
                                                    value={typeof productValue.variation === "string" ? null : productValue.variation}
                                                    onChange={(option) => option && onVariationChange(option)}
                                                    emptyText="Crea las variaciones (Talla, Color…) en Clasificación."
                                                    searchPlaceholder="Buscar variación"
                                                    limit={8}
                                                    error={errors["variation"]}
                                                />
                                                <FieldError>{errors["variation"]}</FieldError>
                                            </div>
                                            {typeof productValue.variation !== "string" && (
                                                <div className="col-md-6">
                                                    <FieldLabel required>Opciones de la variación</FieldLabel>
                                                    <ReactMultiSelect
                                                        isRequired
                                                        placeholder="Elige una o varias"
                                                        value={productValue.variation_type}
                                                        option={variationTypesOptions}
                                                        onChange={onVariationTypesChange}
                                                        errors={errors["variation_type"]}
                                                    />
                                                </div>
                                            )}
                                        </>
                                    )}
                                    <div className="col-12">
                                        <details
                                            className="product-advanced-details"
                                            open={moreOpen}
                                            onToggle={(event) => setMoreOpen(event.currentTarget.open)}
                                        >
                                            <summary>
                                                <span>
                                                    <strong>Más opciones</strong>
                                                    <small>Código de barras, unidades de venta y compra, límite y notas</small>
                                                </span>
                                                <i className="bi bi-chevron-down product-advanced-details__chevron" />
                                            </summary>
                                            <div className="row product-fields product-advanced-details__body">
                                                <div className="col-md-4">
                                                    <FieldLabel required>Código de barras</FieldLabel>
                                                    <ReactSelect
                                                        isRequired
                                                        placeholder="Elige el formato"
                                                        defaultValue={selectedBarcode}
                                                        errors={errors["barcode_symbol"]}
                                                        data={barcodes}
                                                        onChange={onBarcodeChange}
                                                        value={productValue.barcode_symbol}
                                                    />
                                                </div>
                                                {!isService && (
                                                <>
                                                <div className="col-md-4">
                                                    <FieldLabel required>Unidad de venta</FieldLabel>
                                                    <ReactSelect
                                                        isRequired
                                                        className="position-relative"
                                                        placeholder="Igual a la unidad"
                                                        value={isClearDropdown === false ? "" : productValue.sale_unit}
                                                        data={saleUnitOption}
                                                        errors={errors["sale_unit"]}
                                                        onChange={handleSaleUnitChange}
                                                    />
                                                </div>
                                                <div className="col-md-4">
                                                    <FieldLabel required>Unidad de compra</FieldLabel>
                                                    <ReactSelect
                                                        isRequired
                                                        className="position-relative"
                                                        placeholder="Igual a la unidad"
                                                        value={isDropdown === false ? "" : productValue.purchase_unit}
                                                        data={saleUnitOption}
                                                        errors={errors["purchase_unit"]}
                                                        onChange={handlePurchaseUnitChange}
                                                    />
                                                </div>
                                                </>
                                                )}
                                                <div className="col-md-4">
                                                    <FieldLabel htmlFor="product-limit">Límite por venta</FieldLabel>
                                                    <input
                                                        id="product-limit"
                                                        type="number"
                                                        name="sale_quantity_limit"
                                                        className="form-control"
                                                        placeholder="Sin límite"
                                                        onKeyPress={(event) => decimalValidate(event)}
                                                        onChange={(e) => onChangeInput(e)}
                                                        value={productValue.sale_quantity_limit}
                                                        min={1}
                                                    />
                                                </div>
                                                <div className="col-md-8">
                                                    <FieldLabel htmlFor="product-notes">Notas</FieldLabel>
                                                    <textarea
                                                        id="product-notes"
                                                        className="form-control"
                                                        name="notes"
                                                        rows={2}
                                                        placeholder="Solo para uso interno"
                                                        onChange={(e) => onChangeInput(e)}
                                                        value={productValue.notes ? productValue.notes === "null" ? "" : productValue.notes : ""}
                                                    />
                                                    <FieldError>{errors["notes"]}</FieldError>
                                                </div>
                                            </div>
                                        </details>
                                    </div>
                                </div>
                            </section>

                            {isSingleType && (
                                <section className="sale-panel product-pricing-panel">
                                    <div className="sale-panel-heading">
                                        <div className="sale-panel-icon"><i className="bi bi-tags" /></div>
                                        <div><h2>Precio e IVA</h2></div>
                                    </div>
                                    <div className="row product-fields">
                                        {!managePresentations || isService ? (
                                            <>
                                                {!isService && (
                                                <div className="col-md-6">
                                                    <FieldLabel htmlFor="product-cost" required>Costo</FieldLabel>
                                                    <InputGroup>
                                                        <input
                                                            id="product-cost"
                                                            type="text"
                                                            inputMode="decimal"
                                                            name="product_cost"
                                                            className="form-control"
                                                            placeholder="0.00"
                                                            onKeyPress={(event) => decimalValidate(event)}
                                                            onChange={(e) => onSingleProductDataChange(e)}
                                                            value={singleProductTypeData.product_cost}
                                                        />
                                                        <InputGroup.Text>{currency}</InputGroup.Text>
                                                    </InputGroup>
                                                    <FieldError>{errors["product_cost"]}</FieldError>
                                                </div>
                                                )}
                                                <div className="col-md-6">
                                                    <FieldLabel htmlFor="product-price" required>{isService && openPrice ? "Precio de referencia" : "Precio de venta"}</FieldLabel>
                                                    <InputGroup>
                                                        <input
                                                            id="product-price"
                                                            type="text"
                                                            inputMode="decimal"
                                                            name="product_price"
                                                            className="form-control"
                                                            placeholder="0.00"
                                                            onKeyPress={(event) => decimalValidate(event)}
                                                            onChange={(e) => onSingleProductDataChange(e)}
                                                            value={singleProductTypeData.product_price}
                                                        />
                                                        <InputGroup.Text>{currency}</InputGroup.Text>
                                                    </InputGroup>
                                                    <FieldError>{errors["product_price"]}</FieldError>
                                                </div>
                                                {isService && (
                                                    <div className="col-md-6">
                                                        <label className="product-open-price">
                                                            <input type="checkbox" checked={openPrice} onChange={(event) => setOpenPrice(event.target.checked)} />
                                                            <span><strong>El precio se define al cobrar</strong><small>Ej. «Tatuaje desde $40»: el cajero escribe el precio real.</small></span>
                                                        </label>
                                                    </div>
                                                )}
                                            </>
                                        ) : (
                                            <div className="col-12">
                                                <p className="product-form-note">
                                                    <i className="bi bi-info-circle" /> El costo y el precio salen de la presentación "Unidad" (más abajo).
                                                </p>
                                                <FieldError>{errors["product_cost"]}</FieldError>
                                            </div>
                                        )}
                                        <div className="col-12">
                                            <TaxControl
                                                orderTax={singleProductTypeData.order_tax}
                                                taxType={singleProductTypeData.tax_type}
                                                onOrderTaxChange={onSingleTaxChange}
                                                onTaxTypeChange={(type) => onTaxTypeChange(type)}
                                                error={errors["order_tax"] || errors["tax_type"]}
                                            />
                                        </div>
                                        <div className="col-12">
                                            <TaxPreview
                                                price={previewPrice}
                                                cost={previewCost}
                                                orderTax={singleProductTypeData.order_tax}
                                                taxType={singleProductTypeData.tax_type}
                                                currency={currency}
                                                hideProfit={isService}
                                            />
                                        </div>
                                    </div>
                                </section>
                            )}

                            {isSingleType && !isService && (
                                <PresentationsSection
                                    managePresentations={managePresentations}
                                    onToggleManagePresentations={(checked) => {
                                        setManagePresentations(checked);
                                        if (checked && presentations.length === 0) {
                                            setPresentations([
                                                {
                                                    key: `base_${Date.now()}`,
                                                    variation_type_id: null,
                                                    equivalence: 1,
                                                    price: singleProductTypeData.product_price || "",
                                                    cost: singleProductTypeData.product_cost || "",
                                                    is_base_unit: true,
                                                    is_default: true,
                                                },
                                            ]);
                                        }
                                    }}
                                    presentations={presentations}
                                    setPresentations={setPresentations}
                                    presentationFamilies={presentationFamilies}
                                    selectedPresentationFamilyId={selectedPresentationFamilyId}
                                    onPresentationFamilyChange={setSelectedPresentationFamilyId}
                                    onPresentationTypeCreated={(familyId, type) => {
                                        setPresentationFamilies((families) => families.map((family) =>
                                            family.id === familyId
                                                ? { ...family, types: [...family.types, type] }
                                                : family
                                        ));
                                    }}
                                    frontSetting={frontSetting}
                                    errors={errors}
                                />
                            )}

                            {isVariantType &&
                                typeof productValue.variation !== "string" &&
                                typeof productValue.variation_type !== "string" &&
                                variationTypesData?.map((variation) => {
                                    const vid = variation.variation_type_id;
                                    return (
                                        <section className="sale-panel product-variant-panel" key={vid}>
                                            <div className="sale-panel-heading">
                                                <div className="sale-panel-icon"><i className="bi bi-layers" /></div>
                                                <div><h2>{variation.variation_type}</h2></div>
                                            </div>
                                            <div className="row product-fields">
                                                <div className="col-md-4">
                                                    <FieldLabel required>Código</FieldLabel>
                                                    <InputGroup className="flex-nowrap dropdown-side-btn">
                                                        <input
                                                            type="text"
                                                            name="code"
                                                            className="form-control position-relative"
                                                            placeholder="Código de la variante"
                                                            onChange={(e) => onChangeVariationTypesData(e, vid)}
                                                            value={variation.code}
                                                        />
                                                        <Button
                                                            onClick={() => generateRandomCodeForVariation(vid)}
                                                            title="Generar código"
                                                            aria-label="Generar código"
                                                        >
                                                            <FontAwesomeIcon icon={faBarcode} />
                                                        </Button>
                                                    </InputGroup>
                                                    <FieldError>{errors[`${vid}_code`]}</FieldError>
                                                </div>
                                                {!isService && (
                                                <div className="col-md-4">
                                                    <FieldLabel required>Costo</FieldLabel>
                                                    <InputGroup>
                                                        <input
                                                            type="text"
                                                            inputMode="decimal"
                                                            name="product_cost"
                                                            className="form-control"
                                                            placeholder="0.00"
                                                            onKeyPress={(event) => decimalValidate(event)}
                                                            onChange={(e) => onChangeVariationTypesData(e, vid)}
                                                            value={variation.product_cost}
                                                        />
                                                        <InputGroup.Text>{currency}</InputGroup.Text>
                                                    </InputGroup>
                                                    <FieldError>{errors[`${vid}_product_cost`]}</FieldError>
                                                </div>
                                                )}
                                                <div className="col-md-4">
                                                    <FieldLabel required>Precio de venta</FieldLabel>
                                                    <InputGroup>
                                                        <input
                                                            type="text"
                                                            inputMode="decimal"
                                                            name="product_price"
                                                            className="form-control"
                                                            placeholder="0.00"
                                                            onKeyPress={(event) => decimalValidate(event)}
                                                            onChange={(e) => onChangeVariationTypesData(e, vid)}
                                                            value={variation.product_price}
                                                        />
                                                        <InputGroup.Text>{currency}</InputGroup.Text>
                                                    </InputGroup>
                                                    <FieldError>{errors[`${vid}_product_price`]}</FieldError>
                                                </div>
                                                <div className="col-12">
                                                    <TaxControl
                                                        orderTax={variation.order_tax}
                                                        taxType={variation.tax_type}
                                                        onOrderTaxChange={(value) => onVariantTaxChange(value, vid)}
                                                        onTaxTypeChange={(type) => onTaxTypeChange(type, vid)}
                                                        error={errors[`${vid}_order_tax`] || errors[`${vid}_tax_type`]}
                                                    />
                                                </div>
                                                <div className="col-12">
                                                    <TaxPreview
                                                        price={variation.product_price}
                                                        cost={variation.product_cost}
                                                        orderTax={variation.order_tax}
                                                        taxType={variation.tax_type}
                                                        currency={currency}
                                                        hideProfit={isService}
                                                    />
                                                </div>
                                                {!isService && (
                                                <>
                                                <div className="col-md-6">
                                                    <FieldLabel required>Cantidad inicial</FieldLabel>
                                                    <input
                                                        type="number"
                                                        name="add_stock"
                                                        className="form-control"
                                                        placeholder="0"
                                                        onKeyPress={(event) => decimalValidate(event)}
                                                        onChange={(e) => onChangeVariationTypesData(e, vid)}
                                                        value={variation.add_stock}
                                                        min={1}
                                                    />
                                                    <FieldError>{errors[`${vid}_add_stock`]}</FieldError>
                                                </div>
                                                <div className="col-md-6">
                                                    <FieldLabel>Avisarme cuando queden</FieldLabel>
                                                    <input
                                                        type="number"
                                                        name="stock_alert"
                                                        className="form-control"
                                                        placeholder="0"
                                                        onKeyPress={(event) => decimalValidate(event)}
                                                        onChange={(e) => onChangeVariationTypesData(e, vid)}
                                                        value={variation.stock_alert}
                                                        min={0}
                                                    />
                                                </div>
                                                </>
                                                )}
                                            </div>
                                        </section>
                                    );
                                })}

                            {isCreate && !isService && (
                                <section className="sale-panel product-stock-panel">
                                    <div className="sale-panel-heading">
                                        <div className="sale-panel-icon"><i className="bi bi-building-add" /></div>
                                        <div>
                                            <h2>Existencia inicial</h2>
                                            {isVariantType && <p>La cantidad de cada variante va en su bloque.</p>}
                                        </div>
                                    </div>
                                    <div className="row product-fields">
                                        <div className="col-md-6">
                                            <FieldLabel required>Almacén</FieldLabel>
                                            <ReactSelect
                                                isRequired
                                                data={warehouses}
                                                onChange={onWarehouseChange}
                                                defaultValue={productValue.warehouse_id}
                                                errors={errors["warehouse_id"]}
                                                placeholder="Elige el almacén"
                                            />
                                        </div>
                                        {isSingleType && (
                                            <div className="col-md-6">
                                                <FieldLabel htmlFor="product-stock" required>Cantidad inicial</FieldLabel>
                                                <input
                                                    id="product-stock"
                                                    type="number"
                                                    name="add_stock"
                                                    className="form-control"
                                                    placeholder="0"
                                                    onKeyPress={(event) => decimalValidate(event)}
                                                    onChange={(e) => onSingleProductDataChange(e)}
                                                    value={singleProductTypeData.add_stock}
                                                    min={1}
                                                />
                                                <FieldError>{errors["add_stock"]}</FieldError>
                                            </div>
                                        )}
                                        <div className="col-md-6">
                                            <FieldLabel required>Proveedor</FieldLabel>
                                            <ReactSelect
                                                isRequired
                                                data={suppliers}
                                                onChange={onSupplierChange}
                                                defaultValue={productValue.supplier_id}
                                                errors={errors["supplier_id"]}
                                                placeholder="Elige el proveedor"
                                            />
                                        </div>
                                        {isSingleType && (
                                            <div className="col-md-6">
                                                <FieldLabel htmlFor="product-alert">Avisarme cuando queden</FieldLabel>
                                                <input
                                                    id="product-alert"
                                                    type="number"
                                                    name="stock_alert"
                                                    className="form-control"
                                                    placeholder="0"
                                                    onKeyPress={(event) => decimalValidate(event)}
                                                    onChange={(e) => onSingleProductDataChange(e)}
                                                    value={singleProductTypeData.stock_alert}
                                                    min={0}
                                                />
                                            </div>
                                        )}
                                        <div className="col-md-6">
                                            <FieldLabel>Estado de la compra</FieldLabel>
                                            <ReactSelect
                                                isRequired
                                                multiLanguageOption={statusFilterOptions}
                                                onChange={onStatusChange}
                                                name="status"
                                                value={productValue.status_id}
                                                errors={errors["status_id"]}
                                                placeholder="Estado"
                                            />
                                        </div>
                                    </div>
                                </section>
                            )}
                        </div>

                        <div className="col-xl-4 product-form-side">
                            <section className="sale-panel product-images-panel">
                                <div className="sale-panel-heading">
                                    <div className="sale-panel-icon"><i className="bi bi-images" /></div>
                                    <div><h2>Imágenes</h2></div>
                                </div>
                                <MultipleImage
                                    product={singleProduct}
                                    fetchFiles={onChangeFiles}
                                    transferImage={transferImage}
                                />
                            </section>
                            <section className={`sale-panel product-catalog-panel ${catalogDetailsOpen ? "is-expanded" : ""}`}>
                                <div className="sale-panel-heading product-catalog-heading">
                                    <div className="sale-panel-icon"><i className="bi bi-globe2" /></div>
                                    <div><h2>Catálogo virtual</h2></div>
                                    <span className={`product-catalog-status ${productValue.catalog_visible ? "is-live" : ""}`}>
                                        <i className="bi bi-circle-fill" /> {productValue.catalog_visible ? "Publicado" : "Oculto"}
                                    </span>
                                </div>
                                <label className={`product-catalog-publish ${productValue.catalog_visible ? "is-active" : ""}`}>
                                    <input
                                        type="checkbox"
                                        checked={Boolean(productValue.catalog_visible)}
                                        onChange={(event) => setProductValue((current) => ({ ...current, catalog_visible: event.target.checked }))}
                                    />
                                    <span><strong>Mostrar en el catálogo</strong><small>Tus clientes lo ven y lo agregan al carrito.</small></span>
                                    <span className="product-catalog-switch" aria-hidden="true"><i /></span>
                                </label>
                                <button className="product-catalog-expand" type="button" onClick={() => setCatalogDetailsOpen((open) => !open)} aria-expanded={catalogDetailsOpen}>
                                    <span><i className="bi bi-magic" /> Destacado y descripción</span>
                                    <i className={`bi bi-chevron-${catalogDetailsOpen ? "up" : "down"}`} />
                                </button>
                                {catalogDetailsOpen && (
                                    <div className="product-catalog-details">
                                        <label className={`product-catalog-toggle ${productValue.catalog_featured ? "is-featured" : ""}`}>
                                            <input
                                                type="checkbox"
                                                checked={Boolean(productValue.catalog_featured)}
                                                onChange={(event) => setProductValue((current) => ({ ...current, catalog_featured: event.target.checked }))}
                                            />
                                            <span className="product-catalog-toggle__icon"><i className="bi bi-star" /></span>
                                            <span><strong>Producto destacado</strong><small>Sale primero, con una insignia.</small></span>
                                        </label>
                                        <FieldLabel htmlFor="product-catalog-description">Descripción para el catálogo</FieldLabel>
                                        <textarea
                                            id="product-catalog-description"
                                            className="form-control"
                                            rows={3}
                                            maxLength={1000}
                                            value={productValue.catalog_description || ""}
                                            onChange={(event) => setProductValue((current) => ({ ...current, catalog_description: event.target.value }))}
                                            placeholder="Si lo dejas vacío se usan las notas"
                                        />
                                        <div className="product-catalog-description-meta">
                                            <small>{(productValue.catalog_description || "").length}/1000</small>
                                        </div>
                                    </div>
                                )}
                            </section>
                        </div>
                    </div>

                    <div className="product-savebar">
                        <div className="product-savebar__info">
                            <strong>{productValue.name || (singleProduct ? "Editar producto" : "Nuevo producto")}</strong>
                            <small>
                                {isSingleType && parseFloat(previewPrice) > 0
                                    ? `Precio ${formatMoney(previewPrice, currency)} · IVA ${singleProductTypeData.order_tax || 0}%`
                                    : productValue.name
                                        ? "Revisa y guarda"
                                        : "Escribe el nombre para poder guardar"}
                            </small>
                        </div>
                        <div className="product-savebar__actions">
                            <Link to="/app/products" className="btn btn-light">Cancelar</Link>
                            <button type="submit" className="btn btn-primary" onClick={onSubmit} disabled={saveDisabled}>
                                <i className="bi bi-check2" /> {isSaving ? "Guardando..." : "Guardar producto"}
                            </button>
                        </div>
                    </div>
                </Form>
            </div>
            {unitModel && (
                <UnitsForm
                    addProductData={addUnitsData}
                    product_unit={productValue.product_unit}
                    title={getFormattedMessage("unit.create.title")}
                    show={unitModel}
                    hide={setUnitModel}
                />
            )}
        </div>
    );
};
const mapStateToProps = (state) => {
    const {
        brands,
        productCategories,
        units,
        totalRecord,
        suppliers,
        warehouses,
        productUnits,
        frontSetting,
    } = state;
    return {
        brands,
        productCategories,
        units,
        totalRecord,
        suppliers,
        warehouses,
        productUnits,
        frontSetting,
    };
};

export default connect(mapStateToProps, {
    fetchProduct,
    editMainProduct,
    fetchAllBrands,
    fetchAllProductCategories,
    fetchUnits,
    productUnitDropdown,
    fetchAllWarehouses,
    fetchAllSuppliers,
    addUnit,
})(ProductForm);
