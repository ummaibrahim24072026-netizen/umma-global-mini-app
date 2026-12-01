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
const fail = (error: string, status: number) => reply({ ok: false, error }, status);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function validDay(day: unknown): day is string {
  if (typeof day !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(day)) return false;
  const ms = Date.parse(day);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return fail('Неподдерживаемый запрос.', 405);
  try {
    const raw = await req.text();
    if (raw.length > 2048) return fail('Слишком большой запрос.', 413);
    let body;
    try { body = JSON.parse(raw); } catch { return fail('Проверьте данные запроса.', 400); }
    const { locationId, from, to, initData } = body ?? {};
    if (typeof locationId !== 'string' || !uuid.test(locationId) ||
        !validDay(from) || !validDay(to) || from > to || Date.parse(to) - Date.parse(from) > 30 * 86400000) {
      return fail('Выберите кафе и период до 31 дня.', 400);
    }
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const actor = await verifyWebStaffSession(db, String(initData ?? ''));
    const { data, error } = await db.rpc('cafe_manager_sales', {
      p_actor: actor, p_location: locationId, p_from: from, p_to: to,
    });
    if (error?.message === 'SALES_ACCESS') return fail('Нет доступа к продажам этого кафе.', 403);
    if (error?.message === 'SALES_PERIOD') return fail('Выберите период до 31 дня.', 400);
    if (error) throw error;
    return reply({ ok: true, ...data });
  } catch (error) {
    if (error instanceof Error && /^Web (session|access)/.test(error.message)) {
      return fail('Войдите в рабочее приложение.', 401);
    }
    console.error('Sales overview unavailable', error);
    return fail('Не удалось загрузить продажи.', 503);
  }
});
