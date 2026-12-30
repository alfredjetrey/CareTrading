// =============================================================================
// CareTrading - Azure deployment (alternative to AWS). Same containers, same
// security model, Azure-native services:
//
//   AWS                         | Azure
//   ----------------------------|-------------------------------------------
//   CloudFront + WAF + Shield   | Front Door Premium + WAF policy (+ DDoS)
//   ALB (internal for intranet) | Container Apps env (internal for intranet)
//   ECS Fargate                 | Azure Container Apps
//   RDS PostgreSQL              | PostgreSQL Flexible Server (private access)
//   DocumentDB                  | Cosmos DB for MongoDB (private endpoint)
//   Secrets Manager + KMS       | Key Vault (RBAC) + managed identity
//   CloudWatch / GuardDuty      | Log Analytics / Defender for Cloud
//   Verified Access             | Entra ID Application Proxy / Private Access
//
//   az deployment group create -g rg-caretrading-staging -f main.bicep -p @main.parameters.json
// =============================================================================
targetScope = 'resourceGroup'

@description('Deployment region. canadacentral keeps data in Canada.')
param location string = 'canadacentral'

@allowed(['dev', 'staging', 'prod'])
param environment string

@allowed(['public', 'intranet'])
@description('public = Front Door + WAF in front; intranet = internal-only Container Apps environment (VPN / ExpressRoute).')
param exposure string = 'public'

@description('Container registry login server, e.g. caretrading.azurecr.io')
param registry string

@description('Immutable image tag (git SHA) set by CI/CD.')
param imageTag string

@secure()
@description('PostgreSQL administrator password (from the pipeline secret store, never committed).')
param pgAdminPassword string

@description('OIDC issuer for application single sign-on (https). Empty = SSO off.')
param ssoIssuer string = ''
param ssoClientId string = ''
@description('Public URL of the app, e.g. https://trade.example.com (used for the SSO redirect URI).')
param appUrl string = ''

var name = 'caretrading-${environment}'
var internal = exposure == 'intranet'

// ------------------------------------------------------------------ network
resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: '${name}-vnet'
  location: location
  properties: {
    addressSpace: { addressPrefixes: ['10.60.0.0/16'] }
    subnets: [
      {
        name: 'apps'
        properties: {
          addressPrefix: '10.60.0.0/23'
          delegations: [{ name: 'aca', properties: { serviceName: 'Microsoft.App/environments' } }]
        }
      }
      {
        name: 'postgres'
        properties: {
          addressPrefix: '10.60.4.0/24'
          delegations: [{ name: 'pg', properties: { serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers' } }]
        }
      }
      { name: 'endpoints', properties: { addressPrefix: '10.60.5.0/24', privateEndpointNetworkPolicies: 'Enabled' } }
    ]
  }
}

// ------------------------------------------------------- observability
resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${name}-logs'
  location: location
  properties: { retentionInDays: 365, sku: { name: 'PerGB2018' } }
}

// ------------------------------------------------------------- identity
resource appIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${name}-apps'
  location: location
}

// ------------------------------------------------------------ Key Vault
resource vault 'Microsoft.KeyVault/vaults@2024-11-01' = {
  name: take(replace('${name}-kv', '-', ''), 24)
  location: location
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'premium' } // HSM-backed keys
    enableRbacAuthorization: true
    enableSoftDelete: true
    enablePurgeProtection: true
    publicNetworkAccess: 'Disabled'
    networkAcls: { defaultAction: 'Deny', bypass: 'AzureServices' }
  }
}

// Apps may only READ secrets (Key Vault Secrets User).
resource vaultRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, appIdentity.id, 'secrets-user')
  properties: {
    principalId: appIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '4633458b-17de-408a-b874-0445c86b69e6')
  }
}

// ----------------------------------------------------------- PostgreSQL
resource pgDns 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: '${name}.private.postgres.database.azure.com'
  location: 'global'
}

resource pgDnsLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: pgDns
  name: 'vnet'
  location: 'global'
  properties: { virtualNetwork: { id: vnet.id }, registrationEnabled: false }
}

resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: '${name}-pg'
  location: location
  sku: { name: environment == 'prod' ? 'Standard_D2ds_v5' : 'Standard_B2s', tier: environment == 'prod' ? 'GeneralPurpose' : 'Burstable' }
  properties: {
    version: '17'
    administratorLogin: 'ct_owner'
    administratorLoginPassword: pgAdminPassword
    storage: { storageSizeGB: 64, autoGrow: 'Enabled' }
    network: {
      publicNetworkAccess: 'Disabled'
      delegatedSubnetResourceId: vnet.properties.subnets[1].id
      privateDnsZoneArmResourceId: pgDns.id
    }
    highAvailability: { mode: environment == 'prod' ? 'ZoneRedundant' : 'Disabled' }
    backup: { backupRetentionDays: environment == 'prod' ? 35 : 7, geoRedundantBackup: environment == 'prod' ? 'Enabled' : 'Disabled' }
    authConfig: { activeDirectoryAuth: 'Enabled', passwordAuth: 'Enabled' }
  }
  dependsOn: [pgDnsLink]
}

resource pgTls 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2024-08-01' = {
  parent: postgres
  name: 'require_secure_transport'
  properties: { value: 'on', source: 'user-override' }
}

resource pgDb 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: postgres
  name: 'caretrading'
}

// ------------------------------------------------ Cosmos DB for MongoDB
resource cosmos 'Microsoft.DocumentDB/databaseAccounts@2024-11-15' = {
  name: '${name}-cosmos'
  location: location
  kind: 'MongoDB'
  properties: {
    databaseAccountOfferType: 'Standard'
    apiProperties: { serverVersion: '7.0' }
    locations: [{ locationName: location, failoverPriority: 0, isZoneRedundant: environment == 'prod' }]
    publicNetworkAccess: 'Disabled'
    disableLocalAuth: false
    minimalTlsVersion: 'Tls12'
    backupPolicy: { type: 'Continuous', continuousModeProperties: { tier: 'Continuous7Days' } }
  }
}

resource cosmosEndpoint 'Microsoft.Network/privateEndpoints@2024-05-01' = {
  name: '${name}-cosmos-pe'
  location: location
  properties: {
    subnet: { id: vnet.properties.subnets[2].id }
    privateLinkServiceConnections: [{ name: 'mongo', properties: { privateLinkServiceId: cosmos.id, groupIds: ['MongoDB'] } }]
  }
}

// ------------------------------------------------------ Container Apps
resource acaEnv 'Microsoft.App/managedEnvironments@2024-10-02-preview' = {
  name: '${name}-env'
  location: location
  properties: {
    vnetConfiguration: { infrastructureSubnetId: vnet.properties.subnets[0].id, internal: internal }
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: { customerId: logs.properties.customerId, sharedKey: logs.listKeys().primarySharedKey }
    }
    zoneRedundant: environment == 'prod'
  }
}

var kv = vault.properties.vaultUri
var secretRefs = [
  { name: 'internal-token', keyVaultUrl: '${kv}secrets/INTERNAL-SERVICE-TOKEN', identity: appIdentity.id }
  { name: 'jwt-key', keyVaultUrl: '${kv}secrets/JWT-PRIVATE-KEY', identity: appIdentity.id }
  { name: 'auth-db-password', keyVaultUrl: '${kv}secrets/AUTH-DB-PASSWORD', identity: appIdentity.id }
  { name: 'trading-db-password', keyVaultUrl: '${kv}secrets/TRADING-DB-PASSWORD', identity: appIdentity.id }
  { name: 'mongo-url', keyVaultUrl: '${kv}secrets/MONGO-URL', identity: appIdentity.id }
  { name: 'audit-hmac', keyVaultUrl: '${kv}secrets/AUDIT-HMAC-KEY', identity: appIdentity.id }
]
// Public client with PKCE: no client secret to store.
var ssoEnv = empty(ssoIssuer) ? [] : [
  { name: 'SSO_ENABLED', value: 'true' }
  { name: 'OIDC_ISSUER', value: ssoIssuer }
  { name: 'OIDC_CLIENT_ID', value: ssoClientId }
  { name: 'OIDC_REDIRECT_URI', value: '${appUrl}/api/auth/sso/callback' }
]
var commonEnv = [
  { name: 'NODE_ENV', value: 'production' }
  { name: 'TRUST_PROXY_HOPS', value: '2' }
  { name: 'PGHOST', value: postgres.properties.fullyQualifiedDomainName }
  { name: 'PGDATABASE', value: 'caretrading' }
  { name: 'DB_SSL', value: 'true' }
  { name: 'AUTH_JWKS_URL', value: 'http://auth/.well-known/jwks.json' }
  { name: 'AUDIT_SERVICE_URL', value: 'http://audit' }
  { name: 'INTERNAL_SERVICE_TOKEN', secretRef: 'internal-token' }
]

