import React from 'react';
import { Dropdown } from 'react-bootstrap';
import { getFormattedMessage } from '../sharedMethod';
import {
    faEye, faFilePdf, faDollarSign, faTrash, faAngleDown, faCartShopping, faPenToSquare, faEllipsisVertical,
    faFileInvoice, faFileContract, faPaperPlane
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Permissions } from '../../constants';
import { useSelector } from 'react-redux';
import useReadOnlyMode, { READ_ONLY_MESSAGE } from '../../hooks/useReadOnlyMode';
import { openProtectedPdf } from '../../utils/protectedFile';

const ActionDropDownButton = (props) => {
    const {
        goToEditProduct, item, onClickDeleteModel = true, goToDetailScreen,
        isViewIcon = false, isPdfIcon = false, isCreateSaleReturn,
        onCreateSaleReturnClick, isCreatePayment = false, onPdfClick,
        title, isPaymentShow = false, onShowPaymentClick,
        onCreatePaymentClick, onCreateSaleClick, isCreatesSales,
        isReceiptShow = false, onShowReceiptClick,
        isRideDownload = false, rideUrl = null,
        isEmitirFacturaShow = false, onEmitirFacturaClick, isEmitiendoFactura = false,
        isCreditNoteShow = false, onCreditNoteClick
    } = props;


    const { config } = useSelector(state => state)
    // Ver, PDF, ticket y RIDE siguen disponibles en modo consulta -- son
    // lectura. Lo que crea o modifica documentos se deshabilita.
    const readOnly = useReadOnlyMode();

    return (
        <Dropdown className='table-dropdown'>
            <Dropdown.Toggle id='dropdown-autoclose-true' className='text-primary hide-arrow bg-transparent border-0 p-0'>
                {/*{getFormattedMessage('react-data-table.action.column.label')}*/}
                <i className="fa-solid fa-ellipsis-vertical" id='dropdown-autoclose-true' />
                <FontAwesomeIcon icon={faEllipsisVertical} className="fs-1" />
                {/*<FontAwesomeIcon icon={faAngleDown} className='ms-2 pt-1'/>*/}
            </Dropdown.Toggle>
            <Dropdown.Menu
                align="end"
                popperConfig={{
                    strategy: 'fixed',
                    modifiers: [{ name: 'offset', options: { offset: [0, 4] } }]
                }}
                renderOnMount
            ></Dropdown.Menu>
            <Dropdown.Menu align="end">
                {isViewIcon ?
                    <Dropdown.Item onClick={(e) => {
                        e.stopPropagation();
                        goToDetailScreen(item.id)
                    }} eventKey='1' className='py-3 px-4 d-flex align-items-center fs-6'>
                        <FontAwesomeIcon icon={faEye}
                            className='me-2' />{getFormattedMessage('globally.view.tooltip.label')} {title}
                    </Dropdown.Item> : null
                }
                {isPdfIcon ?
                    <Dropdown.Item onClick={(e) => {
                        e.stopPropagation();
                        onPdfClick(item.id);
                    }} eventKey='2' className='py-3 px-4 d-flex align-items-center fs-6'>
                        <FontAwesomeIcon icon={faFilePdf}
                            className='me-2' /> {getFormattedMessage('globally.pdf.download.label')}
                    </Dropdown.Item> : null
                }
                {isReceiptShow ?
                    <Dropdown.Item
                        onClick={(e) => {
                            e.stopPropagation();
                            onShowReceiptClick(item);
                        }}
                        eventKey='receipt'
                        className='py-3 px-4 d-flex align-items-center fs-6'
                    >
                        <FontAwesomeIcon icon={faFileInvoice} className='me-2' />
                        Ver Ticket
                    </Dropdown.Item>
                    : null}

                {isRideDownload && rideUrl ?
                    <Dropdown.Item
                        onClick={(e) => {
                            e.stopPropagation();
                            openProtectedPdf(rideUrl.replace(/^\/api/, ''));
                        }}
                        eventKey='ride'
                        className='py-3 px-4 d-flex align-items-center fs-6 text-danger'
                    >
                        <FontAwesomeIcon icon={faFileContract} className='me-2' />
                        Descargar RIDE
                    </Dropdown.Item>
                    : null}


                {isEmitirFacturaShow && !item.numero_comprobante ?
                    <Dropdown.Item
                        onClick={(e) => {
                            e.stopPropagation();
                            if (isEmitiendoFactura) {
                                return;
                            }
                            onEmitirFacturaClick(item);
                        }}
                        eventKey='emitir-factura'
                        disabled={isEmitiendoFactura || readOnly}
                        title={readOnly ? READ_ONLY_MESSAGE : undefined}
                        className='py-3 px-4 d-flex align-items-center fs-6'
                    >
                        <img src="/images/sri-logo.webp" alt="SRI" className='me-2' width="22" height="22" style={{ objectFit: 'contain', flexShrink: 0 }} />
                        {isEmitiendoFactura ? 'Emitiendo...' : 'Emitir Factura'}
                    </Dropdown.Item>
                    : null}

                {item.payment_status !== 2 && isPaymentShow ?
                    <Dropdown.Item onClick={(e) => {
                        e.stopPropagation();
                        onShowPaymentClick(item);
                    }} eventKey='5' className='py-3 px-4 d-flex align-items-center fs-6'>
                        <FontAwesomeIcon icon={faDollarSign}
                            className='me-2' /> {getFormattedMessage('globally.show.payment.label')}
                    </Dropdown.Item> : null
                }
                {isCreatePayment && item.payment_status !== 1 ?
                    <Dropdown.Item onClick={(e) => {
                        e.stopPropagation();
                        onCreatePaymentClick(item);
                    }} eventKey='6' disabled={readOnly} title={readOnly ? READ_ONLY_MESSAGE : undefined} className='py-3 px-4 d-flex align-items-center fs-6'>
                        <FontAwesomeIcon icon={faDollarSign}
                            className='me-2' />
                        {getFormattedMessage("create-payment-title")}
                    </Dropdown.Item> : null
                }
                {isCreatesSales && !item.is_sale_created ?
                    <Dropdown.Item onClick={(e) => {
                        e.stopPropagation();
                        onCreateSaleClick(item);
                    }} eventKey='6' disabled={readOnly} title={readOnly ? READ_ONLY_MESSAGE : undefined} className='py-3 px-4 d-flex align-items-center fs-6'>
                        <FontAwesomeIcon icon={faCartShopping}
                            className='me-2' />
                        {getFormattedMessage("sale.create.title")}
                        {/*{getFormattedMessage('globally.show.payment.label')}*/}
                    </Dropdown.Item> : null
                }
                {/* Nota de crédito: solo para facturas ya emitidas (no notas de débito). */}
                {config && config.includes(Permissions.MANAGE_SALE_RETURN) && isCreditNoteShow
                    && item.numero_comprobante && item.tipo_comprobante !== '05' ?
                    <Dropdown.Item onClick={(e) => {
                        e.stopPropagation();
                        onCreditNoteClick(item);
                    }} eventKey='credit-note' className='py-3 px-4 d-flex align-items-center fs-6'>
                        <i className='bi bi-file-earmark-minus me-2' /> Nota de crédito
                    </Dropdown.Item> : null
                }
                {config && config.includes(Permissions.MANAGE_SALE_RETURN) && isCreateSaleReturn ?
                    <Dropdown.Item onClick={(e) => {
                        e.stopPropagation();
                        onCreateSaleReturnClick(item);
                    }} eventKey='6' disabled={readOnly} title={readOnly ? READ_ONLY_MESSAGE : undefined} className='py-3 px-4 d-flex align-items-center fs-6'>
                        <FontAwesomeIcon icon={faCartShopping}
                            className='me-2' />
                        {item.is_return === 1 ? getFormattedMessage("sale-return.edit.title") : getFormattedMessage("sale-return.create.title")}
                        {/*{getFormattedMessage('globally.show.payment.label')}*/}
                    </Dropdown.Item> : null
                }
                {goToEditProduct && !item.is_sale_created && item.is_return !== 1 &&
                    <Dropdown.Item onClick={(e) => {
                        e.stopPropagation();
                        goToEditProduct(item);
                    }} eventKey='3' disabled={readOnly} title={readOnly ? READ_ONLY_MESSAGE : undefined} className='py-3 px-4 d-flex align-items-center fs-6'>
                        <FontAwesomeIcon icon={faPenToSquare}
                            className='me-2' />{getFormattedMessage('globally.edit.tooltip.label')} {title}
                    </Dropdown.Item>}
                <Dropdown.Item onClick={(e) => {
                    e.stopPropagation();
                    onClickDeleteModel(item);
                }} eventKey='4' disabled={readOnly} title={readOnly ? READ_ONLY_MESSAGE : undefined} className='py-3 px-4 d-flex align-items-center fs-6'>
                    <FontAwesomeIcon icon={faTrash}
                        className='me-2' /> {getFormattedMessage('globally.delete.tooltip.label')} {title}
                </Dropdown.Item>
            </Dropdown.Menu>
        </Dropdown>
    )
}

export default ActionDropDownButton;
