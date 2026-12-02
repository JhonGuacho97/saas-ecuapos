<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\Store;
use App\Models\User;
use App\Models\Warehouse;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * Correo, teléfono, ciudad y país son opcionales al crear un cliente.
 * Ciudad y país vacíos se completan con la sucursal y Ecuador.
 */
class CustomerOptionalFieldsTest extends TestCase
{
    use DatabaseTransactions;

    public function test_se_crea_un_cliente_solo_con_los_datos_de_la_factura(): void
    {
        [$store, $user] = $this->tiendaConUsuario('Portoviejo');
        Sanctum::actingAs($user, ['*']);

        $response = $this->withHeader('X-Store-Id', $store->id)->postJson('/api/customers', [
            'tipo_identificacion' => '05',
            'identification' => '1312345678',
            'name' => 'Cliente sin contacto',
            'address' => 'Av. Principal',
            'email' => '',
            'phone' => '',
            'city' => '',
            'country' => '',
        ]);

        $response->assertSuccessful();
        $customer = Customer::where('store_id', $store->id)->where('identification', '1312345678')->firstOrFail();
        $this->assertNull($customer->email);
        $this->assertNull($customer->phone);
        $this->assertSame('Portoviejo', $customer->city);
        $this->assertSame('Ecuador', $customer->country);
    }

    public function test_la_ciudad_escrita_se_respeta(): void
    {
        [$store, $user] = $this->tiendaConUsuario('Portoviejo');
        Sanctum::actingAs($user, ['*']);

        $this->withHeader('X-Store-Id', $store->id)->postJson('/api/customers', [
            'tipo_identificacion' => '05',
            'identification' => '1312345679',
            'name' => 'Cliente de Manta',
            'address' => 'Malecón',
            'city' => 'Manta',
            'country' => 'Ecuador',
        ])->assertSuccessful();

        $this->assertSame('Manta', Customer::where('store_id', $store->id)->where('identification', '1312345679')->value('city'));
    }

    public function test_un_cliente_creado_sin_internet_se_sincroniza_sin_correo(): void
    {
        [$store, $user] = $this->tiendaConUsuario('Jipijapa');
        $token = $user->createToken('offline-sync:test', [
            'offline-customers:sync',
            "store:{$store->id}",
        ], now()->addDay())->plainTextToken;

        $this->withToken($token)->withHeaders([
            'X-Store-Id' => $store->id,
            'Origin' => rtrim(config('app.url'), '/'),
            'Referer' => rtrim(config('app.url'), '/').'/',
        ])->postJson('/api/offline-sync/customers', [
            'client_uuid' => (string) Str::uuid(),
            'identification' => '1300000002',
            'tipo_identificacion' => '05',
            'name' => 'Cliente offline sin correo',
            'email' => '',
            'phone' => '',
            'country' => '',
            'city' => '',
            'address' => 'Centro',
        ])->assertOk();

        $customer = Customer::where('store_id', $store->id)->where('identification', '1300000002')->firstOrFail();
        $this->assertNull($customer->email);
        $this->assertSame('Jipijapa', $customer->city);
        $this->assertSame('Ecuador', $customer->country);
    }

    private function tiendaConUsuario(string $ciudad): array
    {
        $store = Store::create([
            'name' => 'Tienda clientes',
            'slug' => 'clientes-'.Str::lower(Str::random(8)),
            'is_active' => true,
        ]);
        Warehouse::create([
            'store_id' => $store->id,
            'name' => 'Sucursal '.Str::random(6),
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => $ciudad,
            'email' => Str::lower(Str::random(8)).'@example.test',
        ]);
        $user = User::create([
            'first_name' => 'Cajero',
            'last_name' => 'Prueba',
            'email' => Str::uuid().'@example.test',
            'phone' => '0999999997',
            'password' => Hash::make('secret123'),
            'status' => true,
        ]);
        $user->stores()->attach($store->id);
        setPermissionsTeamId($store->id);
        $user->givePermissionTo(Permission::firstOrCreate(['name' => 'manage_pos_screen', 'guard_name' => 'web']));

        return [$store, $user];
    }
}
