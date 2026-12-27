// The big screen for a projector: the page itself is updated by site.js,
// this file adds the gavel, the final call and the big ending.
import { createStage } from "./stage.js";
import { calm, confetti, fly, slam } from "./site.js";
import * as sound from "./sound.js";

const page = document.querySelector("[data-live]");
const byId = (id) => document.getElementById(id);

let stage = null;
createStage(byId("stage"), {
  spot: byId("spot"), still: calm,
  onMoment: (name, power) => name === "strike" && (sound.play("knock", power), sound.play("coins")),
}).then((made) => (stage = made)).catch((error) => console.warn("No 3D here:", error));

const FACES = { fire: "🔥", clap: "👏", laugh: "😂", wow: "😮", heart: "❤️" };
let reactions = null, votes = null;

document.addEventListener("live", ({ detail: { before, reply } }) => {
  // A new highest bid or a new vote: the gavel strikes.
  if ((reply.top && reply.top !== before.top) || (votes !== null && reply.total > votes)) stage?.strike(0.8);
  votes = reply.total;

  for (const [name, total] of Object.entries(reply.reactions)) {
    const fresh = reactions ? total - reactions[name] : 0;
    for (let i = 0; i < Math.min(fresh, 12); i++)
      setTimeout(fly, i * 110, FACES[name], innerWidth * (0.08 + Math.random() * 0.84), innerHeight - 40, 4.5);
  }
  reactions = reply.reactions;

  if (reply.phase === "live" && before.phase === "upcoming") location.reload();
  if (reply.phase === "ended" && before.phase !== "ended") finish();
});

function finish() {
  page.classList.add("over");
  stage?.strike(1.6);
  const stamp = byId("over");
  stamp.textContent = document.querySelector("[data-stamp]").dataset.stamp;
  setTimeout(() => {
    stamp.hidden = false;
    slam(stamp);
    for (const [i, x] of [0.2, 0.5, 0.8].entries()) setTimeout(confetti, 500 + i * 450, innerWidth * x, innerHeight * 0.3, 60);
  }, 420);
}
if (page.dataset.phase === "ended") {
  page.classList.add("over");
  byId("over").textContent = document.querySelector("[data-stamp]").dataset.stamp;
  byId("over").hidden = false;
}

byId("full").addEventListener("click", () =>
  document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());

// Keep the projector from going to sleep, where the browser allows it.
navigator.wakeLock?.request("screen").catch(() => {});
