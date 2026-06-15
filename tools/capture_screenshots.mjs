// Capture showcase screenshots of BuildCraft by driving headless Chrome over
// the DevTools Protocol. Assumes the game server is already running on :8080.
//
//   google-chrome --headless=new --no-sandbox --use-angle=swiftshader \
//     --enable-unsafe-swiftshader --hide-scrollbars --window-size=1600,900 \
//     --remote-debugging-port=9222 --remote-allow-origins=* about:blank &
//   node tools/capture_screenshots.mjs
//
// Writes PNGs into docs/screenshots/. Node 22+ (global WebSocket/fetch).

import { writeFileSync, mkdirSync } from "node:fs";

const CDP = "http://127.0.0.1:9222";
const URL = "http://localhost:8080";
const OUT = "docs/screenshots";
const W = 1600, H = 900;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- minimal CDP client over the page target's websocket -------------------
async function connect() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`${CDP}/json`)).json();
      const page = list.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) return new CdpSession(page.webSocketDebuggerUrl);
    } catch {}
    await sleep(250);
  }
  throw new Error("could not reach Chrome DevTools on :9222");
}

class CdpSession {
  constructor(url) {
    this.id = 0;
    this.pending = new Map();
    this.ws = new WebSocket(url);
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = rej;
    });
    this.ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      }
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evals(expression) {
    const r = await this.send("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " :: " + expression.slice(0, 80));
    return r.result.value;
  }
  async shot(path) {
    const r = await this.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(path, Buffer.from(r.data, "base64"));
    console.log("  saved", path);
  }
}

// --- shots: vary height, angle and time of day around the spawn area -------
const SHOTS = [
  { name: "01-overview-day", dy: 24, yaw: 0.6, pitch: -0.32, tod: 0.28 },
  { name: "02-golden-hour",  dy: 15, yaw: 2.3, pitch: -0.10, tod: 0.48, spawn: "sheep 3" },
  { name: "03-ground-level", dy: 1.6, yaw: 1.1, pitch: -0.02, tod: 0.34, spawn: "chicken 4" },
  { name: "04-night",        dy: 11, yaw: 4.1, pitch: -0.05, tod: 0.95 },
];

async function main() {
  mkdirSync(OUT, { recursive: true });
  const cdp = await connect();
  await cdp.ready;
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  console.log("navigating…");
  await cdp.send("Page.navigate", { url: URL });
  await sleep(1500);

  // enter a name and press Play
  await cdp.evals(`(() => {
    document.getElementById('playername').value = 'Showcase';
    document.getElementById('playbtn').click();
    return true;
  })()`);

  // wait for the world to come up
  console.log("waiting for world…");
  for (let i = 0; i < 60; i++) {
    const ok = await cdp.evals(`!!(window.MC && MC.player && MC.world)`);
    if (ok) break;
    await sleep(500);
  }
  // hover the camera and let chunks stream/mesh
  await cdp.evals(`(() => {
    MC.player.enabled = true;
    MC.player.flying = true;
    MC.player.vel.set(0, 0, 0);
    window.__spawn = MC.player.pos.clone();
    return true;
  })()`);
  await sleep(4000);

  for (const s of SHOTS) {
    console.log("shot:", s.name);
    if (s.spawn) {
      await cdp.evals(`MC.net && MC.net.send({t:'cmd', text:'/spawn ${s.spawn}'}), true`);
      await sleep(800);
    }
    await cdp.evals(`(() => {
      const p = MC.player;
      p.enabled = true; p.flying = true; p.vel.set(0,0,0);
      p.pos.set(window.__spawn.x, window.__spawn.y + ${s.dy}, window.__spawn.z);
      p.yaw = ${s.yaw}; p.pitch = ${s.pitch};
      MC.setTime(${s.tod});
      return true;
    })()`);
    // let new chunks around this pose stream in and mesh
    await sleep(3800);
    // keep time fixed + kill the pause overlay right before the frame
    await cdp.evals(`(() => {
      MC.setTime(${s.tod});
      const pa = document.getElementById('paused'); if (pa) pa.style.display='none';
      const ov = document.getElementById('overlay'); if (ov) ov.style.display='none';
      return true;
    })()`);
    await sleep(300);
    await cdp.shot(`${OUT}/${s.name}.png`);
  }

  console.log("done");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
