const KNOWN_IN_APP_RE =
  /MicroMessenger|wxwork|WeCom|QQ\/|Qzone|AlipayClient|DingTalk|Lark|Feishu|Weibo|BytedanceWebview|aweme|AliApp|baiduboxapp|BiliApp|Zhihu|Kwai|\bxhs\b|FBAN|FBAV|Instagram|Line\//i;

const ANDROID_WEBVIEW_RE = /;\s*wv\)/i;
const IOS_DEVICE_RE = /iPhone|iPad|iPod/i;
const IOS_STANDALONE_BROWSER_RE = /Safari\/|CriOS|FxiOS|EdgiOS|OPiOS/i;

export function isInAppBrowser(userAgent?: string): boolean {
  const ua =
    userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  if (!ua) {
    return false;
  }
  if (KNOWN_IN_APP_RE.test(ua) || ANDROID_WEBVIEW_RE.test(ua)) {
    return true;
  }
  if (
    IOS_DEVICE_RE.test(ua) &&
    /AppleWebKit/i.test(ua) &&
    !IOS_STANDALONE_BROWSER_RE.test(ua)
  ) {
    return true;
  }
  return false;
}
