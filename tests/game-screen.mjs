/**
 * The match screen is where the complaint was: "I had no idea what was
 * happening". This drives the real components with a stubbed lobby and asserts
 * that the player can always answer four questions:
 *
 *   what phase is this,  how long is left,  whose turn is it,  what just happened
 *
 * It also pins the animation hooks, because several of them silently stopped
 * firing when React reused the same DOM node across a phase change.
 *
 *   npm run test:game-screen
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const CODE = "MAF-SCREEN";
const LOBBY_ID = "44444444-4444-4444-8444-444444444444";
const ME = "11111111-1111-4111-8111-111111111111";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

let child = null;
function killTree(proc) {
  if (!proc || proc.killed) return;
  if (process.platform === "win32" && proc.pid) {
    spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
  } else proc.kill("SIGTERM");
}
process.on("exit", () => killTree(child));

const port = 5900 + Math.floor(Math.random() * 150);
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
await page.setViewport({ width: 390, height: 844 });

await page.setRequestInterception(true);
page.on("request", (request) => {
  if (request.url().includes("telegram.org/js/telegram-web-app.js")) void request.abort();
  else void request.continue();
});

await page.evaluateOnNewDocument(
  (seed) => {
    window.localStorage.setItem("mafia:language", "en");
    window.Telegram = {
      WebApp: {
        initData: "stub", version: "8.0", platform: "tdesktop", colorScheme: "dark",
        themeParams: {}, isExpanded: true, viewportHeight: 844, viewportStableHeight: 844,
        ready() {}, expand() {}, close() {}, onEvent() {}, offEvent() {},
        setHeaderColor() {}, setBackgroundColor() {},
        HapticFeedback: { impactOccurred() {}, notificationOccurred() {}, selectionChanged() {} },
      },
    };
    window.__SEED__ = seed;
    const real = window.fetch.bind(window);
    const json = (body) =>
      new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/api/auth/telegram")) {
        return json({
          success: true,
          player: { id: seed.me, telegramId: "1", name: "Tester", username: "tester", firstName: "Tester", avatar: null, language: "en" },
        });
      }
      if (url.includes("/api/lobbies") && method === "POST") return json({ success: true, lobby: window.__LOBBY__ });
      if (url.includes("/api/lobbies")) return json({ lobby: window.__LOBBY__ });
      // the board fixture is swapped per-scenario through __BOARD_OVERRIDE__
      if (url.includes("/api/leaderboard")) {
        return json(
          window.__BOARD_OVERRIDE__ ?? {
            players: [],
            total: 0,
            page: 1,
            pageSize: 25,
            me: null,
            viewerRanked: true,
            viewerGamesPlayed: 9,
            viewerRating: 1234,
            rankedMinGames: 5,
          },
        );
      }
      return real(input, init);
    };
  },
  { me: ME, lobbyId: LOBBY_ID, code: CODE },
);

function lobbyFor(overrides) {
  return {
    id: LOBBY_ID,
    code: CODE,
    name: "Screen test",
    mode: "PUBLIC",
    status: "playing",
    phase: "night",
    round: 1,
    hostId: ME,
    hostName: "Tester",
    playerCount: 5,
    maxPlayers: 8,
    minPlayers: 5,
    version: 2,
    createdAt: new Date().toISOString(),
    players: [
      { id: ME, name: "Tester", username: "tester", avatar: null, alive: true, host: true, connected: true },
      { id: "22222222-2222-4222-8222-222222222222", name: "Bravo", username: "bravo", avatar: null, alive: true, host: false, connected: true },
      { id: "33333333-3333-4333-8333-333333333333", name: "Charlie", username: "charlie", avatar: null, alive: true, host: false, connected: true },
      { id: "55555555-5555-4555-8555-555555555555", name: "Delta", username: "delta", avatar: null, alive: false, host: false, connected: true },
      { id: "66666666-6666-4666-8666-666666666666", name: "Echo", username: "echo", avatar: null, alive: true, host: false, connected: true },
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
    ...overrides,
  };
}

async function render(lobby) {
  await page.evaluateOnNewDocument((value) => {
    window.__LOBBY__ = value;
  }, lobby);
  await page.goto(`${base}/game/${CODE}`, { waitUntil: "networkidle2" });
  await page.waitForSelector(".round-banner, .result-banner", { timeout: 20_000 });
  await new Promise((r) => setTimeout(r, 700));
}

/* ------------------------------------------------------------ night phase -- */

