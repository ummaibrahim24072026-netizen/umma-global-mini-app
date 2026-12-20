/* Staff alerts for new app orders and kitchen add-ons. */
(() => {
  "use strict";
  const key="umma_kitchen_ack_v1";
  let seen={};
  try { seen=JSON.parse(localStorage.getItem(key)||"{}")||{}; } catch { seen={}; }
  let orders=[],alerts=new Map(),started=false,timer=null,audio=null,lastPollingRefresh=0;
  const appOrders={known:new Set(),loaded:false};
  const kitchenOrders={known:new Set(),loaded:false};
  const proofAlerts=new Set();
  const voiceKey="umma_kitchen_order_voice";
  let voiceEnabled=true,playback=Promise.resolve();
  let counterIssues=[],counterInteracted=false;
  const issueQueued=new Set(),issueAnnounced=new Set();
  const paymentPraise="الْحَمْدُ لِلّٰهِ";
  const paymentPraiseUrl=new URL("../../assets/counter-alhamdulillah-v1.mp3",document.currentScript.src);
  const paymentVoiceUrl=new URL("../../assets/counter-payment-voice-bass-v1.mp3",document.currentScript.src);
  const paymentAudioBuffers=new Map();
  const paymentPhrase="Хвала Аллаху. Оплата принята.";
  const atPaymentCounter=()=>!document.hidden&&document.body.dataset.workspace==="pos";
  const paymentScope=()=>document.getElementById("posLocation")?.value||"";
  let paymentLocation="",paymentBaseline=0,paymentStatuses=new Map();
  const paymentNotices=new Map();
  try { voiceEnabled=localStorage.getItem(voiceKey)!=="off"; } catch {}
  const isKitchenQueue=()=>document.body.dataset.workspace==="kitchen";
  const speechEnabled=()=>isKitchenQueue()||voiceEnabled;
  const page=()=>document.getElementById("cafeKitchenPage");
  const visible=()=>page()?.hidden===false||document.getElementById("cafeWaiterPage")?.hidden===false;
  const canAnnounce=()=>!document.hidden&&(document.body.dataset.workspace==="pos"||visible()&&!page()?.classList.contains("courier-workspace"));
  const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const save=()=>{try{localStorage.setItem(key,JSON.stringify(seen));}catch{}};
  async function unlockAudio(){
    try{
      const Context=window.AudioContext||window.webkitAudioContext;
      if(!Context)return;
      if(!audio)audio=new Context();
      if(audio.state!=="running")await audio.resume();
      if(atPaymentCounter()&&audio.state==="running")void loadPaymentAudio(paymentVoiceUrl);
    }catch{}
  }
  function beep(newOrder=false,loud=false){
    try{
      if(audio?.state!=="running")return;
      const now=audio.currentTime;
      for(const [offset,frequency] of (newOrder?[[0,660],[.16,880]]:[[0,880]])){
        const tone=audio.createOscillator(),gain=audio.createGain();
        tone.frequency.value=frequency;
        gain.gain.setValueAtTime(loud ? .38 : .08,now+offset);
        gain.gain.exponentialRampToValueAtTime(.001,now+offset+.14);
        tone.connect(gain);gain.connect(audio.destination);
        tone.start(now+offset);tone.stop(now+offset+.15);
      }
    }catch{}
  }

  function speak(message,preferFemale=false,{language="ru-RU",voice=null}={}){
    return new Promise(resolve=>{
      const timeout=setTimeout(()=>resolve(false),Math.max(15000,message.length*150));
      const finish=success=>{clearTimeout(timeout);resolve(success);};
      try {
        const utterance=new window.SpeechSynthesisUtterance(message);
        utterance.lang=language;
        utterance.volume=1;
        if(voice)utterance.voice=voice;
        if(preferFemale&&!voice){
          const voices=(window.speechSynthesis.getVoices?.()||[]).filter(v=>/^ru(?:[-_]|$)/i.test(v.lang));
          const female=voices.find(v=>/female|milena|katya|irina|svetlana|tatyana|alena|anna|daria|женск/i.test(v.name));
          const natural=voices.find(v=>/google|natural|neural/i.test(v.name)&&!/male|dmitry|pavel|yuri/i.test(v.name));
          if(female||natural)utterance.voice=female||natural;
          utterance.rate=0.96;
        }
        utterance.onend=()=>finish(true);
        utterance.onerror=()=>finish(false);
        window.speechSynthesis.speak(utterance);
      } catch { finish(false); }
    });
  }

  function announce(message){
    const kitchen=isKitchenQueue();
    const counter=document.body.dataset.workspace==="pos";
    const stillOnScreen=()=>canAnnounce()&&kitchen===isKitchenQueue()&&counter===(document.body.dataset.workspace==="pos");
    playback=playback.then(async()=>{
      if(!stillOnScreen())return;
      if(kitchen&&audio?.state!=="running")await unlockAudio();
      if(!stillOnScreen()||audio?.state!=="running")return;
      beep(true,counter);
      if(!speechEnabled())return;
      await new Promise(resolve=>setTimeout(resolve,340));
      const maySpeak=()=>stillOnScreen()&&speechEnabled();
      if(maySpeak())return speak(message,counter);
    });
    return playback;
  }

  function speakCounterAlert(message){
    playback=playback.then(()=>{
      if(document.hidden||document.body.dataset.workspace!=="pos")return false;
      if(!window.speechSynthesis||!window.SpeechSynthesisUtterance)return false;
      return speak(message,true);
    });
    return playback;
  }

  function loadPaymentAudio(url){
    if(!paymentAudioBuffers.has(url)){
      const pending=fetch(url,{signal:AbortSignal.timeout(4000)})
        .then(response=>{
          if(!response.ok)throw new Error("Payment audio unavailable");
          return response.arrayBuffer();
        })
        .then(bytes=>audio.decodeAudioData(bytes))
        .catch(()=>{paymentAudioBuffers.delete(url);return null;});
      paymentAudioBuffers.set(url,pending);
    }
    return paymentAudioBuffers.get(url);
  }

  async function playPaymentAudio(url,canPlay){
    const buffer=await loadPaymentAudio(url);
    if(!buffer||!canPlay()||audio?.state!=="running")return false;
    return new Promise(resolve=>{
      try{
        const source=audio.createBufferSource();
        source.buffer=buffer;
        source.connect(audio.destination);
        source.onended=()=>{source.disconnect();resolve(true);};
        source.start();
      }catch{resolve(false);}
    });
  }

  async function playPaymentPraise(canPlay){
    if(await playPaymentAudio(paymentPraiseUrl,canPlay))return true;
    if(!canPlay())return false;
    const voices=(window.speechSynthesis?.getVoices?.()||[]).filter(v=>/^ar(?:[-_]|$)/i.test(v.lang));
    const voice=voices.find(v=>/^ar[-_]SA$/i.test(v.lang))||voices[0];
    return voice?await speak(paymentPraise,false,{language:voice.lang,voice}):false;
  }

  async function playPaymentNotice(canPlay){
    if(!canPlay()||audio?.state!=="running")return false;
    beep(true,true);
    await new Promise(resolve=>setTimeout(resolve,340));
    if(!canPlay())return false;
    if(await playPaymentAudio(paymentVoiceUrl,canPlay))return {arabicPlayed:true,russianPlayed:true};
    if(!canPlay())return false;
    const arabicPlayed=await playPaymentPraise(canPlay);
    if(!canPlay())return false;
    const russianPlayed=await speak(paymentPhrase,true);
    return {arabicPlayed,russianPlayed};
  }

  function flushPaymentNotices(){
    if(!atPaymentCounter()||audio?.state!=="running"||paymentLocation!==paymentScope())return;
    const location=paymentLocation;
    for(const [id,expires] of paymentNotices){
      paymentNotices.delete(id);
      playback=playback.then(()=>playPaymentNotice(
        ()=>atPaymentCounter()&&location===paymentScope()&&expires>=Date.now()
      ));
    }
  }

  function updateCounterPayments(next,location,requestedAt){
    if(!atPaymentCounter()||location!==paymentScope())return;
    if(location!==paymentLocation){
      paymentLocation=location;
      paymentBaseline=requestedAt;
      paymentStatuses=new Map(next.map(order=>[order.id,order.payment_status]));
      paymentNotices.clear();
      return;
    }
    const now=Date.now();
    for(const order of next){
      const previous=paymentStatuses.get(order.id);
      paymentStatuses.set(order.id,order.payment_status);
      if(order.payment_status!=="paid"||previous==="paid")continue;
      // Online orders can first become visible to the counter after payment.
      const paidAt=Date.parse(order.paid_at);
      if(previous==="pending"||(previous===undefined&&paidAt>=paymentBaseline&&paidAt>=now-60000)){
        paymentNotices.set(order.id,now+60000);
      }
    }
    for(const [id,expires] of paymentNotices)if(expires<now)paymentNotices.delete(id);
    flushPaymentNotices();
  }

  function announceCounterIssues(){
    const atCounter=()=>!document.hidden&&document.body.dataset.workspace==="pos";
    if(!atCounter()||(!counterInteracted&&!navigator.userActivation?.hasBeenActive))return;
    for(const order of counterIssues){
      const id=order.id;
      if(issueQueued.has(id)||issueAnnounced.has(id))continue;
      issueQueued.add(id);
      playback=playback.then(async()=>{
        issueQueued.delete(id);
        if(!atCounter()||!counterIssues.some(ready=>ready.id===id))return;
        issueAnnounced.add(id);
        beep(true);
        if(window.SpeechSynthesisUtterance&&window.speechSynthesis){
          await speak("Выдать заказ номер "+order.order_number+".",true);
        }
      });
    }
  }

  function updateCounterIssues(next){
    counterIssues=next;
    announceCounterIssues();
  }

  function updateIncomingOrders(){
    const kitchen=isKitchenQueue();
    const history=kitchen?kitchenOrders:appOrders;
    const counterLocation=document.body.dataset.workspace==="pos"
      ? document.getElementById("posLocation")?.value : "";
    const checkPending=order=>order.created_via==="customer"&&order.payment_status==="pending"&&["qr","bank_transfer"].includes(order.payment_method);
    if(!kitchen&&document.body.dataset.workspace==="pos")for(const order of orders){
      if(checkPending(order)&&order.hasPendingPaymentProof&&!proofAlerts.has(order.id)&&(!counterLocation||order.location_id===counterLocation)){
        proofAlerts.add(order.id);
        if(history.loaded&&canAnnounce())void announce("Проверьте оплату заказа номер "+order.order_number+".");
      }
    }
    const incoming=orders.filter(order=>{
      if(checkPending(order))return false;
      if((!kitchen&&order.created_via!=="customer")||history.known.has(order.id))return false;
      history.known.add(order.id);
      return !["completed","cancelled"].includes(order.status)
        &&(!counterLocation||order.location_id===counterLocation);
    });
    if(history.loaded&&canAnnounce()){
      incoming.sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
      for(const order of incoming){
        const items=(order.cafe_order_items||[]).map(item=>item.product_name_ru+" — "+item.quantity);
        const heading=order.order_number?"Новый заказ номер "+order.order_number:"Новый заказ";
        void announce([heading,...items].join(". ")+".");
      }
    }
    history.loaded=true;
  }

  const voice=document.getElementById("kitchenOrderVoice");
  if(voice){
    voice.checked=voiceEnabled;
    voice.disabled=!window.SpeechSynthesisUtterance||!window.speechSynthesis;
    voice.addEventListener("change",()=>{
      voiceEnabled=voice.checked;
      try { localStorage.setItem(voiceKey,voiceEnabled?"on":"off"); } catch {}
    });
  }
  function unlockOnInteraction(){
    if(canAnnounce()&&audio?.state!=="running")void unlockAudio().then(flushPaymentNotices);
    else flushPaymentNotices();
    if(document.body.dataset.workspace==="pos"){
      counterInteracted=true;
      announceCounterIssues();
    }
  }
  document.addEventListener("click",unlockOnInteraction);
  document.addEventListener("keydown",unlockOnInteraction);
  document.getElementById("counterPaymentSound")?.addEventListener("click",async event=>{
    const button=event.currentTarget,status=document.getElementById("counterPaymentSoundStatus");
    button.disabled=true;
    try{
      await unlockAudio();
      playback=playback.then(()=>playPaymentNotice(atPaymentCounter));
      const spoken=await playback;
      status.textContent=spoken?.arabicPlayed&&spoken?.russianPlayed?"Озвучка оплаты работает."
        :spoken?.russianPlayed?"Русская озвучка работает. Арабская запись не воспроизвелась."
        :spoken?.arabicPlayed?"Арабская озвучка работает. Русский голос недоступен."
        :audio?.state==="running"?"Звуковой сигнал работает. Голос недоступен на этом устройстве."
        :"Не удалось включить звук. Проверьте настройки браузера.";
    }finally{button.disabled=false;}
  });
  document.getElementById("kitchenAudioTest")?.addEventListener("click",async event=>{
    const button=event.currentTarget,status=document.getElementById("kitchenAudioStatus");
    button.disabled=true;
    try {
      await unlockAudio();
      const spoken=await announce("Проверка звука. Новый заказ номер сто. Плов — два. Айран — один.");
      status.hidden=false;
      status.textContent=audio?.state!=="running"?"Не удалось включить звук. Нажмите ещё раз."
        : !voiceEnabled?"Звуковой сигнал включён."
        : spoken?"Звуковой сигнал и озвучка включены.":"Звуковой сигнал включён. Голос недоступен на этом устройстве.";
    } finally { button.disabled=false; }
  });

  function update(next,courierWorkspace=false){
    orders=next||[];
    if(!courierWorkspace)updateIncomingOrders();
    const previous=alerts;
    const nextAlerts=new Map();
    let changed=false;
    for(const order of orders){
      if(["completed","cancelled"].includes(order.status))continue;
      const id=String(order.id),items=order.cafe_order_items||[];
      const snapshot=items.map(item=>({id:String(item.id),quantity:Number(item.quantity),name:item.product_name_ru}));
      // Pending orders are acknowledged when the kitchen accepts the order.
      if(order.status==="pending"||!Array.isArray(seen[id])||seen[id].length===0){
        seen[id]=snapshot;
        continue;
      }
      const baseline=seen[id].map(item=>typeof item==="string"?snapshot.find(line=>line.id===item)||{id:item}:item);
      seen[id]=baseline;
      const current=new Map(snapshot.map(item=>[item.id,item]));
      const known=new Map(baseline.map(item=>[item.id,item]));
      const added=snapshot.filter(item=>!known.has(item.id));
      const corrections=baseline.flatMap(item=>{
        const line=current.get(item.id);
        if(!line&&item.name)return [item.name+" · убрано"];
        if(line&&(line.quantity!==item.quantity||line.name!==item.name)){
          return [line.name+" · "+item.quantity+" → "+line.quantity];
        }
        return [];
      });
      if(added.length||corrections.length){
        const signature=JSON.stringify([added,corrections]);
        nextAlerts.set(id,{added,corrections,snapshot,signature});
        if(started&&previous.get(id)?.signature!==signature)changed=true;
      }
    }
    alerts=nextAlerts;started=true;save();
    if(changed&&page()&&!page().hidden)beep();
  }
  function notice(order){
    const entry=alerts.get(String(order.id));if(!entry)return "";
    const names=[...entry.corrections,...entry.added.map(item=>item.name+" × "+item.quantity)].map(esc).join(" · ");
    const heading=entry.corrections.length?"ИЗМЕНЁН СОСТАВ ЗАКАЗА №":"ДОЗАКАЗ К ЗАКАЗУ №";
    const confirm=entry.corrections.length?"✓ Подтвердить изменения":"✓ Принять дозаказ к приготовлению";
    return '<div class="kitchen-extra-alert"><strong>🔔 '+heading+esc(order.order_number||order.id)+'</strong><div>'+names+'</div><button type="button" data-kitchen-ack="'+esc(order.id)+'">'+confirm+'</button></div>';
  }
  document.addEventListener("click",event=>{
    const button=event.target.closest?.("[data-kitchen-ack]");
    if(!button)return;
    const id=button.getAttribute("data-kitchen-ack"),alert=alerts.get(id);
    if(!alert)return;
    seen[id]=alert.snapshot;
    alerts.delete(id);save();window.ummaKitchen?.rerender();
  });
  document.getElementById("kitchenTabletToggle")?.addEventListener("click",async event=>{
    const on=page()?.classList.toggle("kitchen-tablet-mode");
    event.currentTarget.setAttribute("aria-pressed",String(!!on));
    event.currentTarget.textContent=on?"▣ Обычный режим":"▣ Режим планшета";
    if(!isKitchenQueue()){
      await unlockAudio();
      beep();
    }
  });
  function start(){
    if(isKitchenQueue())unlockOnInteraction();
    if(timer)return;
    timer=window.setInterval(()=>{
      if(document.hidden||!visible())return;
      // Realtime invalidations refresh the staff workspace immediately. Keep a
      // faster fallback whenever the subscription is missing or disconnected.
      if(window.ummaFulfillmentRealtime?.ready()&&Date.now()-lastPollingRefresh<6000)return;
      lastPollingRefresh=Date.now();
      window.ummaKitchen?.refresh({silent:true});
    },2000);
  }
  const refreshVisible=()=>{if(!document.hidden&&visible())window.ummaKitchen?.refresh({silent:true});};
  document.addEventListener("umma:cafe-events",refreshVisible);document.addEventListener("visibilitychange",refreshVisible);window.addEventListener("online",refreshVisible);
  window.ummaKitchenLive={update,notice,start,updateCounterIssues,speakCounterAlert,updateCounterPayments};
})();
