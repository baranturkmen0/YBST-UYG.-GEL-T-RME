import { subjectLabel } from "./study-rooms.js";
import { DAY, ZONE, dateKey, dateStart, studyPeriod } from "./study-data.js";
import { fillSubjectOptions } from "./subject-options.js";

const byId = (id) => document.getElementById(id);
const expiry = new Intl.DateTimeFormat("tr-TR", { timeZone: ZONE, weekday: "long", month: "short", day: "numeric" });

function node(tag, text, className) {
  const result = document.createElement(tag);
  if (text) result.textContent = text;
  if (className) result.className = className;
  return result;
}

export function mountPlanner(roomKey, room) {
  const prefix = "ybst-plan:" + roomKey + ":";
  const isYks = roomKey === "yks";
  const periods = document.querySelectorAll("[data-plan-period]");
  const tracks = document.querySelectorAll("[data-plan-track]");
  const exam = byId("plan-exam");
  const subject = byId("plan-subject");
  const date = byId("plan-date");
  const time = byId("plan-time");
  const minutes = byId("plan-minutes");
  const note = byId("plan-note");
  const repeat = byId("plan-repeat");
  const calendar = byId("plan-calendar");
  let kind = "week";
  let track = isYks ? "all" : "lgs";
  let anchor = Date.now();
  let period;
  let editing = null;

  function feedback(message, error = false) {
    const element = byId("plan-feedback");
    element.textContent = message;
    element.dataset.error = String(error);
    element.hidden = !message;
  }

  function entries() {
    const result = [];
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key?.startsWith(prefix)) continue;
        const item = JSON.parse(localStorage.getItem(key));
        if (item && Number.isFinite(dateStart(item.date)) && subjectLabel(room, item.subject)) result.push(item);
      }
    } catch {
      feedback("Tarayıcıdaki çalışma programı okunamadı.", true);
    }
    return result.sort((left, right) => left.time.localeCompare(right.time));
  }

  function action(label, name, item) {
    const button = node("button", label, "plain-button");
    button.type = "button";
    button.dataset[name] = item.id;
    button.setAttribute("aria-label", label + " · " + subjectLabel(room, item.subject));
    return button;
  }

  function card(item) {
    const result = node("li", "", "plan-item");
    const header = node("div", "", "plan-item-header");
    header.append(node("strong", item.time), node("span", item.minutes + " dk"));
    const title = node("div", subjectLabel(room, item.subject), "plan-item-subject");
    result.append(header, title);
    if (item.note) result.append(node("p", item.note, "plan-item-note"));
    if (item.repeat) result.append(node("p", "Her hafta", "plan-item-note"));
    const actions = node("div", "", "plan-item-actions");
    actions.append(action("Düzenle", "edit", item), action("Sil", "remove", item));
    result.append(actions);
    return result;
  }

  function showsOn(item, day) {
    const distance = day - dateStart(item.date);
    return distance === 0 || (item.repeat && distance > 0 && distance % (7 * DAY) === 0);
  }

  function render() {
    period = studyPeriod(kind, anchor);
    for (const button of periods) button.setAttribute("aria-pressed", String(button.dataset.planPeriod === kind));
    for (const button of tracks) button.setAttribute("aria-pressed", String(button.dataset.planTrack === track));
    byId("plan-range").textContent = period.label;
    const rows = entries().filter((item) => track === "all" || item.track === track);
    const days = kind === "day" ? [period.start] : period.buckets.map(({ start }) => start);
    calendar.classList.toggle("daily", kind === "day");
    calendar.replaceChildren(...days.map((day) => {
      const block = node("section", "", "plan-day");
      block.append(node("h3", expiry.format(day)));
      const matches = rows.filter((item) => showsOn(item, day));
      if (!matches.length) block.append(node("p", "Plan yok", "plan-item-note"));
      else {
        const list = node("ul", "", "plan-items");
        list.append(...matches.map(card));
        block.append(list);
      }
      return block;
    }));
  }

  function refreshSubjects(value = "") {
    const chosen = isYks ? (track === "all" ? exam.value : track) : "lgs";
    byId("plan-exam-field").hidden = !isYks || track !== "all";
    if (isYks) exam.value = chosen;
    fillSubjectOptions(subject, room, { group: isYks ? chosen.toUpperCase() : null });
    subject.value = subjectLabel(room, value) ? value : "";
  }

  function clearForm() {
    editing = null;
    date.value = dateKey(anchor);
    time.value = "";
    minutes.value = "25";
    note.value = "";
    repeat.checked = false;
    byId("plan-save").textContent = "Programa ekle";
    byId("plan-cancel").hidden = true;
    refreshSubjects();
  }

  for (const button of periods) button.addEventListener("click", () => {
    kind = button.dataset.planPeriod;
    render();
  });
  for (const button of tracks) button.addEventListener("click", () => {
    track = button.dataset.planTrack;
    clearForm();
    feedback("");
    render();
  });
  byId("plan-previous").addEventListener("click", () => {
    anchor = period.start - 1;
    if (!editing) date.value = dateKey(anchor);
    render();
  });
  byId("plan-next").addEventListener("click", () => {
    anchor = period.end;
    if (!editing) date.value = dateKey(anchor);
    render();
  });
  exam.addEventListener("change", () => refreshSubjects());
  byId("plan-cancel").addEventListener("click", () => { clearForm(); feedback(""); });

  byId("plan-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const day = dateStart(date.value);
    const value = minutes.valueAsNumber;
    if (!Number.isFinite(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time.value) ||
        !Number.isInteger(value) || value < 1 || value > 120 || !subjectLabel(room, subject.value)) {
      feedback("Ders, tarih, saat ve süreyi kontrol et.", true);
      return;
    }
    const item = {
      id: editing ?? crypto.randomUUID(), track: isYks ? exam.value : "lgs", subject: subject.value,
      date: date.value, time: time.value, minutes: value, repeat: repeat.checked, note: note.value.trim(),
    };
    try {
      localStorage.setItem(prefix + item.id, JSON.stringify(item));
      anchor = day;
      clearForm();
      render();
      feedback("Program kaydedildi.");
    } catch {
      feedback("Program bu tarayıcıda kaydedilemedi.", true);
    }
  });

  calendar.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-edit], button[data-remove]");
    if (!button) return;
    const item = entries().find(({ id }) => id === (button.dataset.edit || button.dataset.remove));
    if (!item) return;
    if (button.dataset.remove) {
      if (!window.confirm("Bu program kaydını silmek istiyor musun?")) return;
      try {
        localStorage.removeItem(prefix + item.id);
        if (editing === item.id) clearForm();
        render();
        feedback("Program kaydı silindi.");
      } catch {
        feedback("Program kaydı silinemedi.", true);
      }
      return;
    }

    editing = item.id;
    date.value = item.date;
    time.value = item.time;
    minutes.value = item.minutes;
    note.value = item.note;
    repeat.checked = item.repeat;
    if (isYks) exam.value = item.track;
    refreshSubjects(item.subject);
    byId("plan-save").textContent = "Değişiklikleri kaydet";
    byId("plan-cancel").hidden = false;
    feedback("");
    subject.focus();
  });

  window.addEventListener("storage", (event) => {
    if (event.key?.startsWith(prefix)) render();
  });
  byId("plan-track-tabs").hidden = !isYks;
  clearForm();
  render();
}
