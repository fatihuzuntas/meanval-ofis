// Showcase finansOzeti çıktısı ve HTTP işleyicisinin eklediği sentetik istek kimliği.
export function ornekOzet() {
  return {
    "request_id": "12345678-1234-4123-8123-123456789abc",
    "schema_version": 1,
    "as_of": "2026-11-22T06:00:00.000Z",
    "timezone": "Europe/Istanbul",
    "business_date": "2026-11-22",
    "windows": [
      "gecikmis",
      "bugun",
      "1_7",
      "8_30"
    ],
    "payments": [
      {
        "source": "payment",
        "source_id": "pay-1",
        "customer_id": "cust-1",
        "customer_name": "Kuzey Teknoloji",
        "label": "1. Taksit",
        "service_type": null,
        "due_date": "2026-11-29",
        "days_left": 7,
        "window": "1_7",
        "status": "bekliyor",
        "stored_status": "bekliyor",
        "amount": 25000,
        "currency": "TRY",
        "service_id": null,
        "linked_payment_ids": [],
        "in_totals": true,
        "domain_expiry_date": null
      }
    ],
    "services": [
      {
        "source": "service",
        "source_id": "srv-1",
        "customer_id": "cust-1",
        "customer_name": "Kuzey Teknoloji",
        "label": "alan_adi — kuzey.com",
        "service_type": "alan_adi",
        "due_date": "2026-12-22",
        "days_left": 30,
        "window": "8_30",
        "status": "aktif",
        "stored_status": null,
        "amount": 20,
        "currency": "USD",
        "service_id": "srv-1",
        "linked_payment_ids": [],
        "in_totals": true,
        "domain_expiry_date": null
      }
    ],
    "totals": {
      "gecikmis": {
        "TRY": 0,
        "USD": 0,
        "EUR": 0,
        "missing_amount": 0,
        "other_currency": 0,
        "items": 0
      },
      "bugun": {
        "TRY": 0,
        "USD": 0,
        "EUR": 0,
        "missing_amount": 0,
        "other_currency": 0,
        "items": 0
      },
      "1_7": {
        "TRY": 25000,
        "USD": 0,
        "EUR": 0,
        "missing_amount": 0,
        "other_currency": 0,
        "items": 1
      },
      "8_30": {
        "TRY": 0,
        "USD": 20,
        "EUR": 0,
        "missing_amount": 0,
        "other_currency": 0,
        "items": 1
      }
    },
    "warnings": []
  };
}
