// Keep the profile's comfortable layout whenever it fits the visible viewport.
(() => {
  'use strict';
  const profile=document.getElementById('customerProfile');
  if (!profile) return;
  let pending=false;
  function schedule() {
    if (pending) return;
    pending=true;
    requestAnimationFrame(() => {
      pending=false;
      if (!profile.open || profile.inert || !profile.clientHeight) return;
      profile.removeAttribute('data-compact-profile');
      if (profile.scrollHeight > profile.clientHeight + 1)
        profile.setAttribute('data-compact-profile','');
    });
  }
  new MutationObserver(schedule).observe(profile,{
    subtree:true,childList:true,characterData:true,attributes:true,
    attributeFilter:['open','inert','hidden','disabled']
  });
  if (typeof ResizeObserver==='function') new ResizeObserver(schedule).observe(profile);
  window.addEventListener('resize',schedule);
  window.visualViewport?.addEventListener('resize',schedule);
  window.addEventListener('umma-menu:languagechange',schedule);
  document.fonts?.ready.then(schedule);
  schedule();
})();
