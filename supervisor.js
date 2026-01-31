/* Mode Supervisor
   Ensures only one mode is selected at a time to prevent conflicts
*/

(function(global) {
  'use strict';

  class ModeSupervisor {
    constructor() {
      this.modes = {
        kutAiX: { name: 'KutAiX', enabled: false },
        kutMilzAi: { name: 'KutMilzAi', enabled: false },
        accu: { name: 'Accumulator (ACCU)', enabled: false },
        multiplayer: { name: 'Multiplayer (Multipliers)', enabled: false }
      };
      this.listeners = [];
      this.initialized = false;
      
      this.init();
    }

    init() {
      if (this.initialized) return;
      
      // Wait for appState to be available
      if (typeof window.appState === 'undefined') {
        setTimeout(() => this.init(), 100);
        return;
      }

      // Initialize mode states from appState
      this.syncFromAppState();
      
      // Set up observers for mode changes
      this.setupObservers();
      
      this.initialized = true;
      console.log('[ModeSupervisor] Initialized - ensuring only one mode is active at a time');
    }

    syncFromAppState() {
      try {
        if (window.appState.kutAiX) {
          this.modes.kutAiX.enabled = !!window.appState.kutAiX.enabled;
        }
        if (window.appState.kutMilzAi) {
          this.modes.kutMilzAi.enabled = !!window.appState.kutMilzAi.enabled;
        }
        if (window.appState.accu) {
          this.modes.accu.enabled = !!window.appState.accu.enabled;
        }
        if (window.appState.multiplayer) {
          this.modes.multiplayer.enabled = !!window.appState.multiplayer.enabled;
        }
      } catch (e) {
        console.warn('[ModeSupervisor] Error syncing from appState:', e);
      }
    }

    setupObservers() {
      // Monitor appState changes using a proxy or periodic checks
      this.checkInterval = setInterval(() => {
        this.enforceSingleMode();
      }, 500); // Check every 500ms

      // Also listen for DOM changes (toggle switches)
      this.setupDOMListeners();
    }

    setupDOMListeners() {
      // Listen for KutAiX toggle
      const kutAiXToggle = document.getElementById('kutAiX-toggle');
      if (kutAiXToggle) {
        kutAiXToggle.addEventListener('change', (e) => {
          if (e.target.checked) {
            this.enableMode('kutAiX');
          } else {
            this.disableMode('kutAiX');
          }
        });
      }

      // Listen for KutMilzAi toggle
      const kutMilzAiToggle = document.getElementById('kutMilzAi-toggle');
      if (kutMilzAiToggle) {
        kutMilzAiToggle.addEventListener('change', (e) => {
          if (e.target.checked) {
            this.enableMode('kutMilzAi');
          } else {
            this.disableMode('kutMilzAi');
          }
        });
      }

      // Listen for ACCU toggle
      const accuToggle = document.getElementById('accu-toggle');
      if (accuToggle) {
        accuToggle.addEventListener('change', (e) => {
          if (e.target.checked) {
            this.enableMode('accu');
          } else {
            this.disableMode('accu');
          }
        });
      }

      // Listen for Multiplayer toggle
      const mpToggle = document.getElementById('multiplayer-toggle');
      if (mpToggle) {
        mpToggle.addEventListener('change', (e) => {
          if (e.target.checked) {
            this.enableMode('multiplayer');
          } else {
            this.disableMode('multiplayer');
          }
        });
      }
    }

    enableMode(modeKey) {
      if (!this.modes[modeKey]) {
        console.warn(`[ModeSupervisor] Unknown mode: ${modeKey}`);
        return false;
      }

      // If this mode is already enabled, do nothing
      if (this.modes[modeKey].enabled) {
        return true;
      }

      // Disable all other modes
      const otherModes = Object.keys(this.modes).filter(key => key !== modeKey);
      otherModes.forEach(key => {
        if (this.modes[key].enabled) {
          this.disableMode(key, false); // false = don't trigger events
        }
      });

      // Enable the requested mode
      this.modes[modeKey].enabled = true;
      this.updateAppState(modeKey, true);
      this.notifyListeners(modeKey, true);

      console.log(`[ModeSupervisor] Enabled ${this.modes[modeKey].name}, disabled others`);
      return true;
    }

    disableMode(modeKey, notify = true) {
      if (!this.modes[modeKey]) {
        return false;
      }

      if (!this.modes[modeKey].enabled) {
        return true;
      }

      this.modes[modeKey].enabled = false;
      this.updateAppState(modeKey, false);
      
      if (notify) {
        this.notifyListeners(modeKey, false);
      }

      return true;
    }

    updateAppState(modeKey, enabled) {
      try {
        if (!window.appState) return;

        switch (modeKey) {
          case 'kutAiX':
            if (!window.appState.kutAiX) window.appState.kutAiX = {};
            window.appState.kutAiX.enabled = enabled;
            // Update DOM toggle if it exists
            const kutAiXToggle = document.getElementById('kutAiX-toggle');
            if (kutAiXToggle && kutAiXToggle.checked !== enabled) {
              kutAiXToggle.checked = enabled;
              // Trigger change event to update UI
              kutAiXToggle.dispatchEvent(new Event('change', { bubbles: true }));
            }
            break;

          case 'kutMilzAi':
            if (!window.appState.kutMilzAi) window.appState.kutMilzAi = {};
            window.appState.kutMilzAi.enabled = enabled;
            // Update DOM toggle if it exists
            const kutMilzAiToggle = document.getElementById('kutMilzAi-toggle');
            if (kutMilzAiToggle && kutMilzAiToggle.checked !== enabled) {
              kutMilzAiToggle.checked = enabled;
              kutMilzAiToggle.dispatchEvent(new Event('change', { bubbles: true }));
            }
            break;

          case 'accu':
            if (!window.appState.accu) window.appState.accu = {};
            window.appState.accu.enabled = enabled;
            // Update DOM toggle if it exists
            const accuToggle = document.getElementById('accu-toggle');
            if (accuToggle && accuToggle.checked !== enabled) {
              accuToggle.checked = enabled;
              accuToggle.dispatchEvent(new Event('change', { bubbles: true }));
            }
            break;
          case 'multiplayer':
            if (!window.appState.multiplayer) window.appState.multiplayer = {};
            window.appState.multiplayer.enabled = enabled;
            // Update DOM toggle if it exists
            const mpToggle = document.getElementById('multiplayer-toggle');
            if (mpToggle && mpToggle.checked !== enabled) {
              mpToggle.checked = enabled;
              mpToggle.dispatchEvent(new Event('change', { bubbles: true }));
            }
            break;
        }
      } catch (e) {
        console.warn(`[ModeSupervisor] Error updating appState for ${modeKey}:`, e);
      }
    }

    enforceSingleMode() {
      try {
        this.syncFromAppState();
        
        const enabledModes = Object.keys(this.modes).filter(key => this.modes[key].enabled);
        
        // If more than one mode is enabled, disable all except the first one
        if (enabledModes.length > 1) {
          console.warn(`[ModeSupervisor] Multiple modes enabled: ${enabledModes.join(', ')}. Disabling all except ${enabledModes[0]}`);
          
          // Keep the first enabled mode, disable the rest
          for (let i = 1; i < enabledModes.length; i++) {
            this.disableMode(enabledModes[i]);
          }
        }
        
        // If auto trading is enabled, ensure conditions are met for the active mode
        if (window.appState && window.appState.autoTradingEnabled && enabledModes.length === 1) {
          const activeMode = enabledModes[0];
          // Verify the mode is properly configured
          if (activeMode === 'kutAiX' && (!window.appState.kutAiX || !window.appState.kutAiX.enabled)) {
            console.warn('[ModeSupervisor] Auto trading enabled but KutAiX mode not properly configured');
          } else if (activeMode === 'kutMilzAi' && (!window.appState.kutMilzAi || !window.appState.kutMilzAi.enabled)) {
            console.warn('[ModeSupervisor] Auto trading enabled but KutMilzAi mode not properly configured');
          } else if (activeMode === 'accu' && (!window.appState.accu || !window.appState.accu.enabled)) {
            console.warn('[ModeSupervisor] Auto trading enabled but ACCU mode not properly configured');
          }
        }
      } catch (e) {
        console.warn('[ModeSupervisor] Error enforcing single mode:', e);
      }
    }

    notifyListeners(modeKey, enabled) {
      this.listeners.forEach(listener => {
        try {
          listener(modeKey, enabled, this.modes);
        } catch (e) {
          console.warn('[ModeSupervisor] Listener error:', e);
        }
      });
        // Extra safety: if Multiplayer is enabled, always ensure Accu is disabled
        if (this.modes.multiplayer && this.modes.multiplayer.enabled) {
          if (this.modes.accu && this.modes.accu.enabled) {
            console.log('[ModeSupervisor] Multiplayer active — forcing Accu off');
            this.modes.accu.enabled = false;
            this.updateAppState('accu', false);
            // ensure DOM toggle reflects state
            try{ const at = document.getElementById('accu-toggle'); if (at && at.checked) { at.checked = false; at.dispatchEvent(new Event('change',{bubbles:true})); } }catch(_){ }
            // refresh enabledModes after change
            // (no need to loop further; the next interval will reconcile fully)
          }
        }
    }

    addListener(callback) {
      if (typeof callback === 'function') {
        this.listeners.push(callback);
      }
    }

    removeListener(callback) {
      const index = this.listeners.indexOf(callback);
      if (index > -1) {
        this.listeners.splice(index, 1);
      }
    }

    getEnabledMode() {
      const enabled = Object.keys(this.modes).find(key => this.modes[key].enabled);
      return enabled || null;
    }

    getAllModes() {
      return { ...this.modes };
    }

    destroy() {
      if (this.checkInterval) {
        clearInterval(this.checkInterval);
        this.checkInterval = null;
      }
      this.listeners = [];
      this.initialized = false;
    }
  }

  // Create singleton instance
  global.ModeSupervisor = ModeSupervisor;
  
  // Initialize supervisor when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      global.modeSupervisor = new ModeSupervisor();
    });
  } else {
    global.modeSupervisor = new ModeSupervisor();
  }

  console.log('[ModeSupervisor] Script loaded');
})(window);
