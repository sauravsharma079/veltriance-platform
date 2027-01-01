// What the Developer page says about the API. Keep it in step with the endpoints themselves.

export type Endpoint = { method: "GET" | "POST" | "PATCH"; path: string; scope?: string; description: string; params?: string[]; body?: string; response: string };

export const ENDPOINTS: Endpoint[] = [
  {
    method: "POST", path: "/api/oauth2/token",
    description: "Swap your client ID and secret for an access token. It lasts an hour.",
    body: `grant_type=client_credentials\n&client_id=vlt_client_xxx\n&client_secret=vlt_secret_xxx\n&scope=requisitions:read suppliers:read`,
    response: `{\n  "access_token": "vlt_abc123...",\n  "token_type": "Bearer",\n  "expires_in": 3600,\n  "scope": "requisitions:read suppliers:read"\n}`,
  },
  {
    method: "GET", path: "/api/v1/requisitions", scope: "requisitions:read",
    description: "List requests, newest first.",
    params: ["status", "priority", "category", "offset", "limit"],
    response: `{\n  "data": [{ "id": "...", "requisitionNumber": "REQ-000001", "status": "APPROVED" }],\n  "pagination": { "total": 42, "offset": 0, "limit": 50 }\n}`,
  },
  {
    method: "GET", path: "/api/v1/requisitions/:id", scope: "requisitions:read",
    description: "One request with its lines and approvals.",
    response: `{ "data": { "id": "...", "lineItems": [...], "approvalSteps": [...] } }`,
  },
  {
    method: "PATCH", path: "/api/v1/requisitions/:id", scope: "requisitions:write",
    description: "Edit a draft, submit it into approval, or cancel it before it's approved. Submitting applies your approval rules, so it can come back approved or waiting for someone.",
    body: `{ "status": "SUBMITTED" }`,
    response: `{ "data": { "id": "...", "requisitionNumber": "REQ-000042", "status": "MANAGER_APPROVAL" } }`,
  },
  {
    method: "GET", path: "/api/v1/purchase-orders", scope: "purchase_orders:read",
    description: "List orders.",
    params: ["status", "supplier_id", "offset", "limit"],
    response: `{ "data": [...], "pagination": { "total": 12, "offset": 0, "limit": 50 } }`,
  },
  {
    method: "GET", path: "/api/v1/purchase-orders/:id", scope: "purchase_orders:read",
    description: "One order with its lines.",
    response: `{ "data": { "id": "...", "poNumber": "PO-000001", "status": "SENT", "lineItems": [...] } }`,
  },
  {
    method: "PATCH", path: "/api/v1/purchase-orders/:id", scope: "purchase_orders:write",
    description: "Send, confirm, cancel or close an order. SENT really sends it to the supplier, and is refused until the order has been approved. CANCELLED needs a reason, tells the supplier, and is refused once anything has arrived. supplier_email, notes and payment_terms can only change on a draft.",
    body: `{ "status": "CANCELLED", "reason": "No longer needed" }`,
    response: `{ "data": { "id": "...", "poNumber": "PO-000001", "status": "CANCELLED" } }`,
  },
  {
    method: "GET", path: "/api/v1/suppliers", scope: "suppliers:read",
    description: "List or search suppliers.",
    params: ["status", "category", "q", "offset", "limit"],
    response: `{ "data": [...], "pagination": { "total": 88 } }`,
  },
  {
    method: "POST", path: "/api/v1/suppliers", scope: "suppliers:write",
    description: "Add a supplier. They start in onboarding and can't be ordered from until approved.",
    body: `{\n  "name": "Acme Corp",\n  "contact_email": "procurement@acme.com",\n  "category": "IT Hardware"\n}`,
    response: `{ "data": { "id": "...", "name": "Acme Corp", "status": "PENDING_APPROVAL" } }`,
  },
  {
    method: "PATCH", path: "/api/v1/suppliers/:id", scope: "suppliers:write",
    description: "Change a supplier's details, or their status with a reason. ACTIVE is refused until onboarding is complete, and while a sanctions match is confirmed.",
    body: `{ "status": "BLOCKED", "reason": "Failed audit" }`,
    response: `{ "data": { "id": "...", "name": "Acme Corp", "status": "BLOCKED" } }`,
  },
  {
    method: "GET", path: "/api/v1/lookup-values", scope: "lookup_values:read",
    description: "Read lists, such as categories, departments and cost centres.",
    params: ["type", "active", "offset", "limit"],
    response: `{ "data": [{ "type": "COST_CENTER", "code": "CC001", "label": "Engineering" }] }`,
  },
  {
    method: "POST", path: "/api/upload/requisitions", scope: "requisitions:write",
    description: "Add several requests at once. They all start as drafts.",
    body: `{\n  "rows": [\n    { "title": "Laptops", "amount": "142000", "requestorEmail": "priya@acme.com" }\n  ]\n}`,
    response: `{ "created": 1, "skipped": 0, "errors": [] }`,
  },
  {
    method: "POST", path: "/api/upload/suppliers", scope: "suppliers:write",
    description: "Add up to 2,000 suppliers at once. They start in onboarding. Duplicates (same name, code, tax ID or email) are skipped.",
    body: `{\n  "rows": [\n    { "name": "Acme Corp", "category": "IT Hardware", "contactEmail": "vendor@acme.com" }\n  ]\n}`,
    response: `{ "created": 1, "skipped": 0, "errors": [] }`,
  },
  {
    method: "POST", path: "/api/upload/lookups", scope: "lookup_values:write",
    description: "Add to lists, or change what's on them. A new type starts a new list.",
    body: `{\n  "rows": [\n    { "type": "DEPARTMENT", "code": "LEGAL", "label": "Legal & Compliance" }\n  ]\n}`,
    response: `{ "created": 1, "updated": 0, "errors": [] }`,
  },
  {
    method: "POST", path: "/api/upload/users", scope: "users:write",
    description: "Add people. Nobody is emailed until an Admin invites them, and Admins can't be added this way.",
    body: `{\n  "rows": [\n    { "name": "Rajesh Kumar", "email": "rajesh@acme.com", "role": "REQUESTOR" }\n  ]\n}`,
    response: `{ "created": 1, "skipped": 0, "errors": [] }`,
  },
  {
    method: "GET", path: "/api/catalogs", scope: "catalogs:read",
    description: "List catalogs. Add includeItems=true to get the items in them. 'site' is set when something comes from one of its supplier's sites, and 'unavailable' says why it can't be ordered now.",
    params: ["type", "status", "includeItems"],
    response: `{ "catalogs": [{ "id": "...", "name": "Laptops", "type": "HOSTED", "status": "ACTIVE", "site": null, "unavailable": null }] }`,
  },
  {
    method: "POST", path: "/api/upload/catalog-items", scope: "catalogs:write",
    description: "Add items to a catalog, or update the ones with the same SKU. The supplier's name or code has to match exactly. 'site' is optional: the name or code of the supplier's site it comes from.",
    body: `{\n  "catalogId": "...",\n  "rows": [\n    { "sku": "LAP-14", "name": "14-inch laptop", "unitPrice": "82000", "currency": "INR", "category": "IT Hardware", "supplier": "Acme Corp", "site": "Pune plant", "unit": "EA", "leadDays": "7" }\n  ]\n}`,
    response: `{ "created": 1, "updated": 0, "errors": [] }`,
  },
  {
    method: "POST", path: "/api/upload/coa-values", scope: "coa:write",
    description: "Add codes to one part of an account code. Give the part's name or its number.",
    body: `{\n  "coaId": "...",\n  "rows": [\n    { "segment": "Cost centre", "code": "CC-100", "description": "Engineering" }\n  ]\n}`,
    response: `{ "created": 1, "updated": 0, "errors": [] }`,
  },
];
