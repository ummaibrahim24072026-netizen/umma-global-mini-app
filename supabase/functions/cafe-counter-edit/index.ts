import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.99.1';
import { verifyWebStaffSession } from '../_shared/web-staff-auth.ts';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { headers, status });
const uuid = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const quantity = (value: number, minimum: number) => Number.isInteger(value) && value >= minimum && value <= 99;
const errors: Record<string, [number, string]> = {
  COUNTER_EDIT_ACCESS: [403, 'Нет доступа к этому заказу.'],
  COUNTER_EDIT_CLOSED: [409, 'Состав можно изменить до оплаты и передачи курьеру. Если выбран перевод, сначала проверьте поступление.'],
  COUNTER_EDIT_STALE: [409, 'Заказ уже изменился. Нажмите «Загрузить заново».'],
  COUNTER_EDIT_INVALID: [400, 'Проверьте состав и количество порций.'],
  COUNTER_EDIT_EMPTY: [400, 'Оставьте хотя бы одну позицию. Для отмены всего заказа используйте отмену заказа.'],
  COUNTER_EDIT_STOCK: [409, 'Проверьте наличие и резервы по позициям. Изменения не сохранены.'],
  COUNTER_EDIT_PRICE: [409, 'Цена или состав позиции изменились. Загрузите заказ заново и добавьте позицию по актуальному меню.'],
};

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return reply({ ok: false }, 405);
  try {
    const raw = await req.text();
    if (raw.length > 48000) return reply({ ok: false, error: errors.COUNTER_EDIT_INVALID[1] }, 413);
    const { action, initData, orderId, revision, changes, additions } = JSON.parse(raw);
    const save = action === 'save';
    if (!uuid(orderId) || (action !== 'load' && !save) || (save && (
      typeof revision !== 'string' || !/^[0-9a-f]{32}$/.test(revision)
      || !Array.isArray(changes) || changes.length > 100
      || changes.some(line => !line || !uuid(line.lineId) || !quantity(line.quantity, 0))
      || !Array.isArray(additions) || additions.length > 50
      || additions.some(line => !line || !uuid(line.productId) || !quantity(line.quantity, 1)
        || !Number.isSafeInteger(line.expectedUnitPriceVnd) || line.expectedUnitPriceVnd < 0
        || (line.planRevision != null && !uuid(line.planRevision)))
    ))) return reply({ ok: false, error: errors.COUNTER_EDIT_INVALID[1] }, 400);

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const actor = await verifyWebStaffSession(db, String(initData || ''));
    const { data, error } = await db.rpc('cafe_counter_order_edit', {
      p_actor: actor, p_order: orderId,
      ...(save ? { p_revision: revision, p_changes: changes, p_additions: additions } : {}),
    });
    if (!error) return reply(data);
    const known = errors[error.message];
    if (known) return reply({ ok: false, error: known[1] }, known[0]);
    if (/COMBO.*(PRICE|CHANGED)/.test(error.message)) return reply({ ok: false, error: errors.COUNTER_EDIT_PRICE[1] }, 409);
    if (/READY_STOCK_UNAVAILABLE|Недостаточно|Product not found|reservation mismatch|недоступен/.test(error.message)) {
      return reply({ ok: false, error: errors.COUNTER_EDIT_STOCK[1] }, 409);
    }
    console.error('Counter order edit failed', error.code);
    return reply({ ok: false, error: 'Не удалось сохранить состав. Обновите заказ и повторите.' }, 503);
  } catch (error) {
    const session = /Web (session|access)/.test(String(error));
    return reply({ ok: false, error: session ? 'Войдите в рабочее приложение.' : errors.COUNTER_EDIT_INVALID[1] }, session ? 401 : 400);
  }
});
