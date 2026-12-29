// ─── Integration Catalog ─────────────────────────────────────────────────────
// Central registry of all supported integrations.
// Add new integrations here — no other file needs to change.

export type ConfigField = {
  key: string;
  label: string;
  type: "text" | "password" | "url";
  placeholder: string;
  required: boolean;
  helpText?: string;
};

export type IntegrationDef = {
  key: string;
  name: string;
  category: "source-to-pay" | "erp" | "finance" | "communication";
  logoColor: string; // brand color for the icon placeholder
  logoInitials: string;
  fields: ConfigField[];
};

export const INTEGRATION_CATALOG: IntegrationDef[] = [
  // ── Source-to-Pay ───────────────────────────────────────────────────────────
  {
    key: "coupa",
    name: "Coupa",
    category: "source-to-pay",
    logoColor: "E8322A",
    logoInitials: "CO",
    fields: [
      { key: "baseUrl", label: "Coupa Instance URL", type: "url", placeholder: "https://yourcompany.coupahost.com", required: true, helpText: "Your Coupa instance URL" },
      { key: "clientId", label: "OAuth Client ID", type: "text", placeholder: "abc123xyz", required: true },
      { key: "clientSecret", label: "OAuth Client Secret", type: "password", placeholder: "••••••••••••••••", required: true },
      { key: "scope", label: "API Scope", type: "text", placeholder: "core.purchase_orders.read core.suppliers.write", required: false, helpText: "Space-separated OAuth scopes" },
    ],
  },
  {
    key: "sap_ariba",
    name: "SAP Ariba",
    category: "source-to-pay",
    logoColor: "0070F2",
    logoInitials: "SA",
    fields: [
      { key: "realm", label: "Ariba Realm", type: "text", placeholder: "T123456789", required: true, helpText: "Your Ariba realm/site ID" },
      { key: "apiKey", label: "Application Key", type: "password", placeholder: "••••••••••••••••", required: true },
      { key: "baseUrl", label: "API Base URL", type: "url", placeholder: "https://openapi.ariba.com", required: true },
      { key: "environment", label: "Environment", type: "text", placeholder: "production", required: false, helpText: "production or sandbox" },
    ],
  },
  {
    key: "ivalua",
    name: "Ivalua",
    category: "source-to-pay",
    logoColor: "00A651",
    logoInitials: "IV",
    fields: [
      { key: "baseUrl", label: "Ivalua API Base URL", type: "url", placeholder: "https://yourcompany.ivalua.app/api", required: true },
      { key: "apiKey", label: "API Key", type: "password", placeholder: "••••••••••••••••", required: true },
      { key: "tenantId", label: "Tenant ID", type: "text", placeholder: "your-tenant-id", required: true },
    ],
  },
  {
    key: "gep",
    name: "GEP SMART",
    category: "source-to-pay",
    logoColor: "1B4F9E",
    logoInitials: "GE",
    fields: [
      { key: "baseUrl", label: "GEP API URL", type: "url", placeholder: "https://api.gep.com/v2", required: true },
      { key: "clientId", label: "Client ID", type: "text", placeholder: "your-client-id", required: true },
      { key: "clientSecret", label: "Client Secret", type: "password", placeholder: "••••••••••••••••", required: true },
    ],
  },
  {
    key: "zycus",
    name: "Zycus",
    category: "source-to-pay",
    logoColor: "F47920",
    logoInitials: "ZY",
    fields: [
      { key: "apiUrl", label: "Zycus API Endpoint", type: "url", placeholder: "https://api.zycus.com/v1", required: true },
      { key: "apiKey", label: "API Key", type: "password", placeholder: "••••••••••••••••", required: true },
      { key: "tenantCode", label: "Tenant Code", type: "text", placeholder: "YOURCO", required: true },
    ],
  },
  {
    key: "jaggaer",
    name: "JAGGAER",
    category: "source-to-pay",
    logoColor: "C8202F",
    logoInitials: "JA",
    fields: [
      { key: "baseUrl", label: "JAGGAER API Base URL", type: "url", placeholder: "https://api.jaggaer.com", required: true },
      { key: "username", label: "API Username", type: "text", placeholder: "api-user@yourcompany.com", required: true },
      { key: "apiKey", label: "API Key", type: "password", placeholder: "••••••••••••••••", required: true },
    ],
  },
  {
    key: "basware",
    name: "Basware",
    category: "source-to-pay",
    logoColor: "0066CC",
    logoInitials: "BW",
    fields: [
      { key: "clientId", label: "Client ID", type: "text", placeholder: "your-client-id", required: true },
      { key: "clientSecret", label: "Client Secret", type: "password", placeholder: "••••••••••••••••", required: true },
      { key: "environment", label: "Environment", type: "text", placeholder: "production", required: false },
    ],
  },

  // ── ERP ─────────────────────────────────────────────────────────────────────
  {
    key: "sap_s4",
    name: "SAP S/4HANA",
    category: "erp",
    logoColor: "0070F2",
    logoInitials: "S4",
    fields: [
      { key: "systemUrl", label: "SAP System URL", type: "url", placeholder: "https://myXXXXXX.s4hana.cloud.sap", required: true, helpText: "Your SAP S/4HANA Cloud URL" },
      { key: "username", label: "Service User", type: "text", placeholder: "VELTRIANCE_INT", required: true },
      { key: "password", label: "Password", type: "password", placeholder: "••••••••••••••••", required: true },
      { key: "clientNumber", label: "Client Number", type: "text", placeholder: "100", required: false },
    ],
  },
  {
    key: "oracle_erp",
    name: "Oracle ERP Cloud",
    category: "erp",
    logoColor: "C74634",
    logoInitials: "OR",
    fields: [
      { key: "instanceUrl", label: "Oracle Instance URL", type: "url", placeholder: "https://yourcompany.fa.us6.oraclecloud.com", required: true },
      { key: "username", label: "Username", type: "text", placeholder: "integration.user@yourcompany.com", required: true },
      { key: "password", label: "Password", type: "password", placeholder: "••••••••••••••••", required: true },
      { key: "clientId", label: "OAuth Client ID", type: "text", placeholder: "your-client-id", required: false, helpText: "For OAuth 2.0 (recommended)" },
      { key: "clientSecret", label: "OAuth Client Secret", type: "password", placeholder: "••••••••••••••••", required: false },
    ],
  },
  {
    key: "netsuite",
    name: "NetSuite",
    category: "erp",
    logoColor: "2D67B0",
    logoInitials: "NS",
    fields: [
      { key: "accountId", label: "Account ID", type: "text", placeholder: "1234567", required: true, helpText: "Your NetSuite account/company ID" },
      { key: "consumerKey", label: "Consumer Key", type: "text", placeholder: "your-consumer-key", required: true },
      { key: "consumerSecret", label: "Consumer Secret", type: "password", placeholder: "••••••••••••••••", required: true },
      { key: "tokenId", label: "Token ID", type: "text", placeholder: "your-token-id", required: true },
      { key: "tokenSecret", label: "Token Secret", type: "password", placeholder: "••••••••••••••••", required: true },
    ],
  },
  {
    key: "dynamics365",
    name: "Microsoft Dynamics 365",
    category: "erp",
    logoColor: "0078D4",
    logoInitials: "D3",
    fields: [
      { key: "tenantId", label: "Azure Tenant ID", type: "text", placeholder: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx", required: true },
      { key: "clientId", label: "App Client ID", type: "text", placeholder: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx", required: true },
      { key: "clientSecret", label: "Client Secret", type: "password", placeholder: "••••••••••••••••", required: true },
      { key: "environmentUrl", label: "D365 Environment URL", type: "url", placeholder: "https://yourcompany.operations.dynamics.com", required: true },
    ],
  },
  {
    key: "workday",
    name: "Workday",
    category: "erp",
    logoColor: "F5821F",
    logoInitials: "WD",
    fields: [
      { key: "tenantName", label: "Tenant Name", type: "text", placeholder: "yourcompany", required: true, helpText: "Your Workday tenant alias" },
      { key: "baseUrl", label: "API Base URL", type: "url", placeholder: "https://wd2-impl-services1.workday.com/ccx/api", required: true },
      { key: "clientId", label: "Client ID", type: "text", placeholder: "your-client-id", required: true },
      { key: "clientSecret", label: "Client Secret", type: "password", placeholder: "••••••••••••••••", required: true },
      { key: "refreshToken", label: "Refresh Token", type: "password", placeholder: "••••••••••••••••", required: true },
    ],
  },
  {
    key: "sap_ecc",
    name: "SAP ECC (On-Premise)",
    category: "erp",
    logoColor: "0070F2",
    logoInitials: "EC",
    fields: [
      { key: "middlewareUrl", label: "Middleware/Gateway URL", type: "url", placeholder: "https://your-sap-gateway.company.com/sap/opu/odata", required: true, helpText: "SAP Gateway or BTP OData endpoint" },
      { key: "username", label: "Service Account", type: "text", placeholder: "VELTRIANCE_SRV", required: true },
      { key: "password", label: "Password", type: "password", placeholder: "••••••••••••••••", required: true },
      { key: "systemId", label: "System ID (SID)", type: "text", placeholder: "PRD", required: false },
    ],
  },

  // ── Finance ─────────────────────────────────────────────────────────────────
  {
    key: "quickbooks",
    name: "QuickBooks Online",
    category: "finance",
    logoColor: "2CA01C",
    logoInitials: "QB",
    fields: [
      { key: "realmId", label: "Company ID (Realm ID)", type: "text", placeholder: "123456789", required: true },
      { key: "clientId", label: "Client ID", type: "text", placeholder: "your-client-id", required: true },
      { key: "clientSecret", label: "Client Secret", type: "password", placeholder: "••••••••••••••••", required: true },
      { key: "refreshToken", label: "Refresh Token", type: "password", placeholder: "••••••••••••••••", required: true, helpText: "Obtained via QuickBooks OAuth flow" },
    ],
  },
  {
    key: "xero",
    name: "Xero",
    category: "finance",
    logoColor: "1BBDE7",
    logoInitials: "XE",
    fields: [
      { key: "tenantId", label: "Xero Tenant ID", type: "text", placeholder: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx", required: true },
      { key: "clientId", label: "Client ID", type: "text", placeholder: "your-client-id", required: true },
      { key: "clientSecret", label: "Client Secret", type: "password", placeholder: "••••••••••••••••", required: true },
    ],
  },
  {
    key: "tally",
    name: "Tally Prime",
    category: "finance",
    logoColor: "1D56A6",
    logoInitials: "TP",
    fields: [
      { key: "gatewayUrl", label: "Tally Gateway URL", type: "url", placeholder: "http://localhost:9000", required: true, helpText: "Tally XML/JSON gateway endpoint" },
      { key: "companyName", label: "Company Name in Tally", type: "text", placeholder: "My Company Ltd", required: true },
    ],
  },

  // ── Communication ────────────────────────────────────────────────────────────
  {
    key: "slack",
    name: "Slack",
    category: "communication",
    logoColor: "4A154B",
    logoInitials: "SL",
    fields: [
      { key: "webhookUrl", label: "Slack Webhook URL", type: "url", placeholder: "https://hooks.slack.com/services/xxx/yyy/zzz", required: true, helpText: "Create an Incoming Webhook in your Slack app settings" },
      { key: "defaultChannel", label: "Default Channel", type: "text", placeholder: "#procurement-alerts", required: false },
      { key: "botToken", label: "Bot Token (optional)", type: "password", placeholder: "xoxb-••••••••••••••••", required: false, helpText: "Required for interactive approval actions" },
    ],
  },
  {
    key: "teams",
    name: "Microsoft Teams",
    category: "communication",
    logoColor: "6264A7",
    logoInitials: "MT",
    fields: [
      { key: "webhookUrl", label: "Incoming Webhook URL", type: "url", placeholder: "https://yourcompany.webhook.office.com/webhookb2/...", required: true, helpText: "Create an Incoming Webhook connector in Teams" },
      { key: "tenantId", label: "Azure Tenant ID", type: "text", placeholder: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx", required: false, helpText: "Required for SSO-based notifications" },
    ],
  },
];

/** What works today: sending supplier records to an ERP that has an address. Everything else is listed as not available yet and can't be connected. */
export function canConnect(key: string): boolean {
  const def = INTEGRATION_CATALOG.find(d => d.key === key);
  return !!def && def.category === "erp" && def.fields.some(f => f.type === "url" && f.required);
}
