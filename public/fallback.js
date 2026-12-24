import { BareMuxConnection } from "/baremux/index.mjs";

const connection = new BareMuxConnection("/baremux/worker.js");
function headerPairs(headers) {
  return Object.entries(headers).flatMap(([name, values]) =>
    (Array.isArray(values) ? values : [values]).map(value => [name, value]));
}
export async function connectFallback(transport) {
  await connection.setRemoteTransport({
    ready: true,
    init: async () => {},
    meta: () => ({}),
    request: async (url, method, body, headers, signal) => {
      const response = await transport.request(url, method, body, headerPairs(headers), signal);
      const converted = {};
      for (const [name, value] of response.headers) {
        const key = name.toLowerCase();
        converted[key] = converted[key] === undefined ? value : [].concat(converted[key], value);
      }
      return { ...response, headers: converted };
    },
    connect: (url, protocols, headers, ...callbacks) =>
      transport.connect(url, protocols, headerPairs(headers), ...callbacks)
  }, "Polestar Wisp");
}
export function createFallbackFrame(tab, onLoad) {
  const element = document.createElement("iframe");
  element.dataset.proxyEngine = "ultraviolet";
  element.title = tab.title;
  element.allow = "autoplay; fullscreen; gamepad";
  element.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-pointer-lock allow-presentation");
  element.addEventListener("load", () => {
    element.classList.remove("loading");
    try {
      const encoded = new URL(element.contentWindow.location.href).pathname.slice("/service/".length);
      const url = decodeURIComponent(encoded);
      if (/^https?:\/\//.test(url)) tab.url = url;
      tab.title = tab.gameName || element.contentDocument.title || tab.title;
    } catch {}
    onLoad();
  });
  return {
    element,
    go: url => { element.classList.add("loading"); element.src = "/service/" + encodeURIComponent(url); },
    reload: () => element.contentWindow.location.reload(),
    back: () => element.contentWindow.history.back(),
    forward: () => element.contentWindow.history.forward()
  };
}
