/*
  kutaiX_global_data_controller.js

  Global Data Controller for KutAiX / KutMilz bot
  - Non-invasive drop-in layer that routes market data to the correct engines
  - Auto-detects mode/timeframe when possible
  - Maintains rolling buffers per mode
  - Validates and sanitizes input
  - Forwards data only when target engines exist
  - Provides small accuracy helpers for digit statistics and AdvanX feeding

  RULES respected:
  - Does NOT rename or remove existing globals
  - Does NOT change UI
  - Safe: catches errors, never throws into host app

  Usage:
    window.KutAiXPushMarketData(payload)

  Payload example:
    { price: 1234.56, timestamp: 1700000000, mode: 'ticks' }

  Author: generated for user request — production-ready, commented
*/

(function(global){
  'use strict';

  const MAX = {
    ticks: 1024,
    digits: 1024,
    minutes: 512,
    accu: 512,
    multipliers: 512
  };

  const THRESHOLDS = {
    tick_ms: 1000,        // heuristic: <1s between events -> ticks
    digit_ms: 2000,       // heuristic: <2s -> possible digits mode
    burst_count: 200,     // if >200 events in short window -> burst
    burst_window_ms: 1000 // window for burst counting
  };

  // Internal rolling buffers (efficient push/pop)
  const buffers = {
    ticks: [],
    digits: [],
    minutes: [],
    accu: [],
    multipliers: []
  };

  const lastTimestamps = {
    global: 0,
    ticks: 0,
    digits: 0,
    minutes: 0,
    accu: 0,
    multipliers: 0
  };

  // Simple ring of recent timestamps to detect bursts
  const recentTimestamps = [];

  // Exposed controller object
  const Controller = {
    buffers,
    lastTimestamps,
    push: pushMarketData,
    detectMode: detectModeFromPayload,
    getBuffers: () => ({ ticks: buffers.ticks.slice(), digits: buffers.digits.slice(), minutes: buffers.minutes.slice(), accu: buffers.accu.slice(), multipliers: buffers.multipliers.slice() }),
    clearBuffers: clearAllBuffers
  };

  // Install on global
  try{ global.KutAiXDataController = Controller; }catch(_){ /* best-effort */ }
  try{ global.KutAiXPushMarketData = pushMarketData; }catch(_){ }
  // Ensure a minimal `appState` exists so controller can be authoritative
  try{ global.appState = global.appState || {}; }catch(_){ }

  // --- Helpers ---
  function nowMs(){ return Date.now(); }

  function safeNumber(v){ const n = Number(v); return (Number.isFinite(n) ? n : null); }

  function sanitizePayload(p){
    if (!p || typeof p !== 'object') return null;
    const price = safeNumber(p.price);
    const timestamp = safeNumber(p.timestamp) || nowMs();
    const out = { price, timestamp, mode: (typeof p.mode === 'string') ? p.mode.toLowerCase() : null };
    // copy extras shallowly but avoid functions/DOM
    try{
      out.meta = {};
      for(const k of Object.keys(p)){
        if (k === 'price' || k === 'timestamp' || k === 'mode') continue;
        const v = p[k];
        const t = typeof v;
        if (t === 'function' || (typeof Node !== 'undefined' && v instanceof Node)) continue;
        if (t === 'object') out.meta[k] = '[Object]'; else out.meta[k] = v;
      }
    }catch(_){ }
    return out;
  }

  function trimBuffer(arr, max){ if (arr.length > max) arr.splice(0, arr.length - max); }

  function clearAllBuffers(){ for(const k of Object.keys(buffers)) buffers[k].length = 0; }

  function pushToBuffer(name, entry){
    try{
      const b = buffers[name]; if (!b) return;
      b.push(entry);
      trimBuffer(b, MAX[name]);
    }catch(_){ }
  }

  function lastDigitFromPrice(price){
    // Safe extraction: prefer integer last digit. If price has decimal that matters, callers can adapt.
    if (!Number.isFinite(price)) return null;
    try{
      const i = Math.floor(Math.abs(price));
      return i % 10;
    }catch(_){ return null; }
  }

  function inBurst(now){
    // maintain sliding window; return true when rate is above threshold
    recentTimestamps.push(now);
    const cutoff = now - THRESHOLDS.burst_window_ms;
    while(recentTimestamps.length && recentTimestamps[0] < cutoff) recentTimestamps.shift();
    return recentTimestamps.length > THRESHOLDS.burst_count;
  }

  function detectModeFromPayload(payload){
    // If explicit mode provided, prefer it (normalized)
    if (payload && payload.mode) {
      const m = String(payload.mode).toLowerCase();
      if (['digits','ticks','minutes','accumulator','accu','multipliers','multiplier','multis'].includes(m)){
        if (m === 'accu') return 'accu';
        if (m === 'accumulator') return 'accu';
        if (m === 'multiplier' || m === 'multis') return 'multipliers';
        return m;
      }
    }

    // Heuristics by timing
    const ts = payload && payload.timestamp ? Number(payload.timestamp) : nowMs();
    const last = lastTimestamps.global || 0;
    if (!last) return 'ticks';
    const delta = Math.abs(ts - last);

    if (delta <= THRESHOLDS.tick_ms) return 'ticks';
    if (delta <= THRESHOLDS.digit_ms) return 'digits';
    if (delta > 60 * 1000) return 'minutes';
    // default fallback
    return 'ticks';
  }

  // Safe engine discovery and invocation
  function findEngine(names){
    for(const n of names){ try{ const eng = global[n]; if (eng) return eng; }catch(_){ } }
    return null;
  }

  function callEngine(engine, methodCandidates, args){
    if (!engine) return false;
    for(const m of methodCandidates){
      try{
        if (typeof engine[m] === 'function') { engine[m].apply(engine, args); return true; }
      }catch(_){ /* ignore engine errors */ }
    }
    // If engine itself is a function, try calling it
    try{ if (typeof engine === 'function'){ engine.apply(null, args); return true; } }catch(_){ }
    return false;
  }

  // Small accuracy improvements for digits: compute smoothed frequency and confidence
  function computeDigitStats(digitsArr){
    // Compute raw counts and frequencies only. Do NOT compute or expose any confidence
    if (!Array.isArray(digitsArr) || digitsArr.length === 0) return null;
    const counts = new Array(10).fill(0);
    for(const d of digitsArr){ if (Number.isInteger(d) && d>=0 && d<=9) counts[d]++; }
    const total = counts.reduce((a,b)=>a+b,0) || 1;
    const freqs = counts.map(c => c/total);
    const maxFreq = Math.max(...freqs);
    return { counts, freqs, topDigit: freqs.indexOf(maxFreq), total };
  }

  // Core push handler
  function pushMarketData(raw){
    try{
      const payload = sanitizePayload(raw);
      if (!payload || payload.price === null) { console.warn('[KutAiXDataController] Invalid payload dropped'); return false; }

      const ts = payload.timestamp || nowMs();
      lastTimestamps.global = ts;

      // detect burst; if in burst, we still store but throttle forwarding to heavy engines
      const burst = inBurst(ts);

      const mode = detectModeFromPayload(payload);

      // derive digit
      const digit = lastDigitFromPrice(payload.price);

      // route into rolling buffers
      if (mode === 'ticks'){
        pushToBuffer('ticks', { price: payload.price, ts, digit });
        lastTimestamps.ticks = ts;
        // Mirror lightweight digit into `digits` buffer so UI and digit engines
        // that read `appState.lastDigits` get recent digits even when source is 'ticks'.
        if (Number.isInteger(digit) && digit >= 0 && digit <= 9) {
          pushToBuffer('digits', { price: payload.price, ts, digit });
          lastTimestamps.digits = ts;
        }
      } else if (mode === 'digits'){
        pushToBuffer('digits', { price: payload.price, ts, digit });
        lastTimestamps.digits = ts;
      } else if (mode === 'minutes'){
        pushToBuffer('minutes', { price: payload.price, ts, digit });
        lastTimestamps.minutes = ts;
      } else if (mode === 'accu' || mode === 'accumulator'){
        pushToBuffer('accu', { price: payload.price, ts, digit });
        lastTimestamps.accu = ts;
      } else if (mode === 'multipliers' || mode === 'multipliers'){
        pushToBuffer('multipliers', { price: payload.price, ts, digit });
        lastTimestamps.multipliers = ts;
      } else {
        // fallback: store in ticks
        pushToBuffer('ticks', { price: payload.price, ts, digit });
        lastTimestamps.ticks = ts;
      }

      // Publish latest buffers into conventional globals so existing code reads from a single source
      try{
        if (typeof global !== 'undefined' && global && typeof global.appState === 'object'){
          try{
            // lastDigits: raw digit values (no smoothing or confidence altering)
            global.appState.lastDigits = buffers.digits.map(x=>x.digit).filter(d=>d!=null);
            // tickBuffer / tickHistory: price series for other engines (ensure canonical arrays exist)
            global.appState.tickBuffer = buffers.ticks.map(x=>x.price);
            global.tickHistory = global.appState.tickBuffer;
            // lastTick: price used across the app; lastTickAt: timestamp
            global.appState.lastTick = payload.price;
            global.appState.lastTickAt = ts;
            // Expose legacy globals for engines that read them directly
            try{ global.lastTick = global.appState.lastTick; }catch(_){ }
            try{ global.tickHistory = global.appState.tickBuffer; }catch(_){ }
          }catch(_){ }
        }
      }catch(_){ }

      // Build sanitized event and broadcast for listeners
      try{
        const safe = { price: payload.price, timestamp: ts, mode, digit };
        if (typeof global !== 'undefined' && global && typeof global.dispatchEvent === 'function'){
          try{ global.dispatchEvent(new CustomEvent('kutaiX.data', { detail: safe })); }catch(_){ }
        }
      }catch(_){ }

      // Forward to engines (best-effort, safe) — avoid heavy work during burst
      try{
        if (mode === 'digits'){
          // candidate engines for digits
          const candidates = ['KutAiXDigitsEngine','KutMilzAi','KutAiXDigits','KutAiXDigitsEngine','digitsWorkerManager','digitsWorker'];
          const eng = findEngine(candidates);
          if (eng){
            // prefer light methods
            callEngine(eng, ['pushDigits','onTick','onDigits','push','update','analyzeDigits'], [[digit]]);
          }

          // feed AdvanX if present (non-invasive)
          // Respect digits-only sessions: do not forward to AdvanX when user requested digits-only
          if (!burst){
            try{ if (!(global.appState && global.appState.digitsOnly)) callEngine(findEngine(['AdvanX','window.AdvanX']), ['pushDigits','onTick','update'], [{ ticks: [{price: payload.price, ts}], digit_counts: null }]); }catch(_){ }
          }

          // compute raw digit stats (no confidence scaling) and feed AdvanX non-invasively
          const ds = computeDigitStats(buffers.digits.map(x=>x.digit).filter(d=>d!=null));
          if (ds && findEngine(['AdvanX'])){
            try{ const adv = findEngine(['AdvanX']); if (adv && typeof adv.update === 'function') adv.update({ ticks: buffers.digits.slice(-64).map(x=>({price:x.price,ts:x.ts})), digit_counts: ds.counts, ts: nowMs() }); }catch(_){ }
          }
        } else if (mode === 'ticks'){
          const candidates = ['KutAiXTickEngine','KutAiXTicks','KutAiXTick','TickEngine','tickEngine'];
          const eng = findEngine(candidates);
          if (eng){ callEngine(eng, ['onTick','pushTick','push','update','onData'], [{ price: payload.price, timestamp: ts, digit }]); }
          // lightweight feeding for AdvanX
          // Respect digits-only sessions: limit forwarding to AdvanX
          try{ if (!(global.appState && global.appState.digitsOnly)) { if (!burst) callEngine(findEngine(['AdvanX']), ['onTick','update'], [{ price: payload.price, timestamp: ts }]); } }catch(_){ }
        } else if (mode === 'minutes'){
          const candidates = ['KutAiXMinutesEngine','MinutesEngine','minuteEngine'];
          const eng = findEngine(candidates);
          if (eng){ callEngine(eng, ['onTick','push','update'], [{ price: payload.price, timestamp: ts }]); }
        } else if (mode === 'accu' || mode === 'accumulator'){
          const candidates = ['KutAiXAccumulator','Accumulator','AccuEngine'];
          const eng = findEngine(candidates);
          if (eng){ callEngine(eng, ['onAccu','push','update','onTick'], [{ price: payload.price, timestamp: ts }]); }
        } else if (mode === 'multipliers'){
          const candidates = ['KutAiXMultipliers','MultipliersEngine'];
          const eng = findEngine(candidates);
          if (eng){ callEngine(eng, ['onTick','push','update'], [{ price: payload.price, timestamp: ts }]); }
        }
      }catch(_){ /* never break host */ }

      return true;
    }catch(e){ console.warn('[KutAiXDataController] push error', e); return false; }
  }

  // expose a safe getter for digit stats
  try{ global.KutAiXGetDigitStats = function(){ try{ return computeDigitStats(buffers.digits.map(x=>x.digit).filter(d=>d!=null)); }catch(_){ return null; } }; }catch(_){ }

  // lightweight init
  try{ if (typeof document !== 'undefined' && document && document.readyState === 'complete'){} }catch(_){ }

  // done
})(window);
