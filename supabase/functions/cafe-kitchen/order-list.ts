// Closed history must never crowd active orders out of the staff workspace.
const columns = "id, order_number, source_module, created_via, customer_telegram_id, customer_name, customer_phone, delivery_address, customer_note, order_type, payment_method, rub_payment_kopecks, payment_timing, dispatch_mode, payment_status, requires_prepayment, preorder_waiting, preorder_expected_at, paid_at, paid_by_telegram_id, delivery_status, courier_telegram_id, status, accepted_by_telegram_id, accepted_at, preparation_station, green_sm_stage, green_sm_booking_id, green_sm_tracking_url, subtotal_vnd, delivery_fee_vnd, discount_vnd, total_vnd, requested_cash_vnd, table_number, table_revision, table_served_at, table_first_served_at, table_checkout_by, created_at, location_id, cafe_order_items(id, product_id, product_name_ru, combo_components, preorder_ready_at, ready_stock_state, table_prepared, quantity, unit_price_vnd, line_total_vnd, product:products!cafe_order_items_product_id_fkey(sku, image_url))";

export function courierContactSummary(order: any, actor: number) {
  const active = order.order_type === "delivery" && Number(order.courier_telegram_id) === actor &&
    ["courier_assigned", "picked_up"].includes(order.delivery_status) &&
    !["completed", "cancelled"].includes(order.status) && !order.green_sm_stage;
  return {
    customer_phone: null,
    delivery_contact_available: active && Boolean(order.customer_phone || order.chat_available || order.created_via === "customer")
  };
}

export async function loadCafeOrders(client: any, scope: { locationIds: string[] | null; courierId: number | null }) {
  const query = () => {
    let q = client.from("cafe_orders").select(columns);
    if (scope.locationIds !== null) q = q.in("location_id", scope.locationIds);
    if (scope.courierId !== null) q = q.eq("courier_telegram_id", scope.courierId).eq("order_type", "delivery");
    return q;
  };
  const active = [];
  // Keyset pagination is stable when earlier orders are closed during polling.
  let cursor: string | null = null;
  for (;;) {
    let q = query().not("status", "in", "(completed,cancelled)").order("id", { ascending: true }).limit(200);
    if (cursor !== null) q = q.gt("id", cursor);
    const { data, error } = await q;
    if (error) return { data: null, error };
    active.push(...(data ?? []));
    if (!data || data.length < 200) break;
    cursor = data[data.length - 1].id;
  }
  const { data: closed, error } = await query().in("status", ["completed", "cancelled"])
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(100);
  if (error) return { data: null, error };
  return { data: [...active, ...(closed ?? [])].map(({customer_telegram_id, ...order}) => ({...order,chat_available:customer_telegram_id!=null})), error: null };
}
