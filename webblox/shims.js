// Routes the engine's direct connections through the Polestar Wisp proxy.
// Game traffic (WebTransport) is patched inside WebClient.js (wt-shim.js).
const ROBLOX = /(^|\.)(roblox\.com|rbxcdn\.com)$/i;

export function installProxyShims(getEpoxy) {
  installWebSocket(getEpoxy);
}

function installWebSocket(getEpoxy) {
  const Native = window.WebSocket;
  if (Native?.__webblox) return;
  class ProxiedWebSocket extends EventTarget {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    constructor(url, protocols = []) {
      const u = new URL(url, location.href);
      if (!ROBLOX.test(u.hostname)) return new Native(url, protocols);
      super();
      this.url = u.href;
      this.readyState = 0;
      this.protocol = "";
      this.extensions = "";
      this.binaryType = "blob";
      this.bufferedAmount = 0;
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      this._queue = [];
      this._send = null;
      this._close = null;
      const fire = (type, init) => {
        const event = type === "message" ? new MessageEvent("message", init)
          : type === "close" ? new CloseEvent("close", init) : new Event(type);
        this.dispatchEvent(event);
        this["on" + type]?.(event);
      };
      getEpoxy().then((epoxy) => {
        const [send, close] = epoxy.connect(
          u,
          [].concat(protocols).map(String),
          [["origin", "https://www.roblox.com"]],
          () => { this.readyState = 1; fire("open"); },
          (data) => {
            let payload = data;
            if (typeof payload !== "string" && this.binaryType === "blob") payload = new Blob([payload]);
            fire("message", { data: payload, origin: u.origin });
          },
          () => { this.readyState = 3; fire("close", { code: 1000, reason: "Closed by remote", wasClean: true }); },
          () => { fire("error"); }
        );
        this._send = send;
        this._close = close;
        if (this.readyState >= 2) { Promise.resolve(close(1000, "")).catch(() => {}); return; }
        for (const data of this._queue.splice(0)) Promise.resolve(send(data)).catch(() => {});
      }).catch(() => {
        if (this.readyState === 3) return;
        this.readyState = 3;
        fire("error");
        fire("close", { code: 1006, reason: "", wasClean: false });
      });
    }
    send(data) {
      if (this.readyState === 0 || (this.readyState === 1 && !this._send)) {
        this._queue.push(data);
        return;
      }
      if (this.readyState !== 1) throw new DOMException("WebSocket is not open", "InvalidStateError");
      Promise.resolve(this._send(data)).catch(() => {});
    }
    close(code = 1000, reason = "") {
      if (this.readyState >= 2) return;
      this.readyState = 2;
      if (this._close) Promise.resolve(this._close(code, reason)).catch(() => {});
    }
  }
  ProxiedWebSocket.__webblox = true;
  window.WebSocket = ProxiedWebSocket;
}