await render(lobbyFor({}));

const night = await page.evaluate(() => {
  const guide = document.querySelector(".phase-guide");
  const clock = document.querySelector(".phase-clock");
  return {
    bannerPhase: document.querySelector(".round-banner")?.dataset.phase ?? "",
    guideTitle: guide?.querySelector(".guide-title")?.textContent?.trim() ?? "",
    guideBody: guide?.querySelector(".guide-body")?.textContent?.trim() ?? "",
    yourMove: Boolean(guide?.querySelector(".guide-badge")),
    step: guide?.querySelector(".guide-step")?.textContent?.trim() ?? "",
    hasClock: Boolean(clock),
    clockValue: clock?.querySelector(".clock-value")?.textContent?.trim() ?? "",
    hasBar: Boolean(document.querySelector(".phase-bar > span")),
    role: document.querySelector(".role-card strong")?.textContent?.trim() ?? "",
    bannerAnimation: getComputedStyle(document.querySelector(".round-banner")).animationName,
    roleAnimation: getComputedStyle(document.querySelector(".role-card")).animationName,
  };
});

check("the phase banner says it is night", night.bannerPhase === "night", night.bannerPhase);
check("the guide explains what night means", night.guideTitle.length > 0 && night.guideBody.length > 20, night.guideTitle);
check("the guide says whose turn it is", night.yourMove && night.step.length > 0, night.step);
check("a countdown clock is visible", night.hasClock, `value=${night.clockValue}`);
check("the clock counts down from the phase length", Number(night.clockValue) > 0 && Number(night.clockValue) <= 45, night.clockValue);
check("a draining phase bar is visible", night.hasBar);
check("the player sees their own role", night.role.length > 0, night.role);
check("entering a phase animates the banner", night.bannerAnimation === "phase-in", night.bannerAnimation);
check("revealing a role animates the card", night.roleAnimation === "role-in", night.roleAnimation);

// the clock must actually move, otherwise it is decoration
const before = Number(night.clockValue);
await new Promise((r) => setTimeout(r, 2200));
const after = await page.evaluate(() => Number(document.querySelector(".clock-value")?.textContent ?? "-1"));
check("the clock counts down while you watch", after < before, `${before} -> ${after}`);

/* ------------------------------------------------- already acted at night -- */

await render(lobbyFor({ me: { id: ME, isHost: true, role: "mafia", alive: true, canStart: false, actionDone: true } }));
const waiting = await page.evaluate(() => ({
  step: document.querySelector(".guide-step")?.textContent?.trim() ?? "",
  targets: document.querySelectorAll(".target-button").length,
}));
check(
  "after acting, the player is told the move is in and why they wait",
  waiting.step.length > 10 && /move|result|everyone/i.test(waiting.step),
  waiting.step,
);
check("no targets are offered once the move is made", waiting.targets === 0, `${waiting.targets}`);

/* ------------------------------------------------------------- day phase -- */

