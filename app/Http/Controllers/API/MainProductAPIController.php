<?php

namespace App\Http\Controllers\API;

use App\Http\Controllers\AppBaseController;
use App\Http\Requests\CreateMainProductRequest;
use App\Http\Requests\UpdateMainProductRequest;
use App\Http\Resources\MainProductCollection;
use App\Http\Resources\MainProductResource;
use App\Models\MainProduct;
use App\Models\Product;
use App\Models\PurchaseItem;
use App\Models\SaleItem;
use App\Models\VariationProduct;
use App\Repositories\MainProductRepository;
use App\Repositories\ProductRepository;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;

class MainProductAPIController extends AppBaseController
{
    /** @var MainProductRepository */
    private $mainProductRepository;

    public function __construct(MainProductRepository $mainProductRepository)
    {
        $this->mainProductRepository = $mainProductRepository;
    }


    public function index(Request $request)
    {
        $perPage = getPageSize($request);
        $products = $this->mainProductRepository;

        if ($storeId = $this->currentStoreId()) {
            $products->where('store_id', $storeId);
        }

        if ($request->get('product_unit')) {
            $products->where('product_unit', $request->get('product_unit'));
        }

        if ($request->get('warehouse_id') && $request->get('warehouse_id') != 'null') {
            $warehouseId = $request->get('warehouse_id');
            $products->whereHas('stock', function ($q) use ($warehouseId) {
                $q->where('manage_stocks.warehouse_id', $warehouseId);
            })->with([
                'stock' => function (HasOne $query) use ($warehouseId) {
                    $query->where('manage_stocks.warehouse_id', $warehouseId);
                },
            ]);
        }

        $products = $products->paginate($perPage);
        MainProductResource::usingWithCollection();

        return new MainProductCollection($products);
    }

    public function show($id): MainProductResource
    {
        /** @var MainProduct $mainProduct */
        $mainProduct = $this->mainProductRepository->find($id);
        $this->authorizeStoreOwnership($mainProduct);

        return new MainProductResource($mainProduct);
    }

    public function store(CreateMainProductRequest $request): MainProductResource
    {
        $input = $request->all();

        if ($input['barcode_symbol'] == Product::EAN8 && strlen($input['code']) != 7) {
            return $this->sendError('Please enter 7 digit code');
        }

        if ($input['barcode_symbol'] == Product::UPC && strlen($input['code']) != 11) {
            return $this->sendError(' Please enter 11 digit code');
        }

        try {
            DB::beginTransaction();

            $productRepo = app(ProductRepository::class);
            $mainProduct = MainProduct::create([
                'name' => $input['name'],
                'code' => $input['product_code'],
                'product_unit' => $input['product_unit'],
                'product_type' => $input['product_type'],
                'store_id' => $this->requireCurrentStoreId(),
            ]);

            if (isset($input['images']) && !empty($input['images'])) {
                foreach ($input['images'] as $image) {
                    $product['image_url'] = $mainProduct->addMedia($image)->toMediaCollection(
                        MainProduct::PATH,
                        config('app.media_disc')
                    );
                }
            }

            $input['main_product_id'] = $mainProduct->id;
            $isService = filter_var($input['is_service'] ?? false, FILTER_VALIDATE_BOOLEAN);
            $input['is_service'] = $isService;
            $input['open_price'] = $isService && filter_var($input['open_price'] ?? false, FILTER_VALIDATE_BOOLEAN);
            if ($isService) {
                // Sin existencia inicial: un servicio no se compra ni se guarda.
                unset($input['purchase_quantity'], $input['purchase_warehouse_id'], $input['purchase_supplier_id'],
                    $input['purchase_status'], $input['purchase_date'], $input['presentations']);
                $input['manage_presentations'] = false;
                $input['stock_alert'] = null;
            }
            if ($input['product_type'] == 2) {
                $commonProductInput = Arr::except($input, 'variation_data');

                $variationData = $input['variation_data'];
                foreach ($variationData as $key => $variation) {
                    if ($isService) {
                        unset($variation['purchase_quantity']);
                        $variation['product_cost'] = $variation['product_cost'] ?? 0;
                        $variation['stock_alert'] = null;
                    }
                    $variation = array_merge($variation, $commonProductInput);
                    $product = $productRepo->storeProduct($variation);

                    VariationProduct::create([
                        'product_id' => $product->id,
                        'variation_id' => $variation['variation_id'],
                        'variation_type_id' => $variation['variation_type_id'],
                        'main_product_id' => $mainProduct->id,
                    ]);
                }
            } else {
                $product = $productRepo->storeProduct($input);

                if (!empty($input['manage_presentations']) && $input['manage_presentations'] != '0' && !empty($input['presentations'])) {
                    $presentations = json_decode($input['presentations'], true) ?: [];
                    foreach ($presentations as $sort => $presentation) {
                        \App\Models\ProductPresentation::create([
                            'product_id' => $product->id,
                            'presentation_type_id' => $presentation['presentation_type_id'] ?? null,
                            'variation_type_id' => $presentation['variation_type_id'] ?? null,
                            'equivalence' => $presentation['equivalence'],
                            'price' => $presentation['price'],
                            'cost' => $presentation['cost'] ?? null,
                            'is_base_unit' => !empty($presentation['is_base_unit']),
                            'is_default' => !empty($presentation['is_default']),
                            'sort' => $sort,
                        ]);
                    }
                }
            }
            DB::commit();
        } catch (\Exception $e) {
            DB::rollBack();
            throw new UnprocessableEntityHttpException($e->getMessage());
        }

        return new MainProductResource($product);
    }

