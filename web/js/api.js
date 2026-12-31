/* Orbit API layer — REST + WebSocket contract and in-memory mock adapter.
 *
 * Classic script (no modules, no deps) so it works from file:// and static
 * servers. Exposes window.OrbitAPI. The UI (js/app.js) never talks to fetch
 * directly: screens call the adapter, so swapping the mock for the Rust
 * server is a one-line change: createApi({ mode: 'http', baseUrl: '/api/v1' }).
 *
 * Contract (frozen, matches the Rust `orbit-server` crate):
 *   REST base        /api/v1   (JSON, Bearer access token, cursor pagination)
 *   List responses   { items, nextCursor }
 *   Errors           { error: { code, message, retryable } }
 *   Status codes     400/401/403/404/409/422/429/500/503
 *   Realtime         GET /api/v1/ws?ticket=...   envelope { seq, type, ts, chatId?, data }
 *                    SSE fallback GET /api/v1/events (Last-Event-ID)
 *   Sync truth       GET /api/v1/sync?since=seq
 */
(function (global) {
  'use strict';

  var REST_BASE = '/api/v1';
  var WS_PATH = '/ws';
  var EVENTS_PATH = '/events';

  /** Endpoint table — the single place where URL paths live. */
  var ENDPOINTS = Object.freeze({
    register: ['POST', '/auth/register'],
    login: ['POST', '/auth/login'],
    refresh: ['POST', '/auth/refresh'],
    logout: ['POST', '/auth/logout'],
    wsTicket: ['POST', '/auth/ws-ticket'],
    me: ['GET', '/me'],
    patchMe: ['PATCH', '/me'],
    user: ['GET', '/users/{handle}'],
    follow: ['POST', '/users/{handle}/follow'],
    unfollow: ['DELETE', '/users/{handle}/follow'],
    search: ['GET', '/search'],
    chats: ['GET', '/chats'],
    chat: ['GET', '/chats/{id}'],
    patchChat: ['PATCH', '/chats/{id}'],
    createChat: ['POST', '/chats'],
    messages: ['GET', '/chats/{id}/messages'],
    sendMessage: ['POST', '/chats/{id}/messages'],
    patchMessage: ['PATCH', '/messages/{id}'],
    deleteMessage: ['DELETE', '/messages/{id}'],
    reactions: ['PUT', '/messages/{id}/reactions'],
    read: ['POST', '/chats/{id}/read'],
    typing: ['POST', '/chats/{id}/typing'],
    feed: ['GET', '/feed'],
    post: ['GET', '/posts/{id}'],
    posts: ['POST', '/posts'],
    likePost: ['POST', '/posts/{id}/like'],
    savePost: ['POST', '/posts/{id}/save'],
    postComments: ['GET', '/posts/{id}/comments'],
    addPostComment: ['POST', '/posts/{id}/comments'],
    stories: ['GET', '/stories'],
    createStory: ['POST', '/stories'],
    seenStory: ['POST', '/stories/{storyId}/seen'],
    reels: ['GET', '/reels'],
    createReel: ['POST', '/reels'],
    likeReel: ['POST', '/reels/{id}/like'],
    saveReel: ['POST', '/reels/{id}/save'],
    reelComments: ['GET', '/reels/{id}/comments'],
    addReelComment: ['POST', '/reels/{id}/comments'],
    saved: ['GET', '/saved'],
    votes: ['POST', '/polls/{id}/votes'],
    media: ['POST', '/media'],
    mediaItem: ['GET', '/media/{id}'],
    calls: ['GET', '/calls'],
    startCall: ['POST', '/calls'],
    endCall: ['POST', '/calls/{id}/end'],
    ice: ['GET', '/calls/ice'],
    health: ['GET', '/health'],
    sync: ['GET', '/sync'],
  });

  var WS_EVENTS = Object.freeze([
    'message.new', 'message.updated', 'message.deleted', 'reaction.updated',
    'receipt.read', 'typing', 'presence', 'poll.updated', 'story.seen',
    'call.incoming', 'call.state', 'sync.required',
  ]);

  /* ------------------------------------------------------------------ */
  /* Errors                                                              */
  /* ------------------------------------------------------------------ */

  function ApiError(info, status) {
    var e = Error.call(this, (info && info.message) || 'Request failed');
    this.name = 'ApiError';
    this.code = (info && info.code) || 'http_error';
    this.status = status || 0;
    this.retryable = !!(info && info.retryable);
    this.message = (info && info.message) || 'Request failed';
    if (Error.captureStackTrace) Error.captureStackTrace(this, ApiError);
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  function normalizeError(status, body) {
    var err = body && body.error ? body.error : null;
    if (err && typeof err === 'object') {
      return new ApiError({ code: err.code || 'http_' + status, message: err.message || 'Request failed', retryable: !!err.retryable }, status);
    }
    var msg = status >= 500 ? "Can't reach your server." : 'Request failed.';
    return new ApiError({ code: 'http_' + status, message: msg, retryable: status >= 500 || status === 429 || status === 0 }, status);
  }

  function isApiError(e) {
    return !!e && e.name === 'ApiError';
  }

  function qs(params) {
    if (!params) return '';
    var parts = [];
    Object.keys(params).forEach(function (k) {
      var v = params[k];
      if (v === undefined || v === null || v === '') return;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    });
    return parts.length ? '?' + parts.join('&') : '';
  }

  function fillPath(path, vars) {
    return path.replace(/\{(\w+)\}/g, function (_, key) {
      return encodeURIComponent(vars && vars[key] != null ? vars[key] : '');
    });
  }

  /* ------------------------------------------------------------------ */
  /* HTTP adapter                                                        */
  /* ------------------------------------------------------------------ */

  /**
   * @param {object} [opts]
   * @param {string} [opts.baseUrl='/api/v1']
   * @param {Function} [opts.fetchImpl=fetch]
   * @param {object} [opts.tokens] {get(), set(access, refresh), clear()} — defaults to in-memory + localStorage
   * @param {string} [opts.wsBase] default derived from location (ws/wss) + baseUrl
   * @param {Function} [opts.WebSocketImpl]
   * @param {Function} [opts.EventSourceImpl]
   * @param {Function} [opts.random] for reconnect jitter
   * @param {boolean|object} [opts.cache=true] GET cache {ttlMs, namespace, storage, maxEntries}; false disables
   * @param {number} [opts.timeoutMs=15000] per-request AbortController timeout (20 s in data saver)
   * @param {number} [opts.retries=2] retryable GET attempts (1 in data saver)
   * @param {boolean} [opts.queueOffline=true] queue non-GET mutations while offline
   * @param {Function} [opts.sleep] injectable backoff sleep (tests)
   * @param {Function} [opts.isDataSaver] override data-saver detection
   */
  function createHttpAdapter(opts) {
    opts = opts || {};
    var baseUrl = (opts.baseUrl || REST_BASE).replace(/\/+$/, '');
    var fetchImpl = opts.fetchImpl || (typeof fetch === 'function' ? fetch.bind(global) : null);
    var WSImpl = opts.WebSocketImpl || global.WebSocket;
    var ESImpl = opts.EventSourceImpl || global.EventSource;
    var random = opts.random || Math.random;
    var sleep = opts.sleep || function (ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); };
    var memory = { access: '', refresh: '' };
    var storageKey = 'orbit.auth.tokens';

    /* ---------------- data saver + cache + offline queue ---------------- */
    var cacheEnabled = opts.cache !== false;
    var cacheOpts = typeof opts.cache === 'object' && opts.cache ? opts.cache : {};
    var cachePrefix = cacheOpts.namespace || 'orbit.api.cache:';
    var cacheStorage = cacheOpts.storage === false ? null : (cacheOpts.storage || null);
    var cacheMaxEntries = Math.max(4, Number(cacheOpts.maxEntries) || 40);
    var cacheMemory = {};
    var cacheMemMaxEntries = 0;
    function safeStorage() {
      if (cacheStorage && typeof cacheStorage.getItem === 'function') return cacheStorage;
      try { if (global.localStorage && typeof global.localStorage.getItem === 'function') return global.localStorage; } catch (_) {}
      return null;
    }
    function detectDataSaver() {
      if (typeof opts.isDataSaver === 'function') return !!opts.isDataSaver();
      try { if (global.OrbitDataSaver && typeof global.OrbitDataSaver.isDataSaver === 'function') return !!global.OrbitDataSaver.isDataSaver(); } catch (_) {}
      try {
        var st = safeStorage();
        var pref = st && st.getItem('orbit-data-saver');
        if (pref === 'on') return true;
        if (pref === 'off') return false;
      } catch (_) {}
      try {
        var nav = global.navigator;
        if (nav && nav.connection) {
          if (nav.connection.saveData) return true;
          var et = nav.connection.effectiveType;
          if (et === 'slow-2g' || et === '2g' || et === '3g') return true;
        }
      } catch (_) {}
      return false;
    }
    function cacheGet(key) {
      var k = String(key);
      if (cacheMemory[k]) return cacheMemory[k];
      var st = safeStorage();
      if (!st) return null;
      try {
        var raw = st.getItem(cachePrefix + k);
        if (!raw) return null;
        var entry = JSON.parse(raw);
        if (entry && typeof entry.ts === 'number') { cacheMemory[k] = entry; return entry; }
      } catch (_) {}
      return null;
    }
    function cacheSet(key, entry) {
      var k = String(key);
      var keys = Object.keys(cacheMemory);
      if (keys.length >= cacheMaxEntries && !cacheMemory[k]) {
        keys.sort(function (a, b) { return (cacheMemory[a].ts || 0) - (cacheMemory[b].ts || 0); });
        while (keys.length >= cacheMaxEntries) { var old = keys.shift(); delete cacheMemory[old]; }
      }
      cacheMemory[k] = entry;
      var st = safeStorage();
      if (st) { try { st.setItem(cachePrefix + k, JSON.stringify(entry)); } catch (_) {} }
    }
    function cacheClear() {
      Object.keys(cacheMemory).forEach(function (k) { delete cacheMemory[k]; });
      var st = safeStorage();
      if (!st) return;
      try {
        var keys = [];
        for (var i = 0; i < st.length; i += 1) { var key = st.key(i); if (key && key.indexOf(cachePrefix) === 0) keys.push(key); }
        keys.forEach(function (key) { st.removeItem(key); });
      } catch (_) {}
    }
    function cacheStats() { return { entries: Object.keys(cacheMemory).length, namespace: cachePrefix, enabled: cacheEnabled }; }

    var offlineKey = opts.offlineKey || 'orbit.api.offline-queue';
    function offlineRead() {
      var st = safeStorage();
      if (!st) return [];
      try { var raw = st.getItem(offlineKey); var list = raw ? JSON.parse(raw) : []; return Array.isArray(list) ? list : []; } catch (_) { return []; }
    }
    function offlineWrite(list) {
      var st = safeStorage();
      if (st) { try { st.setItem(offlineKey, JSON.stringify(list)); } catch (_) {} }
    }
    var isOnline = function () {
      if (typeof opts.isOnline === 'function') return !!opts.isOnline();
      try { return !(typeof global.navigator !== 'undefined' && global.navigator && global.navigator.onLine === false); } catch (_) { return true; }
    };
    function enqueueOffline(method, path, o) {
      var list = offlineRead();
      var entry = {
        id: 'q-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
        method: method, path: path, query: o.query || null, body: o.body === undefined ? null : o.body,
        headers: o.headers || null, createdAt: Date.now(), attempts: 0,
      };
      list.push(entry);
      if (list.length > 50) list.shift();
      offlineWrite(list);
      return entry.id;
    }
    var inflight = {};
    function getPolicy() {
      var saver = detectDataSaver();
      return {
        saver: saver,
        timeoutMs: opts.timeoutMs != null ? opts.timeoutMs : (saver ? 20000 : 15000),
        retries: opts.retries != null ? opts.retries : (saver ? 1 : 2),
        retryBaseMs: opts.retryBaseMs != null ? opts.retryBaseMs : (saver ? 600 : 300),
        ttlMs: cacheOpts.ttlMs != null ? cacheOpts.ttlMs : (saver ? 900000 : 300000),
      };
    }
    function retryDelay(attempt, baseMs) {
      var raw = Math.min(8000, baseMs * Math.pow(2, attempt));
      return Math.max(0, Math.round(raw * (0.8 + random() * 0.4)));
    }
    function isRetryable(err) {
      if (!err) return true;
      if (err.name === 'AbortError') return false;
      if (err.retryable === false) return false;
      if (err.status === 0 || err.status === 408 || err.status === 425 || err.status === 429 || err.status >= 500) return true;
      return !err.status;
    }
    function makeTimeoutError(ms) {
      var e = new ApiError({ code: 'timeout', message: 'Request timed out.', retryable: true }, 0);
      e.name = 'ApiError'; e.isTimeout = true; e.timeoutMs = ms;
      return e;
    }
    var tokenStore = opts.tokens || {
      get: function () {
        try {
          var raw = global.localStorage && global.localStorage.getItem(storageKey);
          if (raw) return JSON.parse(raw);
        } catch (_) {}
        return memory;
      },
      set: function (access, refresh) {
        memory = { access: access || '', refresh: refresh || memory.refresh || '' };
        try { global.localStorage && global.localStorage.setItem(storageKey, JSON.stringify(memory)); } catch (_) {}
      },
      clear: function () {
        memory = { access: '', refresh: '' };
        try { global.localStorage && global.localStorage.removeItem(storageKey); } catch (_) {}
      },
    };

    function resolveUrl(path, query) {
      var url = baseUrl + path + qs(query);
      return url;
    }

    function rawRequest(method, path, o) {
      o = o || {};
      if (!fetchImpl) return Promise.reject(new ApiError({ code: 'no_fetch', message: 'Fetch is not available.', retryable: false }, 0));
      var headers = Object.assign({ Accept: 'application/json' }, o.headers || {});
      var token = tokenStore.get();
      if (o.auth !== false && token && token.access) headers.Authorization = 'Bearer ' + token.access;
      if (o.ifNoneMatch) headers['If-None-Match'] = o.ifNoneMatch;
      var init = { method: method, headers: headers };
      if (o.formData) {
        init.body = o.formData;
      } else if (o.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        // Compact JSON — no pretty-printing whitespace over slow links.
        init.body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
      }
      // Timeout + caller abort combined into one AbortController.
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timeoutMs = o.timeoutMs != null ? o.timeoutMs : getPolicy().timeoutMs;
      var timedOut = false;
      var timer = 0;
      var external = o.signal;
      function onExternalAbort() { try { controller && controller.abort(); } catch (_) {} }
      if (external) {
        if (external.aborted) { var ab = new Error('Aborted'); ab.name = 'AbortError'; return Promise.reject(ab); }
        if (external.addEventListener) external.addEventListener('abort', onExternalAbort, { once: true });
      }
      if (controller) {
        init.signal = controller.signal;
        if (timeoutMs > 0) timer = setTimeout(function () { timedOut = true; try { controller.abort(); } catch (_) {} }, timeoutMs);
      } else if (external) {
        init.signal = external;
      }
      function cleanup() {
        if (timer) clearTimeout(timer);
        if (external && external.removeEventListener) external.removeEventListener('abort', onExternalAbort);
      }
      return fetchImpl(resolveUrl(path, o.query), init).then(function (res) {
        if (res.status === 304) { cleanup(); return { status: 304, body: null, res: res }; }
        if (res.status === 204) { cleanup(); return { status: 204, body: null, res: res }; }
        return res.text().then(function (text) {
          cleanup();
          var body = null;
          if (text) { try { body = JSON.parse(text); } catch (_) { body = null; } }
          if (!res.ok) throw normalizeError(res.status, body);
          return { status: res.status, body: body, res: res };
        });
      }, function (err) {
        cleanup();
        if (timedOut) throw makeTimeoutError(timeoutMs);
        if (err && err.name === 'AbortError') throw err;
        throw new ApiError({ code: 'network', message: "Can't reach your server.", retryable: true }, 0);
      });
    }

    var refreshing = null;
    function refreshTokens() {
      if (refreshing) return refreshing;
      var t = tokenStore.get();
      if (!t || !t.refresh) return Promise.reject(new ApiError({ code: 'unauthorized', message: 'Sign in again.', retryable: false }, 401));
      refreshing = rawRequest('POST', '/auth/refresh', { body: { refreshToken: t.refresh }, auth: false })
        .then(function (out) {
          var d = out.body || {};
          tokenStore.set(d.accessToken || d.access || '', d.refreshToken || d.refresh || t.refresh);
          refreshing = null;
          return d;
        }, function (err) {
          refreshing = null;
          tokenStore.clear();
          throw err;
        });
      return refreshing;
    }

    function request(method, path, o) {
      o = o || {};
      method = String(method || 'GET').toUpperCase();
      var isGet = method === 'GET' || method === 'HEAD';
      var url = resolveUrl(path, o.query);
      var key = o.cacheKey || url;
      var policy = getPolicy();
      var cacheable = isGet && cacheEnabled && o.cache !== false && !o.formData;

      // Offline mutation queue: never lose a send/post when the tunnel drops.
      if (!isGet && o.queueOffline !== false && opts.queueOffline !== false && !isOnline()) {
        var qid = enqueueOffline(method, path, o);
        return Promise.resolve({ queued: true, id: qid });
      }

      var cached = cacheable ? cacheGet(key) : null;
      if (cacheable && cached && !o.force && !o.reload) {
        var ttl = cached.ttl != null ? cached.ttl : policy.ttlMs;
        if (Date.now() - cached.ts <= ttl) return Promise.resolve(clone(cached.body));
      }

      var token = tokenStore.get();
      var coalesceKey = method + ' ' + url + ' ' + (o.auth !== false ? (token && token.access ? token.access : 'anon') : 'public');
      if (isGet && o.coalesce !== false && !o.force && !o.reload && inflight[coalesceKey]) return inflight[coalesceKey];

      var promise = (function () {
        var retries = isGet || o.retryUnsafe ? policy.retries : 0;
        function once(reqOpts) {
          return rawRequest(method, path, reqOpts).catch(function (err) {
            if (err && err.status === 401 && o.auth !== false && !o._retried && tokenStore.get().refresh) {
              return refreshTokens().then(function () {
                return rawRequest(method, path, Object.assign({}, reqOpts, { _retried: true, ifNoneMatch: null }));
              });
            }
            throw err;
          });
        }
        function attempt(n) {
          var reqOpts = Object.assign({}, o, {
            ifNoneMatch: cached && cached.etag ? cached.etag : null,
            timeoutMs: o.timeoutMs != null ? o.timeoutMs : policy.timeoutMs,
          });
          if (n > 0) reqOpts.ifNoneMatch = null;
          return once(reqOpts).then(function (out) {
            if (out.status === 304 && cached) {
              cached.ts = Date.now();
              cached.ttl = policy.ttlMs;
              cacheSet(key, cached);
              return clone(cached.body);
            }
            var body = out.body;
            if (cacheable && out.status === 200 && body !== null) {
              var etag = '';
              try { etag = (out.res && out.res.headers && out.res.headers.get && out.res.headers.get('ETag')) || ''; } catch (_) {}
              cacheSet(key, { body: body, etag: etag, ts: Date.now(), ttl: policy.ttlMs });
            }
            return body;
          }).catch(function (err) {
            if (n < retries && !(err && err.status === 401) && isRetryable(err)) {
              return sleep(retryDelay(n, policy.retryBaseMs)).then(function () { return attempt(n + 1); });
            }
            // Stale-if-error: a cached GET beats an error screen on a flaky link.
            if (cacheable && cached) return clone(cached.body);
            throw err;
          });
        }
        return attempt(0);
      })();

      if (isGet && o.coalesce !== false && !o.force && !o.reload) {
        inflight[coalesceKey] = promise;
        var clear = function () { if (inflight[coalesceKey] === promise) delete inflight[coalesceKey]; };
        promise.then(clear, clear);
      }
      return promise;
    }

    /** Flush queued offline mutations in order (stops on first failure). */
    function flushOfflineQueue() {
      var sent = 0;
      function step() {
        var list = offlineRead();
        if (!list.length) return Promise.resolve({ sent: sent, remaining: 0 });
        var item = list[0];
        return rawRequest(item.method, item.path, { body: item.body == null ? undefined : item.body, headers: item.headers || undefined, query: item.query || undefined })
          .then(function () {
            sent += 1;
            offlineWrite(offlineRead().filter(function (x) { return x.id !== item.id; }));
            return step();
          }, function (err) {
            item.attempts = (item.attempts || 0) + 1;
            var cur = offlineRead();
            for (var i = 0; i < cur.length; i += 1) { if (cur[i].id === item.id) { cur[i] = item; break; } }
            offlineWrite(cur);
            return { sent: sent, remaining: offlineRead().length, error: err && (err.code || err.message) };
          });
      }
      return step();
    }
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('online', function () { flushOfflineQueue(); });
    }

    function ep(name, vars, o) {
      var e = ENDPOINTS[name];
      if (!e) throw new Error('Unknown endpoint: ' + name);
      return request(e[0], fillPath(e[1], vars), o);
    }

    var api = {
      mode: 'http',
      baseUrl: baseUrl,
      request: request,
      setTokens: tokenStore.set,
      clearTokens: tokenStore.clear,
      getTokens: tokenStore.get,
      clearCache: cacheClear,
      cacheStats: cacheStats,
      offlineQueue: { list: offlineRead, flush: flushOfflineQueue, size: function () { return offlineRead().length; } },

      /* auth */
      register: function (payload) { return ep('register', null, { body: payload, auth: false }); },
      login: function (payload) {
        return ep('login', null, { body: payload, auth: false }).then(function (d) {
          if (d && (d.accessToken || d.access)) tokenStore.set(d.accessToken || d.access, d.refreshToken || d.refresh || '');
          return d;
        });
      },
      refresh: refreshTokens,
      logout: function () {
        return ep('logout', null, { body: { refreshToken: tokenStore.get().refresh || '' }, auth: false })
          .catch(function () { return null; })
          .then(function () { tokenStore.clear(); return { ok: true }; });
      },
      getMe: function () { return ep('me'); },
      updateMe: function (patch) { return ep('patchMe', null, { body: patch }); },
      createWsTicket: function () { return ep('wsTicket', null, { body: {} }); },

      /* users & search */
      getUser: function (handle) { return ep('user', { handle: handle }); },
      follow: function (handle) { return ep('follow', { handle: handle }, { body: {} }); },
      unfollow: function (handle) { return ep('unfollow', { handle: handle }); },
      search: function (q, types) { return ep('search', null, { query: { q: q, types: types || 'people,chats,posts,reels' } }); },

      /* chats */
      getChats: function (params) { return ep('chats', null, { query: params }); },
      getChat: function (id) { return ep('chat', { id: id }); },
      updateChat: function (id, patch) { return ep('patchChat', { id: id }, { body: patch }); },
      createChat: function (payload) { return ep('createChat', null, { body: payload }); },
      getMessages: function (chatId, params) { return ep('messages', { id: chatId }, { query: params }); },
      sendMessage: function (chatId, payload) { return ep('sendMessage', { id: chatId }, { body: payload }); },
      editMessage: function (id, body) { return ep('patchMessage', { id: id }, { body: { body: body } }); },
      deleteMessage: function (id, scope) { return ep('deleteMessage', { id: id }, { query: { for: scope || 'me' } }); },
      react: function (messageId, emoji) { return ep('reactions', { id: messageId }, { body: { emoji: emoji } }); },
      markRead: function (chatId, upTo) { return ep('read', { id: chatId }, { body: { upTo: upTo } }); },
      sendTyping: function (chatId) { return ep('typing', { id: chatId }, { body: {} }); },

      /* feed & posts */
      getFeed: function (params) { return ep('feed', null, { query: params }); },
      getPost: function (id) { return ep('post', { id: id }); },
      createPost: function (payload) { return ep('posts', null, { body: payload }); },
      likePost: function (id) { return ep('likePost', { id: id }, { body: {} }); },
      savePost: function (id) { return ep('savePost', { id: id }, { body: {} }); },
      getPostComments: function (id, params) { return ep('postComments', { id: id }, { query: params }); },
      addPostComment: function (id, payload) { return ep('addPostComment', { id: id }, { body: payload }); },

      /* stories */
      getStories: function () { return ep('stories'); },
      createStory: function (payload) { return ep('createStory', null, { body: payload }); },
      seenStory: function (storyId, itemId) { return ep('seenStory', { storyId: storyId }, { body: { itemId: itemId } }); },

      /* reels */
      getReels: function (params) { return ep('reels', null, { query: params }); },
      createReel: function (payload) { return ep('createReel', null, { body: payload }); },
      likeReel: function (id) { return ep('likeReel', { id: id }, { body: {} }); },
      saveReel: function (id) { return ep('saveReel', { id: id }, { body: {} }); },
      getReelComments: function (id, params) { return ep('reelComments', { id: id }, { query: params }); },
      addReelComment: function (id, payload) { return ep('addReelComment', { id: id }, { body: payload }); },

      /* saved, polls, media */
      getSaved: function (type) { return ep('saved', null, { query: { type: type || 'posts' } }); },
      vote: function (pollId, optionIds) { return ep('votes', { id: pollId }, { body: { optionIds: optionIds } }); },
      uploadMedia: function (fileOrBlob, fields) {
        var fd = new FormData();
        fd.append('file', fileOrBlob);
        if (fields) Object.keys(fields).forEach(function (k) { fd.append(k, fields[k]); });
        return ep('media', null, { formData: fd });
      },
      mediaUrl: function (id) { return baseUrl + fillPath('/media/{id}', { id: id }); },

      /* calls & sync */
      getCalls: function () { return ep('calls'); },
      startCall: function (chatId) { return ep('startCall', null, { body: { chatId: chatId } }); },
      endCall: function (id) { return ep('endCall', { id: id }, { body: {} }); },
      getIce: function () { return ep('ice'); },
      health: function () { return request('GET', '/health', { auth: false }); },
      sync: function (since) { return ep('sync', null, { query: { since: since || 0 } }); },

      /* realtime: WebSocket with ticket + resume, SSE fallback */
      subscribe: function (handlers, subOpts) {
        handlers = handlers || {};
        subOpts = subOpts || {};
        var closed = false;
        var ws = null;
        var es = null;
        var lastSeq = Number(subOpts.since) || 0;
        var attempts = 0;
        var reconnectTimer = 0;
        var ticket = null;

        function emit(type, evt) {
          if (evt && Number.isFinite(evt.seq) && evt.seq > lastSeq) lastSeq = evt.seq;
          try {
            if (typeof handlers[type] === 'function') handlers[type](evt && evt.data !== undefined ? evt.data : evt, evt);
            if (typeof handlers.onEvent === 'function') handlers.onEvent(evt);
          } catch (err) { console.error(err); }
        }
        function status(s, info) { try { if (handlers.onStatus) handlers.onStatus(s, info); } catch (_) {} }

        function wsUrl(t) {
          var base = opts.wsBase;
          if (!base) {
            var loc = global.location;
            var proto = loc && loc.protocol === 'https:' ? 'wss:' : 'ws:';
            var host = loc && loc.host ? loc.host : 'localhost';
            base = proto + '//' + host + baseUrl + WS_PATH;
          }
          return base + qs({ ticket: t || '', since: lastSeq || undefined });
        }

        function scheduleReconnect() {
          if (closed || reconnectTimer) return;
          attempts += 1;
          var delay = Math.min(30000, 600 * Math.pow(2, attempts - 1)) + Math.floor(random() * 300);
          reconnectTimer = setTimeout(function () {
            reconnectTimer = 0;
            connect();
          }, delay);
        }

        function onOpen() {
          attempts = 0;
          emit('sync.required', { seq: lastSeq, data: { since: lastSeq } });
          if (lastSeq > 0 && typeof api.sync === 'function') {
            api.sync(lastSeq).then(function (d) { emit('sync', { seq: d && d.seq ? d.seq : lastSeq, data: d }); }, function () {});
          }
          status('open');
        }

        function connect() {
          if (closed) return;
          status(attempts ? 'reconnecting' : 'connecting');
          ticket = api.createWsTicket ? api.createWsTicket().then(function (d) { return (d && (d.ticket || d.token)) || ''; }, function () { return ''; }) : Promise.resolve('');
          ticket.then(function (t) {
            if (closed) return;
            if (WSImpl) {
              try {
                ws = new WSImpl(wsUrl(t));
                ws.onopen = onOpen;
                ws.onmessage = function (msg) {
                  var evt;
                  try { evt = JSON.parse(msg.data); } catch (_) { return; }
                  if (evt && evt.type) emit(evt.type, evt);
                };
                ws.onclose = function () {
                  ws = null;
                  if (closed) return;
                  status('offline');
                  scheduleReconnect();
                };
                ws.onerror = function () { status('error'); };
              } catch (_) { useSse(); }
            } else {
              useSse();
            }
          });
        }

        function useSse() {
          if (closed || !ESImpl) { scheduleReconnect(); return; }
          try {
            es = new ESImpl(resolveUrl(EVENTS_PATH, { since: lastSeq || undefined }));
            es.onopen = onOpen;
            es.onmessage = function (msg) {
              var evt;
              try { evt = JSON.parse(msg.data); } catch (_) { return; }
              if (evt && evt.type) emit(evt.type, evt);
            };
            es.onerror = function () {
              if (closed) return;
              status('offline');
              if (es) { try { es.close(); } catch (_) {} es = null; }
              scheduleReconnect();
            };
          } catch (_) { scheduleReconnect(); }
        }

        connect();
        return {
          close: function () {
            closed = true;
            if (reconnectTimer) clearTimeout(reconnectTimer);
            if (ws) { try { ws.close(); } catch (_) {} ws = null; }
            if (es) { try { es.close(); } catch (_) {} es = null; }
            status('closed');
          },
          get lastSeq() { return lastSeq; },
        };
      },
    };
    return api;
  }

  /* ------------------------------------------------------------------ */
  /* Legacy mock -> Orbit fixtures (backwards compatibility)             */
  /* ------------------------------------------------------------------ */

  var ACCENTS = { 0: 1, 1: 1, 2: 2, 3: 4, 4: 3, 5: 6, 6: 5 };

  /**
   * Convert the earlier `window.PPIPAC_MOCK` shape ({chats, stories, posts})
   * into Orbit-shaped fixtures ({users, chats, messages, posts, stories, reels, callLog}).
   */
  function legacyToOrbit(legacy) {
    legacy = legacy || {};
    var users = [{ id: 'me', name: 'Jáchym', handle: 'jachym', initials: 'J', colorKey: 1, bio: 'Designing calm software.', followers: 128, following: 86, online: true }];
    var chats = [];
    var messages = {};
    var msgSeq = 0;
    (legacy.chats || []).forEach(function (c) {
      var isGroup = c.name === 'Design crew' || c.name === 'Family';
      users.push({
        id: c.id, name: c.name, handle: c.id, initials: c.initials || c.name.slice(0, 1),
        colorKey: ACCENTS[c.accent] || 2, bio: '', followers: 0, following: 0, online: !!c.online,
      });
      chats.push({
        id: c.id, kind: isGroup ? 'group' : 'dm', title: c.name, members: ['me', c.id],
        avatar: { initials: c.initials, colorKey: ACCENTS[c.accent] || 2 },
        pinned: c.id === 'design-crew', muted: !!c.muted, unread: c.unread || 0,
        lastMessageAt: new Date().toISOString(), preview: c.preview || '', previewKind: 'text',
        capabilities: { send: c.id !== 'ppipac-bot', edit: true, delete: true, react: true, poll: c.id !== 'ppipac-bot', vote: c.id !== 'ppipac-bot', call: c.id === 'mira' || c.id === 'tomas', story: true, media: true },
      });
      messages[c.id] = (c.messages || []).map(function (m) {
        msgSeq += 1;
        return {
          id: m.id || 'm' + msgSeq, clientId: 'c' + msgSeq, chatId: c.id,
          authorId: m.from === 'me' ? 'me' : c.id, authorName: m.sender || null,
          body: m.text, kind: 'text', replyTo: m.replyTo || null,
          reactions: m.reaction ? [{ emoji: m.reaction.emoji, userIds: ['me'], me: true, count: m.reaction.count || 1 }] : [],
          status: m.from === 'me' ? 'read' : 'sent', sentAt: new Date().toISOString(),
        };
      });
    });
    var postPhotos = ['assets/photos/valley.webp', 'assets/photos/lighthouse.webp', 'assets/photos/cafe.webp'];
    var posts = (legacy.posts || []).map(function (p, i) {
      var uid = 'u-' + p.id;
      users.push({ id: uid, name: p.author, handle: String(p.handle || '@' + p.author).replace(/^@/, ''), initials: p.initials, colorKey: ACCENTS[p.accent] || 2, bio: '', followers: 40, following: 20, online: i === 0 });
      return {
        id: p.id, authorId: uid, media: [{ id: 'pm-' + p.id, kind: 'image', url: postPhotos[i % postPhotos.length], width: 1080, height: 1350, alt: p.caption }],
        caption: p.caption, tags: p.tags || '', likes: p.likes || 0, liked: !!p.liked, comments: p.comments || 0, saved: false,
        createdAt: new Date().toISOString(),
      };
    });
    var storyPhotos = ['assets/photos/story-david.webp', 'assets/photos/lake.webp', 'assets/photos/road.webp', 'assets/photos/reel-golden.webp', 'assets/photos/pourover.webp', 'assets/photos/latte.webp'];
    var stories = (legacy.stories || []).map(function (s, i) {
      var uid = s.mine ? 'me' : 'u-s-' + s.id;
      if (!s.mine) users.push({ id: uid, name: s.name, handle: s.id, initials: s.initials, colorKey: ACCENTS[s.accent] || 3, bio: '', followers: 12, following: 30, online: false });
      return {
        id: s.id, userId: uid, author: s.name, initials: s.initials, colorKey: ACCENTS[s.accent] || 3, seenAll: !!s.seen,
        items: [{ id: s.id + '-i1', kind: 'image', src: storyPhotos[i % storyPhotos.length], durMs: 5000, caption: '', seen: !!s.seen }],
      };
    });
    var reelPhotos = ['assets/photos/reel-paddle.webp', 'assets/photos/reel-waves.webp', 'assets/photos/reel-falls.webp', 'assets/photos/reel-concert.webp', 'assets/photos/fjord.webp'];
    var reels = reelPhotos.map(function (src, i) {
      var author = users[(i % Math.max(1, users.length - 1)) + 1] || users[0];
      return {
        id: 'reel-' + (i + 1), authorId: author.id, src: src, poster: src,
        caption: ['Morning paddle before the city wakes.', 'Waves doing their thing.', 'Cold water, clear head.', 'Sound on for the encore.', 'Ferry light over the fjord.'][i],
        audio: 'Original audio', likes: 120 + i * 37, liked: i === 1, comments: 4 + i, shares: 2, saved: false, durMs: 5200,
      };
    });
    var types = ['in', 'out', 'missed', 'out', 'in', 'out'];
    var callLog = types.map(function (dir, i) {
      var c = chats[i % Math.max(1, chats.length)] || { id: 'c1', title: 'Mira' };
      var u = users[(i % Math.max(1, users.length - 1)) + 1] || users[0];
      return { id: 'call-' + i, chatId: c.id, userId: u.id, name: u.name, dir: dir, state: dir === 'missed' ? 'missed' : 'ended', startedAt: new Date(Date.now() - i * 3600000).toISOString(), durSec: dir === 'missed' ? 0 : 42 + i * 17 };
    });
    return { users: users, chats: chats, messages: messages, posts: posts, stories: stories, reels: reels, callLog: callLog, me: { id: 'me', name: 'Jáchym', handle: 'jachym', initials: 'J', colorKey: 1 } };
  }

  /* ------------------------------------------------------------------ */
  /* Mock adapter (in-memory, offline, optimistic)                       */
  /* ------------------------------------------------------------------ */

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function uid(prefix) { return prefix + '-' + Math.random().toString(36).slice(2, 9); }

  /**
   * @param {object} [opts]
   * @param {object} [opts.fixtures] Orbit fixtures (users, chats, messages, posts, stories, reels, callLog, me)
   * @param {number[]} [opts.latency=[240, 420]] simulated ms range (0 for tests)
   */
  function createMockAdapter(opts) {
    opts = opts || {};
    var fx = clone(opts.fixtures || (global.ORBIT_FIXTURES ? global.ORBIT_FIXTURES : legacyToOrbit(global.PPIPAC_MOCK || {})));
    var latency = opts.latency || [240, 420];
    var subscribers = new Set();
    var seq = 0;
    var timers = new Set();
    var db = {
      me: fx.me || (fx.users && fx.users[0]) || { id: 'me', name: 'You', handle: 'you', initials: 'Y', colorKey: 1 },
      users: fx.users || [],
      chats: fx.chats || [],
      messages: fx.messages || {},
      posts: fx.posts || [],
      stories: fx.stories || [],
      reels: fx.reels || [],
      callLog: fx.callLog || [],
      storySeen: fx.storySeen || {},
      polls: fx.polls || {},
    };
    // Index messages by chat when fixtures provide a flat array.
    if (Array.isArray(db.messages)) {
      var byChat = {};
      db.messages.forEach(function (m) { (byChat[m.chatId] = byChat[m.chatId] || []).push(m); });
      db.messages = byChat;
    }

    function delay(ms) {
      return new Promise(function (res) {
        var t = setTimeout(function () { timers.delete(t); res(); }, ms);
        timers.add(t);
      });
    }
    function wait() {
      if (!latency || !latency.length) return Promise.resolve();
      var lo = latency[0];
      var hi = latency.length > 1 ? latency[1] : lo;
      return delay(lo + Math.floor(Math.random() * Math.max(1, hi - lo + 1)));
    }
    function emit(evt) {
      seq += 1;
      var full = Object.assign({ seq: seq, ts: Date.now() }, evt);
      subscribers.forEach(function (sub) {
        try {
          if (sub.lastSeq && full.seq <= sub.lastSeq) return;
          if (sub.handler) sub.handler(full);
        } catch (err) { console.error(err); }
      });
      return full;
    }
    function later(ms, fn) {
      var t = setTimeout(function () { timers.delete(t); fn(); }, ms);
      timers.add(t);
    }
    function notFound(what) {
      return Promise.reject(new ApiError({ code: 'not_found', message: what + ' not found.', retryable: false }, 404));
    }
    function findChat(id) { return db.chats.find(function (c) { return c.id === id; }); }
    function chatMessages(id) {
      if (!db.messages[id]) db.messages[id] = [];
      return db.messages[id];
    }
    function findMsg(id) {
      var keys = Object.keys(db.messages);
      for (var i = 0; i < keys.length; i += 1) {
        var list = db.messages[keys[i]];
        var m = list.find(function (x) { return x.id === id; });
        if (m) return { msg: m, chatId: keys[i], list: list };
      }
      return null;
    }
    function page(items, cursor, limit) {
      limit = Math.max(1, Number(limit) || 20);
      var start = 0;
      if (cursor) {
        var idx = items.findIndex(function (x) { return x && x.id === cursor; });
        start = idx >= 0 ? idx + 1 : Number(cursor) || 0;
      }
      var slice = items.slice(start, start + limit);
      var nextCursor = start + limit < items.length && slice.length ? slice[slice.length - 1].id : null;
      return { items: clone(slice), nextCursor: nextCursor };
    }

    var api = {
      mode: 'mock',
      _db: db,
      latency: latency,
      /* auth */
      register: function (payload) {
        return wait().then(function () {
          db.me = Object.assign({ id: 'me', colorKey: 1 }, db.me, {
            name: payload && payload.name || db.me.name, handle: payload && payload.handle || db.me.handle,
            initials: (payload && payload.name ? payload.name : db.me.name || 'Y').slice(0, 1).toUpperCase(),
          });
          return { accessToken: 'mock-access', refreshToken: 'mock-refresh', user: clone(db.me) };
        });
      },
      login: function (payload) {
        return wait().then(function () {
          if (!payload || !payload.email || !payload.password) {
            throw new ApiError({ code: 'invalid_credentials', message: 'Email or password is incorrect.', retryable: false }, 422);
          }
          return { accessToken: 'mock-access', refreshToken: 'mock-refresh', user: clone(db.me) };
        });
      },
      refresh: function () { return wait().then(function () { return { accessToken: 'mock-access', refreshToken: 'mock-refresh' }; }); },
      logout: function () { return wait().then(function () { return { ok: true }; }); },
      getMe: function () { return wait().then(function () { return clone(db.me); }); },
      updateMe: function (patch) { return wait().then(function () { Object.assign(db.me, patch || {}); return clone(db.me); }); },
      createWsTicket: function () { return Promise.resolve({ ticket: 'mock-ticket' }); },

      /* users */
      getUser: function (handle) {
        return wait().then(function () {
          var u = db.users.find(function (x) { return x.handle === handle || x.id === handle; });
          if (!u) throw new ApiError({ code: 'not_found', message: 'User not found.', retryable: false }, 404);
          return clone(u);
        });
      },
      follow: function (handle) {
        return wait().then(function () {
          var u = db.users.find(function (x) { return x.handle === handle || x.id === handle; });
          if (!u) throw new ApiError({ code: 'not_found', message: 'User not found.', retryable: false }, 404);
          u.following = true; u.followers = (u.followers || 0) + 1;
          return { following: true, followers: u.followers };
        });
      },
      unfollow: function (handle) {
        return wait().then(function () {
          var u = db.users.find(function (x) { return x.handle === handle || x.id === handle; });
          if (!u) throw new ApiError({ code: 'not_found', message: 'User not found.', retryable: false }, 404);
          u.following = false; u.followers = Math.max(0, (u.followers || 1) - 1);
          return { following: false, followers: u.followers };
        });
      },
      search: function (q) {
        return wait().then(function () {
          var query = String(q || '').toLowerCase();
          function match(s) { return String(s || '').toLowerCase().includes(query); }
          return {
            people: clone(db.users.filter(function (u) { return match(u.name) || match(u.handle); }).slice(0, 6)),
            chats: clone(db.chats.filter(function (c) { return match(c.title || c.preview); }).slice(0, 6)),
            posts: clone(db.posts.filter(function (p) { return match(p.caption); }).slice(0, 6)),
            reels: clone(db.reels.filter(function (r) { return match(r.caption); }).slice(0, 6)),
          };
        });
      },

      /* chats */
      getChats: function (params) {
        params = params || {};
        return wait().then(function () {
          var list = db.chats.slice();
          if (params.filter === 'unread') list = list.filter(function (c) { return c.unread > 0; });
          if (params.filter === 'groups') list = list.filter(function (c) { return c.kind === 'group'; });
          if (params.q) {
            var q = String(params.q).toLowerCase();
            list = list.filter(function (c) { return String(c.title || '').toLowerCase().includes(q) || String(c.preview || '').toLowerCase().includes(q); });
          }
          list.sort(function (a, b) { return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0); });
          return page(list, params.cursor, params.limit || 50);
        });
      },
      getChat: function (id) { return wait().then(function () { var c = findChat(id); if (!c) throw new ApiError({ code: 'not_found', message: 'Chat not found.', retryable: false }, 404); return clone(c); }); },
      updateChat: function (id, patch) {
        return wait().then(function () {
          var c = findChat(id);
          if (!c) throw new ApiError({ code: 'not_found', message: 'Chat not found.', retryable: false }, 404);
          Object.assign(c, patch || {});
          return clone(c);
        });
      },
      createChat: function (payload) {
        return wait().then(function () {
          var c = {
            id: uid('chat'), kind: payload && payload.kind || 'dm', title: payload && payload.title || 'New chat',
            members: ['me'].concat((payload && payload.memberIds) || []), pinned: false, muted: false, unread: 0,
            lastMessageAt: new Date().toISOString(), preview: '', previewKind: 'text',
            capabilities: { send: true, edit: true, delete: true, react: true, poll: true, vote: true, call: false, story: true, media: true },
          };
          db.chats.unshift(c);
          return clone(c);
        });
      },
      getMessages: function (chatId, params) {
        params = params || {};
        return wait().then(function () {
          if (!findChat(chatId)) throw new ApiError({ code: 'not_found', message: 'Chat not found.', retryable: false }, 404);
          var list = chatMessages(chatId);
          var limit = Number(params.limit) || 40;
          if (params.cursor) {
            var idx = list.findIndex(function (m) { return m.id === params.cursor; });
            var end = idx > 0 ? idx : list.length;
            var start = Math.max(0, end - limit);
            return { items: clone(list.slice(start, end)), nextCursor: start > 0 ? list[start].id : null, seq: seq };
          }
          var recent = list.slice(-limit);
          return { items: clone(recent), nextCursor: list.length > limit ? list[list.length - limit - 1].id : null, seq: seq };
        });
      },
      sendMessage: function (chatId, payload) {
        payload = payload || {};
        return wait().then(function () {
          var chat = findChat(chatId);
          if (!chat) throw new ApiError({ code: 'not_found', message: 'Chat not found.', retryable: false }, 404);
          if (chat.capabilities && chat.capabilities.send === false) {
            throw new ApiError({ code: 'forbidden', message: "You can't send messages in this chat.", retryable: false }, 403);
          }
          var msg = {
            id: uid('m'), clientId: payload.clientId || uid('c'), chatId: chatId, authorId: 'me',
            body: payload.body || '', kind: payload.kind || 'text', replyTo: payload.replyTo || null,
            media: payload.mediaIds ? payload.mediaIds.map(function (id) { return { id: id, kind: 'image', url: '', width: 1, height: 1, alt: '' }; }) : [],
            poll: payload.poll || undefined, reactions: [], status: 'sending', sentAt: new Date().toISOString(),
          };
          chatMessages(chatId).push(msg);
          chat.preview = 'You: ' + (msg.body || (msg.kind === 'image' ? 'Photo' : msg.kind === 'voice' ? 'Voice note' : msg.kind));
          chat.lastMessageAt = msg.sentAt;
          chat.unread = 0;
          var sent = clone(msg);
          // Optimistic delivery pipeline: sending → sent (+300) → delivered (+900) → read (+1800).
          var steps = [[300, 'sent'], [900, 'delivered'], [1800, 'read']];
          steps.forEach(function (step) {
            later(step[0], function () {
              var found = findMsg(msg.id);
              if (!found) return;
              found.msg.status = step[1];
              emit(step[1] === 'read' ? { type: 'receipt.read', chatId: chatId, data: { chatId: chatId, messageId: msg.id, upTo: msg.id, status: 'read' } }
                : { type: 'message.updated', chatId: chatId, data: clone(found.msg) });
            });
          });
          emit({ type: 'message.new', chatId: chatId, data: clone(msg) });
          return sent;
        });
      },
      editMessage: function (id, body) {
        return wait().then(function () {
          var f = findMsg(id);
          if (!f) return notFound('Message');
          f.msg.body = body; f.msg.editedAt = new Date().toISOString();
          emit({ type: 'message.updated', chatId: f.chatId, data: clone(f.msg) });
          return clone(f.msg);
        });
      },
      deleteMessage: function (id, scope) {
        return wait().then(function () {
          var f = findMsg(id);
          if (!f) return notFound('Message');
          if (scope === 'all') { f.msg.kind = 'deleted'; f.msg.body = ''; f.msg.media = []; f.msg.poll = undefined; }
          else { f.list.splice(f.list.indexOf(f.msg), 1); }
          emit({ type: 'message.deleted', chatId: f.chatId, data: { id: id, chatId: f.chatId, for: scope || 'me' } });
          return { ok: true };
        });
      },
      react: function (messageId, emoji) {
        return wait().then(function () {
          var f = findMsg(messageId);
          if (!f) return notFound('Message');
          var list = f.msg.reactions || (f.msg.reactions = []);
          var existing = list.find(function (r) { return r.emoji === emoji; });
          if (existing && existing.me) {
            existing.me = false; existing.userIds = (existing.userIds || []).filter(function (u) { return u !== 'me'; });
            if (!existing.userIds.length) list.splice(list.indexOf(existing), 1);
          } else {
            if (existing) { existing.me = true; existing.userIds = (existing.userIds || []).concat(['me']); }
            else list.push({ emoji: emoji, userIds: ['me'], me: true });
          }
          list.forEach(function (r) { r.count = Math.max(r.count || 0, (r.userIds || []).length); });
          emit({ type: 'reaction.updated', chatId: f.chatId, data: { messageId: messageId, chatId: f.chatId, reactions: clone(list) } });
          return { messageId: messageId, reactions: clone(list) };
        });
      },
      markRead: function (chatId, upTo) {
        return wait().then(function () {
          var chat = findChat(chatId);
          if (chat) chat.unread = 0;
          emit({ type: 'receipt.read', chatId: chatId, data: { chatId: chatId, upTo: upTo || null } });
          return { ok: true };
        });
      },
      sendTyping: function (chatId) {
        return wait().then(function () { emit({ type: 'typing', chatId: chatId, data: { chatId: chatId, userId: 'me', until: Date.now() + 5000 } }); return { ok: true }; });
      },

      /* feed */
      getFeed: function (params) {
        params = params || {};
        return wait().then(function () {
          var list = db.posts.slice();
          if (params.tab === 'following') list = list.filter(function (p, i) { return i % 2 === 0; });
          return page(list, params.cursor, params.limit || 10);
        });
      },
      getPost: function (id) { return wait().then(function () { var p = db.posts.find(function (x) { return x.id === id; }); if (!p) throw new ApiError({ code: 'not_found', message: 'Post not found.', retryable: false }, 404); return clone(p); }); },
      createPost: function (payload) {
        return wait().then(function () {
          var p = { id: uid('post'), authorId: 'me', media: (payload && payload.mediaIds || []).map(function (id) { return { id: id, kind: 'image', url: '', width: 4, height: 5, alt: payload.caption || '' }; }), caption: payload && payload.caption || '', likes: 0, liked: false, comments: 0, saved: false, createdAt: new Date().toISOString() };
          db.posts.unshift(p);
          return clone(p);
        });
      },
      likePost: function (id) {
        return wait().then(function () {
          var p = db.posts.find(function (x) { return x.id === id; });
          if (!p) return notFound('Post');
          p.liked = !p.liked; p.likes = Math.max(0, (p.likes || 0) + (p.liked ? 1 : -1));
          return { liked: p.liked, likes: p.likes };
        });
      },
      savePost: function (id) {
        return wait().then(function () {
          var p = db.posts.find(function (x) { return x.id === id; });
          if (!p) return notFound('Post');
          p.saved = !p.saved;
          return { saved: p.saved };
        });
      },
      getPostComments: function (id, params) { return wait().then(function () { return page([], null, 20); }); },
      addPostComment: function (id, payload) {
        return wait().then(function () {
          var p = db.posts.find(function (x) { return x.id === id; });
          if (!p) return notFound('Post');
          p.comments = (p.comments || 0) + 1;
          return { id: uid('cm'), postId: id, authorId: 'me', body: payload && payload.body || '', createdAt: new Date().toISOString() };
        });
      },

      /* stories */
      getStories: function () { return wait().then(function () { return { items: clone(db.stories), nextCursor: null }; }); },
      createStory: function (payload) {
        return wait().then(function () {
          var s = { id: uid('story'), userId: 'me', author: db.me.name, initials: db.me.initials, colorKey: db.me.colorKey, seenAll: false, items: (payload && payload.items || []).map(function (it) { return { id: uid('si'), kind: it.kind || 'image', src: it.src || '', durMs: it.durMs || 5000, caption: it.caption || '', seen: false }; }) };
          db.stories.unshift(s);
          return clone(s);
        });
      },
      seenStory: function (storyId, itemId) {
        return wait().then(function () {
          var s = db.stories.find(function (x) { return x.id === storyId; });
          if (s) {
            s.items.forEach(function (it) { if (it.id === itemId) it.seen = true; });
            s.seenAll = s.items.every(function (it) { return it.seen; });
          }
          db.storySeen[storyId] = true;
          emit({ type: 'story.seen', data: { storyId: storyId, itemId: itemId } });
          return { ok: true };
        });
      },

      /* reels */
      getReels: function (params) { params = params || {}; return wait().then(function () { return page(db.reels, params.cursor, params.limit || 10); }); },
      createReel: function (payload) {
        return wait().then(function () {
          var r = { id: uid('reel'), authorId: 'me', src: payload && payload.mediaId || '', poster: payload && payload.poster || '', caption: payload && payload.caption || '', audio: payload && payload.audio || 'Original audio', likes: 0, liked: false, comments: 0, shares: 0, saved: false, durMs: 5200 };
          db.reels.unshift(r);
          return clone(r);
        });
      },
      likeReel: function (id) {
        return wait().then(function () {
          var r = db.reels.find(function (x) { return x.id === id; });
          if (!r) return notFound('Reel');
          r.liked = !r.liked; r.likes = Math.max(0, (r.likes || 0) + (r.liked ? 1 : -1));
          return { liked: r.liked, likes: r.likes };
        });
      },
      saveReel: function (id) {
        return wait().then(function () {
          var r = db.reels.find(function (x) { return x.id === id; });
          if (!r) return notFound('Reel');
          r.saved = !r.saved;
          return { saved: r.saved };
        });
      },
      getReelComments: function (id, params) { return wait().then(function () { return page([], null, 20); }); },
      addReelComment: function (id, payload) {
        return wait().then(function () {
          var r = db.reels.find(function (x) { return x.id === id; });
          if (!r) return notFound('Reel');
          r.comments = (r.comments || 0) + 1;
          return { id: uid('rc'), reelId: id, authorId: 'me', body: payload && payload.body || '', createdAt: new Date().toISOString() };
        });
      },
      getSaved: function (type) {
        return wait().then(function () {
          return type === 'reels'
            ? { items: clone(db.reels.filter(function (r) { return r.saved; })), nextCursor: null }
            : { items: clone(db.posts.filter(function (p) { return p.saved; })), nextCursor: null };
        });
      },

      /* polls */
      vote: function (pollId, optionIds) {
        return wait().then(function () {
          var poll = db.polls[pollId];
          if (!poll) throw new ApiError({ code: 'not_found', message: 'Poll not found.', retryable: false }, 404);
          if (poll.closed) throw new ApiError({ code: 'conflict', message: 'This poll is closed.', retryable: false }, 409);
          var ids = Array.isArray(optionIds) ? optionIds : [optionIds];
          if (!poll.multiple) ids = ids.slice(0, 1);
          poll.options.forEach(function (o) {
            var had = (poll.myVotes || []).indexOf(o.id) >= 0;
            var has = ids.indexOf(o.id) >= 0;
            if (had && !has) o.votes = Math.max(0, o.votes - 1);
            if (!had && has) o.votes += 1;
          });
          poll.myVotes = ids;
          emit({ type: 'poll.updated', data: { poll: clone(poll) } });
          return clone(poll);
        });
      },

      /* media */
      uploadMedia: function (fileOrBlob) {
        return wait().then(function () {
          var name = fileOrBlob && fileOrBlob.name ? fileOrBlob.name : 'upload';
          return { id: uid('media'), kind: 'image', url: typeof URL !== 'undefined' && URL.createObjectURL && fileOrBlob instanceof Blob ? URL.createObjectURL(fileOrBlob) : 'assets/photos/valley.webp', poster: '', width: 1080, height: 1350, alt: name };
        });
      },
      mediaUrl: function (id) { return '/api/v1/media/' + encodeURIComponent(id); },

      /* calls */
      getCalls: function () { return wait().then(function () { return { items: clone(db.callLog), nextCursor: null }; }); },
      startCall: function (chatId) {
        return wait().then(function () {
          var c = findChat(chatId);
          if (!c) return notFound('Chat');
          if (c.capabilities && c.capabilities.call === false) throw new ApiError({ code: 'forbidden', message: "Calls aren't available for this chat.", retryable: false }, 403);
          return { id: uid('call'), chatId: chatId, peerId: c.members && c.members[1] || chatId, dir: 'out', state: 'ringing', startedAt: new Date().toISOString(), durSec: 0 };
        });
      },
      endCall: function (id) { return wait().then(function () { return { id: id, state: 'ended' }; }); },
      getIce: function () { return wait().then(function () { return { iceServers: [] }; }); },
      health: function () { return wait().then(function () { return { ok: true, mode: 'mock' }; }); },
      sync: function (since) { return wait().then(function () { return { seq: seq, since: since || 0, chats: clone(db.chats), items: [] }; }); },

      /* realtime (in-memory pub/sub, mirrors WS envelope + since resume) */
      subscribe: function (handlers, subOpts) {
        handlers = handlers || {};
        subOpts = subOpts || {};
        var sub = { handler: null, lastSeq: Number(subOpts.since) || 0, closed: false };
        sub.handler = function (evt) {
          if (sub.closed) return;
          if (Number.isFinite(evt.seq) && evt.seq > sub.lastSeq) sub.lastSeq = evt.seq;
          try {
            if (typeof handlers[evt.type] === 'function') handlers[evt.type](evt.data, evt);
            if (typeof handlers.onEvent === 'function') handlers.onEvent(evt);
          } catch (err) { console.error(err); }
        };
        subscribers.add(sub);
        later(0, function () {
          if (sub.closed) return;
          try { if (handlers.onStatus) handlers.onStatus('open'); } catch (_) {}
          try { if (handlers['sync.required']) handlers['sync.required']({ since: sub.lastSeq }, { seq: seq, type: 'sync.required', data: { since: sub.lastSeq } }); } catch (_) {}
        });
        return {
          close: function () { sub.closed = true; subscribers.delete(sub); },
          get lastSeq() { return sub.lastSeq; },
        };
      },
      /** Test hook: cancel pending timers & subscriptions. */
      _dispose: function () {
        timers.forEach(function (t) { clearTimeout(t); });
        timers.clear();
        subscribers.forEach(function (s) { s.closed = true; });
        subscribers.clear();
      },
    };
    return api;
  }

  function createApi(opts) {
    opts = opts || {};
    if (opts.adapter) return opts.adapter;
    if (opts.mode === 'http') return createHttpAdapter(opts);
    return createMockAdapter(opts);
  }

  global.OrbitAPI = Object.freeze({
    REST_BASE: REST_BASE,
    WS_PATH: WS_PATH,
    EVENTS_PATH: EVENTS_PATH,
    ENDPOINTS: ENDPOINTS,
    WS_EVENTS: WS_EVENTS,
    ApiError: ApiError,
    isApiError: isApiError,
    createHttpAdapter: createHttpAdapter,
    createMockAdapter: createMockAdapter,
    createApi: createApi,
    legacyToOrbit: legacyToOrbit,
  });
})(typeof window !== 'undefined' ? window : globalThis);
