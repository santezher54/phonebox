import { API, PANEL_HEADERS, api, curPage, pages, h, tp } from '../main.js';
import { DesktopSession } from './desktop-session.js';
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
    const streamStatus = h('output', 'rd-stream-status');
    let shownFrames = 0, sampledFrames = 0, sampleAt = performance.now(), sampledMode = '', actualFps = 0;
    const updateStats = () => {
      const now = performance.now(), active = videoActive ? 'video' : 'snapshots';
      const q = videoActive ? video.getVideoPlaybackQuality?.() : null;
      const count = videoActive ? (q ? q.totalVideoFrames - q.droppedVideoFrames : 0) : shownFrames;
      if (active !== sampledMode || count < sampledFrames) { sampledMode = active; sampledFrames = count; sampleAt = now; actualFps = 0; }
      if (now - sampleAt >= 1000) { actualFps = Math.max(0, Math.round((count - sampledFrames) * 1000 / (now - sampleAt))); sampledFrames = count; sampleAt = now; }
      const label = videoActive ? tp('Continuous video') : tp(videoFailed ? 'Snapshots (fallback)' : 'Snapshots');
      streamStatus.textContent = running ? `${label} · ${actualFps} fps` : tp('View paused');
    };
    const settingsHead = h('div', 'rd-settings-head'); settingsHead.append(h('strong', '', tp('Viewer settings')));
    const keyboard = h('section', 'rd-keyboard'); keyboard.hidden = true;
    keyboard.setAttribute('aria-label', tp('Remote keyboard'));
    const toolbar = h('div', 'rd-toolbar');
    const cursor = h('div', 'rd-cursor'); cursor.hidden = true; stage.append(cursor);
    let inputMode = 'view', pointer = { x: .5, y: .5 }, pendingMove = null, moveBusy = false, moveTimer = 0;
    let preferredCodec = 'vp8';
    let sessionCapable = false, connecting = false, connectionAttempt = 0, closing = Promise.resolve();
    let videoCapable = false, videoBusy = false, videoActive = false, videoFailed = false, videoRetryAt = 0, videoFailures = 0;
    let refreshMs = 40, lastTap = 0, inputEpoch = 0, inputChain = Promise.resolve();
    const inputSelect = h('select', 'rd-input-mode'); inputSelect.setAttribute('aria-label', tp('Input mode'));
    for (const [value, label] of [['view', 'View only'], ['touch', 'Direct touch'], ['trackpad', 'Touchpad']]) {
      const option = h('option', '', tp(label)); option.value = value; inputSelect.append(option);
    }
    settings.append(inputSelect);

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
    const chooseSessionScreen = state => {
      const rect = state.rectangle; screenSizes.set(rect.id, rect);
      if (![...display.options].some(option => option.value === rect.id)) { const option = h('option', '', `${rect.id} · ${rect.width} × ${rect.height}`); option.value = rect.id; display.append(option); }
      display.value = rect.id;
    };
    const session = new DesktopSession(`${API}/desktop/session?${query}`, PANEL_HEADERS, state => {
      chooseSessionScreen(state); inputEpoch++; touches.clear(); startPoint = null; control = false; inputMode = 'view'; restartMedia(); paint();
    }, () => { stop(); say(tp('The monitor session expired. Connect again.')); });
    const clearImage = () => {
      image.removeAttribute('src'); video.pause(); video.hidden = true; videoActive = false; image.hidden = false; placeholder.hidden = running;
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      currentUrl = '';
    };
    const stop = () => {
      closing = Promise.all([closing, session.close()]).then(() => undefined); connectionAttempt++; inputEpoch++; running = false; control = false; inputMode = 'view'; epoch++; pendingMove = null; clearTimeout(moveTimer); settings.hidden = keyboard.hidden = true; if (expanded) resizeView(false);
      clearTimeout(timer); timer = 0; if (controller) controller.abort();
      startPoint = null; touches.clear(); gesture = null; multiTouch = false; clearImage(); paint();
      return closing;
    };
    const start = button('Start desktop view', async () => {
      if (running) { stop(); return; }
      if (connecting) return;
      if (!display.value && monitorMode.value !== 'extend') { say(tp('No display is available. Refresh the display list.')); return; }
      connecting = true; start.disabled = true; paint(); const attempt = connectionAttempt;
      try {
        await closing;
        if (!alive || !visible() || attempt !== connectionAttempt) return;
        await load();
        if (!alive || !visible() || attempt !== connectionAttempt) return;
        if (sessionCapable) {
          const state = await session.open({ mode: monitorMode.value, screen: display.value, ...monitorSettings() });
          await load(); chooseSessionScreen(state);
        } else if (monitorMode.value === 'extend') throw new Error('session_backend_required');
        running = true; settings.hidden = keyboard.hidden = true; resizeView(true); paint(); poll();
      } catch (_) { await session.close(); say(tp('The monitor backend is unavailable. Prepare it on the laptop first.')); }
      finally { connecting = false; start.disabled = false; paint(); }
    }, placeholder);
    const toggle = button('Stop desktop view', () => { stop(); }, dock);
    toggle.textContent = '⏻'; toggle.setAttribute('aria-label', tp('Stop desktop view'));
    inputSelect.addEventListener('change', () => {
      if (!canControl && inputSelect.value !== 'view') { inputSelect.value = 'view'; return; }
      inputEpoch++; inputMode = inputSelect.value; control = inputMode !== 'view';
      touches.clear(); startPoint = null; gesture = null; multiTouch = false; pendingMove = null;
      moveView = false; settings.hidden = keyboard.hidden = true; paint(); renderView();
    });
    dock.prepend(live); live.setAttribute('role', 'status');
    placeholder.prepend(h('div', 'rd-connect-icon', '▣'), h('h2', '', tp('Your desktop, within reach')),
      h('p', '', tp('Connect to view your laptop. Choose Touchpad for precise control.')));
    const paint = () => {
      box.classList.toggle('rd-connected', running);
      updateStats();
      inputSelect.value = control ? inputMode : 'view';
      for (const option of inputSelect.options) option.disabled = option.value !== 'view' && !canControl;
      inputSelect.disabled = !running;
      cursor.hidden = !(running && control);
      monitorPanel.hidden = !session.state?.owned;
      monitorMode.disabled = connecting;
      applyMonitor.disabled = !session.state?.owned || !canControl;
      keyboardButton.disabled = !running || !control || !canControl;

      live.textContent = '';
      live.setAttribute('aria-label', tp(running && visible() ? 'Screen shared' : 'View paused'));
      live.title = live.getAttribute('aria-label');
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
        const body = JSON.stringify({ ...value, ...session.inputFields(), screen: display.value });
        const response = await fetch(`${API}${path}input?${query}`, { method: 'POST',
          headers: { ...PANEL_HEADERS, ...session.headers(), 'Content-Type': 'application/json', 'X-PhoneBox-Timeout': '15000',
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
        sessionCapable = result.sessions?.version === 1;
        monitorMode.querySelector('option[value="extend"]').disabled = !result.sessions?.extendEnabled;
        preferredCodec = result.h264Available && desktopVideoSupported('h264') ? result.nvencAvailable ? 'h264-nvenc' : 'h264' : 'vp8';
        videoCapable = !!result.videoAvailable && desktopVideoSupported() || !!result.h264Available && desktopVideoSupported('h264');
        for (const option of codecSelect.options) option.disabled = !['auto', 'vp8'].includes(option.value) && (!result.h264Available || !desktopVideoSupported('h264'));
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
    display.addEventListener('change', () => { if (session.state) { stop(); return; } videoFailed = false; inputEpoch++; pendingMove = null; pointer = { x: .5, y: .5 }; resetView(); touches.clear(); startPoint = null; epoch++; control = false; if (controller) controller.abort(); clearImage(); paint(); });
    async function poll() {
      clearTimeout(timer); timer = 0;
      if (!running || !visible() || inflight) return;
      if (transport.value === 'video' && videoCapable && (!videoFailed || performance.now() >= videoRetryAt)) { if (!videoBusy) playVideo(); return; }
      inflight = true; const stamp = epoch;
      const request = new AbortController(); controller = request;
      const timeout = setTimeout(() => request.abort(), 10000);
      try {
        const response = await fetch(`${API}${path}frame?${query}&screen=${encodeURIComponent(display.value)}&quality=${quality.value}${session.suffix()}`,
          { headers: { ...PANEL_HEADERS, ...session.headers(), 'X-PhoneBox-Timeout': '10000' }, cache: 'no-store', signal: request.signal });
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
    let zoom = 1, panX = 0, panY = 0, fit = 'fit', expanded = false, home = null, frameWidth = 0, frameHeight = 0;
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
      const iw = videoActive ? video.videoWidth : image.naturalWidth || frameWidth, ih = videoActive ? video.videoHeight : image.naturalHeight || frameHeight;
      if (!iw || !ih || !rect.width || !rect.height) return null;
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
    settings.prepend(settingsHead, streamStatus); settings.append(viewbar);
    dock.append(toggle);
    const speed = h('select', 'rd-speed'); speed.setAttribute('aria-label', tp('Refresh mode'));
    for (const [value, label] of [['40', 'Responsive'], ['750', 'Battery saver']]) { const option = h('option', '', tp(label)); option.value = value; speed.append(option); }
    speed.addEventListener('change', () => { refreshMs = Number(speed.value); });
    settings.append(speed, h('p', 'rd-gesture-help', tp('Touchpad: slide to move, tap to click, hold for right click. Two fingers scroll; pinch to zoom. Double tap and hold to drag.')));
    settings.append(h('p', 'rd-gesture-help', tp('Direct touch: swipe to scroll pages. Hold briefly then move to drag; hold still for right click. Two fingers move the view; pinch to zoom.')));
    const sendMove = async () => {
      clearTimeout(moveTimer); moveTimer = 0;
      if (moveBusy || !pendingMove || !control || !running || !visible()) return;
      const target = pendingMove; pendingMove = null; moveBusy = true;
      try { await command({ action: 'move', ...target }); } finally { moveBusy = false; if (pendingMove) moveTimer = setTimeout(sendMove, 80); }
    };
    const queueMove = () => { pendingMove = { ...pointer }; if (!moveBusy && !moveTimer) moveTimer = setTimeout(sendMove, 80); };
    const monitorMode = h('select', 'rd-monitor-mode'); monitorMode.setAttribute('aria-label', tp('Monitor mode'));
    for (const [value, label] of [['mirror', 'Mirror an existing screen'], ['extend', 'Use phone as extended monitor']]) { const option = h('option', '', tp(label)); option.value = value; option.disabled = value === 'extend'; monitorMode.append(option); }
    settings.insertBefore(monitorMode, inputSelect);
    monitorMode.addEventListener('change', () => {
      if (!running) return;
      stop();
      say(tp('Press Connect to apply the selected monitor mode.'));
    });
    const monitorPanel = h('div', 'rd-monitor-panel'); settings.append(monitorPanel);
    const selectSetting = (label, values) => { const select = h('select', ''); select.setAttribute('aria-label', tp(label)); for (const [value, text] of values) { const option = h('option', '', tp(text)); option.value = value; select.append(option); } monitorPanel.append(select); return select; };
    const resolution = selectSetting('Monitor resolution', [['1280x720','1280 × 720'],['1920x1080','1920 × 1080'],['2560x1440','2560 × 1440'],['3840x2160','3840 × 2160']]);
    const refresh = selectSetting('Monitor refresh rate', [['60','60 Hz'],['30','30 Hz']]);
    const position = selectSetting('Monitor placement', [['right','Right of laptop'],['left','Left of laptop'],['above','Above laptop'],['below','Below laptop'],['mirror','Mirror placement']]);
    const rotation = selectSetting('Monitor rotation', [['normal','Landscape'],['left','Portrait left'],['right','Portrait right'],['inverted','Inverted']]);
    const monitorSettings = () => { const [width,height] = resolution.value.split('x').map(Number); return {width,height,refreshHz:Number(refresh.value),position:position.value,rotation:rotation.value}; };
    const applyMonitor = button('Apply monitor settings', async () => {
      if (!session.state?.owned) return;
      applyMonitor.disabled = true;
      try { inputEpoch++; if (controller) controller.abort(); await session.configure(monitorSettings()); }
      catch (_) { stop(); say(tp('The monitor could not be configured. Reconnect after checking the laptop.')); }
      finally { paint(); }
    }, monitorPanel);
    const quality = h('select', 'rd-quality'); quality.setAttribute('aria-label', tp('Image quality'));
    for (const [value, label] of [['sharp', 'High quality · native detail'], ['balanced', 'Balanced quality'], ['eco', 'Lower bandwidth']]) { const option = h('option', '', tp(label)); option.value = value; quality.append(option); }
    quality.value = 'balanced';
    const codecSelect = h('select', 'rd-codec'); codecSelect.setAttribute('aria-label', tp('Video codec'));
    for (const [value, label] of [['auto',tp('Automatic video')],['vp8','VP8 · GStreamer'],['h264','H.264 · CPU'],['h264-nvenc','H.264 · NVIDIA NVENC']]) { const option = h('option', '', label); option.value = value; codecSelect.append(option); }
    settings.append(codecSelect);
    const transport = h('select', 'rd-transport'); transport.setAttribute('aria-label', tp('Display transmission'));
    for (const [value, label] of [['video', 'Continuous video · up to 30 fps'], ['snapshots', 'High-quality snapshots']]) { const option = h('option', '', tp(label)); option.value = value; transport.append(option); }
    for (const [text, select] of [['Display transmission', transport], ['Image quality', quality]]) { const label = h('label', 'rd-field', tp(text)); label.append(select); settings.append(label); }
    const restartMedia = () => { epoch++; videoFailed = false; videoRetryAt = 0; videoFailures = 0; if (controller) controller.abort(); clearTimeout(timer); timer = 0; clearImage(); if (running && !videoBusy && !inflight) poll(); };
    codecSelect.addEventListener('change', restartMedia); quality.addEventListener('change', restartMedia); transport.addEventListener('change', restartMedia);
    speed.addEventListener('change', restartMedia);
    async function playVideo() {
      if (videoBusy || !running || !visible()) return;
      videoBusy = true; const stamp = epoch, request = new AbortController(); controller = request;
      videoActive = true; video.hidden = false; image.hidden = true; placeholder.hidden = true;
      const chosenCodec = codecSelect.value === 'auto' ? preferredCodec : codecSelect.value;
      try {
        await streamDesktopVideo(video, `${API}${path}stream?${query}&screen=${encodeURIComponent(display.value)}&quality=${quality.value}&fps=${refreshMs > 160 ? 15 : 30}&codec=${chosenCodec === 'vp8' ? 'vp8' : 'h264'}&encoder=${chosenCodec === 'h264-nvenc' ? 'nvenc' : 'auto'}${session.suffix()}`,
          { ...PANEL_HEADERS, ...session.headers(), 'X-PhoneBox-Timeout': '15000' }, request.signal, chosenCodec === 'vp8' ? 'vp8' : 'h264');
      } catch (_) {
        if (running && stamp === epoch && !request.signal.aborted) { if (chosenCodec !== 'vp8' && desktopVideoSupported()) { codecSelect.value = 'vp8'; videoFailed = false; } else { videoFailed = true; videoFailures++; videoRetryAt = performance.now() + Math.min(30000, 1000 * 2 ** Math.min(videoFailures, 5)); } say(tp('Video unavailable. Using an available fallback.')); }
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
    image.addEventListener('load', () => { frameWidth = image.naturalWidth; frameHeight = image.naturalHeight; shownFrames++; updateStats(); renderView(); }); video.addEventListener('loadedmetadata', renderView);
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
      if (control && inputMode === 'touch') { const target = point(event); if (target) { pointer = target; renderView(); } }
      try { stage.setPointerCapture(event.pointerId); } catch (_) {}
      if (touches.size > 1) {
        multiTouch = true; startPoint = null;
        const mid = centre(); gesture = { ...mid, lastY: mid.y, scrolling: false, zoom, anchor: point({ clientX: mid.x, clientY: mid.y }) };
      } else {
        multiTouch = false;
        startPoint = { touch: event.pointerType === 'touch', scrollY: event.clientY, touchAction: null, pointer: { ...pointer }, drag: inputMode === 'trackpad' && lastTap > 0 && performance.now() - lastTap < 320, remote: inputMode === 'trackpad' ? { ...pointer } : point(event), x: event.clientX, y: event.clientY, at: performance.now(), panX, panY, moved: false };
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
        else if (inputMode === 'touch' && startPoint.touch && startPoint.moved && startPoint.remote) {
          const target = point(event); if (target) { pointer = target; renderView(); }
          if (!startPoint.touchAction) {
            startPoint.touchAction = performance.now() - startPoint.at >= 350 ? 'drag' : 'scroll';
            // A wheel event acts under the host pointer: target the touched window before scrolling it.
            if (startPoint.touchAction === 'scroll') command({ action: 'move', ...startPoint.remote });
          }
          if (startPoint.touchAction === 'scroll') {
            const distance = event.clientY - startPoint.scrollY;
            const steps = Math.max(-5, Math.min(5, Math.trunc(-distance / 24)));
            if (steps) { command({ action: 'scroll', delta: steps }); startPoint.scrollY -= steps * 24; }
          }
        }
      }
    });
    const releasePointer = (event, cancelled = false) => {
      if (!touches.has(event.pointerId)) return;
      event.preventDefault(); event.stopPropagation();
      touches.delete(event.pointerId);
      const begin = startPoint; startPoint = null;
      if (!cancelled && !multiTouch && !moveView && control && running && begin?.remote && begin.touchAction !== 'scroll') {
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
    const hide = () => { if (document.hidden) { if (session.state) stop(); inputEpoch++; touches.clear(); startPoint = null; gesture = null; multiTouch = false; pendingMove = null; clearTimeout(moveTimer); epoch++; if (controller) controller.abort(); clearImage(); } };
    document.addEventListener('visibilitychange', hide);
    box.append(stage, top, dock, settings, keyboard, note); paint(); load();
    return {
      update() {
        if (!visible()) { if (session.state || videoBusy) stop(); if (expanded) resizeView(false); if (currentUrl) { epoch++; if (controller) controller.abort(); clearImage(); } paint(); return; }
        paint(); if (running && !timer && !inflight) poll();
      },
      destroy() { resizeView(false); observer.disconnect(); document.removeEventListener('phonebox:close-remote-view', closeExpanded); alive = false; stop(); document.removeEventListener('visibilitychange', hide); },
    };
  },
};
