import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

test("panel layout keeps the page header and iframe intact while following the sidebar", () => {
  let styleWrites = 0;
  const element = () => ({
    children: [], parentElement: null, isConnected: true,
    style: new Proxy({}, { set(target, key, value) { styleWrites++; target[key] = value; return true; } }),
    setAttribute() {},
    appendChild(node) {
      if (node.parentElement) node.parentElement.children.splice(node.parentElement.children.indexOf(node), 1);
      this.children.push(node); node.parentElement = this;
    },
    prepend(node) {
      if (node.parentElement) node.parentElement.children.splice(node.parentElement.children.indexOf(node), 1);
      this.children.unshift(node); node.parentElement = this;
    },
    getClientRects() { return [this.rect]; },
    getBoundingClientRect() { return this.rect; },
    rect: { left: 900, top: 200, width: 350 }
  });
  const body = element(), header = element(), sidebar = element(), host = element(), frame = element();
  body.appendChild(header); body.appendChild(sidebar); host.appendChild(frame);
  const document = { body, fullscreenElement: null, createElement: element };
  const window = { scrollX: 0, scrollY: 0 };
  vm.runInNewContext(readFileSync(new URL("../panel-layout.js", import.meta.url), "utf8"), { document, window });

  const place = () => window.__vcPanelLayout.place(host, sidebar, { height: "550px" });
  place();
  const slot = sidebar.children[0];
  assert.equal(host.parentElement, body);
  assert.equal(frame.parentElement, host);
  assert.equal(host.style.top, "200px");
  const initialWrites = styleWrites;
  place();
  assert.equal(styleWrites, initialWrites);

  window.scrollY = 120;
  slot.rect = { left: 920, top: 100, width: 380 };
  place();
  assert.equal(host.style.left, "920px");
  assert.equal(host.style.top, "220px");
  assert.equal(host.style.width, "380px");
  assert.equal(body.children[0], header);
  assert.equal(frame.parentElement, host);

  document.fullscreenElement = {};
  place();
  assert.equal(host.style.display, "none");
  document.fullscreenElement = null;
  place();
  assert.equal(host.style.display, "block");
});
