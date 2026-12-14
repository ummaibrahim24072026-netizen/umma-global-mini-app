// Quote pricing prototype. Server-only: accept confirmed Green costs, never a browser-supplied markup.
// COD fee is only the separately charged Green component; pass zero if already included in greenFeeVnd.
// Current default 15%; future overrides must come from authenticated owner settings.
// This module is not yet connected to the production checkout.
export const DEFAULT_GREEN_MARKUP_BPS = 1500;

export function calculateGreenDeliveryPrice(greenFeeVnd: number, codFeeVnd: number = 0, markupBps: number = DEFAULT_GREEN_MARKUP_BPS){
 const max=2147483647;
 for(const amount of [greenFeeVnd,codFeeVnd]){
  if(!Number.isSafeInteger(amount)||amount<0||amount>max)throw new RangeError("Invalid delivery cost");
 }
 if(!Number.isSafeInteger(markupBps)||markupBps<0||markupBps>10000)throw new RangeError("Invalid delivery markup");
 const cost=greenFeeVnd+codFeeVnd;
 // VND integer arithmetic: round half up to one dong, never use a floating percentage.
 const markupVnd=Number((BigInt(cost)*BigInt(markupBps)+5000n)/10000n);
 const customerDeliveryFeeVnd=cost+markupVnd;
 if(customerDeliveryFeeVnd>max)throw new RangeError("Delivery amount exceeds supported range");
 return {greenFeeVnd,codFeeVnd,costVnd:cost,markupBps,markupVnd,customerDeliveryFeeVnd};
}
