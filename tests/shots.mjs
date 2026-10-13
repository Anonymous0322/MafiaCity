/**
 * Renders the dramatic beats and saves a screenshot of each, so the visual
 * result can be reviewed without playing a full match.
 *
 *   npm run test:shots
 *
 * Output: .screenshots/*.png (git-ignored)
 */
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const OUT = path.join(root, ".screenshots");
fs.mkdirSync(OUT, { recursive: true });

const CODE = "MAF-SHOT";
const LOBBY_ID = "77777777-7777-4777-8777-777777777777";
const ME = "11111111-1111-4111-8111-111111111111";

let child = null;
function killTree(proc) {
  if (!proc || proc.killed) return;
  if (process.platform === "win32" && proc.pid) {
    spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
  } else proc.kill("SIGTERM");
}
process.on("exit", () => killTree(child));

const port = 6100 + Math.floor(Math.random() * 150);
child = spawn(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "start", "--", "-p", String(port)], {
  cwd: root,
  stdio: "ignore",
  shell: true,
});
const base = `http://127.0.0.1:${port}`;
let up = false;
for (let i = 0; i < 90; i += 1) {
  try {
    const r = await fetch(`${base}/api/health`);
    if (r.status === 200 || r.status === 503) {
      up = true;
      break;
    }
  } catch {}
  await new Promise((r) => setTimeout(r, 1000));
}
if (!up) {
  killTree(child);
  throw new Error("server did not start");
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });

await page.setRequestInterception(true);
page.on("request", (request) => {
  if (request.url().includes("telegram.org/js/telegram-web-app.js")) void request.abort();
  else void request.continue();
});

await page.evaluateOnNewDocument(() => {
  window.localStorage.setItem("mafia:language", "uz");
  window.Telegram = {
    WebApp: {
      initData: "stub", version: "8.0", platform: "android", colorScheme: "dark",
      themeParams: {}, isExpanded: true, viewportHeight: 844, viewportStableHeight: 844,
      ready() {}, expand() {}, close() {}, onEvent() {}, offEvent() {},
      setHeaderColor() {}, setBackgroundColor() {},
      HapticFeedback: { impactOccurred() {}, notificationOccurred() {}, selectionChanged() {} },
    },
  };
  const real = window.fetch.bind(window);
  const json = (body) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.includes("/api/auth/telegram")) {
      return json({
        success: true,
        player: { id: "11111111-1111-4111-8111-111111111111", telegramId: "1", name: "К Р А С U B O", username: "uletaaay", firstName: "К Р А С U B O", avatar: null, language: "uz" },
      });
    }
    if (url.includes("/api/lobbies")) return json({ lobby: window.__LOBBY__ });
    if (url.includes("/api/profile")) {
      return json({
        profile: { id: "11111111-1111-4111-8111-111111111111", telegramId: "1", name: "К Р А С U B O", username: "uletaaay", firstName: "К Р А С U B O", lastName: null, avatar: null, language: "uz" },
        stats: { playerId: "x", rating: 1006, peakRating: 1006, gamesPlayed: 3, gamesWon: 2, gamesLost: 1, winRate: 66.7, mafiaGames: 1, mafiaWins: 1, mafiaWinRate: 100, townGames: 2, townWins: 1, townWinRate: 50, survived: 1, survivalRate: 33.3, rank: null, sideWinRates: { mafia: 34, town: 66 }, ranked: false, rankedMinGames: 5, gamesUntilRanked: 2 },
        history: [],
      });
    }
    if (url.includes("/api/leaderboard")) {
      return json({ players: [], total: 0, page: 1, pageSize: 25, me: null, viewerRanked: false, viewerGamesPlayed: 3, viewerRating: 1006, rankedMinGames: 5 });
    }
    return real(input, init);
  };
});

