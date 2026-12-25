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

const cafeCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
});

function nonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2147483647;
}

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
    const { action, locationId, from, to, initData } = body ?? {};
    if ((action !== 'companyReport' && action !== 'expenseCatalog' && (typeof locationId !== 'string' || !uuid.test(locationId))) ||
        !validDay(from) || !validDay(to) || from > to || Date.parse(to) - Date.parse(from) > 30 * 86400000) {
      return fail('Выберите кафе и период до 31 дня.', 400);
    }
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const actor = await verifyWebStaffSession(db, String(initData ?? ''));
    const expenseActions = {expenseCatalog:'catalog',expenseList:'list',expenseCreate:'create',expensePay:'pay',expenseRate:'rate',expenseRateSet:'rateSet',expenseWageCreate:'wageCreate',expenseWageCorrect:'wageCorrect',expenseFixedWageCreate:'fixedWageCreate',expenseFixedWageCorrect:'fixedWageCorrect'} as const;
    if (Object.prototype.hasOwnProperty.call(expenseActions, action)) {
      const {data,error}=await db.rpc('umma_finance_expenses',{
        p_actor:actor,p_location:action==='expenseCatalog'?null:locationId,
        p_action:expenseActions[action as keyof typeof expenseActions],
        p_data:action==='expenseList'?{from,to}:body.expense??{},
      });
      if(error?.message==='FINANCE_ACCESS')return fail('Расходы доступны только владельцу.',403);
      if(error?.message==='FINANCE_RECONCILE')return fail('Оплата и журнал не сходятся. Требуется сверка; не оплачивайте повторно.',409);
      if(error?.code==='23505'||error?.message==='FINANCE_CONFLICT')return fail('Операция уже существует или сумма изменилась. Проверьте журнал.',409);
      if(['FINANCE_INPUT','FINANCE_LOCATION'].includes(error?.message??''))return fail('Проверьте точку и данные расхода.',400);
      if(error)throw error;
      return reply({ok:true,...data});
    }
    if (action === 'companyReport') {
      const { data, error } = await db.rpc('umma_company_finance_summary', {p_actor:actor,p_from:from,p_to:to});
      if (error?.message === 'COMPANY_FINANCE_ACCESS') return fail('Финансы компании доступны только владельцу.',403);
      if (error?.message === 'COMPANY_FINANCE_PERIOD') return fail('Выберите период до 31 дня.',400);
      if (error) throw error;
      return reply({ok:true,...data});
    }
    const cashArgs = { p_actor: actor, p_location: locationId, p_day: from };
    if (action === 'saveDailyCash') {
      const { openingVnd, closingVnd, carryVnd, revision } = body;
      if (from !== to || !nonnegativeInteger(revision) || !nonnegativeInteger(openingVnd) ||
          (closingVnd !== null && !nonnegativeInteger(closingVnd)) ||
          (carryVnd !== null && !nonnegativeInteger(carryVnd))) {
        return fail('Проверьте суммы кассы и дату.', 400);
      }
      const { data, error } = await db.rpc('cafe_daily_cash_balance', {
        ...cashArgs, p_revision: revision, p_opening: openingVnd, p_closing: closingVnd, p_carry: carryVnd,
      });
      if (error?.message === 'DAILY_CASH_ACCESS') return fail('Изменять суммы кассы может только владелец.', 403);
      if (error?.message === 'DAILY_CASH_INPUT') return fail('Проверьте суммы кассы и дату.', 400);
      if (error?.message === 'DAILY_CASH_CONFLICT') return fail('Суммы уже изменились. Проверьте обновлённые данные и повторите.', 409);
      if (error) {
        console.error('Daily cash save unavailable', error);
        return fail('Не удалось сохранить суммы кассы.', 503);
      }
      return reply({ ok: true, dailyCash: data });
    }
    const [{ data, error }, cash] = await Promise.all([
      db.rpc('cafe_manager_sales', { p_actor: actor, p_location: locationId, p_from: from, p_to: to }),
      from === to && from <= cafeCalendar.format(new Date())
        ? db.rpc('cafe_daily_cash_balance', cashArgs)
        : { data: null, error: null },
    ]);
    if (error?.message === 'SALES_ACCESS') return fail('Нет доступа к продажам этого кафе.', 403);
    if (error?.message === 'SALES_PERIOD') return fail('Выберите период до 31 дня.', 400);
    if (error) throw error;
    if (cash.error) throw cash.error;
    return reply({ ok: true, ...data, dailyCash: cash.data });
  } catch (error) {
    if (error instanceof Error && /^Web (session|access)/.test(error.message)) {
      return fail('Войдите в рабочее приложение.', 401);
    }
    console.error('Sales overview unavailable', error);
    return fail('Не удалось загрузить продажи.', 503);
  }
});
