import {verifyWebStaffSession} from './web-staff-auth.ts';
import {verifyTelegramInitData} from '../cafe-kiosk/auth.ts';
// Menu data is read only; a valid current staff account is required for the full counter catalog.
export async function verifyCatalogStaff(db:any, credential:string, botToken:string) {
 if(typeof credential!=='string'||!credential||credential.length>12000)throw Error('Invalid staff session');
 const actor=credential.startsWith('web:')?await verifyWebStaffSession(db,credential):await verifyTelegramInitData(credential,botToken);
 const {data:user,error}=await db.from('telegram_users').select('role,is_active').eq('telegram_id',actor).maybeSingle();
 if(error||!user?.is_active)throw Error('Staff session revoked');
 if(user.role==='super_admin')return actor;
 if(!['admin','employee'].includes(user.role))throw Error('Staff access denied');
 const {data:assignments,error:staffError}=await db.from('cafe_staff').select('staff_role').eq('telegram_id',actor).eq('is_active',true);
 if(staffError||!assignments?.some((s:any)=>['kitchen','manager','cashier','waiter'].includes(s.staff_role)))throw Error('Staff access denied');
 return actor;
}
