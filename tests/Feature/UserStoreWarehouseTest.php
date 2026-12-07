<?php

namespace Tests\Feature;

use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\Role;
use App\Models\SaaSPlan;
use App\Models\Store;
use App\Models\User;
use App\Models\Warehouse;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * Un usuario creado desde una tienda para otra: solo ve las tiendas que
 * se le marcan y la bodega elegida en cada tienda solo aplica en esa.
 */
class UserStoreWarehouseTest extends TestCase
{
    use DatabaseTransactions;

    private User $admin;

    private Store $parent;

    private Store $child;

    private Warehouse $parentWarehouse;

    private Warehouse $childWarehouse;

    private Role $sellerRole;

    private Organization $organization;

    protected function setUp(): void
    {
        parent::setUp();
        $suffix = Str::lower(Str::random(8));
        Permission::firstOrCreate(['name' => 'manage_users', 'guard_name' => 'web']);
        Permission::firstOrCreate(['name' => 'manage_sale', 'guard_name' => 'web']);

        $this->organization = Organization::create(['name' => "Org {$suffix}", 'slug' => "org-{$suffix}", 'is_active' => true]);
        $this->subscribe($suffix);
        $this->parent = $this->store("Jhon Sport {$suffix}");
        $this->child = $this->store("JD Store {$suffix}");
        $this->parentWarehouse = $this->warehouse($this->parent, 'Bodega Jhon Sport');
        $this->childWarehouse = $this->warehouse($this->child, 'Bodega Secundaria');

        $this->admin = $this->user("admin-{$suffix}");
        $this->organization->users()->attach($this->admin->id, ['role' => Organization::ROLE_OWNER, 'status' => Organization::STATUS_ACTIVE]);
        $this->admin->stores()->attach([$this->parent->id, $this->child->id]);
        foreach ([$this->parent, $this->child] as $store) {
            setPermissionsTeamId($store->id);
            $role = Role::create(['store_id' => $store->id, 'name' => "admin-{$suffix}", 'display_name' => 'Administrador', 'guard_name' => 'web']);
            $role->syncPermissions(Permission::all());
            $this->admin->assignRole($role);
        }
        setPermissionsTeamId($this->parent->id);
        $this->sellerRole = Role::create(['store_id' => $this->parent->id, 'name' => "vendedor-{$suffix}", 'display_name' => 'Vendedor', 'guard_name' => 'web']);
        $this->sellerRole->syncPermissions(['manage_sale']);

        Sanctum::actingAs($this->admin, ['*']);
    }

    public function test_el_formulario_recibe_las_tiendas_con_sus_bodegas(): void
    {
        $other = $this->store('Ajena '.Str::random(5));
        $this->warehouse($other, 'Bodega ajena');

        $stores = collect($this->asParent()->getJson('/api/user-assignable-stores')
            ->assertOk()
            ->json('data.stores'))->keyBy('id');

        $this->assertEqualsCanonicalizing([$this->parent->id, $this->child->id], $stores->keys()->all());
        $this->assertSame([$this->childWarehouse->id], array_column($stores[$this->child->id]['warehouses'], 'id'));
    }

    public function test_usuario_creado_para_otra_tienda_solo_ve_esa_y_su_bodega(): void
    {
        $id = $this->asParent()->postJson('/api/users', $this->payload([
            'store_ids' => [$this->child->id],
            'store_warehouses' => [$this->child->id => $this->childWarehouse->id],
        ]))->assertCreated()->json('data.id');

        $seller = User::findOrFail($id);
        $this->assertSame([$this->child->id], $seller->stores()->pluck('stores.id')->all());
        $this->assertSame([(string) $this->child->id => $this->childWarehouse->id], $seller->storeWarehouses());

        Sanctum::actingAs($seller, ['*']);
        $this->flushHeaders();
        $this->assertSame([$this->child->id], array_column($this->withHeaders(['X-Organization-Id' => (string) $this->organization->id])->getJson('/api/my-stores')->assertOk()->json('data'), 'id'));
        $this->withHeaders($this->headers($this->parent))->getJson('/api/config')
            ->assertJsonPath('message', 'No tiene acceso a esta tienda.');
        $this->withHeaders($this->headers($this->child))->getJson('/api/config')
            ->assertOk()
            ->assertJsonPath('data.default_warehouse_id', $this->childWarehouse->id);
    }

