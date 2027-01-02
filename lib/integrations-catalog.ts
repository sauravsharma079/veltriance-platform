// Every system a workspace can connect, what has to be filled in, and what goes there. Only what works is listed.

export type Sends = "SUPPLIER" | "ORDER" | "INVOICE" | "NEWS";
export type ConfigField = { key: string; label: string; type: "text" | "password" | "url" | "choice"; placeholder?: string; required: boolean; helpText?: string; options?: { value: string; label: string }[] };
export type Category = "suite" | "erp" | "accounting" | "chat";
export type IntegrationDef = {
  key: string; name: string; category: Category;
  /** relay: suppliers as JSON to an address the customer's own integration team sets up, bank details included. direct: the system's own API. gateway: an address on the customer's side of a system whose API is only documented to its customers. chat: messages to a channel. */
  via: "relay" | "direct" | "gateway" | "chat";
  sends: Sends[]; /** What an Admin needs before starting, in a sentence or two. */ need: string; /** What doesn't happen, so nobody counts on it. */ limits?: string;
  fields: ConfigField[];
};

const text = (key: string, label: string, required: boolean, helpText?: string, placeholder?: string): ConfigField => ({ key, label, type: "text", required, helpText, placeholder });
const secret = (key: string, label: string, required = true, helpText?: string): ConfigField => ({ key, label, type: "password", required, helpText });
const url = (key: string, label: string, required: boolean, placeholder: string, helpText?: string): ConfigField => ({ key, label, type: "url", required, placeholder, helpText });
const yesNo = (key: string, label: string, helpText: string): ConfigField => ({ key, label, type: "choice", required: false, helpText, options: [{ value: "", label: "No" }, { value: "yes", label: "Yes" }] });

/** Systems whose interfaces are only described to their own customers. Each is reached through an address that customer sets up. */
const gateway = (key: string, name: string, need: string): IntegrationDef => ({
  key, name, category: "suite", via: "gateway", sends: ["SUPPLIER", "ORDER", "INVOICE"], need, limits: `${name} describes its interface only to its own customers, so your integration team connects this address to it.`,
  fields: [
    url("suppliersUrl", "Address that takes suppliers", true, "https://"), url("ordersUrl", "Address that takes orders", false, "https://", "Leave empty to keep orders here"), url("invoicesUrl", "Address that takes approved invoices", false, "https://", "Leave empty to keep invoices here"),
    url("tokenUrl", "Sign-in (token) address", false, "https://", "For OAuth client credentials"), text("clientId", "Client ID", false), secret("clientSecret", "Client secret", false), text("scope", "Scope", false),
    secret("apiKey", "API key", false), text("apiKeyHeader", "Header the key goes in", false, "apiKey if left empty", "apiKey"),
  ],
});
const relay = (key: string, name: string, fields: ConfigField[]): IntegrationDef => ({ key, name, category: "erp", via: "relay", sends: ["SUPPLIER"], need: "A web address on your side that accepts supplier records, at /veltriance/suppliers.", limits: "Suppliers only, sent from the supplier's page the first time. Bank details are included.", fields });

