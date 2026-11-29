import {verifyTelegramInitData} from '../delivery-chat/auth.ts';
import {verifyWebStaffSession} from './web-staff-auth.ts';

const uuid = (value: unknown): value is string => typeof value === 'string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

export async function verifyDeliveryContactActor(db: any, credentials: {initData?: unknown; orderId?: unknown; requestKey?: unknown}) {
  if (typeof credentials.initData === 'string' && credentials.initData.length <= 10000) {
    if (credentials.initData.startsWith('web:')) return await verifyWebStaffSession(db, credentials.initData);
    const token = Deno.env.get('TELEGRAM_BOT_TOKEN');
    if (token) return await verifyTelegramInitData(credentials.initData, token);
  }
  if (uuid(credentials.orderId) && uuid(credentials.requestKey)) {
    const {data, error} = await db.rpc('cafe_delivery_guest_identity', {
      p_order: credentials.orderId, p_request_key: credentials.requestKey
    });
    if (!error && Number.isSafeInteger(data) && data < 0) return data as number;
  }
  throw Error('CHAT_ACCESS');
}
