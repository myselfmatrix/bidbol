// Runs on every page: clocks, live results, sending forms without a reload, and small effects.
import * as sound from "./sound.js";

export const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
export const rupees = (amount) => "₹" + Math.round(amount).toLocaleString("en-IN");
const all = (selector, area = document) => [...area.querySelectorAll(selector)];
const byId = (id) => document.getElementById(id);
const me = document.body.dataset.me;

/* ---------- Times ---------- */

// The visitor's clock can be wrong, so every countdown uses the server's clock.
let clockOffset = Number(document.body.dataset.now) * 1000 + 500 - Date.now();
let quickest = Infinity;
export const serverNow = () => (Date.now() + clockOffset) / 1000;

// The faster the reply came back, the more exactly it tells the server's time.
export function setClock(serverSeconds, tripMs) {
  if (tripMs > quickest) return;
  quickest = tripMs;
  clockOffset = serverSeconds * 1000 + tripMs / 2 - Date.now();
}

const DAY = { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" };
const HOUR = { hour: "numeric", minute: "2-digit" };

export function showDates(area = document) {
  for (const time of all("time[data-ts]", area)) {
    const date = new Date(time.dataset.ts * 1000);
    time.dateTime = date.toISOString();
    time.textContent = date.toLocaleString([], "short" in time.dataset ? HOUR : DAY);
  }
}

const split = (left) => [Math.floor(left / 86400), Math.floor(left / 3600) % 24, Math.floor(left / 60) % 60, left % 60];
const two = (number) => String(number).padStart(2, "0");
const write = (element, text) => element.textContent !== text && (element.textContent = text);

function showCountdowns() {
  for (const element of all("[data-until]")) {
    const [d, h, m, s] = split(Math.max(0, Math.ceil(element.dataset.until - serverNow())));
    write(element, d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${two(s)}s`);
  }
  for (const clock of all("[data-clock]")) {
    const parts = split(Math.max(0, Math.ceil(clock.dataset.clock - serverNow())));
    all("b", clock).forEach((digits, i) => write(digits, two(parts[i])));
    clock.querySelector("span").hidden = parts[0] === 0;
  }
  showCall();
}

/* ---------- Going once, going twice ---------- */

const call = byId("call");
let lastSecond = null;

function secondsLeft() {
  const clock = document.querySelector("[data-clock][data-ends]");
  return clock ? clock.dataset.clock - serverNow() : Infinity;
}

function showCall() {
  if (!call) return;
  const left = Math.ceil(secondsLeft());
  const on = left <= 20 && page.dataset.phase === "live";
  if (call.hidden === on) call.hidden = !on;
  if (!on || left === lastSecond) return;
  lastSecond = left;
  const words = call.dataset.kind === "vote" || !page.dataset.top ? "Closing" : left > 13 ? "Going once" : left > 6 ? "Going twice" : "Last chance";
  write(call.querySelector("span"), left > 0 ? words : "Closing");
  write(call.querySelector("b"), left > 0 ? String(left) : "");
  if (!calm) call.querySelector("b").animate([{ transform: "scale(1.6)" }, { transform: "none" }], { duration: 350, easing: "ease-out" });
  if (left > 0) sound.play("tick");
}

/* ---------- Showing new results ---------- */

// Counts up or down to the new number instead of jumping.
function roll(element, from) {
  const to = Number(element.dataset.number);
  const money = element.textContent.trim().startsWith("₹");
  if (calm || from === to || Number.isNaN(from)) return;
  const began = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - began) / 600), value = from + (to - from) * (1 - (1 - k) ** 4);
    if (!element.isConnected) return;
    element.textContent = money ? rupees(value) : Math.round(value);
    if (k < 1) requestAnimationFrame(step);
  };
  step(began);
  element.animate([{ transform: "scale(1.12)" }, { transform: "none" }], { duration: 600, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
}

const shown = {};

// Puts fresh HTML into the pieces of the page that changed, and animates the difference.
export function showParts(parts) {
  for (const [name, html] of Object.entries(parts)) {
    const box = document.querySelector(`[data-part="${name}"]`);
    if (!box || shown[name] === html) continue;
    shown[name] = html;

    const focused = box.contains(document.activeElement) ? document.activeElement.id : "";
    const atBottom = box.scrollTop + box.clientHeight > box.scrollHeight - 40;
    const known = new Set(all("[data-key]", box).map((element) => element.dataset.key));
    const shares = new Map(all("[style*='--share']", box).map((bar) => [bar.id, bar.getAttribute("style")]));
    const number = Number(box.querySelector("[data-number]")?.dataset.number);

    box.innerHTML = html;
    showDates(box);
    if (focused) byId(focused)?.focus({ preventScroll: true });
    if (atBottom) box.scrollTop = box.scrollHeight;

    for (const element of all("[data-key]", box))
      if (!known.has(element.dataset.key) && !calm)
        element.animate([{ opacity: 0, transform: "translateY(-0.8rem) scale(0.96)" }, { opacity: 1, transform: "none" }],
          { duration: 450, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
    // Start each bar at its old length, then let it grow to the new one.
    for (const bar of all("[style*='--share']", box)) {
      const next = bar.getAttribute("style");
      bar.setAttribute("style", shares.get(bar.id) ?? next);
      bar.offsetWidth;
      bar.setAttribute("style", next);
    }
    const big = box.querySelector("[data-number]");
    if (big) roll(big, number);
  }
  showCountdowns();
}

export function showMessage(text) {
  const box = byId("messages");
  if (!text) return box.replaceChildren();
  const message = Object.assign(document.createElement("p"), { className: "flash", textContent: text });
  box.replaceChildren(message);
  setTimeout(() => message.remove(), 6000);
}

/* ---------- Asking the server ---------- */

const page = document.querySelector("[data-live]");
let version = 0; // goes up with every reply shown, so a slow old reply never replaces a newer one

export async function askServer(url, form) {
  const sent = performance.now();
  const response = await fetch(url, { headers: { Accept: "application/json" }, ...(form && { method: "POST", body: form }) });
  if (!response.headers.get("Content-Type")?.includes("json")) {
    if (form) location.assign(response.url); // logged out, or the page is gone
    throw new Error("The server did not answer with results.");
  }
  const reply = await response.json();
  setClock(reply.now, performance.now() - sent);
  return reply;
}

async function refresh(url = page.dataset.live, form) {
  const asked = version;
  const reply = await askServer(url, form);
  if (!form && asked !== version) return;
  version++;
  showReply(reply, Boolean(form));
}

function showReply(reply, mine) {
  const before = { ...page.dataset };
  page.dataset.phase = reply.phase;
  page.dataset.top = reply.top ?? "";

  if (mine) showMessage(reply.message);
  for (const element of all("[data-ends]")) element.dataset["clock" in element.dataset ? "clock" : "ts"] = reply.ends_at;
  showDates();
  showParts(reply.parts);
  showReactions(reply.reactions);
  for (const element of all("[data-when]")) element.hidden = (element.dataset.when === "used") !== reply.total > 0;

  const bid = byId("bid");
  if (bid) {
    bid.hidden = !reply.can_bid;
    const amount = bid.elements.amount;
    amount.min = reply.minimum;
    if (amount !== document.activeElement && Number(amount.value) < reply.minimum) amount.value = reply.minimum;
  }
  if (reply.top && reply.top !== before.top) {
    sound.play("coin");
    if (before.top === me) {
      showMessage(`${reply.top} bid ${rupees(reply.highest)}. You are no longer on top.`);
      navigator.vibrate?.([60, 60, 60]);
    }
  }
  document.dispatchEvent(new CustomEvent("live", { detail: { before, reply } }));
  if (reply.phase !== before.phase && !("stay" in page.dataset)) location.reload();
}

if (page) {
  const again = async () => {
    if (!document.hidden)
      try {
        await refresh();
      } catch {
        // offline for a moment; the next try will catch up
      }
    setTimeout(again, secondsLeft() < 25 ? 900 : 2000);
  };
  setTimeout(again, 2000);
}

/* ---------- Bidding, voting and chatting without leaving the page ---------- */

function askFirst(question) {
  const box = document.createElement("dialog");
  box.innerHTML = '<p></p><form method="dialog"><button class="button" value="yes">Yes</button><button class="button ghost" value="no">Cancel</button></form>';
  box.querySelector("p").textContent = question;
  document.body.append(box);
  box.showModal();
  return new Promise((done) => box.addEventListener("close", () => {
    box.remove();
    done(box.returnValue === "yes");
  }));
}

document.addEventListener("submit", async (event) => {
  const form = event.target, button = event.submitter;
  if (form.dataset.confirm && !form.dataset.sure) {
    event.preventDefault();
    if (!(await askFirst(form.dataset.confirm))) return;
    form.dataset.sure = "yes";
    return form.requestSubmit(button);
  }
  if (!("quick" in form.dataset)) return;
  event.preventDefault();
  const answers = new URLSearchParams(new FormData(form));
  if (button?.name) answers.set(button.name, button.value);
  if (button) button.disabled = true;
  try {
    await refresh(form.action, answers);
    if ("clear" in form.dataset) form.reset();
    if (form.classList.contains("ballot")) sound.play("pop");
  } catch {
    showMessage("No connection. Try again.");
  }
  if (button) button.disabled = false;
});

for (const button of all("[data-add]"))
  button.addEventListener("click", () => {
    const amount = byId("bid").elements.amount;
    amount.value = Number(amount.value) + Number(button.dataset.add);
    sound.play("pop");
  });

/* ---------- Reactions that fly on every screen ---------- */

const faces = document.querySelector("[data-react]");
const totals = Object.fromEntries(all("button", faces ?? document.createElement("div")).map((button) => [button.value, Number(button.textContent.replace(/\D/g, ""))]));
const waiting = {}; // taps not sent yet

export function fly(face, x, y, size = 2.2) {
  if (calm) return;
  const piece = Object.assign(document.createElement("i"), { className: "flying", textContent: face });
  piece.style.cssText = `left:${x}px;top:${y}px;font-size:${size}rem`;
  document.body.append(piece);
  const sway = (Math.random() - 0.5) * 160, rise = innerHeight * (0.45 + Math.random() * 0.3);
  piece.animate([
    { transform: "translate(-50%, -50%) scale(0.3)", opacity: 0 },
    { transform: `translate(calc(-50% + ${sway * 0.4}px), ${-rise * 0.25}px) scale(1.25)`, opacity: 1, offset: 0.2 },
    { transform: `translate(calc(-50% + ${sway}px), ${-rise}px) rotate(${sway / 4}deg)`, opacity: 0 },
  ], { duration: 1700 + Math.random() * 900, easing: "ease-out" }).onfinish = () => piece.remove();
}

function showReactions(reactions) {
  for (const button of all("button", faces ?? document.createElement("div"))) {
    const name = button.value, face = button.querySelector("i").textContent;
    const others = reactions[name] - totals[name];
    totals[name] = reactions[name];
    write(button.querySelector("b"), String(totals[name] + (waiting[name] ?? 0) || ""));
    const spot = button.getBoundingClientRect();
    for (let i = 0; i < Math.min(others, 8); i++)
      setTimeout(fly, i * 90, face, spot.x + spot.width / 2, Math.min(spot.y, innerHeight - 30));
  }
}

let sending = null;
faces?.addEventListener("click", ({ target }) => {
  const button = target.closest("button");
  if (!button) return;
  const name = button.value, spot = button.getBoundingClientRect();
  if (me) fly(button.querySelector("i").textContent, spot.x + spot.width / 2, spot.y);
  waiting[name] = (waiting[name] ?? 0) + 1;
  write(button.querySelector("b"), String(totals[name] + waiting[name]));
  sound.play("pop");
  // Quick taps are collected for a moment and sent together.
  sending ??= setTimeout(async () => {
    sending = null;
    const taps = { ...waiting };
    for (const key of Object.keys(waiting)) delete waiting[key];
    for (const key of Object.keys(taps)) totals[key] += taps[key]; // already shown here
    try {
      await refresh(faces.dataset.react, new URLSearchParams(taps));
    } catch {
      for (const key of Object.keys(taps)) totals[key] -= taps[key];
    }
  }, 700);
});

/* ---------- The end: a stamp and confetti, once ---------- */

export function confetti(x, y, count = 70) {
  if (calm) return;
  for (let i = 0; i < count; i++) {
    const piece = document.createElement("i");
    piece.className = "confetti";
    piece.style.cssText = `left:${x}px;top:${y}px;background:${["#ffb31a", "#2446d8", "#0b7a4b", "#fff"][i % 4]}`;
    document.body.append(piece);
    const angle = Math.random() * 2 * Math.PI, reach = (0.12 + Math.random() * 0.34) * Math.min(innerWidth, 1100), spin = Math.random() * 1000;
    const dx = Math.cos(angle) * reach, dy = Math.sin(angle) * reach;
    piece.animate([
      { transform: "none" },
      { transform: `translate(${dx}px, ${dy - 90}px) rotate3d(1, 1, 0, ${spin}deg)`, offset: 0.35, easing: "ease-in" },
      { transform: `translate(${dx * 1.2}px, ${dy + innerHeight * 0.7}px) rotate3d(1, 1, 0, ${spin * 2}deg)`, opacity: 0 },
    ], { duration: 1800 + Math.random() * 1200, easing: "cubic-bezier(0.1, 0.8, 0.3, 1)" }).onfinish = () => piece.remove();
  }
}

// The stamp falls from above, hits the page and shakes it.
export function slam(stamp) {
  if (calm) return;
  const rest = getComputedStyle(stamp).transform;
  stamp.animate([{ transform: `${rest} scale(4)`, opacity: 0 }, { transform: `${rest} scale(0.92)`, opacity: 1, offset: 0.75 }, { transform: rest }],
    { duration: 420, easing: "cubic-bezier(0.6, 0, 0.9, 0.5)" });
  setTimeout(() => {
    sound.play("knock");
    sound.play("win");
    const spot = stamp.getBoundingClientRect();
    confetti(spot.x + spot.width / 2, spot.y + spot.height / 2);
    document.querySelector("main").animate([{ transform: "translate(0, 9px)" }, { transform: "translate(-5px, -5px)" }, { transform: "translate(3px, 2px)" }, { transform: "none" }], 260);
  }, 315);
}

const stamp = document.querySelector("[data-party]");
if (stamp && !sessionStorage.getItem(location.pathname)) {
  sessionStorage.setItem(location.pathname, "seen");
  slam(stamp);
}

/* ---------- Top bar: dark mode and sound ---------- */

const root = document.documentElement;
byId("theme")?.addEventListener("click", ({ currentTarget }) => {
  const change = () => {
    const dark = root.dataset.theme !== "dark";
    dark ? (root.dataset.theme = "dark") : delete root.dataset.theme;
    localStorage.theme = dark ? "dark" : "light";
  };
  if (calm || !document.startViewTransition) return change();
  // The new colours spread out from the button like ink.
  const spot = currentTarget.getBoundingClientRect();
  const x = spot.x + spot.width / 2, y = spot.y + spot.height / 2, far = Math.hypot(innerWidth, innerHeight);
  root.classList.add("inking");
  const repaint = document.startViewTransition(change);
  repaint.ready.then(() => root.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
    { duration: 550, easing: "ease-in-out", pseudoElement: "::view-transition-new(root)" })).catch(() => {});
  repaint.finished.finally(() => root.classList.remove("inking"));
});

const speaker = byId("sound");
export function showSound() {
  speaker?.setAttribute("aria-pressed", String(sound.isOn()));
}
speaker?.addEventListener("click", async () => {
  await sound.turn(!sound.isOn());
  sound.play("knock");
  showSound();
});
showSound();

/* ---------- Cards and tiles lean towards the mouse ---------- */

if (!calm && matchMedia("(hover: hover)").matches)
  document.addEventListener("pointermove", (event) => {
    const card = event.target.closest?.("[data-tilt]");
    if (!card) return;
    const box = card.getBoundingClientRect();
    card.style.setProperty("--rx", `${(0.5 - (event.clientY - box.y) / box.height) * 14}deg`);
    card.style.setProperty("--ry", `${((event.clientX - box.x) / box.width - 0.5) * 18}deg`);
  }, { passive: true });

/* ---------- Sharing ---------- */

byId("share")?.addEventListener("click", async ({ target }) => {
  const field = byId("share-link");
  try {
    if (navigator.share && matchMedia("(pointer: coarse)").matches)
      return await navigator.share({ title: document.title, url: field.value });
  } catch (error) {
    if (error.name === "AbortError") return;
  }
  field.select();
  // The newer clipboard API is missing on http:// links, which is what phones on the Wi-Fi use.
  if (document.execCommand("copy")) target.textContent = "Copied";
});

/* ---------- Forms ---------- */

byId("reveal")?.addEventListener("change", ({ target }) => (byId("password").type = target.checked ? "text" : "password"));

// <input type="datetime-local"> uses the visitor's own clock. The server wants
// Unix seconds, so each calendar writes into a hidden field.
const toLocal = (seconds) => {
  const date = new Date(seconds * 1000);
  return new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const openCalendar = ({ target }) => target.showPicker?.();

for (const input of all("[data-epoch]")) {
  const hidden = input.form.elements[input.dataset.epoch];
  const save = () => (hidden.value = input.value ? Math.floor(new Date(input.value) / 1000) : "");
  input.value = toLocal(hidden.value || serverNow() + Number(input.dataset.default));
  save();
  input.addEventListener("input", save);
  input.addEventListener("click", openCalendar);
}

// "Pick the day": real calendar fields, filled with the next days to begin with.
for (const input of all("[data-day]")) {
  input.min = toLocal(serverNow()).slice(0, 10);
  input.value ||= toLocal(serverNow() + 86400 * input.dataset.day).slice(0, 10);
  input.addEventListener("click", openCalendar);
}

const addOption = byId("add-option");
addOption?.addEventListener("click", () => {
  const box = byId("options"), inputs = all("input", box);
  const input = inputs[0].cloneNode();
  input.value = "";
  input.setAttribute("aria-label", `Option ${inputs.length + 1}`);
  input.addEventListener("click", (event) => input.type === "date" && openCalendar(event));
  box.append(input);
  input.focus();
  addOption.hidden = inputs.length + 1 >= Number(box.dataset.max);
});

// The card beside a "new" form shows what is being typed.
const previews = all("[data-mirror]");
if (previews.length) {
  const form = document.querySelector("main form");
  const blank = new Map(previews.map((part) => [part, part.textContent]));
  const update = () => {
    for (const part of previews) {
      const value = form.elements[part.dataset.mirror].value.trim();
      const isTime = part.dataset.mirror.endsWith("_at");
      part.textContent = !value ? blank.get(part) : isTime ? new Date(value * 1000).toLocaleString([], DAY) : value;
    }
  };
  form.addEventListener("input", update);
  update();
}

/* ---------- Start ---------- */

showDates();
showCountdowns();
setInterval(showCountdowns, 250);
all(".talk").forEach((box) => (box.scrollTop = box.scrollHeight));
