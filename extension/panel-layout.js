(() => {
if (window.__vcPanelLayout) return;
const slots = new WeakMap();
function setStyle(element, property, value) {
  if (element.style[property] !== value) element.style[property] = value;
}
function hide(host) {
  if (!host) return;
  setStyle(host, "display", "none");
  const slot = slots.get(host);
  if (slot) setStyle(slot, "display", "none");
}
function place(host, target, { after = null, width = "100%", height, alignRight = false } = {}) {
  if (!document.body || !target?.isConnected) { hide(host); return; }
  let slot = slots.get(host);
  if (!slot) {
    slot = document.createElement("div");
    slot.setAttribute("aria-hidden", "true");
    slot.style.cssText = "position:relative;box-sizing:border-box;pointer-events:none;margin:0 0 14px;";
    slots.set(host, slot);
    // Never move an attached iframe: reparenting resets its document and tasks.
    document.body.appendChild(host);
    host.style.position = "absolute";
    host.style.zIndex = "1000";
    host.style.margin = "0";
  }
  if (after) {
    if (slot.parentElement !== target || slot.previousElementSibling !== after) after.insertAdjacentElement("afterend", slot);
  } else if (slot.parentElement !== target) target.prepend(slot);
  setStyle(slot, "display", "block");
  setStyle(slot, "width", width);
  setStyle(slot, "height", height);
  setStyle(slot, "marginLeft", alignRight && width !== "100%" ? `calc(100% - ${width})` : "0px");
  const rect = slot.getBoundingClientRect();
  const visible = !document.fullscreenElement && target.getClientRects().length && rect.width > 0;
  setStyle(host, "display", visible ? "block" : "none");
  setStyle(host, "left", `${rect.left + window.scrollX}px`);
  setStyle(host, "top", `${rect.top + window.scrollY}px`);
  setStyle(host, "width", `${rect.width}px`);
  setStyle(host, "height", height);
}
window.__vcPanelLayout = { place, hide };
})();
