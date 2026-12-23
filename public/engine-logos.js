const engines = new Set(["duckduckgo", "google", "brave"]);

export function engineLogo(key) {
  if (!engines.has(key)) return "";
  return `<img class="engine-mark" src="/${key}-logo.svg" alt="" aria-hidden="true">`;
}
