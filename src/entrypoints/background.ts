import { DEV_BRIDGE, isDevMessage } from "@/lib/dev-bridge";

async function openBackupPage(focus = true) {
  const url = browser.runtime.getURL("/backup.html");
  const [existing] = await browser.tabs.query({ url });
  if (existing?.id === undefined) {
    await browser.tabs.create({ url, active: focus });
  } else if (focus) {
    await browser.tabs.update(existing.id, { active: true });
    if (existing.windowId !== undefined)
      await browser.windows.update(existing.windowId, { focused: true });
  }
}

export default defineBackground(() => {
  // The toolbar button opens the side panel; the page can open itself in a tab from there.
  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

  if (DEV_BRIDGE) {
    // After a bridge-triggered reload, bring the backup page back.
    browser.runtime.onInstalled.addListener(() => void openBackupPage(false));
    browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!isDevMessage(msg) || msg.cmd !== "reload") return false; // handled by the backup page
      sendResponse({ ok: true });
      setTimeout(() => browser.runtime.reload(), 100);
      return false;
    });
  }
});
