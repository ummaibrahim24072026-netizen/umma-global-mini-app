# Green Express integration: verified routes and activation checklist

Status: research + sandbox probe, not connected to a live carrier. No production checkout, payment, or customer data was changed.

## Direct Green SM (preferred)
- Corporate Express: https://www.greensm.com/vn-vi/business-transport
- Registration: https://business-vn.greensm.com/signup
- Existing consumer/booking account: https://booking.greensm.com/login
- Sapo partner integration confirms Green-calculated fares, branch pickup addresses, delivery service selection, COD, dispatch and cancellation: https://help.sapo.vn/tich-hop-greensm-tren-sapo-omniai
- No public direct partner API endpoint, credential issuance instructions, request/response schema, or webhook signing contract verified. Do not use the consumer session, undocumented mobile endpoints or invented request parameters.
- Obtain official partner access, sandbox credentials and API contract for fare, booking, lookup, cancel, driver position and signed status/proof callbacks. Confirm Nha Trang Express 1H, food, sender pays, COD settlement, billing, additional service costs and permitted markup.

## Optional AllinGo intermediary (requires owner choice before live use)
- Developer portal https://developer.allingo.vn/vi/apps
- Docs https://docs.allingo.vn/vi/quickstart and https://docs.allingo.vn/vi/authentication
- Green carrier description https://allingo.vn/vi/partners/xanh-sm lists major cities but does not confirm Nha Trang.
- Documented OAuth client credentials and POST /inquiries. Test credentials are self-service; test returns simulator, not GSM. Live company must be active. Confirm coverage, food and charges before enabling.
- Run `node scripts/allingo-sandbox-probe.mjs --self-test` for mocked tests. For actual sandbox probe configure ALLINGO_TEST_APP_ID and ALLINGO_TEST_APP_SECRET in a trusted local environment; do not commit or paste keys. Run `node scripts/allingo-sandbox-probe.mjs`. It rejects live keys and never books a courier. No actual sandbox call until credentials are available.

## UMMA server integration contract
Existing `cafe-green-quote` request/status flow and private quote table are active. Existing server checkout requires a confirmed quote, binds it to the location/destination, and consumes the quote once. The manual confirmation uses 15% markup. Keep manual fallback operational.
Future automatic quote adapter must use the verified provider contract, not expose provider secrets to the browser. Only an authenticated server process may persist an automatic quote. Before changing the schema, verify provider response fields and expiry semantics; add explicit quote source, external quote/service reference and expiration; separate manual staff actor from provider provenance. Atomically verify current request, destination, expiry and unused status; reject mismatched currency, invalid cost, non-Green or simulated result in production. Never overwrite a confirmed quote with a different price. Apply 15% to delivery and separately billed COD cost (COD disabled until approved); never double-count COD. Preserve existing invoices, generate payment only after confirmed quote. Reconcile if Green price changes after payment.
Booking only after real payment and kitchen readiness; durable idempotency and cancellation reconciliation; verify webhook signature, event identity and monotonic status. Never mark pickup/delivery from a simulated event. No automatic booking until provider contract and end-to-end tests pass.
