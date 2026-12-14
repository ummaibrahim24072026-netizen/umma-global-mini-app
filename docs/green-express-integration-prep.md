# Green SM Express — UMMA direct sales / delivery-only integration preparation

Status: mock only; no production deployment or Green credentials. This is an internal design, not Green API documentation.

## Existing integration
- Staff web workspace loads `js/delivery/green-sm-adapter.js`: manual call, booking ID, tracking URL, booked → assigned → arrived → picked_up → delivered.
- `public.cafe_orders` has `delivery_fee_vnd`, `payment_status`, `payment_timing`, `dispatch_mode`, `requires_prepayment`, `green_sm_stage`, `green_sm_booking_id`, `green_sm_tracking_url`.
- Existing Green handler is restricted to certain prepaid manual web orders; do not treat it as global support. Audit all order creation and completion paths before enabling.
- Keep existing manual workflow and internal courier workflow unchanged until rollout.

## Business contract
Green is transport only; no marketplace, no COD. UMMA receives payment for food and shipping, pays Green under a corporate contract. Ask for coverage and operating hours in Nha Trang, rates/surcharges, quote expiry, food handling, failed delivery/return charges, monthly settlement and VAT invoices, liability, personal data processing, API onboarding and sandbox.
Obtain confirmed API authentication, quote, booking and lookup by idempotency reference, cancellation, status mapping, signed webhook/replay rules, tracking links/GPS, proof of pickup/delivery, rate limits and retry guidance. Do not assume these features are supported.

## Intended workflow
1. Select a branch and validate destination (address, coordinates, phone). Request an authoritative quote from server before payment; show food + delivery, quote expiry and total.
2. Save accepted quote and checkout amounts server-side. Payment confirmation must come from existing trusted payment workflow, never browser.
3. On paid + ready + non-waiting delivery order, reserve one unique dispatch job atomically and enqueue. No in-house dispatch in parallel. Use stable idempotency key for provider retries; if outcome uncertain, reconcile before retry or manual call.
4. If quote expires before booking, re-quote. On increase, hold for authorized decision; do not silently charge customer or create duplicate order. Store amount charged and actual cost separately; record difference and invoice reconciliation.
5. Update from authenticated provider webhook or documented status lookup; persist deduplicated events and reject stale/regressive transitions. No synthetic proof or GPS. Customer-facing data only for order owner or valid guest grant.
6. On verified delivered, call existing completion workflow (paid + appropriate delivery proof); retain existing accounting, stock, receipts, notifications. Exceptions (cancellation, failure, return, lost webhook) go to staff review, not completed automatically.
7. Manual fallback: verify no live/unknown booking exists, then authorized staff records external booking and confirms milestones; do not mark delivered without evidence.

## Future server implementation (not deployed)
Server-only provider interface: quote, book, findByReference, cancel, fetchStatus, verifyEvent. These are proposed internal names, not provider endpoints. Separate durable dispatch records and event inbox with unique provider reference and event ID, atomic claims, bounded backoff and reconciliation. Store secrets in server secret manager; restrict all reads/writes by existing staff/guest permissions and use RLS. No credentials or customer data in this public repository. Avoid polling every customer or writing raw GPS history; use provider link if GPS unavailable.
Feature flag off by default; test in isolated environment, then sandbox, then approved limited pilot. No database migration or live function changes until actual contract and API mapping are verified.

## Acceptance
- Quote accuracy/expiry, quote and order binding, amount matching, failed payment, cancellation, readiness, preorder.
- Duplicate clicks, concurrent workers, timeout after provider booking, retry, stale/duplicate/tampered webhooks, unknown statuses.
- Branch isolation, customer/guest isolation, no secret exposure, cancellation and return reconciliation, manual fallback, financial reconciliation and low DB load.
- Existing checkout, UmaPay, kitchen, stock, receipt, manual Green and own-courier regression tests.
- Mock-only check: `node scripts/green-express-preflight.mjs`. In-memory deduplication demonstrates intent only; no production concurrency guarantees.