    public function test_no_acepta_una_bodega_que_no_es_de_la_tienda(): void
    {
        $email = 'ajena-'.Str::random(6).'@example.test';
        $this->asParent()->postJson('/api/users', $this->payload([
            'email' => $email,
            'store_ids' => [$this->child->id],
            'store_warehouses' => [$this->child->id => $this->parentWarehouse->id],
        ]))->assertStatus(422)
            ->assertJsonPath('message', "La bodega elegida para {$this->child->name} no es una bodega activa de esa tienda.");

        $this->assertFalse(User::where('email', $email)->exists());
    }

    public function test_la_bodega_de_una_tienda_no_limita_en_la_otra(): void
    {
        $id = $this->asParent()->postJson('/api/users', $this->payload([
            'store_ids' => [$this->parent->id, $this->child->id],
            'store_warehouses' => [$this->parent->id => $this->parentWarehouse->id, $this->child->id => ''],
        ]))->assertCreated()->json('data.id');
        $seller = User::findOrFail($id);

        Sanctum::actingAs($seller, ['*']);
        $this->withHeaders($this->headers($this->parent))->getJson('/api/config')
            ->assertOk()->assertJsonPath('data.default_warehouse_id', $this->parentWarehouse->id);
        // En JD Store puede usar todas: abre con la de JD Store, no con la de Jhon Sport.
        $this->withHeaders($this->headers($this->child))->getJson('/api/config')
            ->assertOk()->assertJsonPath('data.default_warehouse_id', $this->childWarehouse->id);
    }

    public function test_editar_cambia_bodegas_y_tiendas(): void
    {
        $id = $this->asParent()->postJson('/api/users', $this->payload([
            'store_ids' => [$this->parent->id, $this->child->id],
            'store_warehouses' => [$this->parent->id => $this->parentWarehouse->id, $this->child->id => $this->childWarehouse->id],
        ]))->assertCreated()->json('data.id');

        // Quitar Jhon Sport y dejar JD Store con todas las bodegas.
        $this->asParent()->postJson("/api/users/{$id}", [
            'first_name' => 'Ana', 'last_name' => 'Vendedora', 'email' => User::find($id)->email, 'phone' => '0999999999',
            'role_id' => $this->sellerRole->id,
            'store_ids' => [$this->child->id],
            'store_warehouses' => [$this->child->id => ''],
        ])->assertOk()
            ->assertJsonPath('data.attributes.stores.0.name', $this->child->name);

        $seller = User::findOrFail($id);
        $this->assertSame([$this->child->id], $seller->stores()->pluck('stores.id')->all());
        $this->assertSame([], $seller->storeWarehouses());
        $this->assertNull($seller->default_warehouse_id);
    }

    private function asParent(): static
    {
        return $this->withHeaders($this->headers($this->parent));
    }

    private function headers(Store $store): array
    {
        return ['X-Organization-Id' => (string) $this->organization->id, 'X-Store-Id' => (string) $store->id];
    }

    private function subscribe(string $suffix): void
    {
        $plan = SaaSPlan::create([
            'code' => "plan-{$suffix}",
            'name' => "Plan {$suffix}",
            'price' => 10,
            'currency' => 'USD',
            'billing_interval' => 'monthly',
            'billing_interval_count' => 1,
            'trial_days' => 0,
            'grace_days' => 0,
            'features' => ['*'],
            'is_active' => true,
        ]);
        OrganizationSubscription::create([
            'organization_id' => $this->organization->id,
            'saas_plan_id' => $plan->id,
            'status' => OrganizationSubscription::STATUS_ACTIVE,
            'starts_at' => now()->subDay(),
            'current_period_starts_at' => now()->subDay(),
            'current_period_ends_at' => now()->addMonth(),
            'auto_renew' => true,
        ]);
    }

    private function payload(array $extra): array
    {
        return array_merge([
            'first_name' => 'Ana',
            'last_name' => 'Vendedora',
            'email' => 'vendedora-'.Str::random(6).'@example.test',
            'phone' => '0999999999',
            'password' => 'secret123',
            'confirm_password' => 'secret123',
            'role_id' => $this->sellerRole->id,
        ], $extra);
    }

    private function store(string $name): Store
    {
        return Store::create(['organization_id' => $this->organization->id, 'name' => $name, 'slug' => Str::slug($name).'-'.Str::random(4), 'is_active' => true]);
    }

    private function warehouse(Store $store, string $name): Warehouse
    {
        return Warehouse::create([
            'store_id' => $store->id,
            'name' => $name.' '.Str::random(4),
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'email' => Str::uuid().'@example.test',
        ]);
    }

    private function user(string $prefix): User
    {
        return User::create([
            'first_name' => 'Jhon',
            'last_name' => 'Prueba',
            'email' => "{$prefix}@example.test",
            'phone' => '0988888888',
            'password' => bcrypt('secret123'),
            'status' => true,
        ]);
    }
}
