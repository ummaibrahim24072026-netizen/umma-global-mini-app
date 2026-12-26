import { createClient } from "https://esm.sh/@supabase/supabase-js@2.99.1";
import {customerCatalogItem} from "../_shared/cafe-customer-catalog.ts";
import {verifyCatalogStaff} from "../_shared/cafe-catalog-staff-auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function respond(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "GET" && req.method !== "POST") return respond({ ok: false, error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    console.error("Menu endpoint is missing server configuration");
    return respond({ ok: false, error: "Server configuration error" }, 500);
  }

  try {
    const supabase = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const staffView=req.method==="POST";
    let readyLocation="";
    if(staffView){
      try{
        const raw=await req.text();
        if(raw.length>16000)return respond({ok:false,error:"Request too large"},413);
        const body=JSON.parse(raw);
        if(body.action!=="staffCatalog")return respond({ok:false,error:"Unknown action"},400);
        await verifyCatalogStaff(supabase,body.initData,Deno.env.get("TELEGRAM_BOT_TOKEN")||"");
        readyLocation=typeof body.locationId==="string"?body.locationId:"";
      }catch{return respond({ok:false,error:"Staff access denied"},401);}
    }
    const [{ data: products, error: productError }, { data: locations, error: locationError }, { data: staffAssignments, error: staffError }, { data: inventory, error: inventoryError }, { data: runtimeSettings, error: settingsError }] = await Promise.all([
      supabase
        .from("products")
        .select("id, name_ru, name_vi, name_en, description_ru, description_vi, description_en, price_vnd, weight_value, weight_unit, image_url, sku, catalog_preview")
        .eq("product_type", "cafe")
        .eq("is_active", true)
        .order("sort_order", { ascending: true }),
      supabase
        .from("locations")
        .select("id, name, address, city, country, latitude, longitude, delivery_zone, ready_stock_enabled, cafe_stock_checks_paused")
        .eq("location_type", "cafe")
        .eq("is_active", true)
        .order("name", { ascending: true }),
      supabase
        .from("cafe_staff")
        .select("location_id")
        .eq("is_active", true),
      supabase
        .from("inventory")
        .select("product_id,location_id,quantity,reserved_quantity,price_vnd,is_available,ready_stock_confirmed,ready_stock_state"),
      supabase
        .from("umma_runtime_settings")
        .select("inventory_control_enabled,cafe_reset_epoch")
        .eq("id", true)
        .maybeSingle(),
    ]);

    if (productError || locationError || staffError || inventoryError || settingsError) {
      console.error("Menu lookup failed", productError?.message, locationError?.message, staffError?.message, inventoryError?.message);
      return respond({ ok: false, error: "Could not load cafe menu" }, 500);
    }

    const staffedLocationIds = new Set((staffAssignments ?? []).map((item) => item.location_id));
    const availableLocations = (locations ?? [])
      .filter((item) => staffedLocationIds.has(item.id))
      .map((item) => ({
        ...item,
        ready_stock_enabled: item.ready_stock_enabled && !item.cafe_stock_checks_paused,
      }));

    const [assortment,ready] = await Promise.all([Promise.all(availableLocations.map(async ({id}) => {
      const {data, error} = await supabase.rpc("cafe_assortment_catalog", {p_location:id});
      if (error) throw error;
      return [id, data] as [string, any];
    })),staffView&&availableLocations.some(loc=>loc.id===readyLocation)?supabase.rpc("cafe_ready_catalog",{p_location:readyLocation}):Promise.resolve(null)]);
    const menuProducts=staffView?(products??[]):(products??[]).filter(customerCatalogItem);
    const visibleIds=new Set(menuProducts.map(p=>p.id));
    const menuInventory=staffView?(inventory??[]):(inventory??[]).filter(row=>visibleIds.has(row.product_id));
    const menuAssortment=staffView?assortment:assortment.map(([id,rows])=>[id,Array.isArray(rows)?rows.filter(row=>visibleIds.has(row.id)):[]] as [string,any]);
    return respond({
      ok: true,
      ...(staffView&&ready?.data?.ok?{readyCatalog:ready.data,readyLocation}:{}),
      assortment: Object.fromEntries(menuAssortment),
      currency: "VND",
      cafeResetEpoch: runtimeSettings?.cafe_reset_epoch,
      products: menuProducts,
      inventory: menuInventory,
      inventoryControlEnabled: runtimeSettings?.inventory_control_enabled === true,
      locations: availableLocations,
      location: availableLocations.find((item) => item.name.toLowerCase().includes("halal umma")) ?? availableLocations[0] ?? null,
    });
  } catch (error) {
    console.error("Cafe menu failed", error);
    return respond({ ok: false, error: "Could not load cafe menu" }, 500);
  }
});
