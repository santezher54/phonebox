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
      startPoint = null; clearImage(); paint();
    };
    const start = button('Start desktop view', () => {
      if (running) { stop(); return; }
      if (!display.value) { say(tp('No display is available. Refresh the display list.')); return; }
      running = true; paint(); poll();
    }, top);
    const toggle = button('View only', () => {
      if (!canControl || !running) return;
      control = !control; paint();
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
        const old = display.value; display.replaceChildren();
        for (const screen of result.screens || []) {
          const option = h('option', '', `${screen.id} · ${screen.width} × ${screen.height}`);
          option.value = screen.id; display.append(option);
        }
        if ([...display.options].some(item => item.value === old)) display.value = old;
        canControl = !!result.canControl;
        virtualAvailable = !!result.virtualAvailable; virtualActive = !!result.virtualActive;
        if (!result.supported) say(tp('Desktop sharing needs Linux X11, Python Pillow and permission in the widget settings.'));
        else say(result.extensionAvailable ? '' : tp(virtualAvailable ? 'Enable control and tap Extend desktop to create the second screen.' : 'To extend the desktop, connect a virtual display or display adapter first.'));
        paint();
      } catch (_) { say(tp('Enable desktop sharing in this widget on the laptop, then refresh.')); }
    };
    button('Refresh displays', load, top);
    display.addEventListener('change', () => { epoch++; control = false; if (controller) controller.abort(); clearImage(); paint(); });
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
    // Coordinates belong to the displayed image, excluding object-fit's letterboxing.
    const point = event => {
      const rect = image.getBoundingClientRect();
      if (!image.naturalWidth || !image.naturalHeight) return null;
      const scale = Math.min(rect.width / image.naturalWidth, rect.height / image.naturalHeight);
      const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
      const x = (event.clientX - rect.left - (rect.width - width) / 2) / width;
      const y = (event.clientY - rect.top - (rect.height - height) / 2) / height;
      return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
    };
    stage.addEventListener('pointerdown', event => {
      if (!control || !running) return;
      startPoint = point(event); stage.setPointerCapture(event.pointerId); event.preventDefault();
    });
    stage.addEventListener('pointerup', event => {
      if (!startPoint || !control || !running) return;
      const end = point(event), begin = startPoint; startPoint = null;
      if (!end) return;
      const dragged = Math.abs(end.x - begin.x) + Math.abs(end.y - begin.y) > .025;
      command(dragged && mode === 'click' ? { action: 'drag', x: begin.x, y: begin.y, endX: end.x, endY: end.y }
        : { action: mode, x: end.x, y: end.y });
    });
    stage.addEventListener('pointercancel', () => { startPoint = null; });
    stage.addEventListener('contextmenu', event => { if (control) event.preventDefault(); });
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
    box.append(top, stage, toolbar, note); paint(); load();
    return {
      update() {
        if (!visible()) { if (currentUrl) { epoch++; if (controller) controller.abort(); clearImage(); } paint(); return; }
        paint(); if (running && !timer && !inflight) poll();
      },
      destroy() { alive = false; stop(); document.removeEventListener('visibilitychange', hide); },
    };
  },
};
