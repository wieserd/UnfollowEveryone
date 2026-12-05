# UnfollowEveryone

A Manifest V3 Chrome extension for safely **unfollowing everyone** on **X (Twitter)** or **Instagram**, or **deleting all posts & reposts** from your X profile (`x.com/USERNAME`) sequentially.

## Features

- **Three Cleanup Modes in One Extension**:
  - **X Unfollow**: Sequentially unfollows accounts on `x.com/<handle>/following` with whitelist support and an option to keep followers.
  - **X Delete**: Sequentially deletes your posts (and optionally undoes reposts) on `x.com/USERNAME`, supporting both classic `[data-testid]` selectors and X's Base-UI / Tailwind DOM (`x-button-slot` menu triggers, `[id^="base-ui-"]`, and `.relative.min-w-0.flex-1` menu items).
  - **Instagram**: Sequentially unfollows accounts in your Instagram Following modal or `/following/` page with **Exceptions (Do Not Unfollow)** chips, live exception syncing, and automatic modal scrolling.
- **Persistent In-Page Execution**: Runs inside the page content script so closing the popup never stops execution, with a Shadow DOM floating mini-HUD pill, live toolbar badge/tooltip, and popup polling.
- **Safety Controls**:
  - **Dry Run** mode to simulate actions before making real changes.
  - **Whitelist / Exceptions / Keyword Exclusion**: Keep specific handles on X, manage protected `@username` chips on Instagram (supporting `@handle`, lists, and profile URLs), or keep X posts containing keywords.
  - **Max Cap** per run (`0` = all).
  - **Rate-Limit Auto-Pause** when X or Instagram displays a rate-limit / action-block warning.
  - **Context Guard** that stops automatically if you navigate away or close the Following modal.

## Installation

### 1. Clone the repository

```bash
git clone https://github.com/wieserd/UnfollowEveryone.git
```

### 2. Load into Google Chrome

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `UnfollowEveryone` folder.

## Usage & Settings

### X Unfollow Mode
1. Open your X **Following** page (`https://x.com/<your_handle>/following`).
2. Configure **Delay**, **Max unfollows**, **Skip accounts that follow you back**, **Dry Run**, or **Whitelist**.
3. Click **Start Unfollowing** and confirm.

### X Delete Mode
1. Open your X **Profile** page (`https://x.com/<your_handle>` or `/with_replies`, `/media`, `/highlights`).
2. Select the **X Delete** tab (auto-selected when you are on your X profile).
3. Configure **Delay**, **Max posts**, **Also undo reposts (retweets)** (enabled by default), **Dry Run**, or **Keep posts containing keywords**.
4. Click **Start Deleting Posts** and confirm.

### Instagram Mode
1. Open `instagram.com`, go to your profile, and click **Following** to open your Following list modal (or click **Open Following List** from the popup).
2. Select the **Instagram** tab (auto-selected when you are on Instagram).
3. Add protected handles under **Exceptions (Do Not Unfollow)** using `@username`, comma/newline lists, or Instagram profile URLs.
4. Configure **Delay** (default `3.0s`), **Max unfollows**, or **Dry Run**, then click **Start Unfollowing** and confirm.

## Project Structure

```text
.
├── manifest.json             # Chrome Extension Manifest V3 configuration (X + Instagram)
├── engine.js                 # Core sequential X Unfollow & Delete Posts engine
├── content.js                # X content script host and Shadow DOM floating HUD
├── instagram-engine.js       # Core sequential Instagram Unfollow engine & exception parser
├── instagram-content.js      # Instagram content script host and Shadow DOM floating HUD
├── background.js             # Service worker for toolbar badge and tooltip updates
├── popup.html                # Three-tab extension popup markup
├── popup.css                 # Dark-mode popup styling (X + Instagram theme accents)
├── popup.js                  # Popup tab switching, state sync, settings persistence, and controls
├── icons/                    # Extension icons (16x16, 48x48, 128x128)
└── tests/
    ├── engine.test.js            # Node.js unit tests for engine.js (X Unfollow & Delete Posts)
    └── instagram-engine.test.js  # Node.js unit tests for instagram-engine.js
```

## Testing

Requires Node.js 18+:

```bash
node --test tests/engine.test.js tests/instagram-engine.test.js
```

## Disclaimer

This tool automates interactions in your own browser session. Deleting posts and unfollowing accounts cannot be undone—test with **Dry Run** first and use reasonable delays to avoid triggering X or Instagram rate limits.

## License

Licensed under the GNU General Public License v3.0. See [LICENSE](LICENSE) for full text.
