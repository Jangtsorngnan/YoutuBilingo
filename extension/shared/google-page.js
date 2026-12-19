// Self-contained: Chrome serializes this function into the managed Google tab.
export async function googleTranslatePage(payload) {
  const matchesRequest = () => new URL(location.href).searchParams.get("text") === payload.text;
  if (!matchesRequest()) return { pending: true };
  const excluded = '[aria-hidden="true"], [hidden], [inert], [role="tooltip"], [role="menu"], button, [role="button"], textarea, [role="textbox"], [contenteditable="true"]';
  const visible = element => {
    if (!element?.getClientRects().length || element.closest?.(excluded)) return false;
    for (let current = element; current?.nodeType === 1; current = current.parentElement) {
      const style = getComputedStyle(current);
      if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) return false;
    }
    return true;
  };
  const outer = nodes => nodes.filter(node => !nodes.some(parent => parent !== node && parent.contains?.(node)));
  const readText = node => {
    if (node.nodeType === 3) return node.textContent;
    if (node.nodeType !== 1) return node.innerText || node.textContent || "";
    if (!visible(node)) return "";
    if (node.tagName === "BR") return "\n";
    // Each text node is read once. Hidden alternate phrases and nested matching
    // selectors must not produce repeated numbers in the captured reply.
    return [...node.childNodes].map(readText).join("");
  };
  const output = () => {
    const languageAreas = [...document.querySelectorAll('[data-language-for-alternatives]')];
    const targets = outer(languageAreas.filter(element => visible(element) &&
      (!payload.targetLanguage || element.getAttribute("data-language-for-alternatives")?.toLowerCase() === payload.targetLanguage.toLowerCase())));
    if (languageAreas.length && !targets.length) return [];
    const scopes = targets.length ? targets : [document];
    const texts = [];
    for (const scope of scopes) {
      // Try one representation at a time within the TARGET area. Do not merge
      // source text, whole-page containers and translated fragments together.
      for (const selector of ['[jsname="W297wb"]', '.ryNqvb', '[jsname="jqKxS"]', '.HwtZe']) {
        const nodes = outer([...(scope.matches?.(selector) ? [scope] : []), ...scope.querySelectorAll(selector)].filter(visible));
        const value = nodes.map(readText).join(" ").trim();
        if (value) texts.push(value);
      }
    }
    return [...new Set(texts)];
  };
  const texts = output();
  if (!texts.length) return { pending: true };
  await new Promise(resolve => setTimeout(resolve, 1500));
  if (!matchesRequest() || JSON.stringify(texts) !== JSON.stringify(output())) return { pending: true };
  return { texts };
}
