const searchEngines = new Set(["duckduckgo", "google", "brave"]);
const proxyEngines = new Set(["scramjet", "uv", "invisiproxy", "powermouse"]);

export function engineLogo(key) {
  if (!searchEngines.has(key)) return "";
  return `<img class="engine-mark" src="/${key}-logo.svg" alt="" aria-hidden="true">`;
}

export function proxyEngineLogo(key) {
  if (!proxyEngines.has(key)) return "";
  return `<img class="engine-mark proxy-mark" src="/${key}-logo.png" alt="" aria-hidden="true">`;
}
