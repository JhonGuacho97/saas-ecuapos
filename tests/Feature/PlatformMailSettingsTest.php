<?php

namespace Tests\Feature;

use App\Models\Organization;
use App\Models\OrganizationSubscription;
use App\Models\SaaSPlan;
use App\Models\Setting;
use App\Models\Store;
use App\Models\User;
use App\Models\Warehouse;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\Models\Permission;
use Tests\TestCase;

/**
 * El correo (SMTP) es de la plataforma: ninguna tienda puede verlo ni
 * cambiarlo, aunque administre sus propios ajustes.
 */
class PlatformMailSettingsTest extends TestCase
{
    use DatabaseTransactions;

    public function test_una_tienda_no_puede_ver_ni_cambiar_el_correo_de_la_plataforma(): void
    {
        [, $user, $headers] = $this->context();
        Sanctum::actingAs($user, ['*']);
        $env = file_get_contents(base_path('.env'));

        $this->withHeaders($headers)->getJson('/api/mail-settings')->assertNotFound();
        $this->withHeaders($headers)->postJson('/api/mail-settings/update', [
            'mail_mailer' => 'smtp',
            'mail_host' => 'smtp.ajeno.test',
            'mail_port' => '25',
            'mail_username' => 'ajeno',
            'mail_password' => 'ajeno',
            'mail_from_address' => 'ajeno@example.test',
            'mail_encryption' => 'tls',
        ])->assertNotFound();

        $this->assertSame($env, file_get_contents(base_path('.env')));
    }

    public function test_la_tienda_guarda_el_nombre_sin_tener_sms_ni_smtp(): void
    {
        [$store, $user, $headers] = $this->context();
        Sanctum::actingAs($user, ['*']);

        $this->withHeaders($headers)->post('/api/settings', [
            'company_name' => 'JD STORE',
            'email' => 'tienda@example.test',
            'phone' => '0963980156',
            'sms_gateway' => '',
            'smtp_host' => '',
            'postcode' => '',
        ])->assertOk();

        $this->assertSame('JD STORE', Setting::where('store_id', $store->id)->where('key', 'company_name')->value('value'));
    }

    private function context(): array
    {
        $suffix = Str::lower(Str::random(10));
        $organization = Organization::create(['name' => "Org {$suffix}", 'slug' => "org-{$suffix}", 'is_active' => true]);
        $store = Store::create(['organization_id' => $organization->id, 'name' => "Ajustes {$suffix}", 'slug' => "ajustes-{$suffix}", 'is_active' => true]);
        Warehouse::create([
            'store_id' => $store->id,
            'name' => "Bodega {$suffix}",
            'phone' => '0999999999',
            'country' => 'Ecuador',
            'city' => 'Manta',
            'email' => "warehouse-{$suffix}@example.test",
        ]);
        $user = User::create([
            'first_name' => 'Jose',
            'last_name' => 'Prueba',
            'email' => "ajustes-{$suffix}@example.test",
            'phone' => '0988888888',
            'password' => bcrypt('secret123'),
            'status' => true,
        ]);
        $organization->users()->attach($user->id, ['role' => Organization::ROLE_OWNER, 'status' => Organization::STATUS_ACTIVE]);
        $user->stores()->attach($store->id);
        setPermissionsTeamId($store->id);
        $user->givePermissionTo(Permission::firstOrCreate(['name' => 'manage_setting', 'guard_name' => 'web']));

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
            'organization_id' => $organization->id,
            'saas_plan_id' => $plan->id,
            'status' => OrganizationSubscription::STATUS_ACTIVE,
            'starts_at' => now()->subDay(),
            'current_period_starts_at' => now()->subDay(),
            'current_period_ends_at' => now()->addMonth(),
            'auto_renew' => true,
        ]);

        return [$store, $user, ['X-Organization-Id' => (string) $organization->id, 'X-Store-Id' => (string) $store->id]];
    }
}
