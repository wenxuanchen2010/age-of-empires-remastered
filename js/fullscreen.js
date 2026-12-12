/**
 * Cross-Platform True Fullscreen Controller (F11-equivalent + iPadOS Safari fallback)
 * Syncs all .btn-fullscreen buttons across Main Menu, Lobby, and In-Game HUD.
 */
window.AOE_FULLSCREEN = (function () {
  const listeners = new Set();
  let immersiveFallback = false;
  let toastTimer = null;

  const ICON_ENTER = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>`;
  const ICON_EXIT = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 14 10 14 10 20"></polyline><polyline points="20 10 14 10 14 4"></polyline><line x1="14" y1="10" x2="21" y2="3"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>`;

  function getNativeFsElement() {
    return (
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement ||
      null
    );
  }

  function isNativeSupported() {
    const el = document.documentElement;
    return Boolean(
      document.fullscreenEnabled ||
        document.webkitFullscreenEnabled ||
        (el && (el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen))
    );
  }

  function isFullscreen() {
    return Boolean(getNativeFsElement()) || immersiveFallback;
  }

  function showToast(msg) {
    let el = document.getElementById('fs-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'fs-toast';
      el.className = 'fs-toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove('visible');
    }, 3600);
  }

  function notify() {
    const active = isFullscreen();
    document.body.classList.toggle('is-fullscreen', active);
    document.body.classList.toggle('immersive-fs', immersiveFallback && !getNativeFsElement());
    syncButtons();
    listeners.forEach((fn) => {
      try {
        fn(active);
      } catch (_) {}
    });
  }

  function syncButtons() {
    const active = isFullscreen();
    const I18N = window.AOE_I18N;
    const label = I18N
      ? I18N.t(active ? 'exit_fullscreen' : 'fullscreen')
      : active
      ? 'Exit Fullscreen'
      : 'Fullscreen';
    document.querySelectorAll('.btn-fullscreen').forEach((btn) => {
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.setAttribute('title', label);
      const iconHost = btn.querySelector('.fs-icon');
      const textHost = btn.querySelector('.fs-label');
      if (iconHost) iconHost.innerHTML = active ? ICON_EXIT : ICON_ENTER;
      if (textHost) textHost.textContent = label;
    });
  }

  function withTimeout(promise, ms) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('fullscreen-timeout')), ms);
      }),
    ]).finally(() => clearTimeout(timer));
  }

  async function enter() {
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
    if (req && isNativeSupported()) {
      try {
        const p = req.call(el, { navigationUI: 'hide' });
        if (p && typeof p.then === 'function') {
          await withTimeout(p, 500);
        } else {
          await new Promise((r) => setTimeout(r, 80));
        }
        if (getNativeFsElement()) {
          immersiveFallback = false;
          notify();
          return { ok: true, mode: 'native' };
        }
      } catch (_) {
        // Fallback smoothly (e.g., iPadOS Safari, embedded webview, or iframe restriction)
      }
    }
    immersiveFallback = true;
    notify();
    const I18N = window.AOE_I18N;
    showToast(
      I18N
        ? I18N.t('fs_ios_hint')
        : 'Immersive view enabled · On iPad Safari, use Share → Add to Home Screen for full screen'
    );
    return { ok: true, mode: 'immersive' };
  }

  async function exit() {
    const nativeEl = getNativeFsElement();
    if (nativeEl) {
      const ex = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
      if (ex) {
        try {
          const p = ex.call(document);
          if (p && typeof p.then === 'function') await withTimeout(p, 400);
        } catch (_) {}
      }
    }
    immersiveFallback = false;
    notify();
    return { ok: true };
  }

  async function toggle() {
    if (isFullscreen()) return exit();
    return enter();
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function bindAll() {
    document.querySelectorAll('.btn-fullscreen').forEach((btn) => {
      if (btn.dataset.fsBound) return;
      btn.dataset.fsBound = '1';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.currentTarget.blur();
        toggle();
      });
    });
    syncButtons();
  }

  ['fullscreenchange', 'webkitfullscreenchange', 'MSFullscreenChange'].forEach((ev) => {
    document.addEventListener(ev, () => {
      if (!getNativeFsElement()) immersiveFallback = false;
      notify();
    });
  });

  // Intercept F11 on desktop so the in-app fullscreen state & canvas stay 100% synchronized
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F11') {
      e.preventDefault();
      toggle();
    } else if (e.key === 'Escape' && immersiveFallback && !getNativeFsElement()) {
      exit();
    }
  });

  if (window.AOE_I18N) {
    window.AOE_I18N.subscribe(syncButtons);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindAll);
  } else {
    setTimeout(bindAll, 0);
  }

  return {
    isFullscreen,
    isNativeSupported,
    enter,
    exit,
    toggle,
    subscribe,
    syncButtons,
    bindAll,
  };
})();
