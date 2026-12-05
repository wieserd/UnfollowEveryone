(() => {
  'use strict';

  if (window.__xUnfollowContentLoaded) {
    return;
  }
  window.__xUnfollowContentLoaded = true;

  const Engine = window.XUnfollowEngine;
  if (!Engine) {
    return;
  }

  let hudDismissed = false;
  let hudElements = null;

  function buildStatePayload(state) {
    const url = window.location.href;
    return {
      ...state,
      url,
      onFollowingPage: Engine.isFollowingPage(url),
    };
  }

  function broadcastState(state) {
    const payload = buildStatePayload(state);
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

    toggleBtn.addEventListener('click', () => {
      const current = controller.getState();
      if (current.status === 'running') {
        controller.pause();
      } else if (current.status === 'paused' || current.status === 'rate_limited') {
        controller.resume();
      }
    });

    stopBtn.addEventListener('click', () => {
      controller.stop();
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

  function updateHud(payload) {
    const { status, stats, config } = payload;
    const activeStatuses = status === 'running' || status === 'paused' || status === 'rate_limited';
    const shouldShow = activeStatuses || (status === 'done' && !hudDismissed);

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

    const count = stats ? stats.unfollowed : 0;
    const skipped = stats ? (stats.skippedWhitelist || 0) + (stats.skippedFollowers || 0) : 0;
    const failed = stats ? stats.failed || 0 : 0;
    const prefix = config && config.dryRun ? '[Dry Run] ' : '';

    const detailParts = [];
    if (skipped > 0) detailParts.push(`Skipped: ${skipped}`);
    if (failed > 0) detailParts.push(`Failed: ${failed}`);
    const detailSuffix = detailParts.length > 0 ? ` · ${detailParts.join(' · ')}` : '';

    if (status === 'running') {
      els.label.textContent = `${prefix}Unfollowed: ${count}${detailSuffix}`;
      els.toggleBtn.textContent = 'Pause';
      els.toggleBtn.style.display = 'inline-block';
      els.stopBtn.style.display = 'inline-block';
      els.dismissBtn.style.display = 'none';
    } else if (status === 'paused') {
      els.label.textContent = `${prefix}Paused · Unfollowed: ${count}${detailSuffix}`;
      els.toggleBtn.textContent = 'Resume';
      els.toggleBtn.style.display = 'inline-block';
      els.stopBtn.style.display = 'inline-block';
      els.dismissBtn.style.display = 'none';
    } else if (status === 'rate_limited') {
      els.label.textContent = `Rate Limit Paused · Unfollowed: ${count}${detailSuffix}`;
      els.toggleBtn.textContent = 'Resume';
      els.toggleBtn.style.display = 'inline-block';
      els.stopBtn.style.display = 'inline-block';
      els.dismissBtn.style.display = 'none';
    } else if (status === 'done') {
      els.label.textContent = `${prefix}Done · Unfollowed: ${count}${detailSuffix}`;
      els.toggleBtn.style.display = 'none';
      els.stopBtn.style.display = 'none';
      els.dismissBtn.style.display = 'inline-block';
    }
  }

  const controller = Engine.createUnfollowController({
    doc: document,
    win: window,
    onStateChange: broadcastState,
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') {
      return false;
    }

    let result;
    switch (message.type) {
      case 'GET_STATE':
        result = { ok: true, state: buildStatePayload(controller.getState()) };
        break;
      case 'START':
        hudDismissed = false;
        result = controller.start(message.config);
        result = { ...result, state: buildStatePayload(result.state) };
        break;
      case 'PAUSE':
        result = controller.pause();
        result = { ...result, state: buildStatePayload(result.state) };
        break;
      case 'RESUME':
        result = controller.resume();
        result = { ...result, state: buildStatePayload(result.state) };
        break;
      case 'STOP':
        result = controller.stop();
        result = { ...result, state: buildStatePayload(result.state) };
        break;
      case 'RESET':
        hudDismissed = false;
        result = controller.reset();
        result = { ...result, state: buildStatePayload(result.state) };
        break;
      default:
        return false;
    }

    sendResponse(result);
    return false;
  });
})();
