const searchEngines = new Set(["duckduckgo", "google", "brave", "bing", "startpage"]);
const proxyEngines = new Set(["scramjet", "uv", "invisiproxy", "powermouse", "dynamo"]);

export function engineLogo(key) {
  if (!searchEngines.has(key)) return "";
  return `<img class="engine-mark" src="/${key}-logo.svg" alt="" aria-hidden="true">`;
}

export function proxyEngineLogo(key) {
  if (!proxyEngines.has(key)) return "";
  if (key === "dynamo") return `<img class="engine-mark proxy-mark" src="/dynamo-logo.png" alt="" aria-hidden="true">`;
  return `<img class="engine-mark proxy-mark" src="/${key}-logo.png" alt="" aria-hidden="true">`;
}
