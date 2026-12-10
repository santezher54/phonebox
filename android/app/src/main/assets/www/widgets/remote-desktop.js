import { API, PANEL_HEADERS, api, curPage, pages, h, tp } from '../main.js';
import { W } from '../registry.js';
import { desktopVideoSupported, streamDesktopVideo } from './desktop-video.js';

W['remote-desktop'] = {
  needs: ['tick'],
  create(box, { page, w }) {
    box.classList.add('remote-desktop');
    const query = new URLSearchParams({ page: page.id, widget: w.id });
    const path = '/desktop/';
    const top = h('div', 'rd-top');
    const live = h('span', 'rd-live', tp('View paused'));
    const note = h('div', 'rd-note', tp('Start the view to share the laptop screen.'));
    const display = h('select', 'rd-display');
    display.setAttribute('aria-label', tp('Choose display'));
    const stage = h('div', 'rd-stage');
    const image = h('img', 'rd-image'); image.alt = tp('Laptop screen'); image.draggable = false;
    const placeholder = h('div', 'rd-placeholder');
    const video = h('video', 'rd-video'); video.muted = true; video.autoplay = true; video.playsInline = true; video.hidden = true;
    stage.append(video, image, placeholder);
    const dock = h('div', 'rd-dock');
    const settings = h('section', 'rd-settings'); settings.hidden = true;
    settings.setAttribute('aria-label', tp('Viewer settings'));
    const settingsHead = h('div', 'rd-settings-head'); settingsHead.append(h('strong', '', tp('Viewer settings')));
    const keyboard = h('section', 'rd-keyboard'); keyboard.hidden = true;
    keyboard.setAttribute('aria-label', tp('Remote keyboard'));
    const toolbar = h('div', 'rd-toolbar');
    const cursor = h('div', 'rd-cursor'); cursor.hidden = true; stage.append(cursor);
    let inputMode = 'view', pointer = { x: .5, y: .5 }, pendingMove = null, moveBusy = false, moveTimer = 0;
    let videoCapable = false, videoBusy = false, videoActive = false, videoFailed = false;
    let refreshMs = 160, lastTap = 0, inputEpoch = 0, inputChain = Promise.resolve();
    const inputSelect = h('select', 'rd-input-mode'); inputSelect.setAttribute('aria-label', tp('Input mode'));
    for (const [value, label] of [['view', 'View only'], ['touch', 'Direct touch'], ['trackpad', 'Touchpad']]) {
      const option = h('option', '', tp(label)); option.value = value; inputSelect.append(option);
    }
    dock.append(inputSelect);

    let running = false, control = false, canControl = false, alive = true, timer = 0, controller = null;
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
      image.removeAttribute('src'); video.pause(); video.hidden = true; videoActive = false; image.hidden = false; placeholder.hidden = running;
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      currentUrl = '';
    };
    const stop = () => {
      inputEpoch++; running = false; control = false; inputMode = 'view'; epoch++; pendingMove = null; clearTimeout(moveTimer); settings.hidden = keyboard.hidden = true; if (expanded) resizeView(false);
      clearTimeout(timer); timer = 0; if (controller) controller.abort();
      startPoint = null; touches.clear(); gesture = null; multiTouch = false; clearImage(); paint();
    };
    const start = button('Start desktop view', () => {
      if (running) { stop(); return; }
      if (!display.value) { say(tp('No display is available. Refresh the display list.')); return; }
      running = true; resizeView(true); paint(); poll();
    }, placeholder);
    const toggle = button('Stop desktop view', () => { stop(); }, top);
    inputSelect.addEventListener('change', () => {
      if (!canControl && inputSelect.value !== 'view') { inputSelect.value = 'view'; return; }
      inputEpoch++; inputMode = inputSelect.value; control = inputMode !== 'view';
      touches.clear(); startPoint = null; gesture = null; multiTouch = false; pendingMove = null;
      moveView = false; settings.hidden = keyboard.hidden = true; paint(); renderView();
    });
    top.prepend(live);
    placeholder.prepend(h('div', 'rd-connect-icon', '▣'), h('h2', '', tp('Your desktop, within reach')),
      h('p', '', tp('Connect to view your laptop. Choose Touchpad for precise control.')));
    const paint = () => {
      box.classList.toggle('rd-connected', running);
      inputSelect.value = control ? inputMode : 'view';
      for (const option of inputSelect.options) option.disabled = option.value !== 'view' && !canControl;
      inputSelect.disabled = !running;
      cursor.hidden = !(running && control && inputMode === 'trackpad');
      keyboardButton.disabled = !running || !control || !canControl;

      live.textContent = tp(running && visible() ? 'Screen shared' : 'View paused');
      live.classList.toggle('on', running && visible());
      stage.classList.toggle('controlling', control && running);
      for (const item of toolbar.querySelectorAll('button, input')) item.disabled = !running || !control || !canControl;

    };
    const command = value => {
      const stamp = inputEpoch, screen = display.value;
      const task = inputChain.then(() => stamp === inputEpoch && screen === display.value ? sendCommand(value) : false);
      inputChain = task.catch(() => false); return task;
    };
    const sendCommand = async value => {
      if (!running || !control || !canControl || !visible()) return false;
      const request = new AbortController(), timeout = setTimeout(() => request.abort(), 15000);
      try {
        const body = JSON.stringify({ ...value, screen: display.value });
        const response = await fetch(`${API}${path}input?${query}`, { method: 'POST',
          headers: { ...PANEL_HEADERS, 'Content-Type': 'application/json', 'X-PhoneBox-Timeout': '15000',
            'X-PhoneBox-Desktop-Input': btoa(unescape(encodeURIComponent(body))) },
          body, signal: request.signal });
        if (!response.ok) throw new Error('input');
        if (value.action !== 'move') say(''); return true;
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
        videoCapable = !!result.videoAvailable && desktopVideoSupported();
        canControl = !!result.canControl;
        if (!canControl) control = false;
        if (old && old !== display.value) { inputEpoch++; pendingMove = null; pointer = { x: .5, y: .5 };
          control = false; epoch++; touches.clear(); startPoint = null;
          if (controller) controller.abort(); clearImage(); resetView();
        }
        if (!result.supported) say(tp('Desktop sharing needs Linux X11, Python Pillow and permission in the widget settings.'));
        else say('');
        paint();
      } catch (_) { say(tp('Enable desktop sharing in this widget on the laptop, then refresh.')); }
    };
    button('Refresh displays', load, settings);
    settings.append(display);
    display.addEventListener('change', () => { videoFailed = false; inputEpoch++; pendingMove = null; pointer = { x: .5, y: .5 }; resetView(); touches.clear(); startPoint = null; epoch++; control = false; if (controller) controller.abort(); clearImage(); paint(); });
    async function poll() {
      clearTimeout(timer); timer = 0;
      if (!running || !visible() || inflight) return;
      if (transport.value === 'video' && videoCapable && !videoFailed) { if (!videoBusy) playVideo(); return; }
      inflight = true; const stamp = epoch;
      const request = new AbortController(); controller = request;
      const timeout = setTimeout(() => request.abort(), 10000);
      try {
        const response = await fetch(`${API}${path}frame?${query}&screen=${encodeURIComponent(display.value)}&quality=${quality.value}`,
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
        if (alive && running && visible()) timer = setTimeout(poll, refreshMs);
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
    zoomSlider.min = '50'; zoomSlider.max = '800'; zoomSlider.step = '1'; zoomSlider.value = '100';
    zoomSlider.setAttribute('aria-label', tp('Canvas zoom'));
    const geometry = () => {
      const bounds = stage.getBoundingClientRect();
      const rect = { left: bounds.left + stage.clientLeft, top: bounds.top + stage.clientTop, width: stage.clientWidth, height: stage.clientHeight };
      if (!(videoActive ? video.videoWidth && video.videoHeight : image.naturalWidth && image.naturalHeight) || !rect.width || !rect.height) return null;
      const iw = videoActive ? video.videoWidth : image.naturalWidth, ih = videoActive ? video.videoHeight : image.naturalHeight;
      const base = (fit === 'fill' ? Math.max : Math.min)(rect.width / iw, rect.height / ih);
      const width = iw * base * zoom, height = ih * base * zoom;
      return { rect, width, height, left: (rect.width - width) / 2 + panX, top: (rect.height - height) / 2 + panY };
    };
    const renderView = () => {
      const g = geometry();
      if (g) {
        panX = Math.max(-Math.max(0, (g.width - g.rect.width) / 2), Math.min(Math.max(0, (g.width - g.rect.width) / 2), panX));
        panY = Math.max(-Math.max(0, (g.height - g.rect.height) / 2), Math.min(Math.max(0, (g.height - g.rect.height) / 2), panY));
        image.style.width = `${g.width}px`; image.style.height = `${g.height}px`;
        image.style.left = `${(g.rect.width - g.width) / 2 + panX}px`; image.style.top = `${(g.rect.height - g.height) / 2 + panY}px`;
        for (const key of ['width', 'height', 'left', 'top']) video.style[key] = image.style[key];
      }
      const cg = geometry();
      if (cg) { cursor.style.left = `${cg.left + pointer.x * cg.width}px`; cursor.style.top = `${cg.top + pointer.y * cg.height}px`; }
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
    const resizeView = on => {
      if (on === expanded) return;
      expanded = on;
      if (on) {
        home = document.createComment('remote desktop original position'); box.before(home);
        document.body.append(box); box.classList.add('rd-expanded');
      } else {
        box.classList.remove('rd-expanded');
        if (home?.parentNode) { home.replaceWith(box); home = null; }
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
      }
      expandButton.textContent = tp(on ? 'Exit expanded view' : 'Expand view');
      expandButton.setAttribute('aria-pressed', String(on));
      renderView();
    };
    const expandButton = button('Expand view', () => resizeView(!expanded), settings);
    const menuButton = button('Viewer settings', () => { settings.hidden = !settings.hidden; keyboard.hidden = true; }, dock);
    menuButton.textContent = '☰'; menuButton.setAttribute('aria-label', tp('Viewer settings'));
    const fitButton = button('Fit screen', resetView, dock); fitButton.textContent = '⤢'; fitButton.setAttribute('aria-label', tp('Fit screen'));
    const keyboardButton = button('Remote keyboard', () => { keyboard.hidden = !keyboard.hidden; settings.hidden = true; if (!keyboard.hidden) text.focus(); }, dock);
    keyboardButton.textContent = '⌨'; keyboardButton.setAttribute('aria-label', tp('Remote keyboard'));
    const closeSettings = button('Close settings', () => { settings.hidden = true; }, settingsHead);
    closeSettings.textContent = '×'; closeSettings.setAttribute('aria-label', tp('Close settings'));
    settings.prepend(settingsHead); settings.append(viewbar);
    const speed = h('select', 'rd-speed'); speed.setAttribute('aria-label', tp('Refresh mode'));
    for (const [value, label] of [['160', 'Responsive'], ['750', 'Battery saver']]) { const option = h('option', '', tp(label)); option.value = value; speed.append(option); }
    speed.addEventListener('change', () => { refreshMs = Number(speed.value); });
    settings.append(speed, h('p', 'rd-gesture-help', tp('Touchpad: slide to move, tap to click, hold for right click. Two fingers scroll; pinch to zoom. Double tap and hold to drag.')));
    settings.append(h('p', 'rd-gesture-help', tp('Direct touch: tap a target, drag to move it, hold for right click. Two fingers move the view; pinch to zoom.')));
    const sendMove = async () => {
      clearTimeout(moveTimer); moveTimer = 0;
      if (moveBusy || !pendingMove || !control || !running || !visible()) return;
      const target = pendingMove; pendingMove = null; moveBusy = true;
      try { await command({ action: 'move', ...target }); } finally { moveBusy = false; if (pendingMove) moveTimer = setTimeout(sendMove, 80); }
    };
    const queueMove = () => { pendingMove = { ...pointer }; if (!moveBusy && !moveTimer) moveTimer = setTimeout(sendMove, 80); };
    const quality = h('select', 'rd-quality'); quality.setAttribute('aria-label', tp('Image quality'));
    for (const [value, label] of [['sharp', 'High quality · native detail'], ['balanced', 'Balanced quality'], ['eco', 'Lower bandwidth']]) { const option = h('option', '', tp(label)); option.value = value; quality.append(option); }
    const transport = h('select', 'rd-transport'); transport.setAttribute('aria-label', tp('Display transmission'));
    for (const [value, label] of [['video', 'Continuous video · up to 30 fps'], ['snapshots', 'High-quality snapshots']]) { const option = h('option', '', tp(label)); option.value = value; transport.append(option); }
    settings.append(transport, quality);
    const restartMedia = () => { epoch++; videoFailed = false; if (controller) controller.abort(); clearTimeout(timer); timer = 0; clearImage(); if (running && !videoBusy && !inflight) poll(); };
    quality.addEventListener('change', restartMedia); transport.addEventListener('change', restartMedia);
    speed.addEventListener('change', restartMedia);
    async function playVideo() {
      if (videoBusy || !running || !visible()) return;
      videoBusy = true; const stamp = epoch, request = new AbortController(); controller = request;
      videoActive = true; video.hidden = false; image.hidden = true; placeholder.hidden = true;
      try {
        await streamDesktopVideo(video, `${API}${path}stream?${query}&screen=${encodeURIComponent(display.value)}&quality=${quality.value}&fps=${refreshMs > 160 ? 15 : 30}`,
          { ...PANEL_HEADERS, 'X-PhoneBox-Timeout': '15000' }, request.signal);
      } catch (_) {
        if (running && stamp === epoch && !request.signal.aborted) { videoFailed = true; say(tp('Video unavailable. Using high-quality snapshots.')); }
      } finally {
        videoBusy = false; videoActive = false; video.hidden = true; image.hidden = false;
        if (controller === request) controller = null;
        if (alive && running && visible()) timer = setTimeout(poll, 100);
      }
    }
    const closeExpanded = event => {
      if (!keyboard.hidden) { keyboard.hidden = true; text.blur(); event.preventDefault(); }
      else if (!settings.hidden) { settings.hidden = true; event.preventDefault(); }
      else if (expanded) { resizeView(false); event.preventDefault(); }
    };
    document.addEventListener('phonebox:close-remote-view', closeExpanded);
    image.addEventListener('load', renderView); video.addEventListener('loadedmetadata', renderView);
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
        const mid = centre(); gesture = { ...mid, lastY: mid.y, scrolling: false, zoom, anchor: point({ clientX: mid.x, clientY: mid.y }) };
      } else {
        multiTouch = false;
        startPoint = { pointer: { ...pointer }, drag: inputMode === 'trackpad' && lastTap > 0 && performance.now() - lastTap < 320, remote: inputMode === 'trackpad' ? { ...pointer } : point(event), x: event.clientX, y: event.clientY, at: performance.now(), panX, panY, moved: false };
      }
    });
    stage.addEventListener('pointermove', event => {
      if (!touches.has(event.pointerId)) return;
      event.preventDefault(); event.stopPropagation();
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size >= 2 && gesture) {
        const mid = centre();
        if (inputMode === 'trackpad' && control && !gesture.pinching && Math.abs(mid.distance - gesture.distance) < 18) {
          const dy = mid.y - gesture.lastY;
          if (Math.abs(dy) >= 24) { command({ action: 'scroll', delta: dy > 0 ? -2 : 2 }); gesture.lastY = mid.y; gesture.scrolling = true; }
          return;
        }
        if (gesture.scrolling) return;
        gesture.pinching = true;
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
        if (inputMode === 'trackpad' && control) {
          const rect = stage.getBoundingClientRect();
          pointer = { x: Math.max(0, Math.min(1, startPoint.pointer.x + dx / rect.width)), y: Math.max(0, Math.min(1, startPoint.pointer.y + dy / rect.height)) };
          renderView(); if (!startPoint.drag) queueMove();
        } else if (moveView || !control) { panX = startPoint.panX + dx; panY = startPoint.panY + dy; renderView(); }
      }
    });
    const releasePointer = (event, cancelled = false) => {
      if (!touches.has(event.pointerId)) return;
      event.preventDefault(); event.stopPropagation();
      touches.delete(event.pointerId);
      const begin = startPoint; startPoint = null;
      if (!cancelled && !multiTouch && !moveView && control && running && begin?.remote) {
        const end = inputMode === 'trackpad' ? { ...pointer } : point(event);
        if (end) {
          const dragged = begin.moved || Math.hypot(event.clientX - begin.x, event.clientY - begin.y) > 8;
          const action = !dragged && mode === 'click' && performance.now() - begin.at >= 550 ? 'rightclick' : mode;
          if (inputMode === 'trackpad' && dragged && !begin.drag) { queueMove(); }
          else {
          pendingMove = null; clearTimeout(moveTimer); moveTimer = 0;
          command(dragged && mode === 'click'
            ? { action: 'drag', x: begin.remote.x, y: begin.remote.y, endX: end.x, endY: end.y }
            : { action, x: end.x, y: end.y });
          }
          if (!dragged) lastTap = performance.now();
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
    for (const [label, key] of [['Enter', 'Enter'], ['Backspace', 'Backspace'], ['Tab', 'Tab'], ['Escape', 'Escape'], ['Switch app', 'SwitchApp'], ['Copy', 'Copy'], ['Paste', 'Paste']]) {
      button(label, () => command({ action: 'key', key }));
    }
    const text = h('input', 'rd-text'); text.type = 'text'; text.maxLength = 500;
    text.placeholder = tp('Text to send'); text.setAttribute('aria-label', tp('Text to send'));
    text.autocomplete = 'off'; text.spellcheck = false; keyboard.append(text);
    keyboard.append(toolbar);
    button('Send text', async () => { if (text.value && await command({ action: 'text', text: text.value })) text.value = ''; }, keyboard);
    button('Close keyboard', () => { keyboard.hidden = true; text.blur(); }, keyboard);
    const hide = () => { if (document.hidden) { inputEpoch++; touches.clear(); startPoint = null; gesture = null; multiTouch = false; pendingMove = null; clearTimeout(moveTimer); epoch++; if (controller) controller.abort(); clearImage(); } };
    document.addEventListener('visibilitychange', hide);
    box.append(stage, top, dock, settings, keyboard, note); paint(); load();
    return {
      update() {
        if (!visible()) { if (expanded) resizeView(false); if (currentUrl) { epoch++; if (controller) controller.abort(); clearImage(); } paint(); return; }
        paint(); if (running && !timer && !inflight) poll();
      },
      destroy() { resizeView(false); observer.disconnect(); document.removeEventListener('phonebox:close-remote-view', closeExpanded); alive = false; stop(); document.removeEventListener('visibilitychange', hide); },
    };
  },
};
