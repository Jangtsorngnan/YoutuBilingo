export async function copyText(text, {
  documentRef = document, clipboard = navigator.clipboard, pageCopy, allowAsyncClipboard = true
} = {}) {
  const content = String(text ?? "");
  if (!content) throw new Error("没有可复制的内容");

  // 先使用当前点击手势；内嵌扩展页的异步剪贴板 API 可能受到父页面策略限制。
  if (documentRef?.execCommand) {
    const input = documentRef.createElement("textarea");
    const previousFocus = documentRef.activeElement;
    let copiedExactText = false;
    input.value = content;
    input.setAttribute("readonly", "");
    input.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0;";
    documentRef.body.appendChild(input);
    // Set the exact requested payload rather than relying on an old selection.
    const onCopy = event => {
      if (!event.clipboardData) return;
      event.clipboardData.setData("text/plain", content);
      event.preventDefault();
      event.stopImmediatePropagation();
      copiedExactText = true;
    };
    documentRef.addEventListener?.("copy", onCopy, true);
    try {
      input.focus();
      input.select();
      if (documentRef.execCommand("copy") && copiedExactText) return;
    } catch { /* 尝试异步剪贴板和页面内容脚本 */ }
    finally {
      documentRef.removeEventListener?.("copy", onCopy, true);
      input.remove();
      previousFocus?.focus?.({ preventScroll: true });
    }
  }

  let policyAllowsClipboard = true;
  try {
    const policy = documentRef?.permissionsPolicy ?? documentRef?.featurePolicy;
    if (policy?.allowsFeature) policyAllowsClipboard = policy.allowsFeature("clipboard-write");
  } catch { /* 较旧的浏览器可能不认识此权限名 */ }
  try {
    if (allowAsyncClipboard && policyAllowsClipboard && clipboard?.writeText) {
      await clipboard.writeText(content);
      return;
    }
  } catch { /* 尝试在 YouTube 页面复制 */ }

  if (pageCopy && await pageCopy(content)) return;
  throw new Error("浏览器阻止了自动复制，请从文本框手动复制");
}