await render(
  lobbyFor({
    phase: "day",
    round: 2,
    events: [
      { id: 1, round: 1, phase: "night", kind: "elimination", key: "event.nightKill", params: { victim: "Delta" } },
      { id: 2, round: 1, phase: "day", kind: "system", key: "event.dayBreaks", params: {} },
    ],
  }),
);
const day = await page.evaluate(() => ({
  bannerPhase: document.querySelector(".round-banner")?.dataset.phase ?? "",
  guideTitle: document.querySelector(".guide-title")?.textContent?.trim() ?? "",
  guideBody: document.querySelector(".guide-body")?.textContent?.trim() ?? "",
  latest: document.querySelector(".guide-latest")?.textContent?.trim() ?? "",
  targets: document.querySelectorAll(".target-button").length,
  deadRows: document.querySelectorAll(".game-player.is-dead").length,
}));
check("the banner switches to day", day.bannerPhase === "day", day.bannerPhase);
check("the guide explains what the day means", day.guideTitle.length > 0 && day.guideBody.length > 20, day.guideTitle);
check("the newest chronicle line is on screen, not hidden in the log", day.latest.length > 10, day.latest);
check("every other living player can be voted for", day.targets === 3, `${day.targets} targets (4 alive, one is you)`);
check("the eliminated player is shown as dead", day.deadRows === 1, `${day.deadRows}`);

/* -------------------------------------------------------------- results -- */

await render(
  lobbyFor({
    status: "completed",
    phase: "finished",
    winner: "mafia",
    round: 3,
    events: [{ id: 3, round: 3, phase: "finished", kind: "result", key: "event.mafiaWin", params: {} }],
    ratingDelta: 11.2,
    ratingAfter: 1011.2,
    players: [
      { id: ME, name: "Tester", username: "tester", avatar: null, alive: true, host: true, connected: true, role: "mafia" },
      { id: "22222222-2222-4222-8222-222222222222", name: "Bravo", username: "bravo", avatar: null, alive: false, host: false, connected: true, role: "citizen" },
      { id: "33333333-3333-4333-8333-333333333333", name: "Charlie", username: "charlie", avatar: null, alive: true, host: false, connected: true, role: "detective" },
      { id: "55555555-5555-4555-8555-555555555555", name: "Delta", username: "delta", avatar: null, alive: false, host: false, connected: true, role: "doctor" },
      { id: "66666666-6666-4666-8666-666666666666", name: "Echo", username: "echo", avatar: null, alive: true, host: false, connected: true, role: "citizen" },
    ],
  }),
);
const over = await page.evaluate(() => ({
  banner: document.querySelector(".result-banner strong")?.textContent?.trim() ?? "",
  delta: document.querySelector(".result-delta")?.textContent?.trim() ?? "",
  revealed: document.querySelectorAll(".revealed-role").length,
  clock: Boolean(document.querySelector(".phase-clock")),
  guide: Boolean(document.querySelector(".phase-guide")),
}));
check("the result banner names the winner", over.banner.length > 0, over.banner);
check("the rating move is shown on the result screen", over.delta.includes("11.2"), over.delta);
check("every role is revealed after the match", over.revealed === 5, `${over.revealed}/5`);
check("the countdown is gone once the match is over", over.clock === false);
check("the phase guide is gone once the match is over", over.guide === false);

/* ------------------------------------------------------------ spectator -- */

await render(lobbyFor({ me: { id: ME, isHost: true, role: "mafia", alive: false, canStart: false, actionDone: false } }));
const dead = await page.evaluate(() => ({
  guideTitle: document.querySelector(".guide-title")?.textContent?.trim() ?? "",
  guideBody: document.querySelector(".guide-body")?.textContent?.trim() ?? "",
  targets: document.querySelectorAll(".target-button").length,
}));
check("a dead player is told they are watching", dead.guideTitle.length > 0 && dead.targets === 0, dead.guideTitle);

/* --------------------------------------------------------- overflow check -- */

const overflow = await page.evaluate(() => ({
  scrollWidth: document.documentElement.scrollWidth,
  innerWidth: window.innerWidth,
}));
check("the guide does not cause horizontal overflow", overflow.scrollWidth <= overflow.innerWidth + 1, `${overflow.scrollWidth}/${overflow.innerWidth}`);

/* ------------------------------------------------------------ the drama -- */

const ROLE_AT_NIGHT = [
  ["mafia", "ambient", true],
  ["doctor", "ambient", true],
  ["detective", "ambient", true],
  ["citizen", "ambient", false],
];

