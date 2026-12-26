import { GYMS } from "./timetable.js";

const list = document.querySelector("#classes");
const gym = document.querySelector("#gym");
const says = document.querySelector("#says");
const when = new Intl.DateTimeFormat("en", { weekday: "long", hour: "2-digit", minute: "2-digit", hour12: false });

async function ask(path, body) {
  const answer = await fetch(path, body && { method: "POST", body: JSON.stringify(body) });
  const said = await answer.json();
  if (!answer.ok) throw new Error(said.message);
  return said;
}

function part(name, className, text) {
  const element = document.createElement(name);
  element.className = className;
  element.textContent = text;
  return element;
}

function line(one) {
  const button = part("button", "", one.isBooked ? "Booked" : one.free ? "Book" : "Full");
  button.disabled = one.isBooked || !one.free;
  button.onclick = () => ask("/api/bookings", { classId: one.id })
    .then(() => { says.textContent = `You have a place in ${one.title}.`; })
    .catch((error) => { says.textContent = error.message; })
    .then(show);
  const element = part("li", "class", "");
  element.append(part("time", "when", when.format(new Date(one.starts))), part("b", "title", one.title));
  element.append(part("span", "gym", one.gym));
  element.append(button);
  return element;
}

async function show() {
  const classes = await ask("/api/classes");
  const shown = classes.filter((one) => !gym.value || one.gym === gym.value);
  list.replaceChildren(...shown.map(line));
}

gym.append(...GYMS.map((name) => new Option(name)));
gym.onchange = show;
show();
