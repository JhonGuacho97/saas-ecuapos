import apiConfig from '../../config/apiConfig';
import { apiBaseURL, toastType, warehouseActionType } from '../../constants';
import { addToast } from './toastAction';

export const fetchWarehouseReport = (id, dateRange = null) => async (dispatch) => {
    const params = new URLSearchParams();
    if (id) params.set('warehouse_id', id);
    if (dateRange?.start_date && dateRange?.end_date) {
        params.set('start_date', dateRange.start_date);
        params.set('end_date', dateRange.end_date);
    }
    const query = params.toString();
    await apiConfig.get(apiBaseURL.WAREHOUSE_REPORT + (query ? '?' + query : ''))
        .then((response) => {
            dispatch({ type: warehouseActionType.FETCH_WAREHOUSE_REPORT, payload: response.data.data });
        })
        .catch((error) => {
            const message = error?.response?.data?.message || 'Something went wrong';
            dispatch(addToast({ text: message, type: toastType.ERROR }));
        })
};
