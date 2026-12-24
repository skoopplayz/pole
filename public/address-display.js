export function addressLabel(tab) {
  if (!tab) return "";
  if (tab.blank) return "about:blank";
  if (tab.gameName) return tab.gameName;
  try {
    const url = new URL(tab.url);
    const host = url.hostname.replace(/^www\./, "");
    const query = url.searchParams.get("q");
    if (query && (
      (/^google\.[a-z.]+$/.test(host) && url.pathname === "/search") ||
      host === "duckduckgo.com" || host === "search.brave.com" || host === "qwant.com" ||
      (host === "bing.com" && url.pathname === "/search") ||
      (host === "ecosia.org" && url.pathname === "/search")
    )) return query;
    if (host === "search.yahoo.com" && url.searchParams.get("p")) return url.searchParams.get("p");
  } catch {}
  return tab.url || "";
}
