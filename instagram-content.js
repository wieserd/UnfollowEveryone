(() => {
  'use strict';

  const IG_CONTENT_VERSION = 2;
  if (window.__igUnfollowContentVersion === IG_CONTENT_VERSION) {
    return;
  }
  if (typeof window.__igUnfollowCleanup === 'function') {
    try {
      window.__igUnfollowCleanup();
    } catch {
      // Ignore cleanup errors from older injected versions.
    }
  }
  window.__igUnfollowContentVersion = IG_CONTENT_VERSION;
  window.__igUnfollowContentLoaded = true;

  const Engine = window.IGUnfollowEngine;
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

  function resolveActiveMode(unfollowState, followState) {
    if (ACTIVE_STATUSES.has(unfollowState.status)) return 'unfollow';
    if (ACTIVE_STATUSES.has(followState.status)) return 'follow';

    const url = window.location.href;
    if (Engine.isFollowersContext(url, document, window)) return 'follow';
    if (Engine.isFollowingContext(url, document, window)) return 'unfollow';

    return lastPreferredMode;
  }

  function buildPayload() {
    const url = window.location.href;
    const unfollowState = unfollowController.getState();
    const followState = followController.getState();
    const activeMode = resolveActiveMode(unfollowState, followState);
    return {
      platform: 'instagram',
      activeMode,
      url,
      onFollowingList: Engine.isFollowingContext(url, document, window),
      onFollowersList: Engine.isFollowersContext(url, document, window),
      unfollow: unfollowState,
      follow: followState,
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
    host.id = 'ig-unfollow-hud-host';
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
        background: rgba(18, 18, 18, 0.96);
        color: #f5f5f5;
        border: 1px solid #262626;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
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
        background: #a8a8a8;
      }
      .dot.running {
        background: #e1306c;
        box-shadow: 0 0 0 3px rgba(225, 48, 108, 0.25);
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
        border: 1px solid #363636;
        background: #1c1c1c;
        color: #f5f5f5;
        border-radius: 9999px;
        padding: 4px 10px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .btn:hover {
        background: #2b2b2b;
      }
      .btn.stop {
        border-color: rgba(237, 73, 86, 0.45);
        color: #ed4956;
      }
      .btn.stop:hover {
        background: rgba(237, 73, 86, 0.14);
      }
      .btn.dismiss {
        padding: 2px 7px;
        border-color: transparent;
        background: transparent;
        color: #a8a8a8;
        font-size: 15px;
      }
      .btn.dismiss:hover {
        color: #f5f5f5;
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
      if (isControllerActive(followController)) return followController;
      if (isControllerActive(unfollowController)) return unfollowController;
      return lastPreferredMode === 'follow' ? followController : unfollowController;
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

    if (mode === 'follow') {
      const count = stats ? stats.followed || 0 : 0;
      const skipped = stats ? stats.skippedExceptions || 0 : 0;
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
    const protectedCount = stats ? stats.skippedExceptions || 0 : 0;
    const failed = stats ? stats.failed || 0 : 0;
    const detailParts = [];
    if (protectedCount > 0) detailParts.push(`Protected: ${protectedCount}`);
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
      const otherMode = hudMode === 'follow' ? 'unfollow' : 'follow';
      if (payload[otherMode] && payload[otherMode].status === 'done') {
        hudMode = otherMode;
        modeState = payload[otherMode];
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

  function tryOpenListOnPage(kind) {
    const isFollowers = kind === 'followers';
    if (isFollowers && Engine.isFollowersContext(window.location.href, document, window)) {
      return { ok: true, alreadyOpen: true };
    }
    if (!isFollowers && Engine.isFollowingContext(window.location.href, document, window)) {
      return { ok: true, alreadyOpen: true };
    }

    const selector = isFollowers ? 'a[href*="/followers"]' : 'a[href*="/following"]';
    const pathPattern = isFollowers
      ? /^\/[A-Za-z0-9._]{1,30}\/followers\/?$/
      : /^\/[A-Za-z0-9._]{1,30}\/following\/?$/;

    const links = document.querySelectorAll(selector);
    for (const link of links) {
      const href = link.getAttribute('href') || '';
      const pathOnly = href.split(/[?#]/)[0];
      if (pathPattern.test(pathOnly)) {
        const style = window.getComputedStyle(link);
        if (style && style.display !== 'none' && style.visibility !== 'hidden') {
          link.click();
          return { ok: true, clicked: kind };
        }
      }
    }

    return {
      ok: false,
      message: isFollowers
        ? 'Open your Instagram profile page and click "Followers" to open the Followers list.'
        : 'Open your Instagram profile page and click "Following" to open the Following list.',
    };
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

  function getControllerForMode(mode) {
    return mode === 'follow' ? followController : unfollowController;
  }

  function onRuntimeMessage(message, _sender, sendResponse) {
    if (!message || typeof message.type !== 'string') {
      return false;
    }

    const currentPayload = buildPayload();
    const targetMode = message.mode === 'follow' || message.mode === 'unfollow'
      ? message.mode
      : currentPayload.activeMode;
    const controller = getControllerForMode(targetMode);
    const otherController = getControllerForMode(targetMode === 'follow' ? 'unfollow' : 'follow');

    let result;
    switch (message.type) {
      case 'GET_STATE':
        result = { ok: true, state: currentPayload };
        break;
      case 'START':
        if (isControllerActive(otherController)) {
          result = {
            ok: false,
            error: 'Stop the other Instagram task before starting.',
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
      case 'UPDATE_EXCEPTIONS':
        unfollowController.updateExceptions(message.exceptions);
        followController.updateExceptions(message.exceptions);
        result = { ok: true, state: buildPayload() };
        break;
      case 'OPEN_FOLLOWING':
        result = tryOpenListOnPage('following');
        result = { ...result, state: buildPayload() };
        break;
      case 'OPEN_FOLLOWERS':
        result = tryOpenListOnPage('followers');
        result = { ...result, state: buildPayload() };
        break;
      default:
        return false;
    }

    sendResponse(result);
    return false;
  }

  chrome.runtime.onMessage.addListener(onRuntimeMessage);

  window.__igUnfollowCleanup = () => {
    try {
      chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    } catch {
      // Ignore listener removal errors.
    }
    try {
      unfollowController.stop();
      followController.stop();
    } catch {
      // Ignore controller stop errors.
    }
    if (hudElements && hudElements.host && hudElements.host.parentNode) {
      hudElements.host.parentNode.removeChild(hudElements.host);
    }
  };
})();
