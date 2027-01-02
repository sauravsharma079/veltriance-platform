// What an integration team has to expect at the addresses they set up.

export const RELAY_SAMPLE = {
  text: [
    "Each supplier is one record with everything about them, sent again in full when something changes. Use externalId to find the one you already have. A site that's no longer in the list was removed.",
    "payTo says where a site's money goes. SUPPLIER_ACCOUNT is the supplier's own account. OWN_ACCOUNT is the one under the site. ON_HOLD means nobody has approved an account yet, so nothing should be paid for that site. The supplier's own account is empty in the same way until someone approves it.",
  ],
  json: `{
  "externalId": "5b1f…", "code": "V-100012", "name": "Nova Industries", "status": "ACTIVE",
  "taxId": "…", "address": { … }, "contact": { … }, "paymentTerms": "Net 30", "currency": "INR",
  "bank": { "name": "State Bank", "accountNumber": "…", "routingNumber": "…", "accountHolder": "…" },
  "sites": [
    { "externalId": "9c02…", "name": "Main site", "main": true, "active": true,
      "takesOrders": true, "shipsGoods": true, "payTo": "SUPPLIER_ACCOUNT", "bank": null, … },
    { "externalId": "e771…", "name": "Pune plant", "code": "PUN", "main": false, "active": true,
      "takesOrders": true, "shipsGoods": true, "taxId": "…",
      "address": { "line1": "…", "city": "Pune", "state": "…", "postalCode": "…", "country": "India" },
      "contact": { "name": "…", "email": "…", "phone": "…" }, "paymentTerms": "Net 30", "currency": "INR",
      "payTo": "OWN_ACCOUNT",
      "bank": { "name": "HDFC Bank", "accountNumber": "…", "routingNumber": "…", "swiftCode": null,
                "accountHolder": "…", "country": "India" } }
  ]
}`,
};

export const GATEWAY_SAMPLE = {
  text: [
    "Each record is sent as JSON with POST, and again in full when something changes. Use externalId to find the one you already have. If you answer with an id, it comes back as theirId the next time.",
    "The Idempotency-Key header stays the same when one sending is tried again, so the same record isn't made twice. Answer with a code from 200 to 299 once it's saved. With any other code, a message in the answer is shown to your Admin.",
    "Orders have the type ORDER, and add lines, tax, total and expected. Invoices have the type INVOICE, and add ours (the number here), due and order (the order's number).",
  ],
  json: `{
  "type": "SUPPLIER", "externalId": "5b1f…", "theirId": null, "number": "V-100012", "name": "Nova Industries", "legalName": "Nova Industries Ltd",
  "taxId": "…", "email": "orders@…", "phone": "…", "contact": "…", "website": "https://…",
  "address": { "line1": "…", "line2": null, "city": "…", "state": "…", "postalCode": "…", "country": "India" },
  "paymentTerms": "Net 30", "currency": "USD", "category": "IT", "active": true
}

{
  "type": "ORDER", "externalId": "c81a…", "theirId": null, "number": "PO-100045", "date": "2027-01-02", "expected": "2027-01-20", "currency": "USD",
  "lines": [{ "description": "Laptop", "quantity": 5, "unit": "each", "price": 1200, "total": 6000 }],
  "tax": 0, "total": 6000, "title": "Laptops for the design team",
  "supplier": { "externalId": "5b1f…", "theirId": "889", "number": "V-100012", "name": "Nova Industries", "taxId": "…" }
}`,
};
