import { createClient } from "npm:@supabase/supabase-js@2.99.1";
import { verifyWebStaffSession } from "../_shared/web-staff-auth.ts";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"POST,OPTIONS","Access-Control-Allow-Headers":"content-type,x-umma-staff","Cache-Control":"no-store"};
const json=(v:unknown,status=200)=>Response.json(v,{status,headers});
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const kinds=new Set(["prep","dough","filling","forming","cooking","portion","other"]);
const units=new Set(["kg","g","l","ml","pcs","portion"]);
const states=new Set(["raw","clean","prepared","neutral"]);
const hasPrepState=(item:{source:string,name:string})=>item.source==="stock"&&/лук|морков|картоф|св[её]кл|капуст|огур|помидор|чеснок|перец болгар|укроп|тыкв/i.test(item.name);
const positive=(v:unknown,max=1000000)=>typeof v==="number"&&Number.isFinite(v)&&v>0&&v<=max;
const txt=(v:unknown,max:number)=>typeof v==="string"&&v.trim().length>0&&v.trim().length<=max;
const isMass=(u:string)=>["kg","g"].includes(u),isVolume=(u:string)=>["l","ml"].includes(u);
const validDensity=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=0.1&&v<=5;
const allowedUnits=(base:string,name:string)=>isMass(base)?["g","kg"]:isVolume(base)?["ml","g","l","kg"]:base==="pcs"&&/вода.*19\s*л/i.test(name)?["ml","l","pcs"]:[base];
function baseQuantity(n:number,unit:string,base:string,name:string,density:number|null):number {
 if(unit===base)return n;
 if(base==="pcs"&&/вода.*19\s*л/i.test(name))return unit==="l"?n/19:n/19000;
 let q=n*(["kg","l"].includes(unit)?1000:1);
 if(isMass(unit)!==isMass(base)){if(!validDensity(density))return NaN;q=isMass(unit)?q/density:q*density;}
 return q/(["kg","l"].includes(base)?1000:1);
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return json({ok:false,error:"Метод не поддерживается"},405);
 const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
 try {
  let actor:number;
  try{actor=await verifyWebStaffSession(db,req.headers.get("x-umma-staff")||"");}catch{return json({ok:false,error:"Войдите в рабочий кабинет заново"},401);}
  if(Number(req.headers.get("content-length"))>50000)return json({ok:false,error:"Слишком много данных"},413);
  const raw=await req.text();if(raw.length>50000)return json({ok:false,error:"Слишком много данных"},413);
  let b:any;try{b=JSON.parse(raw);}catch{return json({ok:false,error:"Некорректный запрос"},400);}
  if(!b||typeof b.locationId!=="string"||!uuid.test(b.locationId))return json({ok:false,error:"Выберите кафе"},400);
  const access=await db.rpc("cafe_recipe_measurement_access",{p_actor:actor,p_location:b.locationId});
  if(access.error){console.error("measurement access",access.error.code);return json({ok:false,error:"Не удалось проверить доступ"},503);}
  if(!["owner","manager","kitchen"].includes(access.data))return json({ok:false,error:"Нет доступа к техкартам этого кафе"},403);
  async function ingredientCatalog(){
   const q=await db.rpc("cafe_recipe_ingredient_catalog",{p_actor:actor,p_location:b.locationId});
   if(q.error)throw q.error;
   return (q.data||[]) as Array<{id:string,name:string,base_unit:string,image_url:string|null,source:string}>;
  }
  if(b.action==="catalog"){
   const catalog=await ingredientCatalog();
   if(!catalog.some(c=>isVolume(c.base_unit)))return json({ok:true,data:catalog});
   const previous=await db.from("cafe_recipe_measurements").select("inputs").eq("location_id",b.locationId).order("created_at",{ascending:false}).limit(100);
   if(previous.error)throw previous.error;
   const known=new Map<string,number>();
   for(const row of previous.data||[])for(const input of row.inputs||[]){
    const key=input.source+":"+input.sourceId;
    if(validDensity(input.densityGml)&&!known.has(key))known.set(key,input.densityGml);
   }
   return json({ok:true,data:catalog.map(c=>({...c,density_g_ml:isVolume(c.base_unit)?known.get(c.source+":"+c.id)??null:null}))});
  }
  if(b.action==="list"){
   const q=await db.from("cafe_recipe_measurements").select("*").eq("location_id",b.locationId).order("created_at",{ascending:false}).limit(100);
   if(q.error)throw q.error;
   return json({ok:true,data:q.data});
  }

  if(b.action==="savePilafYield"){
   const d=b.draft;
   if(!d||typeof d.id!=="string"||!uuid.test(d.id)||!Number.isInteger(d.revision)||d.revision<0||typeof d.finish!=="boolean")return json({ok:false,error:"Некорректная партия"},400);
   const get=await db.from("cafe_recipe_measurements").select("*").eq("id",d.id).eq("location_id",b.locationId).maybeSingle();
   if(get.error)throw get.error;
   const r=get.data;
   if(!r||!["portion","cooking"].includes(r.kind)||!/^плов с мясом ягн[её]нка(?: — партия)?$/i.test(r.name))return json({ok:false,error:"Партия плова не найдена"},404);
   const nonneg=(v:unknown,max=100000000):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=max;
   const optional=(v:unknown)=>v===null||nonneg(v);
   if(!["weight","portions"].includes(d.meatMethod)||!["weight","reconcile"].includes(d.riceMethod)||!optional(d.meatValue)||!optional(d.riceValue)||!optional(d.rawMeatG)||!["full","half","staffG","wasteG","remainingG"].every(k=>optional(d.reconcile?.[k]))||d.meatMethod==="portions"&&d.meatValue!==null&&(!Number.isInteger(d.meatValue)||d.meatValue>1000000))
    return json({ok:false,error:"Проверьте значения выхода: числа не могут быть отрицательными"},400);
   const rec=d.reconcile;
   if(["full","half"].some(k=>rec[k]!==null&&(!Number.isInteger(rec[k])||rec[k]>1000000)))return json({ok:false,error:"Количество проданных порций должно быть целым"},400);
   const meatG=d.meatValue===null?null:d.meatValue*(d.meatMethod==="portions"?50:1);
   const riceG=d.riceMethod==="weight"?d.riceValue:Object.values(rec).some(v=>v===null)?null:rec.full*300+rec.half*150+rec.staffG+rec.wasteG+rec.remainingG;
   if(meatG!==null&&!nonneg(meatG)||riceG!==null&&!nonneg(riceG))return json({ok:false,error:"Слишком большой вес"},400);
   const portions=meatG===null||riceG===null?null:Math.min(Math.floor(meatG/50),Math.floor(riceG/300));
   if(d.finish&&(!(portions!>0)||!["portion","g","kg"].includes(r.output_unit)))return json({ok:false,error:"Для завершения нужен известный положительный выход мяса и рисовой части"},400);
   const detail={revision:d.revision+1,meatMethod:d.meatMethod,meatValue:d.meatValue,riceMethod:d.riceMethod,riceValue:d.riceValue,rawMeatG:d.rawMeatG,reconcile:{full:rec.full,half:rec.half,staffG:rec.staffG,wasteG:rec.wasteG,remainingG:rec.remainingG},meatG,riceG,portions,finished:d.finish};
   if(r.pilaf_yield?.revision===detail.revision&&JSON.stringify(Object.keys(detail).map(k=>k==="reconcile"?Object.values(detail.reconcile):detail[k as keyof typeof detail]))===JSON.stringify(Object.keys(detail).map(k=>k==="reconcile"?Object.keys(detail.reconcile).map(x=>r.pilaf_yield.reconcile[x]):r.pilaf_yield[k])))return json({ok:true,data:r});
   if(r.output_quantity!==null||Number(r.pilaf_yield?.revision??0)!==d.revision)return json({ok:false,error:"Партия уже обновлена. Откройте её заново."},409);
   const values={pilaf_yield:detail,...(d.finish?{output_quantity:r.output_unit==="portion"?portions:r.output_unit==="kg"?(meatG!+riceG!)/1000:meatG!+riceG!,output_weight_g:meatG!+riceG!}:{})};
   let update=db.from("cafe_recipe_measurements").update(values).eq("id",r.id).eq("location_id",b.locationId).is("output_quantity",null);
   update=r.pilaf_yield===null?update.is("pilaf_yield",null):update.eq("pilaf_yield->>revision",String(d.revision));
   const saved=await update.select("*").maybeSingle();
   if(saved.error)throw saved.error;
   if(!saved.data)return json({ok:false,error:"Партия была изменена. Обновите список."},409);
   return json({ok:true,data:saved.data});
  }
  if(b.action!=="save")return json({ok:false,error:"Неизвестное действие"},400);
  const d=b.draft;
  if(!d||typeof d.id!=="string"||!uuid.test(d.id)||!kinds.has(d.kind)||!txt(d.name,160)||!(positive(d.outputQuantity)||(["cooking","portion"].includes(d.kind)&&d.outputQuantity===null)||(d.kind==="prep"&&d.outputQuantity===0))||!units.has(d.outputUnit)||(d.outputWeightG!=null&&!positive(d.outputWeightG,100000000))||!Array.isArray(d.inputs)||d.inputs.length<1||d.inputs.length>50||typeof d.notes!=="string"||d.notes.length>1500)
   return json({ok:false,error:"Заполните название, состав и фактический выход"},400);
  const catalog=await ingredientCatalog();

  const inputs=[];
  for(const i of d.inputs){
   if(!i||!txt(i.name,160)||!positive(i.quantity)||!units.has(i.unit)||!states.has(i.state))return json({ok:false,error:"Проверьте количество и единицу каждого ингредиента"},400);
   const item=catalog.find(c=>c.id===i.sourceId&&c.source===i.source);
   if(!item)return json({ok:false,error:"Выберите каждый ингредиент из проведённых приходов или сохранённых заготовок"},400);
   if(!allowedUnits(item.base_unit,item.name).includes(i.unit))return json({ok:false,error:"Единица измерения не соответствует складской позиции: "+item.name},400);
   if(d.kind==="prep"&&item.source!=="stock")return json({ok:false,error:"Для очистки выберите исходное сырьё со склада"},400);
   if(item.source==="stock"&&i.state==="clean"&&!hasPrepState(item)&&!/очищенн(ый|ая|ое|ые)|нетто/i.test(item.name.replace(/неочищенн\w*/gi,"")))return json({ok:false,error:"Сначала сохраните замер очистки для "+item.name+" и выберите очищенную заготовку"},400);
   const density=i.densityGml??null;
   if(density!==null&&(!isVolume(item.base_unit)||!validDensity(density)))return json({ok:false,error:"Неверная плотность (г/мл): "+item.name},400);
   const converted=baseQuantity(i.quantity,i.unit,item.base_unit,item.name,density);
   if(!Number.isFinite(converted)||converted<=0)return json({ok:false,error:"Укажите плотность продукта в г/мл: "+item.name},400);
   inputs.push({name:item.name,quantity:i.quantity,unit:i.unit,state:i.state,source:item.source,sourceId:item.id,baseUnit:item.base_unit,baseQuantity:converted,densityGml:density});
  }
  let prepBreakdown:null|{wasteG:number,spoilageG:number,wasteMethod:string,spoilageReason:string,trimmings:Array<{name:string,quantityG:number}>}=null;
  if(d.kind==="prep"){
   const grams=(v:number,u:string)=>u==="kg"?v*1000:u==="g"?v:NaN;
   const input=inputs[0],gross=grams(input.quantity,input.unit),net=grams(d.outputQuantity,d.outputUnit);
   if(inputs.length!==1||input.state!=="raw"||!Number.isFinite(gross)||!Number.isFinite(net)||net>gross||net<0)return json({ok:false,error:"Для обработки укажите одно исходное сырьё, вес до и после (г или кг)"},400);
   const p=d.prepBreakdown;
   const nonnegative=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=1000000000;
   if(!p||!nonnegative(p.wasteG)||!nonnegative(p.spoilageG)||!["calculated","weighed"].includes(p.wasteMethod)||typeof p.spoilageReason!=="string"||p.spoilageReason.length>500||!Array.isArray(p.trimmings)||p.trimmings.length>20)
    return json({ok:false,error:"Заполните раздельный учёт отходов (обновите приложение при необходимости)"},400);
   if(p.spoilageG>0&&!p.spoilageReason.trim())return json({ok:false,error:"Укажите причину порчи"},400);
   const trimmings:Array<{name:string,quantityG:number}>=[];
   for(const t of p.trimmings){
    if(!t||!txt(t.name,160)||!positive(t.quantityG,1000000000))return json({ok:false,error:"Укажите название и вес каждой пригодной обрезки"},400);
    trimmings.push({name:t.name.trim(),quantityG:t.quantityG});
   }
   const trimTotal=trimmings.reduce((sum,t)=>sum+t.quantityG,0);
   const difference=gross-net-p.wasteG-p.spoilageG-trimTotal;
   if(net+p.spoilageG+trimTotal>gross+0.0000001||Math.abs(difference)>(p.wasteMethod==="calculated"?0.001:1)+0.0000001)return json({ok:false,error:"Не сходится баланс массы. Проверьте чистый выход, отходы, обрезки и порчу"},400);
   prepBreakdown={wasteG:p.wasteG,spoilageG:p.spoilageG,wasteMethod:p.wasteMethod,spoilageReason:p.spoilageReason.trim(),trimmings};

  }
  const row={id:d.id,location_id:b.locationId,actor_id:actor,kind:d.kind,name:d.name.trim(),output_quantity:d.outputQuantity,output_unit:d.outputUnit,output_weight_g:d.outputWeightG??null,inputs,notes:d.notes.trim(),prep_breakdown:prepBreakdown};
  const saved=await db.from("cafe_recipe_measurements").insert(row).select("*").single();
  if(saved.error?.code==="23505"){
   const previous=await db.from("cafe_recipe_measurements").select("*").eq("id",d.id).eq("location_id",b.locationId).eq("actor_id",actor).maybeSingle();
   if(previous.error||!previous.data)return json({ok:false,error:"Номер замера уже занят"},409);
   const p=previous.data;const prior=p.prep_breakdown;const sameBreakdown=prepBreakdown===null?prior==null:prior!=null&&prior.wasteG===prepBreakdown.wasteG&&prior.spoilageG===prepBreakdown.spoilageG&&prior.wasteMethod===prepBreakdown.wasteMethod&&prior.spoilageReason===prepBreakdown.spoilageReason&&Array.isArray(prior.trimmings)&&prior.trimmings.length===prepBreakdown.trimmings.length&&prior.trimmings.every((t:any,i:number)=>t.name===prepBreakdown!.trimmings[i].name&&t.quantityG===prepBreakdown!.trimmings[i].quantityG);
   const same=sameBreakdown&&p.name===row.name&&p.kind===row.kind&&(p.output_quantity==null?null:Number(p.output_quantity))===row.output_quantity&&p.output_unit===row.output_unit&&(p.output_weight_g==null?null:Number(p.output_weight_g))===row.output_weight_g&&p.notes===row.notes&&p.inputs.length===inputs.length&&p.inputs.every((x:any,i:number)=>x.name===inputs[i].name&&x.quantity===inputs[i].quantity&&x.unit===inputs[i].unit&&x.state===inputs[i].state&&x.source===inputs[i].source&&x.sourceId===inputs[i].sourceId&&(x.densityGml??null)===inputs[i].densityGml&&(x.baseUnit==null||x.baseUnit===inputs[i].baseUnit&&Math.abs(x.baseQuantity-inputs[i].baseQuantity)<1e-9));
   if(same)return json({ok:true,data:p});
   if(p.output_quantity==null&&["cooking","portion"].includes(p.kind)&&p.kind===row.kind){
    if(p.pilaf_yield&&row.output_quantity!==null)return json({ok:false,error:"Завершите выход плова через отдельную карточку партии"},409);
    const updated=await db.from("cafe_recipe_measurements").update({name:row.name,output_quantity:row.output_quantity,output_unit:row.output_unit,output_weight_g:row.output_weight_g,inputs:row.inputs,notes:row.notes}).eq("id",row.id).eq("location_id",row.location_id).eq("actor_id",actor).is("output_quantity",null).select("*").maybeSingle();
    if(updated.error)throw updated.error;
    if(updated.data)return json({ok:true,data:updated.data});
   }
   return json({ok:false,error:"Этот замер уже сохранён. Создайте новый замер для исправления."},409);
  }
  if(saved.error)throw saved.error;
  return json({ok:true,data:saved.data},201);
 } catch(e){console.error("recipe measurements",e instanceof Error?e.name:"database error");return json({ok:false,error:"Не удалось сохранить или загрузить замер. Повторите попытку."},503);}
});