    public function update(UpdateMainProductRequest $request, $id): MainProductResource
    {
        $input = $request->all();
        $mainProduct = MainProduct::find($id);
        $this->authorizeStoreOwnership($mainProduct);

        $mainProduct->update([
            'name' => $input['name'],
            'code' => $input['product_code'],
            'product_unit' => $input['product_unit'],
        ]);


        if (isset($input['images']) && !empty($input['images'])) {
            foreach ($input['images'] as $image) {
                $product['image_url'] = $mainProduct->addMedia($image)->toMediaCollection(
                    MainProduct::PATH,
                    config('app.media_disc')
                );
            }
        }

        $products = Product::with('variationType')->where('main_product_id', $id)->get();

        foreach ($products as $product) {
            // El código de cada variante es propio y editable desde su
            // propio formulario -- ya no se pisa acá al editar el
            // producto principal (antes se recalculaba pegando
            // product_code + nombre de la variante en cada guardado).
            $input['code'] = $product->code;
            $productInput = $input;
            unset($productInput['is_service']);
            if (array_key_exists('open_price', $input)) {
                $productInput['open_price'] = $product->is_service && filter_var($input['open_price'], FILTER_VALIDATE_BOOLEAN);
            }
            $productRepo = app(ProductRepository::class);
            $product = $productRepo->updateProduct($productInput, $product->id);
        }

        return new MainProductResource($product);
    }

    public function destroy($id): JsonResponse
    {
        $this->authorizeStoreOwnership(MainProduct::find($id));
        try {
            DB::beginTransaction();
            $products = Product::where('main_product_id', $id)->get();

            foreach ($products as $product) {

                $purchaseItemModels = [
                    PurchaseItem::class,
                ];
                $saleItemModels = [
                    SaleItem::class,
                ];

                $purchaseResult = canDelete($purchaseItemModels, 'product_id', $product->id);
                $saleResult = canDelete($saleItemModels, 'product_id', $product->id);

                if ($purchaseResult || $saleResult) {
                    return $this->sendError(__('messages.error.product_cant_deleted'));
                }

                if (File::exists(Storage::path('product_barcode/barcode-PR_' . $product->id . '.png'))) {
                    File::delete(Storage::path('product_barcode/barcode-PR_' . $product->id . '.png'));
                }
                $product->delete();
            }

            VariationProduct::where('main_product_id', $id)->delete();

            $this->mainProductRepository->delete($id);
            DB::commit();
        } catch (\Exception $e) {
            DB::rollBack();
            return $this->sendError($e->getMessage());
        }

        return $this->sendSuccess('Product deleted successfully');
    }

    /**
     * Elimina productos principales en bloque solamente si TODOS se pueden
     * borrar. Así una selección nunca queda parcialmente eliminada.
     */
    public function bulkDestroy(Request $request): JsonResponse
    {
        $data = $request->validate([
            'ids' => ['required', 'array', 'min:1', 'max:100'],
            'ids.*' => ['integer', 'distinct'],
        ]);

        $query = MainProduct::query()->with('products');
        if ($storeId = $this->currentStoreId()) {
            $query->where('store_id', $storeId);
        }
        $mainProducts = $query->whereIn('id', $data['ids'])->get();

        if ($mainProducts->count() !== count($data['ids'])) {
            return $this->sendError('Uno o más productos no pertenecen a la tienda activa.');
        }

        $blocked = $mainProducts->filter(function (MainProduct $mainProduct) {
            return $mainProduct->products->contains(function (Product $product) {
                return PurchaseItem::where('product_id', $product->id)->exists()
                    || SaleItem::where('product_id', $product->id)->exists();
            });
        })->pluck('name')->values();

        if ($blocked->isNotEmpty()) {
            return $this->sendError(
                'No se eliminó ningún producto. Tienen movimientos registrados: '.$blocked->implode(', ').'.'
            );
        }

        DB::transaction(function () use ($mainProducts) {
            foreach ($mainProducts as $mainProduct) {
                foreach ($mainProduct->products as $product) {
                    if (File::exists(Storage::path('product_barcode/barcode-PR_'.$product->id.'.png'))) {
                        File::delete(Storage::path('product_barcode/barcode-PR_'.$product->id.'.png'));
                    }
                    $product->delete();
                }
                VariationProduct::where('main_product_id', $mainProduct->id)->delete();
                $mainProduct->delete();
            }
        });

        return $this->sendSuccess($mainProducts->count().' productos eliminados correctamente.');
    }
}
