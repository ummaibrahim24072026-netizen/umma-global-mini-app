import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.99.1';
import {verifyWebStaffSession} from '../_shared/web-staff-auth.ts';

const headers={
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Headers':'content-type',
  'Access-Control-Allow-Methods':'POST,OPTIONS',
  'Cache-Control':'no-store',
  'Content-Type':'application/json; charset=utf-8',
};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{headers,status});
const actions=new Set(['catalog','list','kitchenList','create','start','ready','issue','cancel','pay','payer']);
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{headers,status:204});
  if(req.method!=='POST')return reply({ok:false,error:'Запрос недоступен'},405);
  let body;
  try{
    const raw=await req.text();
    if(raw.length>16000)return reply({ok:false,error:'Слишком много данных'},413);
    body=JSON.parse(raw);
  }catch{
    return reply({ok:false,error:'Проверьте данные операции'},400);
  }
  if(!body||!actions.has(body.action)||typeof body.locationId!=='string'||!uuid.test(body.locationId)){
    return reply({ok:false,error:'Выберите кафе и действие'},400);
  }
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{
    auth:{persistSession:false,autoRefreshToken:false}
  });
  let actor;
  try{
    actor=await verifyWebStaffSession(db,typeof body.initData==='string'?body.initData:'');
  }catch{
    return reply({ok:false,error:'Войдите в рабочий кабинет снова'},401);
  }
  const {initData,action,locationId,...data}=body;
  const {data:result,error}=await db.rpc('cafe_counter_issue',{
    p_actor:actor,p_location:locationId,p_action:action,p_data:data
  });
  if(error){
    if(error.code==='P0001'){
      const status=error.message==='Доступ запрещён'?403:409;
      return reply({ok:false,error:error.message},status);
    }
    if(['22P02','22007','22008','22003'].includes(error.code)){
      return reply({ok:false,error:'Проверьте дату, сумму или количество'},400);
    }
    console.error('cafe-counter-issues operation failed',action,error.code);
    return reply({ok:false,error:'Не удалось сохранить или загрузить данные. Повторите запрос.'},500);
  }
  return reply({ok:true,...result});
});
