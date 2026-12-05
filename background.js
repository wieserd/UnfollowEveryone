'use strict';

function updateBadgeForTab(tabId, state) {
  if (typeof tabId !== 'number' || !state) return;

  const status = state.status;
  const stats = state.stats || {};
  const count = typeof stats.unfollowed === 'number' ? stats.unfollowed : 0;
  const skipped = (stats.skippedWhitelist || 0) + (stats.skippedFollowers || 0);
  const failed = typeof stats.failed === 'number' ? stats.failed : 0;

  let text = '';
  let color = '#1d9bf0';

  switch (status) {
    case 'running':
      text = count >= 1 ? String(count) : '...';
      color = '#1d9bf0';
      break;
    case 'paused':
    case 'rate_limited':
      text = '||';
      color = '#f59e0b';
      break;
    case 'done':
      text = '✓';
      color = '#10b981';
      break;
    default:
      text = '';
      break;
  }

  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  if (text) {
    chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  }

  const title =
    status === 'idle'
      ? 'X / Twitter Unfollow Everyone'
      : `X / Twitter Unfollow Everyone (${status}) — Unfollowed: ${count} · Skipped: ${skipped} · Failed: ${failed}`;
  chrome.action.setTitle({ tabId, title }).catch(() => {});
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || message.type !== 'STATE_UPDATE') {
    return;
  }
  const tabId = sender && sender.tab ? sender.tab.id : undefined;
  updateBadgeForTab(tabId, message.state);
});
