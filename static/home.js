// The home page: the opening, the living gavel, and lists that update by themselves.
import { createStage } from "./stage.js";
import { askServer, calm, showMessage, showParts, showSound } from "./site.js";
import * as sound from "./sound.js";

const root = document.documentElement;
const byId = (id) => document.getElementById(id);
const hero = byId("hero"), knock = byId("knock"), news = byId("news"), lists = byId("lists");

/* ---------- The stage ---------- */

function showPage() {
  if (!root.classList.contains("opening")) return;
  root.classList.remove("opening"); // the real logo takes over from the 3D name
  root.classList.add("arriving");
  sessionStorage.introSeen = "1";
}

const MOMENTS = {
  hit: () => (sound.play("knock"), sound.play("coins")),
  card: () => sound.play("whoosh"),
  word: () => sound.play("whoosh"),
  name: () => (sound.play("knock"), sound.play("win")),
  page: showPage,
  strike: (power) => (sound.play("knock", power), sound.play("coins")),
};

let stage = null;
createStage(byId("stage"), {
  spot: knock, logo: document.querySelector(".logo"), still: calm,
  opening: root.classList.contains("opening"), onMoment: (name, power) => MOMENTS[name]?.(power),
}).then((made) => {
  stage = made;
  hero.classList.add("ready");
  if (!root.classList.contains("opening")) stage.skip(); // skipped before the stage was ready
}).catch((error) => {
  console.warn("No 3D here:", error); // for example, no WebGL
  showPage();
  hero.classList.add("flat");
});

const skip = () => (stage ? stage.skip() : showPage());
byId("skip").addEventListener("click", skip);
addEventListener("keydown", (event) => event.key === "Escape" && skip());
byId("loud").addEventListener("click", async () => {
  await sound.turn(true);
  showSound();
  stage?.restart();
});
byId("replay").addEventListener("click", () => {
  sessionStorage.removeItem("introSeen");
  location.reload();
});

knock.addEventListener("click", () => {
  stage?.strike(0.55);
  news.textContent = "";
});

/* ---------- News from the class: every bid and vote makes the gavel strike ---------- */

let bid = Number(lists.dataset.bid), votes = Number(lists.dataset.votes), clearing;

function announce(text) {
  stage?.strike(0.8);
  news.textContent = text;
  clearTimeout(clearing);
  clearing = setTimeout(() => (news.textContent = ""), 7000);
}

async function listen() {
  if (!document.hidden && !root.classList.contains("opening"))
    try {
      const reply = await askServer(lists.dataset.pulse);
      if (reply.news.bid > bid) announce(reply.news.text);
      else if (reply.news.votes > votes) announce("Somebody just voted");
      bid = reply.news.bid;
      votes = reply.news.votes;
      showParts(reply.parts);
      search();
    } catch {
      // offline for a moment; the next try will catch up
    }
  setTimeout(listen, 4000);
}
setTimeout(listen, 4000);

/* ---------- Search ---------- */

const find = byId("find");
function search() {
  const wanted = find.value.trim().toLowerCase();
  let left = 0;
  for (const card of lists.querySelectorAll(".card")) {
    card.hidden = !card.dataset.text.includes(wanted);
    left += !card.hidden;
  }
  for (const section of lists.querySelectorAll("section:has(.card)")) section.hidden = !section.querySelector(".card:not([hidden])");
  byId("nothing").hidden = left > 0 || !wanted;
}
find.addEventListener("input", search);
