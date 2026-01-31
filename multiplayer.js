/* Multiplayer (Multipliers) minimal module
   Provides wiring for ModeSupervisor, default multiplier propagation and simple agent normalization.
*/
(function(global){
  'use strict';
  function init(){
    try{
      if (!window.appState) window.appState = {};
      if (!window.appState.multiplayer) window.appState.multiplayer = {};
      const mp = window.appState.multiplayer;
      mp.enabled = !!mp.enabled;
      if (!Number.isFinite(mp.defaultMultiplier)) mp.defaultMultiplier = 100;
      if (!Number.isFinite(mp.agentCount)) mp.agentCount = 3;
      if (!Array.isArray(mp.agents)) mp.agents = [];

      function ensure(){
        mp.agentCount = Math.max(1, Math.min(8, Number(mp.agentCount||3)));
        if (!Number.isFinite(mp.defaultMultiplier)) mp.defaultMultiplier = 100;
        while(mp.agents.length < mp.agentCount){
          const id = `P${mp.agents.length+1}`;
          mp.agents.push({ id, enabled:true, multiplier: mp.defaultMultiplier, lastCycleId:null, lastTradeAt:0 });
        }
        if (mp.agents.length > mp.agentCount) mp.agents = mp.agents.slice(0, mp.agentCount);
        mp.agents = mp.agents.map(a => ({ ...a, multiplier: mp.defaultMultiplier }));
        return mp;
      }

      function enable(on){
        mp.enabled = !!on;
        if (mp.enabled){
          console.log('[Multiplayer] Enabled');
          window.appState.durationUnit = 'm';
          window.appState.mode = 'MULTIPLAYER';
        } else console.log('[Multiplayer] Disabled');
        ensure();
        try{ if (typeof enforceExclusiveModes === 'function') enforceExclusiveModes('multiplayer-module'); }catch(_){ }
        try{ if (typeof updateUI === 'function') updateUI(); }catch(_){ }
      }

      window.MultiplayerModule = { init, enable: ()=>enable(true), disable: ()=>enable(false), ensure };

      // Register with ModeSupervisor to ensure consistent behavior
      try{
        if (window.modeSupervisor && typeof window.modeSupervisor.addListener === 'function'){
          window.modeSupervisor.addListener((modeKey, enabled)=>{
            try{
              if (modeKey === 'multiplayer'){
                // ensure state normalized when ModeSupervisor enables multiplayer
                if (enabled){
                  mp.enabled = true;
                  ensure();
                  // force Accu off when multiplayer enabled
                  if (window.appState && window.appState.accu && window.appState.accu.enabled){
                    window.appState.accu.enabled = false;
                  }
                } else {
                  mp.enabled = false;
                }
                // sync into appState
                window.appState.multiplayer = window.appState.multiplayer || {};
                window.appState.multiplayer.enabled = !!mp.enabled;
                window.appState.multiplayer.defaultMultiplier = mp.defaultMultiplier;
                window.appState.multiplayer.agents = mp.agents;
                if (typeof enforceExclusiveModes === 'function') try{ enforceExclusiveModes('multiplayer-module'); }catch(_){ }
                if (typeof updateUI === 'function') try{ updateUI(); }catch(_){ }
              }
            }catch(e){ }
          });
        }
      }catch(e){ }

      // Watch DOM input for default multiplier changes to propagate to agents
      try{
        document.addEventListener('DOMContentLoaded', ()=>{
          const el = document.getElementById('multiplayer-default-multiplier');
          if (!el) return;
          el.addEventListener('change', ()=>{
            try{
              const v = Number(el.value) || mp.defaultMultiplier || 100;
              mp.defaultMultiplier = Math.max(1, v);
              mp.agents = (mp.agents||[]).map(a=>({ ...a, multiplier: mp.defaultMultiplier }));
              if (window.appState && window.appState.multiplayer){
                window.appState.multiplayer.defaultMultiplier = mp.defaultMultiplier;
                window.appState.multiplayer.agents = mp.agents;
              }
              if (typeof updateUI === 'function') updateUI();
            }catch(e){ }
          });
        });
      }catch(e){ }

    }catch(e){ console.warn('[Multiplayer] init failed', e); }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(window);