for (const [role, , expected] of ROLE_AT_NIGHT) {
  await render(lobbyFor({ me: { id: ME, isHost: true, role, alive: true, canStart: false, actionDone: false } }));
  const ambience = await page.evaluate(() => {
    const node = document.querySelector(".ambience");
    if (!node) return null;
    const style = getComputedStyle(node.querySelector(".ambience-wash"));
    return {
      role: [...node.classList].find((name) => name.startsWith("ambience-") && name !== "ambience-wash" && name !== "ambience-vignette" && name !== "ambience-pulse" && name !== "ambience-scan") ?? "",
      animated: style.animationName,
      opacity: Number(style.opacity),
    };
  });
  const present = ambience?.role.includes(role) ?? false;
  check(
    expected
      ? `a ${role} gets an ambient night effect`
      : `a citizen gets no ambient effect — they are asleep`,
    expected ? present && ambience.opacity > 0 : !present,
    ambience ? `${ambience.role} opacity=${ambience.opacity}` : "not rendered",
  );
}

/* ------------------------------------------- elimination (the rope drop) -- */

await render(lobbyFor({ events: [{ id: 11, round: 1, phase: "night", kind: "elimination", key: "event.mafiaKill", params: { player: "Delta" } }] }));
await page.waitForSelector(".moment-elimination", { timeout: 15_000 });
await new Promise((r) => setTimeout(r, 500));
const hang = await page.evaluate(() => {
  const rope = document.querySelector(".rig-rope");
  const loop = document.querySelector(".rig-loop");
  return {
    caption: document.querySelector(".moment-caption")?.textContent?.trim() ?? "",
    ropeAnimation: rope ? getComputedStyle(rope).animationName : "",
    loopAnimation: loop ? getComputedStyle(loop).animationName : "",
    ropeTransform: rope ? getComputedStyle(rope).transform : "",
    hasSkip: Boolean(document.querySelector(".moment-skip")),
  };
});
check("an elimination takes over the screen", hang.caption.includes("Delta"), hang.caption);
check("the rope drops", hang.ropeAnimation.includes("rope-drop"), hang.ropeAnimation);
check("the noose swings", hang.loopAnimation.includes("swing"), hang.loopAnimation);
check("the moment can be dismissed", hang.hasSkip);

/* ---------------------------------------------------- the doctor saving -- */

await render(lobbyFor({ events: [{ id: 12, round: 2, phase: "night", kind: "saved", key: "event.doctorSaved", params: {} }] }));
await page.waitForSelector(".moment-saved", { timeout: 15_000 });
const heal = await page.evaluate(() => {
  const core = document.querySelector(".heal-core");
  const rings = document.querySelectorAll(".heal-ring").length;
  return {
    caption: document.querySelector(".moment-caption")?.textContent?.trim() ?? "",
    animation: core ? getComputedStyle(core).animationName : "",
    rings,
  };
});
check("a save is dramatised as treatment", heal.caption.length > 10, heal.caption);
check("the heartbeat pulses", heal.animation.includes("heal-beat"), heal.animation);
check("shockwave rings radiate", heal.rings === 2, `${heal.rings}`);

/* -------------------------------------------------- nothing happened ----- */

await render(lobbyFor({ events: [{ id: 13, round: 2, phase: "day", kind: "standoff", key: "event.voteTie", params: {} }] }));
await page.waitForSelector(".moment-standoff", { timeout: 15_000 });
check(
  "a tied vote still gets its own beat",
  (await page.evaluate(() => document.querySelector(".standoff-eye") !== null)),
);

/* ------------------------------------------------------ round progress -- */

await render(lobbyFor({ round: 3, phase: "night" }));
const track = await page.evaluate(() => ({
  pips: document.querySelectorAll(".round-pip").length,
  current: document.querySelectorAll(".round-pip.is-current").length,
  done: document.querySelectorAll(".round-pip.is-done").length,
  label: document.querySelector(".round-track-label")?.textContent?.trim() ?? "",
}));
/* ------------------------------------------------ the role announcement -- */