export const INTEGRATION_CATALOG: IntegrationDef[] = [
  { key: "coupa", name: "Coupa", category: "suite", via: "direct", sends: ["SUPPLIER", "ORDER"], need: "In Coupa, open Setup, then OAuth2/OpenID Connect Clients. Add one with the grant type Client credentials and the scopes below.",
    limits: "Invoices aren't sent. A cancelled order has to be cancelled in Coupa too.",
    fields: [url("baseUrl", "Your Coupa address", true, "https://yourcompany.coupahost.com"), text("clientId", "Client ID", true), secret("clientSecret", "Client secret"), yesNo("sendOrders", "Send orders too", "First make sure Coupa won't email them to the supplier as well"),
      text("scope", "Scopes", false, "Leave empty for the usual ones", "core.suppliers.read core.suppliers.write")] },
  gateway("sap_ariba", "SAP Ariba", "An application on the SAP Ariba developer portal, usually behind SAP Integration Suite. Ariba asks for both an API key and OAuth."),
  gateway("ivalua", "Ivalua", "An integration address from your Ivalua administrator."),
  gateway("gep", "GEP SMART", "An integration address and sign-in details from GEP."),
  gateway("zycus", "Zycus", "An integration address and key from Zycus."),
  gateway("jaggaer", "JAGGAER", "An integration address and key from JAGGAER."),
  gateway("basware", "Basware", "An integration address and OAuth client from Basware."),

  { key: "netsuite", name: "NetSuite", category: "erp", via: "direct", sends: ["SUPPLIER", "ORDER", "INVOICE"], need: "In NetSuite, switch on REST web services and token-based authentication, then create an integration and an access token for a role that may edit vendors, purchase orders and bills.",
    limits: "Orders and bills need an expense account. Tax is a line of its own. A cancelled order has to be closed in NetSuite too.",
    fields: [text("accountId", "Account ID", true, "As it appears in NetSuite's address", "1234567"), text("consumerKey", "Consumer key", true), secret("consumerSecret", "Consumer secret"), text("tokenId", "Token ID", true), secret("tokenSecret", "Token secret"),
      text("subsidiaryId", "Subsidiary ID", false, "Needed when you have several, in NetSuite OneWorld", "1"), text("expenseAccountId", "Expense account ID", false, "The internal ID. Leave empty to send suppliers only")] },
  relay("sap_s4", "SAP S/4HANA", [url("systemUrl", "Address", true, "https://"), text("username", "Service user", true), secret("password", "Password"), text("clientNumber", "Client number", false, undefined, "100")]),
  relay("sap_ecc", "SAP ECC", [url("middlewareUrl", "Gateway address", true, "https://"), text("username", "Service user", true), secret("password", "Password"), text("systemId", "System ID", false, undefined, "PRD")]),
  relay("oracle_erp", "Oracle ERP Cloud", [url("instanceUrl", "Address", true, "https://"), text("username", "Username", true), secret("password", "Password"), text("clientId", "Client ID", false), secret("clientSecret", "Client secret", false)]),
  relay("dynamics365", "Microsoft Dynamics 365", [url("environmentUrl", "Address", true, "https://"), text("tenantId", "Tenant ID", true), text("clientId", "Client ID", true), secret("clientSecret", "Client secret")]),
  relay("workday", "Workday", [url("baseUrl", "Address", true, "https://"), text("tenantName", "Tenant name", true), text("clientId", "Client ID", true), secret("clientSecret", "Client secret"), secret("refreshToken", "Refresh token")]),

  { key: "quickbooks", name: "QuickBooks Online", category: "accounting", via: "direct", sends: ["SUPPLIER", "ORDER", "INVOICE"], need: "An app on the Intuit developer portal with the Accounting scope, and a refresh token for your company from Intuit's OAuth playground.",
    limits: "Invoices need an expense account, and orders need the payables account as well. Tax is a line of its own. A cancelled order has to be closed in QuickBooks too.",
    fields: [text("realmId", "Company ID", true, "Also called the realm ID"), text("clientId", "Client ID", true), secret("clientSecret", "Client secret"), secret("refreshToken", "Refresh token", true, "It changes as it's used, and Ocriwa keeps the newest"),
      text("expenseAccountId", "Expense account ID", false, "Leave empty to send suppliers only"), text("payablesAccountId", "Accounts payable ID", false, "Leave empty to keep orders here"), yesNo("sandbox", "This is a sandbox company", "For trying it out")] },
  { key: "xero", name: "Xero", category: "accounting", via: "direct", sends: ["SUPPLIER", "ORDER", "INVOICE"], need: "A custom connection on Xero's developer portal, authorised for your organisation. Xero charges for these.",
    limits: "Without an account code, invoices arrive as drafts. Tax is a line of its own. A cancelled order has to be deleted in Xero too.",
    fields: [text("clientId", "Client ID", true), secret("clientSecret", "Client secret"), text("expenseAccount", "Expense account code", false, "Such as 429"), text("scope", "Scopes", false, "Leave empty for the usual ones", "accounting.contacts accounting.invoices")] },
  { key: "tally", name: "Tally Prime", category: "accounting", via: "direct", sends: ["SUPPLIER", "INVOICE"], need: "Tally Prime running as a server, with an address your IT team has made reachable from the internet and protected with https.",
    limits: "Orders aren't sent. Suppliers go under Sundry Creditors. While the computer running Tally is off, records wait and are tried again daily.",
    fields: [url("gatewayUrl", "Address of Tally", true, "https://tally.yourcompany.com"), text("companyName", "Company name in Tally", true, "Exactly as Tally shows it"), text("purchaseLedger", "Purchase ledger", false, "The ledger invoices are booked to. Leave empty to send suppliers only"), text("taxLedger", "Tax ledger", false, "Leave empty to book tax with the purchase"), text("username", "Username", false, "If the address asks for one"), secret("password", "Password", false)] },

  { key: "slack", name: "Slack", category: "chat", via: "chat", sends: ["NEWS"], need: "In Slack, create an app with Incoming Webhooks switched on, and add a webhook for the channel.", limits: "Everyone in the channel can read the messages. Decisions are still made in Ocriwa.",
    fields: [{ ...secret("webhookUrl", "Webhook address"), placeholder: "https://hooks.slack.com/services/…" }] },
  { key: "teams", name: "Microsoft Teams", category: "chat", via: "chat", sends: ["NEWS"], need: "In Teams, open Workflows on the channel, choose “Send webhook alerts to a channel”, and copy the address it gives you.", limits: "Everyone in the channel can read the messages. Decisions are still made in Ocriwa.",
    fields: [{ ...secret("webhookUrl", "Webhook address"), placeholder: "https://…" }] },
];
export const CATEGORIES: { key: Category; label: string; text: string }[] = [
  { key: "suite", label: "Procurement suites", text: "Keep a suite you already run supplied with the suppliers approved here, and the orders if you want them." },
  { key: "erp", label: "ERP", text: "Suppliers reach your ERP without being typed twice." },
  { key: "accounting", label: "Accounting", text: "Approved invoices arrive as bills, ready to pay." },
  { key: "chat", label: "Chat", text: "News in a channel your team already reads." },
];

export const defOf = (key: string) => INTEGRATION_CATALOG.find(d => d.key === key);
/** The ones that take suppliers from a supplier's page, as the customer's integration team set them up. */
export const RELAY_KEYS = INTEGRATION_CATALOG.filter(d => d.via === "relay").map(d => d.key);
export const LINKED_KEYS = INTEGRATION_CATALOG.filter(d => d.via === "direct" || d.via === "gateway").map(d => d.key);
export const CHAT_KEYS = INTEGRATION_CATALOG.filter(d => d.via === "chat").map(d => d.key);
