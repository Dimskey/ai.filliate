import { BOT_HEADLESS } from './env';

export const DESKTOP_VIEWPORT = { width: 1365, height: 768 };
export const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

type BrowserOptionOverrides = {
  headless?: boolean;
};

export function getDesktopBrowserOptions(overrides?: BrowserOptionOverrides) {
  return {
    headless: overrides?.headless ?? BOT_HEADLESS,
    viewport: DESKTOP_VIEWPORT,
    screen: DESKTOP_VIEWPORT,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    locale: 'en-US',
    timezoneId: 'Asia/Jakarta',
    userAgent: DESKTOP_USER_AGENT,
    args: [
      '--disable-blink-features=AutomationControlled',
      `--window-size=${DESKTOP_VIEWPORT.width},${DESKTOP_VIEWPORT.height}`,
      '--start-maximized',
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
  };
}

export function getManualLoginBrowserOptions() {
  return getDesktopBrowserOptions({ headless: false });
}
