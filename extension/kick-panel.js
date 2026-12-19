// Keep one iframe outside Kick's React tree, independent of chat layout.
(() => {
  const kick = window.__vcKick;
  if (!kick || kick.mountPanel) return;
  let host, toggle, frame;

  function createPanel(onSelect) {
    host = document.createElement('div');
    host.id = 'vct-kick-panel';
    host.style.cssText = 'all:initial;position:fixed;right:8px;top: min(56px,10vh);z-index:2147483646';
    const root = host.attachShadow({mode:'open'});
    const css = document.createElement('style');
    css.textContent = `
      [hidden]{display:none!important}
      section{display:flex;flex-direction:column;background:#0e1421;border-radius:10px;
        box-shadow:0 4px 22px #0008;overflow:hidden}
      section.open{width:min(360px,100vw - 16px);height:calc(100vh - min(56px,10vh) - 8px)}
      section:not(.open){margin-right:40px}
      button{align-self:flex-end;font:600 14px system-ui,sans-serif;color:#53fc18;
        background:#14191f;cursor:pointer;border:1px solid #424851;border-radius:8px;
        padding:7px 16px;flex:none}
      button:hover,button:focus-visible{background:#28313b;color:white}
      iframe{width:100%;flex:1;min-height:0;border:0;color-scheme:dark}
    `;
    const panel = document.createElement('section');
    toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.addEventListener('click', () => onSelect(!frame || frame.hidden));
    panel.append(toggle);
    root.append(css,panel);
  }

  kick.hidePanel = () => {
    if (host) host.style.display = 'none';
  };

  kick.mountPanel = (visible,onSelect,makeFrame) => {
    if (!document.body || document.fullscreenElement) return kick.hidePanel();
    if (!host) {
      if (!kick.video(true) && !document.querySelector('#chatroom,#channel-chatroom,#chatroom-messages,[data-testid="chatroom"]')) return;
      createPanel(onSelect);
    }
    if (!host.isConnected) document.body.append(host);
    if (host.style.display === 'none') host.style.display = 'block';
    if (toggle.getAttribute('aria-expanded') === String(visible)) return;
    if (visible && !frame) {
      frame = makeFrame();
      toggle.parentElement.append(frame);
    }
    if (frame) frame.hidden = !visible;
    toggle.parentElement.classList.toggle('open',visible);
    toggle.textContent = visible ? '聊天室' : '字幕';
    toggle.setAttribute('aria-expanded',String(visible));
  };
})();
