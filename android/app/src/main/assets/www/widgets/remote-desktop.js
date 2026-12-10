import { API, PANEL_HEADERS, api, curPage, pages, h, tp } from '../main.js';
import { W } from '../registry.js';

W['remote-desktop'] = {
  needs: ['tick'],
  create(box, { page, w }) {
    box.classList.add('remote-desktop');
    const query = new URLSearchParams({ page: page.id, widget: w.id });
    const path = '/desktop/';
    const top = h('div', 'rd-top');
    const title = h('strong', '', tp('Remote desktop'));
    const live = h('span', 'rd-live', tp('View paused'));
    const note = h('div', 'rd-note', tp('Start the view to share the laptop screen.'));
    const display = h('select', 'rd-display');
    display.setAttribute('aria-label', tp('Choose display'));
    const stage = h('div', 'rd-stage');
    const image = h('img', 'rd-image'); image.alt = tp('Laptop screen'); image.draggable = false;
    const placeholder = h('div', 'rd-placeholder', tp('Your laptop screen will appear here'));
    stage.append(image, placeholder);
    const toolbar = h('div', 'rd-toolbar');
    let running = false, control = false, canControl = false, virtualAvailable = false, virtualActive = false, alive = true, timer = 0, controller = null;
    const screenSizes = new Map();
    let currentUrl = '', epoch = 0, inflight = false, startPoint = null, mode = 'click';
    const visible = () => alive && box.isConnected && !document.hidden && pages[curPage] === page
      && !document.body.classList.contains('night') && !box.closest('.stack-item:not(.active)');
    const say = text => { note.textContent = text || ''; note.hidden = !text; };
    const button = (label, fn, parent = toolbar) => {
      const element = h('button', 'rd-button', tp(label)); element.type = 'button';
      element.addEventListener('click', fn); parent.append(element); return element;
    };
    const clearImage = () => {
      image.removeAttribute('src'); placeholder.hidden = false;
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      currentUrl = '';
    };
    const stop = () => {
      running = false; control = false; epoch++;
      clearTimeout(timer); timer = 0; if (controller) controller.abort();
      startPoint = null; touches.clear(); gesture = null; multiTouch = false; clearImage(); paint();
    };
    const start = button('Start desktop view', () => {
      if (running) { stop(); return; }
      if (!display.value) { say(tp('No display is available. Refresh the display list.')); return; }
      running = true; paint(); poll();
    }, top);
    const toggle = button('View only', () => {
      if (!canControl || !running) return;
      control = !control; touches.clear(); startPoint = null; gesture = null; multiTouch = false; paint();
    }, top);
    top.prepend(title, live); top.append(display);
    const paint = () => {
      start.textContent = tp(running ? 'Stop desktop view' : 'Start desktop view');
      toggle.textContent = tp(control ? 'Control enabled' : 'View only');
      toggle.disabled = !running || !canControl;
      toggle.setAttribute('aria-pressed', String(control));
      live.textContent = tp(running && visible() ? 'Screen shared' : 'View paused');
      live.classList.toggle('on', running && visible());
      stage.classList.toggle('controlling', control && running);
      for (const item of toolbar.querySelectorAll('button, input')) item.disabled = !running || !control || !canControl;
      if (extendButton) extendButton.disabled = !running || !control || !canControl || !virtualAvailable;
      if (stopExtensionButton) stopExtensionButton.disabled = !running || !control || !canControl || !virtualActive;
    };
    const command = async value => {
      if (!running || !control || !canControl || !visible()) return false;
      const request = new AbortController(), timeout = setTimeout(() => request.abort(), 15000);
      try {
        const body = JSON.stringify({ ...value, screen: display.value });
        const response = await fetch(`${API}${path}input?${query}`, { method: 'POST',
          headers: { ...PANEL_HEADERS, 'Content-Type': 'application/json', 'X-PhoneBox-Timeout': '15000',
            'X-PhoneBox-Desktop-Input': btoa(unescape(encodeURIComponent(body))) },
          body, signal: request.signal });
        if (!response.ok) throw new Error('input');
        say(''); return true;
      } catch (_) { say(tp('The laptop could not perform this action.')); return false; }
      finally { clearTimeout(timeout); }
    };
    const load = async () => {
      try {
        const result = await api(path + 'status?' + query, 'GET', 10000);
        if (!alive) return;
        const old = display.value; display.replaceChildren(); screenSizes.clear();
        for (const screen of result.screens || []) {
          screenSizes.set(screen.id, screen);
          const option = h('option', '', `${screen.id} · ${screen.width} × ${screen.height}`);
          option.value = screen.id; display.append(option);
        }
        if ([...display.options].some(item => item.value === old)) display.value = old;
        canControl = !!result.canControl;
        if (!canControl) control = false;
        if (old && old !== display.value) {
          control = false; epoch++; touches.clear(); startPoint = null;
          if (controller) controller.abort(); clearImage(); resetView();
        }
        virtualAvailable = !!result.virtualAvailable; virtualActive = !!result.virtualActive;
        if (!result.supported) say(tp('Desktop sharing needs Linux X11, Python Pillow and permission in the widget settings.'));
        else say(tp('Pinch to zoom. Use two fingers or Move view to pan. Enable control to tap or drag.'));
        paint();
      } catch (_) { say(tp('Enable desktop sharing in this widget on the laptop, then refresh.')); }
    };
    button('Refresh displays', load, top);
    display.addEventListener('change', () => { resetView(); touches.clear(); startPoint = null; epoch++; control = false; if (controller) controller.abort(); clearImage(); paint(); });
    async function poll() {
      clearTimeout(timer); timer = 0;
      if (!running || !visible() || inflight) return;
      inflight = true; const stamp = epoch;
      const request = new AbortController(); controller = request;
      const timeout = setTimeout(() => request.abort(), 10000);
      try {
        const response = await fetch(`${API}${path}frame?${query}&screen=${encodeURIComponent(display.value)}`,
          { headers: { ...PANEL_HEADERS, 'X-PhoneBox-Timeout': '10000' }, cache: 'no-store', signal: request.signal });
        if (!response.ok) throw new Error('frame');
        const blob = await response.blob();
        if (!alive || stamp !== epoch || !running || !visible()) return;
        const next = URL.createObjectURL(blob);
        const previous = currentUrl; currentUrl = next; image.src = next;
        placeholder.hidden = true;
        if (previous) URL.revokeObjectURL(previous);
      } catch (_) {
        if (alive && running && stamp === epoch) { clearImage(); say(tp('The laptop screen is unavailable. Refresh the display list.')); }
      } finally {
        clearTimeout(timeout); inflight = false;
        if (controller === request) controller = null;
        if (alive && running && visible()) timer = setTimeout(poll, 750);
      }
    }
    // One geometry is used for painting, pinch anchors and remote hit testing.
    // Zoom and panning affect only this phone's canvas, never the laptop's outputs.
    let zoom = 1, panX = 0, panY = 0, fit = 'fit', expanded = false, home = null;
    let moveView = false, touches = new Map(), gesture = null, multiTouch = false;
    const viewbar = h('div', 'rd-viewbar');
    const sizing = h('select', 'rd-sizing');
    sizing.setAttribute('aria-label', tp('Canvas scaling'));
    for (const [value, label] of [['fit', 'Fit screen'], ['fill', 'Fill canvas'], ['native', 'Actual size']]) {
      const option = h('option', '', tp(label)); option.value = value; sizing.append(option);
    }
    const zoomLabel = h('output', 'rd-zoom-label', '100%');
    const zoomSlider = h('input', 'rd-zoom'); zoomSlider.type = 'range';
    zoomSlider.min = '50'; zoomSlider.max = '800'; zoomSlider.step = '10'; zoomSlider.value = '100';
    zoomSlider.setAttribute('aria-label', tp('Canvas zoom'));
    const geometry = () => {
      const bounds = stage.getBoundingClientRect();
      const rect = { left: bounds.left + stage.clientLeft, top: bounds.top + stage.clientTop, width: stage.clientWidth, height: stage.clientHeight };
      if (!image.naturalWidth || !image.naturalHeight || !rect.width || !rect.height) return null;
      const base = (fit === 'fill' ? Math.max : Math.min)(rect.width / image.naturalWidth, rect.height / image.naturalHeight);
      const width = image.naturalWidth * base * zoom, height = image.naturalHeight * base * zoom;
      return { rect, width, height, left: (rect.width - width) / 2 + panX, top: (rect.height - height) / 2 + panY };
    };
    const renderView = () => {
      const g = geometry();
      if (g) {
        panX = Math.max(-Math.max(0, (g.width - g.rect.width) / 2), Math.min(Math.max(0, (g.width - g.rect.width) / 2), panX));
        panY = Math.max(-Math.max(0, (g.height - g.rect.height) / 2), Math.min(Math.max(0, (g.height - g.rect.height) / 2), panY));
        image.style.width = `${g.width}px`; image.style.height = `${g.height}px`;
        image.style.left = `${(g.rect.width - g.width) / 2 + panX}px`; image.style.top = `${(g.rect.height - g.height) / 2 + panY}px`;
      }
      zoomSlider.value = String(Math.round(zoom * 100)); zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    };
    const point = event => {
      const g = geometry(); if (!g) return null;
      const x = (event.clientX - g.rect.left - g.left) / g.width;
      const y = (event.clientY - g.rect.top - g.top) / g.height;
      return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
    };
    const setZoom = (value, anchor) => {
      const g = geometry(), next = Math.max(.5, Math.min(8, value));
      if (g) {
        const ax = anchor ? anchor.x - g.rect.left : g.rect.width / 2;
        const ay = anchor ? anchor.y - g.rect.top : g.rect.height / 2;
        const ratio = next / zoom;
        panX = ax - (ax - g.left) * ratio - (g.rect.width - g.width * ratio) / 2;
        panY = ay - (ay - g.top) * ratio - (g.rect.height - g.height * ratio) / 2;
      }
      zoom = next; renderView();
    };
    const resetView = () => { zoom = 1; panX = panY = 0; fit = 'fit'; sizing.value = 'fit'; renderView(); };
    sizing.addEventListener('change', () => {
      fit = sizing.value === 'fill' ? 'fill' : 'fit'; zoom = 1; panX = panY = 0;
      if (sizing.value === 'native') {
        const g = geometry(), screen = screenSizes.get(display.value);
        if (g && screen) zoom = Math.max(.5, Math.min(8, screen.width / g.width));
      }
      renderView();
    });
    button('Zoom out', () => setZoom(zoom / 1.25), viewbar);
    viewbar.append(zoomSlider, zoomLabel);
    button('Zoom in', () => setZoom(zoom * 1.25), viewbar);
    viewbar.prepend(sizing);
    zoomSlider.addEventListener('input', () => setZoom(Number(zoomSlider.value) / 100));
    button('Reset view', resetView, viewbar);
    const panButton = button('Move view', () => {
      moveView = !moveView; touches.clear(); gesture = null; multiTouch = false; startPoint = null;
      panButton.setAttribute('aria-pressed', String(moveView));
    }, viewbar);
    panButton.setAttribute('aria-pressed', 'false');
    const resizeView = on => {
      if (on === expanded) return;
      expanded = on;
      if (on) {
        home = document.createComment('remote desktop original position'); box.before(home);
        document.body.append(box); box.classList.add('rd-expanded');
      } else {
        box.classList.remove('rd-expanded');
        if (home?.parentNode) { home.replaceWith(box); home = null; }
      }
      expandButton.textContent = tp(on ? 'Exit expanded view' : 'Expand view');
      expandButton.setAttribute('aria-pressed', String(on));
      renderView();
    };
    const expandButton = button('Expand view', () => resizeView(!expanded), top);
    const controlsButton = button('Hide controls', () => {
      toolbar.hidden = !toolbar.hidden;
      controlsButton.textContent = tp(toolbar.hidden ? 'Show controls' : 'Hide controls');
      renderView();
    }, top);
    const closeExpanded = event => { if (expanded) { resizeView(false); event.preventDefault(); } };
    document.addEventListener('phonebox:close-remote-view', closeExpanded);
    image.addEventListener('load', renderView);
    const observer = new ResizeObserver(renderView); observer.observe(stage);
    stage.setAttribute('aria-label', tp('Touch canvas: pinch to zoom, two fingers to pan; enable control to click.'));
    const centre = () => {
      const [a, b] = [...touches.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
    };
    stage.addEventListener('pointerdown', event => {
      if (!running || !visible() || (event.pointerType === 'mouse' && event.button !== 0)) return;
      event.preventDefault(); event.stopPropagation();
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      try { stage.setPointerCapture(event.pointerId); } catch (_) {}
      if (touches.size > 1) {
        multiTouch = true; startPoint = null;
        const mid = centre(); gesture = { ...mid, zoom, anchor: point({ clientX: mid.x, clientY: mid.y }) };
      } else {
        multiTouch = false;
        startPoint = { remote: point(event), x: event.clientX, y: event.clientY, at: performance.now(), panX, panY, moved: false };
      }
    });
    stage.addEventListener('pointermove', event => {
      if (!touches.has(event.pointerId)) return;
      event.preventDefault(); event.stopPropagation();
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size >= 2 && gesture) {
        const mid = centre();
        zoom = Math.max(.5, Math.min(8, gesture.zoom * mid.distance / Math.max(1, gesture.distance)));
        const g = geometry();
        if (g && gesture.anchor) {
          panX = mid.x - g.rect.left - gesture.anchor.x * g.width - (g.rect.width - g.width) / 2;
          panY = mid.y - g.rect.top - gesture.anchor.y * g.height - (g.rect.height - g.height) / 2;
        }
        renderView();
      } else if (startPoint && !multiTouch) {
        const dx = event.clientX - startPoint.x, dy = event.clientY - startPoint.y;
        startPoint.moved = startPoint.moved || Math.hypot(dx, dy) > 8;
        if (moveView || !control) { panX = startPoint.panX + dx; panY = startPoint.panY + dy; renderView(); }
      }
    });
    const releasePointer = (event, cancelled = false) => {
      if (!touches.has(event.pointerId)) return;
      event.preventDefault(); event.stopPropagation();
      touches.delete(event.pointerId);
      const begin = startPoint; startPoint = null;
      if (!cancelled && !multiTouch && !moveView && control && running && begin?.remote) {
        const end = point(event);
        if (end) {
          const dragged = begin.moved || Math.hypot(event.clientX - begin.x, event.clientY - begin.y) > 8;
          const action = !dragged && mode === 'click' && performance.now() - begin.at >= 550 ? 'rightclick' : mode;
          command(dragged && mode === 'click'
            ? { action: 'drag', x: begin.remote.x, y: begin.remote.y, endX: end.x, endY: end.y }
            : { action, x: end.x, y: end.y });
        }
      }
      if (!touches.size) { multiTouch = false; gesture = null; }
    };
    stage.addEventListener('pointerup', event => releasePointer(event));
    stage.addEventListener('pointercancel', event => releasePointer(event, true));
    stage.addEventListener('lostpointercapture', event => { touches.delete(event.pointerId); startPoint = null; if (!touches.size) { multiTouch = false; gesture = null; } });
    stage.addEventListener('wheel', event => {
      if (!running || !visible()) return;
      event.preventDefault(); event.stopPropagation();
      if (event.ctrlKey) setZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1), { x: event.clientX, y: event.clientY });
      else if (control && !moveView) command({ action: 'scroll', delta: event.deltaY > 0 ? 3 : -3 });
      else { panX -= event.deltaX; panY -= event.deltaY; renderView(); }
    }, { passive: false });
    stage.addEventListener('contextmenu', event => event.preventDefault());
    // Keep touch gestures inside the canvas, including the pager's legacy touch handlers.
    for (const name of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) stage.addEventListener(name, event => event.stopPropagation(), { passive: true });
    const modes = [['Click', 'click'], ['Right click', 'rightclick'], ['Double click', 'doubleclick']];
    for (const [label, value] of modes) {
      const item = button(label, () => {
        mode = value;
        for (const other of toolbar.querySelectorAll('[data-mode]')) other.classList.toggle('selected', other.dataset.mode === mode);
      });
      item.dataset.mode = value; item.classList.toggle('selected', value === mode);
    }
    button('Scroll up', () => command({ action: 'scroll', delta: -3 }));
    button('Scroll down', () => command({ action: 'scroll', delta: 3 }));
    for (const [label, key] of [['Enter', 'Enter'], ['Backspace', 'Backspace'], ['Tab', 'Tab'], ['Escape', 'Escape'], ['Switch app', 'SwitchApp'], ['Copy', 'Copy'], ['Paste', 'Paste']]) {
      button(label, () => command({ action: 'key', key }));
    }
    button('Display settings', () => command({ action: 'display-settings' }));
    const extendButton = button('Extend desktop', async () => {
      if (await command({ action: 'extend' })) {
        epoch++; control = false; if (controller) controller.abort(); clearImage(); await load();
        const virtual = [...display.options].find(option => /^Virtual-/.test(option.value));
        if (virtual) display.value = virtual.value;
        paint();
      }
    });
    const stopExtensionButton = button('Stop second screen', async () => {
      if (await command({ action: 'stop-extension' })) {
        epoch++; control = false; if (controller) controller.abort(); clearImage(); await load(); paint();
      }
    });
    button('Move window right', () => command({ action: 'key', key: 'MoveRight' }));
    button('Move window left', () => command({ action: 'key', key: 'MoveLeft' }));
    const text = h('input', 'rd-text'); text.type = 'text'; text.maxLength = 500;
    text.placeholder = tp('Text to send'); text.setAttribute('aria-label', tp('Text to send'));
    text.autocomplete = 'off'; text.spellcheck = false; toolbar.append(text);
    button('Send text', async () => { if (text.value && await command({ action: 'text', text: text.value })) text.value = ''; });
    const hide = () => { if (document.hidden) { epoch++; if (controller) controller.abort(); clearImage(); } };
    document.addEventListener('visibilitychange', hide);
    box.append(top, viewbar, stage, toolbar, note); paint(); load();
    return {
      update() {
        if (!visible()) { if (expanded) resizeView(false); if (currentUrl) { epoch++; if (controller) controller.abort(); clearImage(); } paint(); return; }
        paint(); if (running && !timer && !inflight) poll();
      },
      destroy() { resizeView(false); observer.disconnect(); document.removeEventListener('phonebox:close-remote-view', closeExpanded); alive = false; stop(); document.removeEventListener('visibilitychange', hide); },
    };
  },
};
