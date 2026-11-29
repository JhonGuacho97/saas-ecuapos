import React, { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import {
    ProSidebar, SidebarHeader, SidebarContent,
    MenuItem, Menu, SubMenu,
} from "react-pro-sidebar";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faAnglesLeft,
    faAnglesRight,
    faCashRegister,
    faSearch,
    faXmark,
} from "@fortawesome/free-solid-svg-icons";
import "react-pro-sidebar/dist/css/styles.css";
import { getFormattedMessage, placeholderText } from "../../shared/sharedMethod";
import { useIntl } from "react-intl";
import { Tokens } from "../../constants";
import { asideStyles } from "./styles/AsideMenuStyles";
import { pathMatches } from "./SectionTabs";

const AsideMenu = (props) => {
    const {
        asideConfig, frontSetting, isResponsiveMenu,
        menuClick, menuIconClick, isMenuCollapse,
    } = props;

    const location = useLocation();
    const intl = useIntl();
    const { id } = useParams();
    const [searchTerm, setSearchTerm] = useState("");
    const updatedLanguage = localStorage.getItem(Tokens.UPDATED_LANGUAGE);
    const compactMenu = isMenuCollapse && !isResponsiveMenu;

    useEffect(() => { updateMenu(); }, [updatedLanguage]);

    useEffect(() => {
        if (!isResponsiveMenu) return undefined;

        const previousOverflow = document.body.style.overflow;
        const closeOnEscape = (event) => {
            if (event.key === "Escape") menuClick();
        };

        document.body.style.overflow = "hidden";
        window.addEventListener("keydown", closeOnEscape);

        return () => {
            document.body.style.overflow = previousOverflow;
            window.removeEventListener("keydown", closeOnEscape);
        };
    }, [isResponsiveMenu, menuClick]);

    const handleMenuNavigation = () => {
        if (isResponsiveMenu) menuClick();
    };

    // "Vender" va primero porque es lo que más se usa. La ruta /app/pos ya
    // viene filtrada por permisos en asideConfig (ítem oculto "pos"). Si la
    // tienda exige abrir caja antes de vender, Header.js escucha este evento,
    // muestra su modal de apertura y cancela la navegación.
    const canSell = asideConfig?.some((route) => route.name === "pos");
    const handleSellClick = (event) => {
        const openPos = new CustomEvent("ecuapos:open-pos", { cancelable: true });
        window.dispatchEvent(openPos);
        if (openPos.defaultPrevented) event.preventDefault();
        handleMenuNavigation();
    };

    const updateMenu = () => {
        if (updatedLanguage === "ar") {
            var content = document.getElementsByClassName("pro-arrow-wrapper");
            for (let i = 0; i < content.length; i++) {
                content[i].style.textAlign = "end"; 
            }
        }
    };

    const filterMenu = (asideConfig, searchTerm) => {
        if (!searchTerm) return asideConfig;
        return asideConfig.filter((post) => {
            if (post.newRoute || post.subTitles) {
                const routes = post.newRoute || post.subTitles;
                return routes.map(p =>
                    intl.formatMessage({ id: `${p.title}` }).toLowerCase()
                ).some(name => name.includes(searchTerm.toLowerCase()));
            } else {
                // Una entrada con pestañas aparece si coincide ella o
                // cualquiera de sus pestañas ("cotizaciones" → Ventas).
                const titles = [post.title, ...(post.tabs || []).map((tab) => tab.title)];
                return titles.some((title) =>
                    intl.formatMessage({ id: `${title}` })
                        .toLowerCase().includes(searchTerm.toLowerCase())
                );
            }
        });
    };

    const filteredMenu = filterMenu(asideConfig, searchTerm);

    useEffect(() => {
        if (!filteredMenu) return;
        var element = document.getElementsByClassName("myDIV");
        var content = document.getElementsByClassName("pro-item-content");
        filteredMenu.map((SubMenus) => {
            for (let i = 0; i < element.length; i++) {
                if (SubMenus.newRoute && searchTerm.length > 0) {
                    element[i].lastChild.classList.remove("closed");
                    element[i].lastChild.style.height = "auto";
                    element[i].classList.add("open");
                    if (updatedLanguage === "ar") document.getElementsByClassName("pro-arrow-wrapper")[i].style.textAlign = "end";
                } else {
                    if (!searchTerm) {
                        element[i].lastChild.classList.add("closed");
                        element[i].classList.remove("open");
                    }
                }
            }
            for (let i = 0; i < content.length; i++) {
                if (SubMenus.newRoute && searchTerm.length) {
                    const postName = content[i].children[0]?.innerText.toLowerCase();
                    if (postName !== undefined) {
                        const hideEl = content[i].firstChild.parentElement.parentElement.parentElement;
                        if (postName.includes(searchTerm.toLowerCase()) || postName === "reports") {
                            hideEl.classList.remove("notShow");
                            hideEl.classList.add("d-flex");
                        } else {
                            hideEl.classList.remove("d-flex");
                            hideEl.classList.add("notShow");
                        }
                    }
                } else {
                    if (!searchTerm) {
                        const showEl = content[i].parentElement.parentElement;
                        showEl.classList.remove("notShow");
                    }
                }
            }
        });
    }, [filteredMenu && searchTerm.length]);

    useEffect(() => {
        var content = document.getElementsByClassName("pro-item-content");
        var element = document.getElementsByClassName("myDIV");
        for (let i = 0; i < content.length; i++) {
            const hideEl = content[i].firstChild.parentElement.parentElement.parentElement;
            if (hideEl.classList.value.includes("pro-menu-item d-flex flex-column active")) {
                let closedEl = hideEl.parentElement.parentElement.parentElement;
                closedEl.classList.add("openMenu");
                closedEl.parentElement.classList.add("pro-active-sub");
            }
        }
        for (let i = 0; i < element.length; i++) {
            if (element[i].classList.value.includes("pro-active-sub")) {
                let closeMenu = element[i].firstChild.lastChild.firstChild;
                if (closeMenu) {
                    closeMenu.style.transform = updatedLanguage === "ar" ? "rotate(-45deg)" : "rotate(45deg)";
                }
                element[i].addEventListener("click", () => {
                    let openEl = element[i].lastChild;
                    const val = openEl.classList.value;
                    if (val.includes("closed openMenu transitioning") || val.includes("openMenu transitioning closed") || val.includes("transitioning openMenu closed")) {
                        openEl.classList.toggle("closeMenu", "closeMenu");
                        openEl.classList.toggle("openMenu", "");
                        closeMenu.style.transform = updatedLanguage === "ar" ? "rotate(45deg)" : "rotate(-45deg)";
                    } else {
                        closeMenu.style.transform = updatedLanguage === "ar" ? "rotate(-45deg)" : "rotate(45deg)";
                        openEl.classList.toggle("closeMenu", "");
                        openEl.classList.toggle("openMenu", "openMenu");
                        openEl.classList.add("closed");
                    }
                });
            }
        }
    }, [location.pathname]);

    const isSubActive = (mainItems) => {
        const sp = mainItems?.subPath || {};
        return Object.values(sp).some(p => location.pathname === p);
    };

    return (
        <>
            <style>{asideStyles}</style>
            <ProSidebar
                collapsed={compactMenu}
                className={`${isResponsiveMenu ? "open-menu" : "hide-menu"} aside-menu-container`}
            >
                {/* ── Logo ── */}
                <SidebarHeader className="aside-menu-container__aside-logo flex-column-auto pb-2 pt-3">
                    <a href="/" className="text-decoration-none sidebar-logo">
                        <div className={`${compactMenu ? "d-none" : "sidebar-brand-mark"}`}>
                            <img
                                src={frontSetting.value?.logo}
                                className="img-fluid object-fit-contain"
                                alt="logo"
                            />
                        </div>
                        {!compactMenu && frontSetting.value?.show_app_name_in_sidebar === "1"
                            ? frontSetting.value.company_name
                            : ""}
                    </a>
                    <button
                        type="button"
                        onClick={menuIconClick}
                        className="btn p-0 aside-menu-container__aside-menubar d-lg-flex d-none sidebar-btn border-0"
                        aria-label={isMenuCollapse ? "Expandir menú" : "Contraer menú"}
                        title={isMenuCollapse ? "Expandir menú" : "Contraer menú"}
                    >
                        <FontAwesomeIcon
                            icon={
                                isMenuCollapse
                                    ? updatedLanguage === "ar"
                                        ? faAnglesLeft
                                        : faAnglesRight
                                    : updatedLanguage === "ar"
                                        ? faAnglesRight
                                        : faAnglesLeft
                            }
                        />
                    </button>
                    <button
                        type="button"
                        onClick={menuClick}
                        className="btn p-0 aside-menu-container__aside-menubar d-lg-none sidebar-btn sidebar-mobile-close border-0"
                        aria-label="Cerrar menú"
                        title="Cerrar menú"
                    >
                        <FontAwesomeIcon icon={faXmark} />
                    </button>
                </SidebarHeader>

                <SidebarContent className="sidebar-scrolling">
                    {canSell && (
                        <div className="aside-sell">
                            <Link
                                to="/app/pos"
                                className="aside-sell-btn"
                                onClick={handleSellClick}
                                title={compactMenu ? intl.formatMessage({ id: "sidebar.sell" }) : undefined}
                            >
                                <FontAwesomeIcon icon={faCashRegister} />
                                {!compactMenu && <span>{intl.formatMessage({ id: "sidebar.sell" })}</span>}
                            </Link>
                        </div>
                    )}

                    {/* ── Search ── */}
                    <div className={`d-flex position-relative aside-menu-container__aside-search search-control ${compactMenu ? "d-none" : ""} py-3 mt-1`}>
                        <div className="position-relative d-flex w-100">
                            <input
                                className={`form-control ps-8 ${compactMenu ? "d-none" : ""}`}
                                type="search"
                                id="search"
                                placeholder={placeholderText("react-data-table.searchbar.placeholder")}
                                aria-label="Search"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                            <span className="position-absolute d-flex align-items-center top-0 bottom-0 left-0 text-gray-600 ms-3">
                                <FontAwesomeIcon icon={faSearch} />
                            </span>
                            {searchTerm && (
                                <button
                                    type="button"
                                    className="sidebar-search-clear"
                                    onClick={() => setSearchTerm("")}
                                    aria-label="Limpiar búsqueda"
                                    title="Limpiar búsqueda"
                                >
                                    <FontAwesomeIcon icon={faXmark} />
                                </button>
                            )}
                        </div>
                    </div>

                    {/* ── Menu ── */}
                    <Menu>
                        {filteredMenu.length ? (
                            filteredMenu.map((mainItems, index) => {
                                if (mainItems.groupHeader) {
                                    return compactMenu ? null : (
                                        <div className="aside-group-header" key={mainItems.title}>
                                            {intl.formatMessage({ id: `${mainItems.title}` })}
                                        </div>
                                    );
                                }
                                return mainItems.newRoute ? (
                                    <SubMenu
                                        key={index}
                                        title={intl.formatMessage({ id: `${mainItems.title}` })}
                                        aria-label={intl.formatMessage({ id: `${mainItems.title}` })}
                                        className={isSubActive(mainItems) ? "pro-active-sub myDIV" : "myDIV"}
                                        icon={mainItems.fontIcon}
                                        // Minimizado, la lista flotante queda recortada por
                                        // el sidebar: al tocar el ícono se expande el menú
                                        // con este grupo abierto.
                                        onClick={compactMenu ? () => {
                                            const label = intl.formatMessage({ id: `${mainItems.title}` });
                                            menuIconClick();
                                            setTimeout(() => {
                                                // Al expandir se vuelve a dibujar: se busca de nuevo.
                                                const group = [...document.querySelectorAll(".aside-menu-container .pro-sub-menu")]
                                                    .find((el) => el.getAttribute("aria-label") === label);
                                                if (!group) return;
                                                const list = group.querySelector(".pro-inner-list-item");
                                                if (list && list.classList.contains("closed")) {
                                                    group.querySelector(".pro-inner-item")?.click();
                                                }
                                                setTimeout(() => {
                                                    const scroller = group.closest(".sidebar-scrolling");
                                                    if (!scroller) return;
                                                    // 70px: buscador fijo arriba del menú.
                                                    const offset = group.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 70;
                                                    scroller.scrollTo({ top: scroller.scrollTop + offset });
                                                }, 400);
                                            }, 250);
                                        } : undefined}
                                    >
                                        {mainItems.newRoute.map((subItem, idx) => (
                                            <MenuItem
                                                key={idx}
                                                icon={subItem.fontIcon}
                                                title={
                                                    compactMenu
                                                        ? intl.formatMessage({ id: `${subItem.title}` })
                                                        : undefined
                                                }
                                                className={`${!compactMenu ? subItem.class : ""} flex-column `}
                                                active={
                                                    location.pathname === subItem.to ||
                                                    location.pathname === subItem.path ||
                                                    location.pathname.includes(subItem.to) ||
                                                    location.pathname === subItem.stockPath ||
                                                    location.pathname === subItem.productPath ||
                                                    location.pathname === subItem.purchasePath ||
                                                    location.pathname === subItem.topSellingPath ||
                                                    location.pathname === subItem.productQuantityAlertPath ||
                                                    location.pathname === subItem.stockDetailPath + "/" + id
                                                }
                                            >
                                                <Link to={subItem.to} onClick={handleMenuNavigation}>
                                                    {intl.formatMessage({ id: `${subItem.title}` })}
                                                </Link>
                                            </MenuItem>
                                        ))}
                                    </SubMenu>
                                ) : (
                                    mainItems.to !== "/app/pos" && (
                                        <MenuItem
                                            key={index}
                                            icon={mainItems.fontIcon}
                                            title={
                                                compactMenu
                                                    ? intl.formatMessage({ id: `${mainItems.title}` })
                                                    : undefined
                                            }
                                            className={`${!compactMenu ? mainItems.class : ""} flex-column`}
                                            active={
                                                mainItems.tabs?.some((tab) => pathMatches(location.pathname, tab.to)) ||
                                                location.pathname === mainItems.to ||
                                                location.pathname === mainItems.path ||
                                                location.pathname === mainItems.mailSettingsPath ||
                                                location.pathname === mainItems.prefixesPath ||
                                                location.pathname === mainItems.profitLossReportPath ||
                                                location.pathname.includes(mainItems.to) ||
                                                location.pathname === mainItems.stockPath ||
                                                location.pathname === mainItems.productPath ||
                                                location.pathname === mainItems.purchasePath ||
                                                location.pathname === mainItems.topSellingPath ||
                                                location.pathname === mainItems.productQuantityAlertPath ||
                                                location.pathname === mainItems.supplierReportPath ||
                                                location.pathname === mainItems.customerReportPath ||
                                                location.pathname === mainItems.bestCustomerReportPath ||
                                                location.pathname === mainItems.registerReportPath ||
                                                location.pathname === mainItems.supplierReportDetailsPath + "/" + id ||
                                                location.pathname === mainItems.customerReportDetailsPath + "/" + id
                                            }
                                        >
                                            <Link to={mainItems.to} onClick={handleMenuNavigation}>
                                                {intl.formatMessage({ id: `${mainItems.title}` })}
                                            </Link>
                                        </MenuItem>
                                    )
                                );
                            })
                        ) : (
                            <div className="text-center">
                                {getFormattedMessage("side-menu.empty.message")}
                            </div>
                        )}
                    </Menu>
                </SidebarContent>
            </ProSidebar>

            <div
                className={`${isResponsiveMenu === true && "bg-overlay d-block"}`}
                onClick={menuClick}
                aria-hidden="true"
            />
        </>
    );
};

export default AsideMenu;
