'use strict';

function extractModeSummary(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.unfollow || payload.delete) {
    const mode = payload.activeMode === 'delete' ? 'delete' : 'unfollow';
    const modeState = payload[mode];
    if (!modeState) return null;
    const stats = modeState.stats || {};
    if (mode === 'delete') {
      const deleted = typeof stats.deleted === 'number' ? stats.deleted : 0;
      const reposts = typeof stats.undoneReposts === 'number' ? stats.undoneReposts : 0;
      const skipped = typeof stats.skipped === 'number' ? stats.skipped : 0;
      const failed = typeof stats.failed === 'number' ? stats.failed : 0;
      const total = deleted + reposts;
      return {
        mode,
        status: modeState.status,
        count: total,
        title: `UnfollowEveryone (Delete Posts · ${modeState.status}) — Deleted: ${deleted} · Reposts: ${reposts} · Skipped: ${skipped} · Failed: ${failed}`,
      };
    }
    const unfollowed = typeof stats.unfollowed === 'number' ? stats.unfollowed : 0;
    const skipped = (stats.skippedWhitelist || 0) + (stats.skippedFollowers || 0);
    const failed = typeof stats.failed === 'number' ? stats.failed : 0;
    return {
      mode,
      status: modeState.status,
      count: unfollowed,
      title: `UnfollowEveryone (Unfollow · ${modeState.status}) — Unfollowed: ${unfollowed} · Skipped: ${skipped} · Failed: ${failed}`,
    };
  }

  // Backward-compatible flat payload fallback
  const stats = payload.stats || {};
  const count = typeof stats.unfollowed === 'number' ? stats.unfollowed : 0;
  const skipped = (stats.skippedWhitelist || 0) + (stats.skippedFollowers || 0);
  const failed = typeof stats.failed === 'number' ? stats.failed : 0;
  return {
    mode: 'unfollow',
    status: payload.status,
    count,
    title: `UnfollowEveryone (${payload.status}) — Unfollowed: ${count} · Skipped: ${skipped} · Failed: ${failed}`,
  };
}

function updateBadgeForTab(tabId, payload) {
  if (typeof tabId !== 'number' || !payload) return;
  const summary = extractModeSummary(payload);
  if (!summary) return;

  const { status, count, title } = summary;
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

  const finalTitle = status === 'idle' ? 'UnfollowEveryone — X / Twitter Manager' : title;
  chrome.action.setTitle({ tabId, title: finalTitle }).catch(() => {});
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || message.type !== 'STATE_UPDATE') {
    return;
  }
  const tabId = sender && sender.tab ? sender.tab.id : undefined;
  updateBadgeForTab(tabId, message.state);
});
