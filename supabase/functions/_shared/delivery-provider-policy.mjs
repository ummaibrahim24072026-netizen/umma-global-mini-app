// Internal provider-neutral contract. Preparation only; not wired to production.
// A provider adapter must normalize documented, verified response fields.
// No assumed Green endpoints, no secrets, no automatic live booking.
export function deliveryPolicy(env){
 const provider=env.DELIVERY_PROVIDER||'manual';
 if(!['manual','allingo','green_direct'].includes(provider))throw Error('INVALID_PROVIDER');
 const mode=env.DELIVERY_MODE||'manual';
 if(!['manual','sandbox','live'].includes(mode))throw Error('INVALID_MODE');
 if(provider==='manual'||mode==='manual')return {provider:'manual',mode:'manual',booking:false};
 if(provider==='green_direct'&&env.GREEN_DIRECT_CONTRACT_VERIFIED!=='true')throw Error('GREEN_CONTRACT_REQUIRED');
 if(mode==='live'&&env.DELIVERY_LIVE_APPROVED!=='true')throw Error('LIVE_APPROVAL_REQUIRED');
 if(mode==='live'&&(!env.GREEN_CARRIER_CODE||!env.GREEN_SERVICE_CODE))throw Error('GREEN_SERVICE_REQUIRED');
 return {provider,mode,carrierCode:env.GREEN_CARRIER_CODE,serviceCode:env.GREEN_SERVICE_CODE,booking:mode==='live'&&env.DELIVERY_BOOKING_ENABLED==='true'};
}
const whole=(n,max=100000000)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
export function priceDelivery({deliveryCostVnd,codCostVnd=0,platformCostVnd=0,codEnabled=false}){
 if(![deliveryCostVnd,codCostVnd,platformCostVnd].every(n=>whole(n)))throw Error('INVALID_COST');
 if(codCostVnd&&!codEnabled)throw Error('COD_DISABLED');
 const costs={deliveryCostVnd,codCostVnd,platformCostVnd};
 const markupVnd=Object.values(costs).reduce((sum,n)=>sum+Math.floor((n*15+50)/100),0);
 const costVnd=Object.values(costs).reduce((a,b)=>a+b,0);
 return {...costs,costVnd,markupBps:1500,markupVnd,customerFeeVnd:costVnd+markupVnd};
}
export function validateQuote(q,request,policy,now=Date.now()){
 if(!q||!request||policy.mode==='manual')throw Error('QUOTE_REQUIRED');
 if(q.provider!==policy.provider||q.mode!==policy.mode||q.requestKey!==request.requestKey||q.destinationFingerprint!==request.destinationFingerprint||q.locationId!==request.locationId)throw Error('QUOTE_MISMATCH');
 if(q.currency!=='VND'||!Number.isFinite(q.expiresAt)||q.expiresAt<=now||typeof q.quoteId!=='string'||!q.quoteId.trim())throw Error('INVALID_OR_EXPIRED_QUOTE');
 if(policy.mode==='live'&&(q.simulated!==false||q.carrierCode!==policy.carrierCode||q.serviceCode!==policy.serviceCode))throw Error('NOT_VERIFIED_GREEN');
 if(policy.mode==='sandbox'&&q.simulated!==true)throw Error('SANDBOX_REQUIRED');
 if(!whole(q.deliveryCostVnd)||q.deliveryCostVnd===0)throw Error('INVALID_COST');
 if(q.codCostVnd===undefined||q.platformCostVnd===undefined)throw Error('COST_BREAKDOWN_REQUIRED');
 return {...q,...priceDelivery({deliveryCostVnd:q.deliveryCostVnd,codCostVnd:q.codCostVnd,platformCostVnd:q.platformCostVnd,codEnabled:request.codEnabled===true})};
}
export function bookingEligibility(order,quote,policy,now=Date.now()){
 if(!policy.booking||policy.mode!=='live'||quote?.mode!=='live'||quote.simulated!==false)throw Error('BOOKING_DISABLED');
 if(order.orderType!=='delivery'||order.paymentStatus!=='paid'||order.status!=='ready'||order.preorderWaiting||order.bookingId)throw Error('ORDER_NOT_ELIGIBLE');
 if(quote.provider!==policy.provider||quote.carrierCode!==policy.carrierCode||quote.serviceCode!==policy.serviceCode||quote.orderId!==order.id||quote.requestKey!==order.requestKey||quote.destinationFingerprint!==order.destinationFingerprint||quote.customerFeeVnd!==order.deliveryFeeVnd||quote.expiresAt<=now)throw Error('BOOKING_RECONCILE_REQUIRED');
 // This is a guard, not idempotent dispatch. Persist a unique booking attempt
 // atomically BEFORE sending a request; reconcile ambiguous responses before retry.
 return {orderId:order.id,idempotencyKey:'umma-delivery:'+order.id,quoteId:quote.quoteId};
}
