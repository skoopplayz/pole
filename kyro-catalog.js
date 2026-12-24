const validId = value => /^[a-z0-9_-]{1,80}$/i.test(String(value ?? ""));
const imageTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);

export function createOttaplayCatalog() {
  let cached;
  let expires = 0;
  let pending;
  async function refresh() {
    const games = [];
    const seen = new Set();
    for (let page = 1; page <= 5; page++) {
      const url = new URL("https://www.ottaplay.com/game/gameList");
      url.search = new URLSearchParams({
        sn: "polestar-catalog", model: "Polestar", version_code: "1",
        version_name: "1.0.0", device_name: "Polestar", os: "web",
        page: String(page), page_size: "100", label_name: "", game_name: "", platform: "3"
      });
      const response = await fetch(url, {
        headers: { accept: "application/json" }, signal: AbortSignal.timeout(15000)
      });
      const data = JSON.parse((await readLimited(response, 5_000_000)).toString("utf8"));
      if (data.status !== 200 || !Array.isArray(data.data?.data)) throw new Error("Ottaplay catalog unavailable");
      const rows = data.data.data;
      for (const row of rows) {
        const id = String(row.id ?? "");
        if (!validId(id) || seen.has(id) || typeof row.game_name !== "string") continue;
        if (Number(row.is_vip) === 1) continue;
        seen.add(id);
        let cover = null;
        try {
          const image = new URL(row.game_main_img || row.game_icon);
          if (image.protocol === "https:" && !image.username && !image.password &&
              (image.hostname === "ottaplay.com" || image.hostname.endsWith(".ottaplay.com"))) cover = image.href;
        } catch {}
        games.push({
          id, name: row.game_name.trim().slice(0, 200), cover,
          labels: Array.isArray(row.has_game_labels)
            ? row.has_game_labels.map(label => label?.label_name).filter(label => typeof label === "string").slice(0, 8) : []
        });
      }
      if (rows.length < 100) break;
    }
    cached = games;
    expires = Date.now() + 15 * 60 * 1000;
    return games;
  }
  return async function getGames() {
    if (cached && Date.now() < expires) return cached;
    if (!pending) pending = refresh().finally(() => { pending = null; });
    return pending;
  };
}

async function readLimited(response, limit) {
  if (!response.ok || !response.body) throw new Error("Kyro request failed");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("Kyro response too large");
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks);
}

export function createKyroCatalog({ internalUrl, launchTemplate } = {}) {
  if (!internalUrl) return null;
  const base = new URL(internalUrl);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password ||
      base.pathname !== "/" || base.search || base.hash) {
    throw new Error("Polestar: KYRO_INTERNAL_URL must be an HTTP(S) origin");
  }
  if (launchTemplate) {
    if (!launchTemplate.includes("{id}")) throw new Error("Polestar: launch template must contain {id}");
    const first = new URL(launchTemplate.replaceAll("{id}", "1"));
    const second = new URL(launchTemplate.replaceAll("{id}", "2"));
    if (first.protocol !== "https:" || first.username || first.password || first.origin !== second.origin) {
      throw new Error("Polestar: launch template must use a fixed HTTPS origin");
    }
  }
  let cached;
  let expires = 0;
  let pending;
  let privateCovers = new Map();
  async function refresh() {
    const response = await fetch(new URL("/otta/v1/games", base), {
      redirect: "error", signal: AbortSignal.timeout(15000)
    });
    const data = JSON.parse((await readLimited(response, 5_000_000)).toString("utf8"));
    if (!Array.isArray(data.games)) throw new Error("Invalid Kyro catalog");
    const covers = new Map();
    const seen = new Set();
    const games = [];
    for (const game of data.games.slice(0, 5000)) {
      const id = String(game.id ?? "");
      if (!validId(id) || seen.has(id) || typeof game.name !== "string" || !game.name.trim()) continue;
      seen.add(id);
      let cover = null;
      try {
        if (game.img || game.icon) {
          const url = new URL(game.img || game.icon, base);
          if (!url.username && !url.password && url.origin === base.origin) {
            covers.set(id, url);
            cover = "/api/kyro/cover/" + encodeURIComponent(id);
          } else if (!url.username && !url.password && url.protocol === "https:") cover = url.href;
        }
      } catch {}
      games.push({
        id, name: game.name.trim().slice(0, 200), cover,
        launchUrl: launchTemplate ? launchTemplate.replaceAll("{id}", encodeURIComponent(id)) : null
      });
    }
    privateCovers = covers;
    cached = games;
    expires = Date.now() + 60000;
    return games;
  }
  async function games() {
    if (cached && Date.now() < expires) return cached;
    if (!pending) pending = refresh().finally(() => { pending = null; });
    return pending;
  }
  async function cover(id) {
    if (!validId(id)) return null;
    await games();
    const url = privateCovers.get(id);
    if (!url) return null;
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10000) });
    const type = response.headers.get("content-type")?.split(";")[0].toLowerCase();
    if (!imageTypes.has(type)) { await response.body?.cancel(); return null; }
    return { type, bytes: await readLimited(response, 4_000_000) };
  }
  return { games, cover, internal: base };
}
