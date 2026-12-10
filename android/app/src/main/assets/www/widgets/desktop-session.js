// A lease owns topology; a generation binds input and video to one acknowledged rectangle.
// The capability remains in memory and headers, never in URLs or local storage.
export class DesktopSession {
  constructor(endpoint, headers, changed, failed) {
    this.endpoint = endpoint; this.baseHeaders = headers; this.changed = changed; this.failed = failed;
    this.seq = 0; this.state = null; this.token = ''; this.timer = 0; this.epoch = 0; this.busy = false;
  }
  headers() { return this.state ? { 'X-PhoneBox-Session': this.token } : {}; }
  fields() { return this.state ? { session: this.state.session, generation: this.state.generation } : {}; }
  inputFields() { return this.state ? { ...this.fields(), seq: ++this.seq } : {}; }
  suffix() { return this.state ? '&' + new URLSearchParams(this.fields()) : ''; }
  async request(value, state = this.state, token = this.token) {
    const body = JSON.stringify({ ...value, ...(state ? { session: state.session, generation: state.generation } : {}) });
    const ctl = new AbortController(), timeout = setTimeout(() => ctl.abort(), 25000);
    try {
      const response = await fetch(this.endpoint, { method: 'POST', headers: { ...this.baseHeaders,
        'Content-Type': 'application/json', 'X-PhoneBox-Timeout': '25000', 'X-PhoneBox-Desktop-Input': btoa(unescape(encodeURIComponent(body))),
        ...(state ? { 'X-PhoneBox-Session': token } : {}) }, body, signal: ctl.signal });
      const reply = await response.json();
      if (!response.ok) throw new Error(reply.error || 'monitor_session_failed');
      return reply;
    } finally { clearTimeout(timeout); }
  }
  async open(settings) {
    await this.close(); const stamp = ++this.epoch;
    const reply = await this.request({ operation: 'open', ...settings }, null, '');
    if (stamp !== this.epoch) { await this.request({ operation: 'close' }, reply.status, reply.leaseToken); throw new Error('cancelled'); }
    this.seq = 0; this.state = reply.status; this.token = reply.leaseToken; this.arm(); return this.state;
  }
  arm() {
    clearTimeout(this.timer);
    if (!this.state) return;
    this.timer = setTimeout(async () => {
      const stamp = this.epoch;
      try {
        if (this.busy) { this.arm(); return; }
        this.busy = true;
        const reply = await this.request({ operation: 'renew' });
        if (stamp !== this.epoch) return;
        const changed = this.state.generation !== reply.status.generation;
        this.state = reply.status; if (changed) this.changed(this.state);
      } catch (error) { if (stamp === this.epoch) { await this.close(); this.failed(error); } }
      finally { this.busy = false; if (stamp === this.epoch) this.arm(); }
    }, 4000);
  }
  async configure(settings) {
    if (this.busy || !this.state) throw new Error('monitor_busy');
    this.busy = true; clearTimeout(this.timer); const stamp = this.epoch;
    try {
      const reply = await this.request({ operation: 'configure', ...settings });
      if (stamp !== this.epoch) return;
      this.state = reply.status; this.changed(this.state); return this.state;
    } finally { this.busy = false; if (stamp === this.epoch) this.arm(); }
  }
  async close() {
    ++this.epoch; clearTimeout(this.timer); this.timer = 0;
    const old = this.state, token = this.token; this.state = null; this.token = '';
    if (old) { try { await this.request({ operation: 'close' }, old, token); } catch (_) { /* server lease/EOF watchdog owns cleanup if offline */ } }
  }
}
