(() => {
  'use strict';

  if (window.__igUnfollowContentLoaded) {
    return;
  }
  window.__igUnfollowContentLoaded = true;

  const Engine = window.IGUnfollowEngine;
  if (!Engine) {
    return;
  }

  let hudDismissed = false;
  let hudElements = null;

  function buildStatePayload(state) {
    const url = window.location.href;
    return {
      ...state,
      platform: 'instagram',
      url,
      onFollowingList: Engine.isFollowingContext(url, document, window),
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

    const count = stats ? stats.unfollowed || 0 : 0;
    const protectedCount = stats ? stats.skippedExceptions || 0 : 0;
    const failed = stats ? stats.failed || 0 : 0;
    const prefix = config && config.dryRun ? '[Dry Run] ' : '';

    const detailParts = [];
    if (protectedCount > 0) detailParts.push(`Protected: ${protectedCount}`);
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

  function tryOpenFollowingOnPage() {
    if (Engine.isFollowingContext(window.location.href, document, window)) {
      return { ok: true, alreadyOpen: true };
    }

    const followingLinks = document.querySelectorAll('a[href*="/following"]');
    for (const link of followingLinks) {
      const href = link.getAttribute('href') || '';
      const pathOnly = href.split(/[?#]/)[0];
      if (/^\/[A-Za-z0-9._]{1,30}\/following\/?$/.test(pathOnly)) {
        const style = window.getComputedStyle(link);
        if (style && style.display !== 'none' && style.visibility !== 'hidden') {
          link.click();
          return { ok: true, clicked: 'following' };
        }
      }
    }

    return {
      ok: false,
      message: 'Open your Instagram profile page and click "Following" to open the Following list.',
    };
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
      case 'UPDATE_EXCEPTIONS':
        result = controller.updateExceptions(message.exceptions);
        result = { ...result, state: buildStatePayload(result.state) };
        break;
      case 'OPEN_FOLLOWING':
        result = tryOpenFollowingOnPage();
        result = { ...result, state: buildStatePayload(controller.getState()) };
        break;
      default:
        return false;
    }

    sendResponse(result);
    return false;
  });
})();
