/* Accumulator (Scrape) minimal module
   Provides wiring for ModeSupervisor and appState defaults.
*/
(function(global){
  'use strict';
  function init(){
    try{
      if (!window.appState) window.appState = {};
      if (!window.appState.accu) window.appState.accu = {};
      window.appState.accu.enabled = !!window.appState.accu.enabled;
      // expose simple API
      window.AccuModule = {
        enable: ()=> toggle(true),
        disable: ()=> toggle(false),
        init: init
      };
      function toggle(on){
        try{
          window.appState.accu = window.appState.accu || {};
          window.appState.accu.enabled = !!on;
          if (on) {
            console.log('[Accumulator] ON');
            window.appState.mode = 'ACCU';
            window.appState.durationUnit = 'm';
          } else {
            console.log('[Accumulator] OFF');
          }
          if (typeof enforceExclusiveModes === 'function') enforceExclusiveModes('accu-module');
          if (typeof updateUI === 'function') updateUI();
        }catch(e){console.warn('[Accumulator] toggle failed', e);}
      }

      // Register with ModeSupervisor if present
      try{
        if (window.modeSupervisor && typeof window.modeSupervisor.addListener === 'function'){
          window.modeSupervisor.addListener((modeKey, enabled)=>{
            if (modeKey === 'accu'){
              // ensure appState stays in sync
              if (!window.appState) window.appState = {};
              window.appState.accu = window.appState.accu || {};
              window.appState.accu.enabled = !!enabled;
            }
          });
        }
      }catch(e){ }
    }catch(e){ console.warn('[Accumulator] init failed', e); }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(window);
