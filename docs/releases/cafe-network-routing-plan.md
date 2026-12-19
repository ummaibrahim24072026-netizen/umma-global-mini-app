# UMMA network: local fulfilment architecture
Status: phase 1 — read-only resolver and synthetic routing tests in an isolated Git branch. Not deployed.
## Contract
- Delivery address is chosen before showing the orderable menu. With permission, the current GPS point is suggested, never silently monitored in the background.
- A saved home or work address or a pinned point supersedes current GPS. Pickup is an explicitly selected cafe; eating at a cafe also uses its own location.
- Only active, staffed locations with local stock tracking and service eligibility can be returned. The eventual live eligibility rule must incorporate opening schedule, temporary stop-sell and delivery integration readiness; staff assignment is not the same as a currently open shift.
- Service polygon is evaluated before distance. The initial resolver ranks by straight-line distance inside overlapping polygons; future routing may consider real road distance or delivery ETA, but this must not be advertised as a courier ETA.
- The directory returns public location information only. Exact customer GPS is neither stored nor logged by the resolver.
- Browse outside service polygons may suggest a pickup point only, never promise delivery. No distant fallback if delivery is unsupported.
## Integration sequence
1. Client entry point: selected delivery address and pickup point display. GPS consent and manual address/map choice. Resolve the active location first; only then load a branch-specific ready catalog.
2. API: remove the hardcoded cafe ID in guest order create, payment options, special requests and catalog. Validate operational branch, and order eligibility on the server. Explicit location id is required for new network orders; retain old receipt capabilities and single-location compatibility.
3. Stock: reserve exactly the selected location's inventory as an atomic server transaction, checking current available quantity and price. Keep baskets on a per-location basis. On destination change revalidate and show changed products and prices; require confirmation for unavailable items. Never silently combine stock from separate locations.
4. Fulfilment: quote the carrier only for the selected location and destination. Invalidate quote and request key when destination, selected location or relevant basket changes. Bind immutable order location and delivery destination on creation; no automatic reassignment after payment.
5. Operations: central kitchen produces, transfers stock to each location, receiving location confirms quantities, local counter/kitchen/delivery views filter by order location and staff authorization. Owner reporting sums locations and exposes location-level revenue and costs. Central price management.
6. Rollout: synthetic north/central/south tests, then isolated integration tests for branch-specific catalogs, inventory, duplicate submissions, payment, proof upload, courier origin, and denied access. No live fake branches or orders. Deploy compatible APIs, then enable client branch selection behind a controlled rollout. Keep live cafe unchanged until the full workflow passes.
## Tests
`node scripts/qa-cafe-network-routing.mjs`
The resolver tests selection by delivery destination rather than GPS; overlap and boundaries; closed, unstaffed, unmanaged locations; invalid/missing coordinates; manual pickup; out-of-coverage delivery; deterministic tie breaks. They are synthetic, not end-to-end production checkout tests.