const ROLES = [
  ["mafia", "Mafia", "#e0938a"],
  ["doctor", "Doctor", "#8fc4a1"],
  ["detective", "Detective", "#8f9ee0"],
  ["citizen", "Citizen"],
];
for (const [role, label] of ROLES) {
  await render(lobbyFor({ round: 1, me: { id: ME, isHost: true, role, alive: true, canStart: false, actionDone: false } }));
  await page.waitForSelector(`.role-reveal-${role}`, { timeout: 15_000 });
  await new Promise((r) => setTimeout(r, 400));
  const reveal = await page.evaluate(() => {
    const node = document.querySelector(".role-reveal");
    const orb = node?.querySelector(".reveal-orb");
    return {
      label: node?.querySelector(".reveal-body strong")?.textContent?.trim() ?? "",
      sweep: node?.querySelector(".reveal-sweep")
        ? getComputedStyle(node.querySelector(".reveal-sweep")).animationName
        : "",
      orbAnimation: orb ? getComputedStyle(orb).animationName : "",
      glyphBg: node?.querySelector(".glyph") ? getComputedStyle(node.querySelector(".glyph")).backgroundImage : "",
    };
  });
  check(`the ${role} role is announced on screen`, reveal.label === label, reveal.label);
  check(`the ${role} reveal is animated`, reveal.sweep.includes("sweep") && reveal.orbAnimation.includes("orb-pulse"), `${reveal.sweep}/${reveal.orbAnimation}`);
  check(`the ${role} role has its own colour`, reveal.glyphBg.includes("gradient"), reveal.glyphBg.slice(0, 40));
}

// ...and it must not interrupt the match later on
await render(lobbyFor({ round: 4, me: { id: ME, isHost: true, role: "mafia", alive: true, canStart: false, actionDone: false } }));
await new Promise((r) => setTimeout(r, 900));
check(
  "the role is not re-announced in round 4",
  (await page.evaluate(() => document.querySelector(".role-reveal") === null)),
);

check("the round track shows where the match is", track.pips === 3, `${track.pips} pips`);
check("exactly one round is marked current", track.current === 1, `${track.current}`);
check("finished rounds are marked done", track.done === 2, `${track.done}`);
check("the track names the current phase", track.label.includes("NIGHT") && track.label.includes("3"), track.label);

/* -------------------------------------------------------- empty board ----- */

// With the 5-match minimum the board can legitimately be empty. The page has to
// explain that to a player who has games on record, not show a bare list.
await page.evaluateOnNewDocument(() => {
  window.__BOARD_OVERRIDE__ = {
    players: [],
    total: 0,
    page: 1,
    pageSize: 25,
    me: null,
    viewerRanked: false,
    viewerGamesPlayed: 1,
    viewerRating: 1006,
    rankedMinGames: 5,
  };
});
await page.goto(`${base}/leaderboard`, { waitUntil: "networkidle2" });
await page.waitForSelector(".my-rank-card", { timeout: 20_000 });
await new Promise((r) => setTimeout(r, 400));
const board = await page.evaluate(() => ({
  text: document.querySelector(".my-rank-card")?.textContent?.trim() ?? "",
  provisional: Boolean(document.querySelector(".my-rank-card.is-provisional")),
  rating: document.querySelector(".my-rank-card .leader-rating")?.textContent?.trim() ?? "",
}));
check(
  "an unranked player is told how many matches are missing",
  board.provisional && board.text.includes("4"),
  board.text,
);
check("the provisional card still shows the player's own rating", board.rating === "1006", board.rating);

await browser.close();
killTree(child);
await new Promise((r) => setTimeout(r, 400));

const failed = results.filter((entry) => !entry.ok);
console.log(`\n${results.length - failed.length}/${results.length} game-screen checks passed.`);
process.exit(failed.length === 0 ? 0 : 1);