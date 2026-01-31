/* Digits Worker Manager
   Manages Web Worker communication and provides easy API for digit analysis
*/

(function(global) {
  'use strict';

  class DigitsWorkerManager {
    constructor() {
      this.worker = null;
      this.pendingRequests = new Map();
      this.requestId = 0;
      this.isSupported = typeof Worker !== 'undefined';
      this.workerReady = false;
      this.analysisCache = new Map();
      this.cacheTimeout = 1000; // Cache results for 1 second
      
      this.init();
    }

    init() {
      if (!this.isSupported) {
        console.warn('[DigitsWorker] Web Workers not supported, falling back to main thread');
        return;
      }

      try {
        // Load worker as separate file
        // Note: Worker file must be in same directory or use absolute path
        const workerPath = 'digits-worker.js';
        try {
          // Try normal worker construction (works when served over http://)
          this.worker = new Worker(workerPath);
          this.worker.onmessage = (e) => this.handleWorkerMessage(e);
          this.worker.onerror = (error) => {
            console.error('[DigitsWorker] Worker error:', error);
            this.workerReady = false;
          };
          this.workerReady = true;
          console.log('[DigitsWorker] Worker initialized successfully from file');
        } catch (innerError) {
          // Could be blocked under file:// (SecurityError). Try creating worker from inlined script blob.
          console.warn('[DigitsWorker] Direct Worker construction failed, attempting Blob fallback:', innerError && innerError.message);
          try {
            const scriptTag = document.getElementById('digits-worker-src');
            if (scriptTag && scriptTag.textContent) {
              const blob = new Blob([scriptTag.textContent], { type: 'application/javascript' });
              const blobUrl = URL.createObjectURL(blob);
              this.worker = new Worker(blobUrl);
              this.worker.onmessage = (e) => this.handleWorkerMessage(e);
              this.worker.onerror = (error) => {
                console.error('[DigitsWorker] Blob worker error:', error);
                this.workerReady = false;
              };
              this.workerReady = true;
              this.isSupported = true;
              console.log('[DigitsWorker] Worker initialized successfully from Blob');
              // Send a lightweight ping to verify handshake
              try{ this.worker.postMessage({ type: 'MANAGER_PING', requestId: 0 }); }catch(_){ }
            } else {
              throw new Error('No inlined worker source available');
            }
          } catch (blobError) {
            console.error('[DigitsWorker] Blob fallback failed:', blobError);
            this.isSupported = false;
            this.workerReady = false;
          }
        }
      } catch (error) {
        console.error('[DigitsWorker] Failed to initialize worker:', error);
        this.isSupported = false;
      }
    }

    handleWorkerMessage(e) {
      const payload = e.data || {};
      const { type, result, error, requestId, timestamp } = payload;

      if (type === 'ERROR') {
        console.error('[DigitsWorker] Worker error:', error, payload);
        const request = this.pendingRequests.get(requestId);
        if (request) {
          request.reject(new Error(error));
          this.pendingRequests.delete(requestId);
        }
        return;
      }

      const request = this.pendingRequests.get(requestId);
      if (!request) {
        // Unmatched/unsolicited message — surface for debugging and allow UI listeners
        try{
          const safe = this.safeSerialize(payload);
          try{
            // Use JSON.stringify to ensure the capture tooling records a deterministic string
            console.warn('[DigitsWorker] Unmatched worker message received (sanitized) ' + JSON.stringify(safe));
          }catch(_){ console.warn('[DigitsWorker] Unmatched worker message received (sanitized)', safe); }

          // store last unsolicited result for debugging access
          try{ if (typeof window !== 'undefined') window.lastWorkerResult = safe; }catch(_){ }

          if (typeof window !== 'undefined' && window && typeof window.dispatchEvent === 'function'){
            // legacy event for debugging
            window.dispatchEvent(new CustomEvent('digitsWorkerUnsolicited', { detail: safe }));
            // friendlier, consistently-named event for UI integration
            window.dispatchEvent(new CustomEvent('digitsWorkerResult', { detail: safe }));
          }
        }catch(err){
          // Fallback: log original payload if serialization fails
          console.warn('[DigitsWorker] Unmatched worker message received', payload, err);
        }
        // continue (do not throw)
      } else {
        if (type === 'ANALYSIS_RESULT' || type === 'PATTERNS_RESULT') {
          // Sanitize result for caching and events, but resolve original result to caller
          let safe;
          try { safe = this.safeSerialize(result); } catch (serErr) { safe = { error: 'serialize_failed', message: String(serErr) }; }

          try{
            const cacheKey = this.getCacheKey(request.data);
            this.analysisCache.set(cacheKey, {
              result: safe,
              timestamp: Date.now()
            });
          }catch(_){ }

          // Dispatch sanitized event for UI consumers
          try{
            if (typeof window !== 'undefined' && window && typeof window.dispatchEvent === 'function'){
              window.dispatchEvent(new CustomEvent('digitsWorkerResult', { detail: safe }));
            }
          }catch(_){ }

          request.resolve(result);
          this.pendingRequests.delete(requestId);
        }
      }
    }

    // Safely serialize a payload into plain JSON-friendly structure.
    // Replaces functions, DOM nodes, and exotic handles with descriptive strings.
    safeSerialize(obj, maxDepth = 4) {
      const seen = new WeakSet();
      const self = this;

      function _serialize(value, depth) {
        if (depth <= 0) return typeof value === 'object' ? '[Object]' : String(value);
        if (value === null || value === undefined) return value;
        const t = typeof value;
        if (t === 'string' || t === 'number' || t === 'boolean') {
          // Convert puppeteer JSHandle string representations into structured form
          try{
            if (typeof value === 'string' && /^JSHandle@/.test(value)) return { __type: 'JSHandle', repr: value };
          }catch(_){ }
          return value;
        }
        if (t === 'function') return `[Function:${value.name || 'anonymous'}]`;
        if (t === 'symbol') return value.toString();
        if (t === 'object') {
          if (seen.has(value)) return '[Circular]';
          seen.add(value);
          // Special-case some known problematic types
          try{
            if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack };
            if (value instanceof Date) return value.toISOString();
          }catch(_){ }

          if (Array.isArray(value)) {
            return value.map(v => _serialize(v, depth - 1));
          }

          // Plain object traversal
          const out = {};
          try{
            for (const k of Object.keys(value)) {
              try{
                const v = value[k];
                // Puppeteer JSHandle objects often include an internal debugger/ref; stringify that
                if (typeof v === 'object' && v && v.toString && /JSHandle@/.test(String(v))) {
                  out[k] = String(v);
                } else {
                  out[k] = _serialize(v, depth - 1);
                }
              }catch(inner){ out[k] = `[Unserializable:${inner && inner.message || String(inner)}]`; }
            }
          }catch(_){ return '[UnserializableObject]'; }
          return out;
        }
        return String(value);
      }

      try{
        return _serialize(obj, maxDepth);
      }catch(e){
        return { error: 'serialize_failed', message: String(e) };
      }
    }

    getCacheKey(data) {
      // Create cache key from digits array
      const digits = data.digits || [];
      const barrierPart = (data.options && data.options.barrier !== undefined && data.options.barrier !== null) ? String(data.options.barrier) : 'null';
      const dirPart = (data.options && data.options.tradeDirection !== undefined && data.options.tradeDirection !== null) ? String(data.options.tradeDirection) : 'null';
      const threshPart = (data.options && data.options.digitThreshold !== undefined) ? String(data.options.digitThreshold) : 'null';
      const confPart = (data.options && data.options.confidenceFilter !== undefined) ? String(data.options.confidenceFilter) : 'null';
      const noBoostPart = (data.options && data.options.noBoost) ? '1' : '0';
      const key = `${digits.slice(-50).join(',')}_${barrierPart}_${dirPart}_${threshPart}_${confPart}_${noBoostPart}`;
      return key;
    }

    // Analyze digits with optional barrier and trade direction
    async analyzeDigits(digits, options = {}) {
      if (!digits || digits.length === 0) {
        return null;
      }

      // Check cache first
      const cacheKey = this.getCacheKey({ digits, options });
      const cached = this.analysisCache.get(cacheKey);
      if (cached && (Date.now() - cached.timestamp) < this.cacheTimeout) {
        return cached.result;
      }

      // If worker not available, use fallback
      if (!this.isSupported || !this.workerReady) {
        return this.fallbackAnalysis(digits, options);
      }

      return new Promise((resolve, reject) => {
        const requestId = ++this.requestId;
        this.pendingRequests.set(requestId, { resolve, reject, data: { digits, options } });

        try {
          this.worker.postMessage({
            type: 'ANALYZE_DIGITS',
            requestId,
            data: {
              digits: Array.isArray(digits) ? digits : [],
              options: {
                multiTimeframe: options.multiTimeframe !== false,
                barrier: options.barrier !== undefined ? options.barrier : null,
                tradeDirection: options.tradeDirection || null,
                digitThreshold: options.digitThreshold !== undefined ? options.digitThreshold : 0,
                confidenceFilter: options.confidenceFilter !== undefined ? options.confidenceFilter : 0,
                analysisTicks: options.analysisTicks || null,
                noBoost: !!options.noBoost
              }
            }
          });

          // Timeout after 5 seconds
          setTimeout(() => {
            if (this.pendingRequests.has(requestId)) {
              this.pendingRequests.delete(requestId);
              console.warn('[DigitsWorker] Request timeout, using fallback');
              resolve(this.fallbackAnalysis(digits, options));
            }
          }, 5000);
        } catch (error) {
          this.pendingRequests.delete(requestId);
          console.warn('[DigitsWorker] PostMessage failed, using fallback:', error);
          resolve(this.fallbackAnalysis(digits, options));
        }
      });
    }

    // Fallback analysis when worker is unavailable
    fallbackAnalysis(digits, options = {}) {
      // Simplified version of the worker logic
      const total = digits.filter(d => d >= 0 && d <= 9).length;
      if (total === 0) return null;

      const digitCounts = new Array(10).fill(0);
      const transitions = Array(10).fill().map(() => new Array(10).fill(0));
      const lastDigit = digits[digits.length - 1];

      // Count frequencies and transitions
      for (let i = 0; i < digits.length; i++) {
        const digit = digits[i];
        if (digit >= 0 && digit <= 9) {
          digitCounts[digit]++;
          if (i > 0) {
            const prevDigit = digits[i - 1];
            if (prevDigit >= 0 && prevDigit <= 9) {
              transitions[prevDigit][digit]++;
            }
          }
        }
      }

      // Calculate probabilities
      const freqProbs = digitCounts.map(c => (c / total) * 100);
      const transitionProbs = new Array(10).fill(0);
      
      if (lastDigit >= 0 && lastDigit <= 9) {
        const totalTransitions = transitions[lastDigit].reduce((a, b) => a + b, 0);
        if (totalTransitions > 0) {
          for (let i = 0; i < 10; i++) {
            transitionProbs[i] = (transitions[lastDigit][i] / totalTransitions) * 100;
          }
        }
      }

      // Combine frequencies and transitions
      const scores = [];
      for (let digit = 0; digit < 10; digit++) {
        const score = (freqProbs[digit] * 0.4) + (transitionProbs[digit] * 0.6);
        scores.push({
          digit,
          probability: score,
          baseFreq: freqProbs[digit],
          transition: transitionProbs[digit],
          frequency: digitCounts[digit]
        });
      }

      scores.sort((a, b) => b.probability - a.probability);

      let result = {
        digits: scores,
        top3: scores.slice(0, 3),
        bottom3: scores.slice(-3),
        confidence: this.calculateSimpleConfidence(scores),
        lastDigit,
        totalAnalyzed: total
      };

      // Enforce digitThreshold & confidenceFilter flags for callers
      try{
        const digitThreshold = (options && options.digitThreshold) ? Number(options.digitThreshold) : 0;
        const confidenceFilter = (options && options.confidenceFilter) ? Number(options.confidenceFilter) : 0;
        const topDigit = (result.digits && result.digits[0]) ? result.digits[0].digit : null;
        const topFreq = (Number.isFinite(topDigit) && Array.isArray(digitCounts)) ? (digitCounts[topDigit] || 0) : 0;
        result.topFrequency = topFreq;
        result.meetsDigitThreshold = (digitThreshold <= 0) || (topFreq >= digitThreshold);
        result.meetsConfidenceFilter = (confidenceFilter <= 0) || ((result.confidence || 0) >= confidenceFilter);
      }catch(_){ result.topFrequency = 0; result.meetsDigitThreshold = false; result.meetsConfidenceFilter = false; }

      // Apply barrier adjustments unless caller requested noBoost
      if (!(options && options.noBoost) && options.barrier !== null && options.barrier !== undefined && options.tradeDirection) {
        result = this.applyBarrierAdjustments(result, options.barrier, options.tradeDirection);
      } else if (options && options.noBoost) {
        result.noBoost = true;
      }

      return result;
    }

    calculateSimpleConfidence(scores) {
      if (!scores || scores.length === 0) return 0;
      const topScore = scores[0]?.probability || 0;
      const secondScore = scores[1]?.probability || 0;
      const gap = topScore - secondScore;
      let confidence = (topScore * 0.6) + (gap * 0.4);
      
      // Dampen overconfidence: reduce if gap is small (uncertain predictions)
      if (gap < 10) {
        confidence *= 0.75;
      }
      
      // Cap at 85% to prevent overconfidence
      return Math.min(85, confidence);
    }

    applyBarrierAdjustments(result, barrier, tradeDirection) {
      if (!result || !result.digits) return result;

      const safetyRange = 1;
      const adjustedDigits = result.digits.map(({ digit, probability, ...rest }) => {
        let adjustedProb = probability;

        if (tradeDirection === 'CALL') {
          if (digit > barrier + safetyRange) {
            adjustedProb *= 1.25;
          } else if (digit <= barrier + safetyRange && digit >= barrier - safetyRange) {
            adjustedProb *= 0.6;
          }
        } else if (tradeDirection === 'PUT') {
          if (digit < barrier - safetyRange) {
            adjustedProb *= 1.25;
          } else if (digit <= barrier + safetyRange && digit >= barrier - safetyRange) {
            adjustedProb *= 0.6;
          }
        }

        return {
          digit,
          probability: Math.max(0, Math.min(100, adjustedProb)),
          ...rest
        };
      });

      adjustedDigits.sort((a, b) => b.probability - a.probability);

      return {
        ...result,
        digits: adjustedDigits,
        top3: adjustedDigits.slice(0, 3),
        bottom3: adjustedDigits.slice(-3),
        barrier,
        tradeDirection
      };
    }

    // Analyze patterns
    async analyzePatterns(digits, patternLength = 3) {
      if (!this.isSupported || !this.workerReady) {
        return [];
      }

      return new Promise((resolve, reject) => {
        const requestId = ++this.requestId;
        this.pendingRequests.set(requestId, { resolve, reject });

        try {
          this.worker.postMessage({
            type: 'ANALYZE_PATTERNS',
            requestId,
            data: {
              digits: Array.isArray(digits) ? digits : [],
              patternLength
            }
          });

          setTimeout(() => {
            if (this.pendingRequests.has(requestId)) {
              this.pendingRequests.delete(requestId);
              resolve([]);
            }
          }, 5000);
        } catch (error) {
          this.pendingRequests.delete(requestId);
          resolve([]);
        }
      });
    }

    // Cleanup
    destroy() {
      if (this.worker) {
        this.worker.terminate();
        this.worker = null;
      }
      this.pendingRequests.clear();
      this.analysisCache.clear();
      this.workerReady = false;
    }
  }

  // Create singleton instance
  global.DigitsWorkerManager = DigitsWorkerManager;
  global.digitsWorkerManager = new DigitsWorkerManager();

  console.log('[DigitsWorkerManager] Initialized');
})(window);
