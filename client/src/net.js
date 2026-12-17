// WebSocket client with automatic reconnect. Falls back to offline play.
import { decodeSnap } from './wire.js';
export class Net {
  constructor(room, handlers) {
    this.room = room;
    this.h = handlers;
    this.ws = null;
    this.id = null;
    this.online = false;
    this.retry = 0;
    this.hello = null;
    this.query = '';
  }

  // move to another room without reloading (races, and back again)
  switchRoom(room, query = '') {
    this.room = room;
    this.query = query;
    const ws = this.ws;
    this.ws = null;
    this.retry = 0;
    clearTimeout(this.retryTimer);
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
    const was = this.online;
    this.online = false;
    this.h.status?.(false, was);
    this.connect();
  }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const q = this.query ? `&${this.query}` : '';
    const ws = (this.ws = new WebSocket(`${proto}://${location.host}/ws?room=${encodeURIComponent(this.room)}${q}`));
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      this.retry = 0;
      if (this.hello) this.send(this.hello);
    };
    ws.onmessage = (e) => {
      if (e.data instanceof ArrayBuffer) {
        // rider states, packed (see wire.js)
        const s = decodeSnap(e.data);
        if (s) this.h.snap?.({ s });
        return;
      }
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === 'welcome') {
        this.id = m.id;
        this.online = true;
      }
      this.h[m.t]?.(m);
    };
    ws.onclose = () => {
      if (ws !== this.ws) return;
      const was = this.online;
      this.online = false;
      this.h.status?.(false, was);
      const wait = Math.min(15000, 1000 * 2 ** this.retry++);
      this.retryTimer = setTimeout(() => this.connect(), wait);
    };
    ws.onerror = () => {};
  }

  setHello(name, color, number, bike) {
    this.hello = { t: 'hello', name, color, number, bike };
    this.send(this.hello);
  }

  send(m) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
  }

  // raw bytes (packed rider state)
  sendBin(u8) {
    if (this.ws?.readyState === 1) this.ws.send(u8);
  }
}
