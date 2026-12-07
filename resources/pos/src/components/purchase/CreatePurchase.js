import React, {useEffect} from 'react';
import {connect} from 'react-redux';
import MasterLayout from '../MasterLayout';
import HeaderTitle from '../header/HeaderTitle';
import {useNavigate, useSearchParams} from 'react-router-dom';
import {fetchAllWarehouses} from '../../store/action/warehouseAction';
import {fetchAllSuppliers} from '../../store/action/supplierAction';
import PurchaseForm from './PurchaseForm';
import {addPurchase} from '../../store/action/purchaseAction';
import {getFormattedMessage} from "../../shared/sharedMethod";

const CreatePurchase = (props) => {
    const {addPurchase, warehouses, fetchAllWarehouses, fetchAllSuppliers, suppliers} = props;
    const navigate = useNavigate();
    // Prellenado opcional desde los avisos de reposición o la selección
    // múltiple de Productos. La compra sigue requiriendo almacén,
    // proveedor, costos y confirmación manual del usuario.
    const [searchParams] = useSearchParams();
    const initialWarehouseId = searchParams.get('warehouse_id');
    const initialSearchCode = searchParams.get('product_code');
    // "Qué pedir" manda items=id:cantidad,... además del proveedor y el
    // estado «Ordenada».
    const initialQuantities = {};
    (searchParams.get('items') || '').split(',').forEach((pair) => {
        const [id, quantity] = pair.split(':').map(Number);
        if (id && quantity > 0) initialQuantities[id] = quantity;
    });
    const initialProductIds = [
        ...(searchParams.get('product_ids') || '').split(',').map((id) => Number(id)).filter(Boolean),
        ...Object.keys(initialQuantities).map(Number),
    ];
    const initialSupplierId = searchParams.get('supplier_id');
    const initialStatus = Number(searchParams.get('status')) || null;
    const fromReorder = searchParams.get('from') === 'reorder';

    useEffect(() => {
        fetchAllWarehouses();
        fetchAllSuppliers();
    }, []);

    const addPurchaseData = (formValue) => {
        addPurchase(formValue, navigate);
    };

    return (
        <MasterLayout>
            <HeaderTitle title={getFormattedMessage("purchase.create.title")} to='/app/purchases'/>
            <PurchaseForm addPurchaseData={addPurchaseData} warehouses={warehouses}
                          suppliers={suppliers} initialWarehouseId={initialWarehouseId}
                          initialSearchCode={initialSearchCode} initialProductIds={initialProductIds}
                          initialQuantities={initialQuantities} initialSupplierId={initialSupplierId}
                          initialStatus={initialStatus} fromReorder={fromReorder}/>
        </MasterLayout>
    );
};

const mapStateToProps = (state) => {
    const {warehouses, suppliers, totalRecord} = state;
    return {warehouses, suppliers, totalRecord}
};

export default connect(mapStateToProps, {addPurchase, fetchAllWarehouses, fetchAllSuppliers})(CreatePurchase);
