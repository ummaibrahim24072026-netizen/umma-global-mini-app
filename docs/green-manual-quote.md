# Green Express: quote before customer payment
Status: isolated preparation branch. Existing production checkout is not changed by this branch. Do not deploy the handoff UI as a complete quote workflow.

## Counter handoff implemented in this branch
The existing Green adapter now renders a quote-check handoff on eligible pending/preparing Green orders. Copy the cafe address separately if needed. The link starts copying the destination to the clipboard and opens the existing Green app launch URL. Copy coordinates if the street address does not match the map. Choose Express inside Green and paste destination manually. No public documented address-prefill deep link or price callback was verified; do not invent parameters. Clipboard permission or mobile app behavior may require manual copying. Do not book a courier while checking the quote.

## Required production flow before rollout
1. New delivery checkout starts a durable quote request, not an invoice with a guessed shipping fee. Display 'awaiting delivery price'; show item subtotal but do not display 0 or 30,000 as actual delivery fee, generate a QR, or authorize payment. Preserve current paid/pending historical orders and existing retry keys.
2. Counter staff in branch scope sees the request, items, pickup, customer-selected address and coordinates. The handoff opens Green Express without booking. Staff enters exact displayed Green quote in integer VND, confirms service, and submits through authenticated server action. Record operator, time, quote validity, destination version, delivery cost and COD component internally if applicable. No COD activation without contract.
3. Server atomically validates request ownership/branch role and quote version; prevents changes after invoice/payment generation; calculates food + confirmed fee using trusted catalog/order data; rejects invalid, stale or changed address. Customer sees exact amount and approves, then server generates correct QR or bank transfer details. If quote changes after payment, reconcile manually; never silently increase payment.
4. Customer gets status through existing authorized receipt channel or a dedicated scoped quote token; no customer data exposed in shared URLs. Limit refresh to existing lifecycle and use backoff.
5. Automatic provider implementation uses same quote state machine with official Green API; provider quote ID, expiry, service type and branch/destination binding. No scraping or invented deep-link parameters. Booking only after confirmed payment and kitchen readiness.
6. Test address changes, quote expiry, duplicate clicks, concurrent operator and payment events, customer access isolation, exact VND/foreign currency amount, old receipts and cancellations, staff permissions, and prevention of booking before paid+ready. Verify on Android and iOS before publication.

## Customer display
Items 100,000 VND; delivery awaiting calculation; payment unavailable. After confirmed quote of 23,000 VND: items 100,000; delivery 23,000; total 123,000; payment via QR/Kaspi/Sber. Numbers are examples only. 
