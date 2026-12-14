// Isolated preflight prototype. No network, secrets, production orders or database writes.
// Internal mock contract only: not the Green SM API. In-memory idempotency is not production-safe.
function createMockGreen({now=()=>Date.now(), feeVnd=25000}={}) {
  if (!Number.isSafeInteger(feeVnd)||feeVnd<0) throw Error("Invalid mock fee");
  const quotes=new Map(), jobs=new Map();
  const stages=["booked","assigned","arrived","picked_up","delivered"];
  let seq=0;
  return {
    mode:"mock",
    quote(orderId) {
      if(typeof orderId!=="string"||!orderId.trim()) throw Error("Order ID required");
      const q={quoteId:`mock-q-${++seq}`,orderId,feeVnd,expiresAt:now()+300000};
      quotes.set(q.quoteId,q);return {...q};
    },
    book({orderId,quoteId,paymentStatus,kitchenStatus,orderType,preorderWaiting=false,chargedDeliveryFeeVnd}) {
      if(orderType!=="delivery"||paymentStatus!=="paid"||kitchenStatus!=="ready"||preorderWaiting)throw Error("Not eligible");
      const q=quotes.get(quoteId);
      if(!q||q.orderId!==orderId||q.feeVnd!==chargedDeliveryFeeVnd)throw Error("Quote mismatch");
      if(jobs.has(orderId)){const j=jobs.get(orderId);if(j.quoteId!==quoteId)throw Error("Existing booking: reconcile first");return {...j};}
      if(now()>=q.expiresAt)throw Error("Quote expired");
      const j={orderId,quoteId,bookingId:`mock-b-${++seq}`,stage:"booked",feeVnd:q.feeVnd};
      jobs.set(orderId,j);return {...j};
    },
    advance(orderId,stage) {
      const j=jobs.get(orderId);if(!j)throw Error("Booking not found");
      const a=stages.indexOf(j.stage),b=stages.indexOf(stage);
      if(b<0||b>a+1)throw Error("Invalid stage");
      if(b===a+1)j.stage=stage;
      return {...j};
    }
  };
}

function runSelfTest() {
  let time=0;const p=createMockGreen({now:()=>time});
  const check=(x,m)=>{if(!x)throw Error(m)};
  const reject=(f)=>{let denied=false;try{f()}catch{denied=true}check(denied,"Expected rejection")};
  const q=p.quote("synthetic-1");
  const input={orderId:q.orderId,quoteId:q.quoteId,paymentStatus:"paid",kitchenStatus:"ready",orderType:"delivery",chargedDeliveryFeeVnd:q.feeVnd};
  reject(()=>p.book({...input,paymentStatus:"pending"}));
  reject(()=>p.book({...input,kitchenStatus:"preparing"}));
  reject(()=>p.book({...input,orderType:"pickup"}));
  reject(()=>p.book({...input,preorderWaiting:true}));
  reject(()=>p.book({...input,chargedDeliveryFeeVnd:1}));
  reject(()=>p.book({...input,orderId:"synthetic-2"}));
  const a=p.book(input),b=p.book(input);check(a.bookingId===b.bookingId,"Duplicate booking");
  const another=p.quote(q.orderId);reject(()=>p.book({...input,quoteId:another.quoteId}));
  reject(()=>p.advance(q.orderId,"delivered"));
  for(const s of ["assigned","arrived","picked_up","delivered"])p.advance(q.orderId,s);
  check(p.advance(q.orderId,"booked").stage==="delivered","Late event regressed delivery");
  check(p.advance(q.orderId,"delivered").stage==="delivered","Repeated delivery changed state");
  const expired=p.quote("synthetic-3");time=expired.expiresAt;reject(()=>p.book({...input,orderId:expired.orderId,quoteId:expired.quoteId}));
  check(p.book(input).bookingId===a.bookingId,"Retry after quote expiry duplicated booking");
  return "PASS: mock quote, payment and readiness guards, fee/order mismatch, idempotency, stage order, late events, expiry";
}

console.log(runSelfTest());
