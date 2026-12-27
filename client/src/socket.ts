type Listener = (data: any) => void;

class NativeSocketClient {
  private ws: WebSocket | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private pendingQueue: string[] = [];
  private reconnectDelay = 1000;
  private reconnectTimer: number | null = null;
  private url: string;
  private joinPayload: Record<string, unknown> | null = null;

  constructor() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host =
      window.location.port === '3000'
        ? `${window.location.hostname}:5000`
        : window.location.host;
    this.url = `${protocol}//${host}/ws`;
    this.connect();
  }

  private connect() {
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    try {
      const ws = new WebSocket(this.url);
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectDelay = 1000;
        if (this.joinPayload) {
          ws.send(JSON.stringify({ event: 'join_room', data: this.joinPayload }));
        }
        while (this.pendingQueue.length > 0 && ws.readyState === WebSocket.OPEN) {
          const msg = this.pendingQueue.shift();
          if (msg) ws.send(msg);
        }
        this.dispatch('connect', {});
      };

      ws.onmessage = (msgEvent) => {
        try {
          const parsed = JSON.parse(msgEvent.data);
          if (parsed && typeof parsed.event === 'string') {
            this.dispatch(parsed.event, parsed.data);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        this.ws = null;
        this.dispatch('disconnect', {});
        this.scheduleReconnect();
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnectDelay = Math.min(this.reconnectDelay * 1.5, 10000);
      this.connect();
    }, this.reconnectDelay);
  }

  private dispatch(event: string, data: any) {
    const set = this.listeners.get(event);
    if (!set) return;
    set.forEach((cb) => {
      try {
        cb(data);
      } catch (err) {
        console.error(`[WS] Handler error for "${event}":`, err);
      }
    });
  }

  on(event: string, handler: Listener) {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler);
  }

  off(event: string, handler?: Listener) {
    if (!handler) {
      this.listeners.delete(event);
      return;
    }
    const set = this.listeners.get(event);
    if (set) {
      set.delete(handler);
    }
  }

  /** Close the current socket and open a fresh one (e.g. after login/logout cookie changes). */
  reconnect() {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectDelay = 1000;
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      old.onclose = null;
      old.onerror = null;
      old.close();
    }
    this.connect();
  }

  emit(event: string, data: unknown = {}) {
    if (event === 'join_room' && data && typeof data === 'object') {
      this.joinPayload = data as Record<string, unknown>;
    }
    const payload = JSON.stringify({ event, data });
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(payload);
    } else {
      this.pendingQueue.push(payload);
      if (this.pendingQueue.length > 50) {
        this.pendingQueue.shift();
      }
    }
  }
}

export const socket = new NativeSocketClient();