const baseLobby = {
  id: LOBBY_ID,
  code: CODE,
  name: "TUNGI SHAHAR",
  mode: "PUBLIC",
  status: "playing",
  phase: "night",
  round: 2,
  hostId: ME,
  hostName: "К Р А С U B O",
  playerCount: 6,
  maxPlayers: 8,
  minPlayers: 5,
  version: 12,
  createdAt: new Date().toISOString(),
  players: [
    { id: ME, name: "К Р А С U B O", username: "uletaaay", avatar: null, alive: true, host: true, connected: true },
    { id: "22222222-2222-4222-8222-222222222222", name: "Мадаминов🪐", username: "madaminov", avatar: null, alive: true, host: false, connected: true },
    { id: "33333333-3333-4333-8333-333333333333", name: "Miryoqub", username: "miryoqub", avatar: null, alive: true, host: false, connected: true },
    { id: "55555555-5555-4555-8555-555555555555", name: "Doston", username: "doston", avatar: null, alive: false, host: false, connected: true },
    { id: "66666666-6666-4666-8666-666666666666", name: "Idcmxc", username: "idcmxc", avatar: null, alive: true, host: false, connected: true },
    { id: "88888888-8888-4888-8888-888888888888", name: "nuriddinovv", username: "nuriddinovv", avatar: null, alive: false, host: false, connected: true },
  ],
  me: { id: ME, isHost: true, role: "mafia", alive: true, canStart: false, actionDone: false },
  allies: [],
  investigation: null,
  events: [],
  winner: null,
  phaseStartedAt: new Date().toISOString(),
  phaseSeconds: 45,
  phaseEndsAt: new Date(Date.now() + 45_000).toISOString(),
  roomExpiresIn: 0,
  ratingDelta: null,
  ratingAfter: null,
  sideWinRates: { mafia: 34, town: 66 },
};

async function shot(name, lobby, { wait = 900, selector = null, dismissRole = false } = {}) {
  await page.evaluateOnNewDocument((value) => {
    window.__LOBBY__ = value;
  }, lobby);
  await page.goto(`${base}/game/${CODE}`, { waitUntil: "networkidle2" });
  await page.waitForSelector(selector ?? ".round-banner, .result-banner", { timeout: 20_000 });
  if (dismissRole) {
    await page.evaluate(() => {
      document.querySelector(".reveal-skip")?.click();
    });
  }
  await new Promise((r) => setTimeout(r, wait));
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log(`  wrote .screenshots/${name}.png`);
}

console.log("rendering match screenshots…");

await shot("01-role-mafia", { ...baseLobby, round: 1 }, { wait: 900 });
await shot("02-night-mafia", baseLobby, { dismissRole: true, wait: 900 });
await shot("03-elimination", { ...baseLobby, events: [{ id: 90, round: 2, phase: "night", kind: "elimination", key: "event.mafiaKill", params: { player: "Doston" } }] }, { dismissRole: true, selector: ".moment-elimination", wait: 1500 });
await shot("04-saved", { ...baseLobby, events: [{ id: 91, round: 3, phase: "night", kind: "saved", key: "event.doctorSaved", params: {} }], me: { id: ME, isHost: true, role: "doctor", alive: true, canStart: false, actionDone: false } }, { dismissRole: true, selector: ".moment-saved", wait: 1200 });
await shot("05-day-vote", {
  ...baseLobby,
  phase: "day",
  events: [{ id: 92, round: 2, phase: "day", kind: "elimination", key: "event.eliminatedByVote", params: { player: "nuriddinovv" } }],
}, { dismissRole: true, wait: 1000 });
await shot("06-detective", { ...baseLobby, me: { id: ME, isHost: true, role: "detective", alive: true, canStart: false, actionDone: false } }, { dismissRole: true, wait: 900 });
await shot("07-finished", {
  ...baseLobby,
  status: "completed",
  phase: "finished",
  winner: "mafia",
  round: 4,
  ratingDelta: 12.4,
  ratingAfter: 1018.4,
  events: [{ id: 93, round: 4, phase: "finished", kind: "result", key: "event.mafiaWin", params: {} }],
  players: baseLobby.players.map((p) => ({ ...p, role: p.id === ME ? "mafia" : "citizen" })),
}, { dismissRole: true, selector: ".result-banner", wait: 1000 });

await page.evaluateOnNewDocument((value) => {
  window.__LOBBY__ = value;
}, {
  ...baseLobby,
  status: "waiting",
  phase: "waiting",
  round: 0,
  me: { id: ME, isHost: true, alive: true, canStart: true, actionDone: false },
  players: baseLobby.players.slice(0, 3),
  playerCount: 3,
  roomExpiresIn: 480,
});
await page.goto(`${base}/lobby/${CODE}`, { waitUntil: "networkidle2" });
await page.waitForSelector(".room-panel", { timeout: 20_000 });
await new Promise((r) => setTimeout(r, 700));
await page.screenshot({ path: path.join(OUT, "08-lobby.png") });
console.log("  wrote .screenshots/08-lobby.png");

await page.goto(`${base}/profile`, { waitUntil: "networkidle2" });
await page.waitForSelector(".profile-hero", { timeout: 20_000 });
await new Promise((r) => setTimeout(r, 700));
await page.screenshot({ path: path.join(OUT, "09-profile.png"), fullPage: true });
console.log("  wrote .screenshots/09-profile.png");

await browser.close();
killTree(child);
await new Promise((r) => setTimeout(r, 400));
console.log("done");