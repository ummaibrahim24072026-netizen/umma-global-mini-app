import {verifyTelegramInitData} from '../delivery-chat/auth.ts';
import {sha256} from './web-staff-auth.ts';

export async function assortmentClient(credentials: {initData?: unknown; guestToken?: unknown}) {
 const {initData,guestToken}=credentials;
 if(typeof initData==='string'&&initData.length>0&&initData.length<=10000){
  const botToken=Deno.env.get('TELEGRAM_BOT_TOKEN');
  if(!botToken)throw Error('ASSORTMENT_ACCESS');
  const actor=await verifyTelegramInitData(initData,botToken);
  return {actor,key:'tg:'+actor};
 }
 if(typeof guestToken==='string'&&/^[a-f0-9]{64}$/.test(guestToken))
  return {actor:null,key:'web:'+await sha256(guestToken)};
 throw Error('ASSORTMENT_ACCESS');
}