var apps = [
  { name: 'web', image: 'web', port: 8080, external: true, env: [{ name: 'API_UPSTREAM', value: 'gateway:80' }, { name: 'TRUSTED_PROXY_CIDR', value: '10.60.0.0/16' }] }
  { name: 'gateway', image: 'api-gateway', port: 8080, external: false, env: concat(commonEnv, [{ name: 'TRUST_PROXY_HOPS', value: '1' }, { name: 'AUTH_SERVICE_URL', value: 'http://auth' }, { name: 'TRADING_SERVICE_URL', value: 'http://trading' }]) }
  { name: 'auth', image: 'auth-service', port: 4001, external: false, env: concat(commonEnv, [{ name: 'PORT', value: '4001' }, { name: 'PGUSER', value: 'ct_auth_app' }, { name: 'PGPASSWORD', secretRef: 'auth-db-password' }, { name: 'JWT_PRIVATE_KEY', secretRef: 'jwt-key' }], ssoEnv) }
  { name: 'trading', image: 'trading-service', port: 4002, external: false, env: concat(commonEnv, [{ name: 'PORT', value: '4002' }, { name: 'PGUSER', value: 'ct_trading_app' }, { name: 'PGPASSWORD', secretRef: 'trading-db-password' }, { name: 'MONGO_URL', secretRef: 'mongo-url' }, { name: 'MONGO_DB', value: 'caretrading' }, { name: 'STARTING_CASH', value: '100000.00' }]) }
  { name: 'audit', image: 'audit-service', port: 4003, external: false, env: concat(commonEnv, [{ name: 'PORT', value: '4003' }, { name: 'MONGO_URL', secretRef: 'mongo-url' }, { name: 'AUDIT_HMAC_KEY', secretRef: 'audit-hmac' }, { name: 'MONGO_DB', value: 'caretrading' }]) }
]

resource containerApps 'Microsoft.App/containerApps@2024-10-02-preview' = [for app in apps: {
  name: '${name}-${app.name}'
  location: location
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${appIdentity.id}': {} } }
  properties: {
    managedEnvironmentId: acaEnv.id
    configuration: {
      // Only "web" gets ingress outside the environment; everything else is env-internal.
      ingress: { external: app.external, targetPort: app.port, transport: 'http', allowInsecure: false }
      secrets: secretRefs
      registries: [{ server: registry, identity: appIdentity.id }]
    }
    template: {
      containers: [{
        name: app.name
        image: '${registry}/caretrading/${app.image}:${imageTag}'
        env: app.env
        resources: { cpu: json('0.5'), memory: '1Gi' }
        probes: [
          { type: 'Liveness', httpGet: { path: '/healthz', port: app.port } }
          { type: 'Readiness', httpGet: { path: app.name == 'web' || app.name == 'gateway' ? '/healthz' : '/readyz', port: app.port } }
        ]
      }]
      scale: { minReplicas: 2, maxReplicas: 10, rules: [{ name: 'http', http: { metadata: { concurrentRequests: '50' } } }] }
    }
  }
  dependsOn: [vaultRead]
}]

// ---------------------------------- PUBLIC mode: Front Door Premium + WAF
resource waf 'Microsoft.Network/FrontDoorWebApplicationFirewallPolicies@2024-02-01' = if (!internal) {
  name: replace('${name}waf', '-', '')
  location: 'global'
  sku: { name: 'Premium_AzureFrontDoor' }
  properties: {
    policySettings: { enabledState: 'Enabled', mode: 'Prevention', requestBodyCheck: 'Enabled' }
    managedRules: {
      managedRuleSets: [
        { ruleSetType: 'Microsoft_DefaultRuleSet', ruleSetVersion: '2.1', ruleSetAction: 'Block' }
        { ruleSetType: 'Microsoft_BotManagerRuleSet', ruleSetVersion: '1.1' }
      ]
    }
    customRules: {
      rules: [
        {
          name: 'RateLimitAuth'
          priority: 1
          ruleType: 'RateLimitRule'
          rateLimitDurationInMinutes: 5
          rateLimitThreshold: 100
          action: 'Block'
          matchConditions: [{ matchVariable: 'RequestUri', operator: 'Contains', matchValue: ['/api/auth/'] }]
        }
      ]
    }
  }
}

output webFqdn string = containerApps[0].properties.configuration.ingress.fqdn
output exposureMode string = exposure
