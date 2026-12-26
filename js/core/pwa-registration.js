(() => {
  if (!('serviceWorker' in navigator)) return;
  const worker = new URL('umma-menu-sw.js', document.baseURI);
  let registration, lastUpdate=0;
  navigator.serviceWorker.register(worker, { updateViaCache: 'none' }).then(value=>{registration=value;lastUpdate=Date.now();}).catch(error => {
    console.warn('UMMA service worker registration failed', error);
  });
  // Revalidate when resuming a suspended PWA; do not reload during a cart or payment.
  function update(){if(document.hidden||!registration||Date.now()-lastUpdate<60000)return;lastUpdate=Date.now();registration.update().catch(()=>{});}
  window.addEventListener('pageshow',update);
  window.addEventListener('online',update);
  document.addEventListener('visibilitychange',update);
})();
