// Counter-only dishes are omitted at the server, including for outdated client bundles.
const counterOnlyIds = new Set([
 '6026b30e-040b-4999-a07f-a8dfde30ac54',
 '06d3b549-3479-4d74-a2bc-c94e5638c1d0',
 'ab7cd028-c756-46a8-8878-ae9e42b375fa',
 '54b97511-2ac5-4a28-98c7-637860b133f1',
 'e8db66e6-fd7b-4ac7-b448-8267dcaa19c4',
]);
const counterOnlySkus = new Set([
 'UMMA-CAFE-SHURPA-EXTRA-LAMB','UMMA-CAFE-SHASHLIK-LAMB-PLATE',
 'UMMA-CAFE-LYULYA-PLATE','UMMA-CAFE-GRILLED-WINGS-4-PLATE',
 'UMMA-CAFE-GRILLED-WINGS-UMMA-16',
]);
type CatalogItem = {id?:string; sku?:string; product_id?:string; productId?:string; variantOf?:string};
export const customerCatalogItem = (row:CatalogItem) =>
 ![row.id,row.product_id,row.productId,row.variantOf].some(id=>id && counterOnlyIds.has(id)) &&
 !(row.sku && counterOnlySkus.has(row.sku));
export function customerReadyCatalog(data:any) {
 if(!data || !Array.isArray(data.products))return data;
 const hiddenIds=new Set(data.products.filter((row:CatalogItem)=>!customerCatalogItem(row)).map((row:CatalogItem)=>row.id).filter(Boolean));
 return {...data,products:data.products.filter((row:CatalogItem)=>customerCatalogItem(row)&&!hiddenIds.has(row.variantOf))};
}
