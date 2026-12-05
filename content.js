(() => {
  'use strict';

  const CONTENT_VERSION = 2;
  if (window.__xUnfollowContentVersion === CONTENT_VERSION) {
    return;
  }
  if (typeof window.__xUnfollowCleanup === 'function') {
    try {
      window.__xUnfollowCleanup();
    } catch {
      // Ignore cleanup errors from older injected versions.
    }
  }
  window.__xUnfollowContentVersion = CONTENT_VERSION;
  window.__xUnfollowContentLoaded = true;

  const Engine = window.XUnfollowEngine;
  if (!Engine) {
    return;
  }

  let hudDismissed = false;
  let hudElements = null;
  let lastPreferredMode = 'unfollow';

  const ACTIVE_STATUSES = new Set(['running', 'paused', 'rate_limited']);

  function isControllerActive(ctrl) {
    return ACTIVE_STATUSES.has(ctrl.getState().status);
  }

  function resolveActiveMode(unfollowState, followState, deleteState) {
    if (ACTIVE_STATUSES.has(unfollowState.status)) return 'unfollow';
    if (ACTIVE_STATUSES.has(followState.status)) return 'follow';
    if (ACTIVE_STATUSES.has(deleteState.status)) return 'delete';

    const url = window.location.href;
    if (Engine.isFollowingPage(url)) return 'unfollow';
    if (Engine.isFollowersPage(url)) return 'follow';
    if (Engine.isProfilePostsPage(url)) return 'delete';

    return lastPreferredMode;
  }

  function buildPayload() {
    const url = window.location.href;
    const unfollowState = unfollowController.getState();
    const followState = followController.getState();
    const deleteState = deleteController.getState();
    const activeMode = resolveActiveMode(unfollowState, followState, deleteState);
    return {
      platform: 'x',
      activeMode,
      url,
      onFollowingPage: Engine.isFollowingPage(url),
      onFollowersPage: Engine.isFollowersPage(url),
      onProfilePostsPage: Engine.isProfilePostsPage(url),
      profileHandle: Engine.getProfileHandleFromUrl(url),
      unfollow: unfollowState,
      follow: followState,
      delete: deleteState,
    };
  }

  function broadcastState() {
    const payload = buildPayload();
    updateHud(payload);
    try {
      const maybePromise = chrome.runtime.sendMessage({
        type: 'STATE_UPDATE',
        state: payload,
      });
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {});
      }
    } catch {
      // Ignore errors when popup or extension context is unavailable.
    }
  }

  function ensureHud() {
    if (hudElements) return hudElements;
    if (!document.body) return null;

    const host = document.createElement('div');
    host.id = 'x-unfollow-hud-host';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
      }
      .pill {
        position: fixed;
        right: 20px;
        bottom: 20px;
        z-index: 2147483647;
        display: none;
        align-items: center;
        gap: 10px;
        padding: 10px 14px;
        border-radius: 9999px;
        background: rgba(15, 20, 25, 0.95);
        color: #eff3f4;
        border: 1px solid #2f3336;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        font-size: 13px;
        line-height: 1.2;
        backdrop-filter: blur(8px);
      }
      .pill.visible {
        display: inline-flex;
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        flex-shrink: 0;
        background: #71767b;
      }
      .dot.running {
        background: #1d9bf0;
        box-shadow: 0 0 0 3px rgba(29, 155, 240, 0.25);
      }
      .dot.paused,
      .dot.rate_limited {
        background: #f59e0b;
      }
      .dot.done {
        background: #10b981;
      }
      .label {
        font-weight: 600;
        white-space: nowrap;
      }
      .btn {
        border: 1px solid #38444d;
        background: #16181c;
        color: #eff3f4;
        border-radius: 9999px;
        padding: 4px 10px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .btn:hover {
        background: #272c30;
      }
      .btn.stop {
        border-color: rgba(244, 33, 46, 0.45);
        color: #f4212e;
      }
      .btn.stop:hover {
        background: rgba(244, 33, 46, 0.14);
      }
      .btn.dismiss {
        padding: 2px 7px;
        border-color: transparent;
        background: transparent;
        color: #71767b;
        font-size: 15px;
      }
      .btn.dismiss:hover {
        color: #eff3f4;
        background: rgba(255, 255, 255, 0.08);
      }
    `;

    const pill = document.createElement('div');
    pill.className = 'pill';

    const dot = document.createElement('span');
    dot.className = 'dot';

    const label = document.createElement('span');
    label.className = 'label';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn';

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'btn stop';
    stopBtn.textContent = 'Stop';

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'btn dismiss';
    dismissBtn.title = 'Dismiss';
    dismissBtn.textContent = '×';

    function getHudController() {
      if (isControllerActive(deleteController)) return deleteController;
      if (isControllerActive(followController)) return followController;
      if (isControllerActive(unfollowController)) return unfollowController;
      return getControllerForMode(lastPreferredMode);
    }

    toggleBtn.addEventListener('click', () => {
      const ctrl = getHudController();
      const current = ctrl.getState();
      if (current.status === 'running') {
        ctrl.pause();
      } else if (current.status === 'paused' || current.status === 'rate_limited') {
        ctrl.resume();
      }
    });

    stopBtn.addEventListener('click', () => {
      getHudController().stop();
    });

    dismissBtn.addEventListener('click', () => {
      hudDismissed = true;
      pill.classList.remove('visible');
    });

    pill.append(dot, label, toggleBtn, stopBtn, dismissBtn);
    shadow.append(style, pill);
    document.body.appendChild(host);

    hudElements = { host, pill, dot, label, toggleBtn, stopBtn, dismissBtn };
    return hudElements;
  }

  function formatHudLabel(mode, modeState) {
    const { status, stats, config } = modeState;
    const prefix = config && config.dryRun ? '[Dry Run] ' : '';

    if (mode === 'delete') {
      const deleted = stats ? stats.deleted || 0 : 0;
      const reposts = stats ? stats.undoneReposts || 0 : 0;
      const failed = stats ? stats.failed || 0 : 0;
      const parts = [`Deleted: ${deleted}`];
      if (reposts > 0) parts.push(`Reposts: ${reposts}`);
      if (failed > 0) parts.push(`Failed: ${failed}`);
      const summary = parts.join(' · ');

      if (status === 'running') return `${prefix}${summary}`;
      if (status === 'paused') return `${prefix}Paused · ${summary}`;
      if (status === 'rate_limited') return `Rate Limit Paused · ${summary}`;
      return `${prefix}Done · ${summary}`;
    }

    if (mode === 'follow') {
      const count = stats ? stats.followed || 0 : 0;
      const skipped = stats ? stats.skipped || 0 : 0;
      const failed = stats ? stats.failed || 0 : 0;
      const detailParts = [];
      if (skipped > 0) detailParts.push(`Skipped: ${skipped}`);
      if (failed > 0) detailParts.push(`Failed: ${failed}`);
      const detailSuffix = detailParts.length > 0 ? ` · ${detailParts.join(' · ')}` : '';

      if (status === 'running') return `${prefix}Followed: ${count}${detailSuffix}`;
      if (status === 'paused') return `${prefix}Paused · Followed: ${count}${detailSuffix}`;
      if (status === 'rate_limited') return `Rate Limit Paused · Followed: ${count}${detailSuffix}`;
      return `${prefix}Done · Followed: ${count}${detailSuffix}`;
    }

    const count = stats ? stats.unfollowed || 0 : 0;
    const skipped = stats ? (stats.skippedWhitelist || 0) + (stats.skippedFollowers || 0) : 0;
    const failed = stats ? stats.failed || 0 : 0;
    const detailParts = [];
    if (skipped > 0) detailParts.push(`Skipped: ${skipped}`);
    if (failed > 0) detailParts.push(`Failed: ${failed}`);
    const detailSuffix = detailParts.length > 0 ? ` · ${detailParts.join(' · ')}` : '';

    if (status === 'running') return `${prefix}Unfollowed: ${count}${detailSuffix}`;
    if (status === 'paused') return `${prefix}Paused · Unfollowed: ${count}${detailSuffix}`;
    if (status === 'rate_limited') return `Rate Limit Paused · Unfollowed: ${count}${detailSuffix}`;
    return `${prefix}Done · Unfollowed: ${count}${detailSuffix}`;
  }

  function updateHud(payload) {
    let hudMode = payload.activeMode;
    let modeState = payload[hudMode];

    if (!ACTIVE_STATUSES.has(modeState.status) && modeState.status !== 'done') {
      for (const candidate of ['unfollow', 'follow', 'delete']) {
        if (payload[candidate] && payload[candidate].status === 'done') {
          hudMode = candidate;
          modeState = payload[candidate];
          break;
        }
      }
    }

    const { status } = modeState;
    const isActive = ACTIVE_STATUSES.has(status);
    const shouldShow = isActive || (status === 'done' && !hudDismissed);

    if (!shouldShow) {
      if (hudElements) {
        hudElements.pill.classList.remove('visible');
      }
      return;
    }

    const els = ensureHud();
    if (!els) return;

    els.pill.classList.add('visible');
    els.dot.className = `dot ${status}`;
    els.label.textContent = formatHudLabel(hudMode, modeState);

    if (status === 'running') {
      els.toggleBtn.textContent = 'Pause';
      els.toggleBtn.style.display = 'inline-block';
      els.stopBtn.style.display = 'inline-block';
      els.dismissBtn.style.display = 'none';
    } else if (status === 'paused' || status === 'rate_limited') {
      els.toggleBtn.textContent = 'Resume';
      els.toggleBtn.style.display = 'inline-block';
      els.stopBtn.style.display = 'inline-block';
      els.dismissBtn.style.display = 'none';
    } else if (status === 'done') {
      els.toggleBtn.style.display = 'none';
      els.stopBtn.style.display = 'none';
      els.dismissBtn.style.display = 'inline-block';
    }
  }

  const unfollowController = Engine.createUnfollowController({
    doc: document,
    win: window,
    onStateChange: broadcastState,
  });

  const followController = Engine.createFollowBackController({
    doc: document,
    win: window,
    onStateChange: broadcastState,
  });

  const deleteController = Engine.createDeletePostsController({
    doc: document,
    win: window,
    onStateChange: broadcastState,
  });

  function getControllerForMode(mode) {
    if (mode === 'delete') return deleteController;
    if (mode === 'follow') return followController;
    return unfollowController;
  }

  function hasOtherActiveController(targetMode) {
    const entries = [
      ['unfollow', unfollowController],
      ['follow', followController],
      ['delete', deleteController],
    ];
    return entries.some(([name, ctrl]) => name !== targetMode && isControllerActive(ctrl));
  }

  function onRuntimeMessage(message, _sender, sendResponse) {
    if (!message || typeof message.type !== 'string') {
      return false;
    }

    const currentPayload = buildPayload();
    const targetMode =
      message.mode === 'delete' || message.mode === 'follow' || message.mode === 'unfollow'
        ? message.mode
        : currentPayload.activeMode;
    const controller = getControllerForMode(targetMode);

    let result;
    switch (message.type) {
      case 'GET_STATE':
        result = { ok: true, state: currentPayload };
        break;
      case 'START':
        if (hasOtherActiveController(targetMode)) {
          result = {
            ok: false,
            error: 'Stop the other task before starting.',
            state: buildPayload(),
          };
          break;
        }
        hudDismissed = false;
        lastPreferredMode = targetMode;
        result = controller.start(message.config);
        result = { ok: result.ok, error: result.error, state: buildPayload() };
        break;
      case 'PAUSE':
        result = controller.pause();
        result = { ok: result.ok, error: result.error, state: buildPayload() };
        break;
      case 'RESUME':
        result = controller.resume();
        result = { ok: result.ok, error: result.error, state: buildPayload() };
        break;
      case 'STOP':
        result = controller.stop();
        result = { ok: result.ok, error: result.error, state: buildPayload() };
        break;
      case 'RESET':
        hudDismissed = false;
        result = controller.reset();
        result = { ok: result.ok, error: result.error, state: buildPayload() };
        break;
      default:
        return false;
    }

    sendResponse(result);
    return false;
  }

  chrome.runtime.onMessage.addListener(onRuntimeMessage);

  window.__xUnfollowCleanup = () => {
    try {
      chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    } catch {
      // Ignore listener removal errors.
    }
    try {
      unfollowController.stop();
      followController.stop();
      deleteController.stop();
    } catch {
      // Ignore controller stop errors.
    }
    if (hudElements && hudElements.host && hudElements.host.parentNode) {
      hudElements.host.parentNode.removeChild(hudElements.host);
    }
  };
})();
