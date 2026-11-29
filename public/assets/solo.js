import { paintPhase, paintTime } from "./timer-display.js";
import { watchBackground } from "./foreground.js";
import { saveStudyInterval } from "./study-data.js";
import { fillSubjectOptions } from "./subject-options.js";
import { subjectLabel } from "./study-rooms.js";

const storageKey = "ybst-personal-timer-v1";
const modes = {
  focus: { caption: "ODAK SÜRESİ", presets: [15, 25, 45], max: 120, action: "Odak turu başlat" },
  break: { caption: "MOLA SÜRESİ", presets: [3, 5, 10], max: 30, action: "Mola başlat" },
};
const dateFormat = new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone: "Europe/Istanbul" });
const dayOf = (time) => dateFormat.format(time);
const byId = (id) => document.getElementById(id);

function initialState() {
  return { mode: "focus", minutes: { focus: 25, break: 5 }, timer: null, daily: [], sound: false };
}

function validMinutes(value, mode) {
  return Number.isInteger(value) && value >= 1 && value <= modes[mode].max;
}

export function startPersonalTimer(roomKey, room) {
  const form = byId("solo-form");
  const minutesInput = byId("solo-minutes");
  const modeButtons = Array.from(form.querySelectorAll("[data-solo-mode]"));
  const presets = Array.from(form.querySelectorAll("[data-solo-preset]"));
  const actions = byId("solo-action");
  const reset = byId("solo-reset");
  const sound = byId("solo-sound");
  const timerNote = byId("solo-feedback");
  const subjectInput = byId("solo-subject");
  let owner = crypto.randomUUID();
  try {
    owner = sessionStorage.getItem("ybst-personal-timer-tab") ?? owner;
    sessionStorage.setItem("ybst-personal-timer-tab", owner);
  } catch {
    // The current page can still own its timer without session storage.
  }
  let audio;
  let state = restore() ?? initialState();
  if (state.timer?.status === "running" && !state.timer.owner) {
    state.timer.owner = owner;
    save();
  }

  if (room.groups) {
    fillSubjectOptions(subjectInput, room);
    subjectInput.value = state.subjects?.[roomKey] ?? "";
  }

  byId("timer-heading").textContent = "Kişisel sayaç";
  byId("timer-people").textContent = "Bireysel çalışma";
  byId("timer-people").previousElementSibling.textContent = "person";
  byId("timer-people").parentElement.classList.add("solo-footer");
  if (!window.AudioContext) sound.parentElement.hidden = true;

  function storageUnavailable() {
    byId("solo-progress-copy").textContent = "Bu sayfa açıkken tamamladığın odak turları sayılır.";
  }

  function restore() {
    try {
      const value = JSON.parse(localStorage.getItem(storageKey));
      if (value && Object.hasOwn(modes, value.mode) &&
          validMinutes(value.minutes?.focus, "focus") && validMinutes(value.minutes?.break, "break") &&
          Array.isArray(value.daily)) return value;
    } catch {
      storageUnavailable();
    }
    return null;
  }

  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      storageUnavailable();
    }
  }

  function unlockAudio() {
    if (!sound.checked || !window.AudioContext) return;
    try {
      audio ??= new AudioContext();
      void audio.resume().catch(() => {});
    } catch {
      audio = undefined;
    }
  }

  function notify() {
    if (!state.sound || audio?.state !== "running") return;
    for (const [index, frequency] of [580, 780].entries()) {
      const at = audio.currentTime + index * 0.18;
      const tone = audio.createOscillator();
      const level = audio.createGain();
      tone.frequency.value = frequency;
      level.gain.setValueAtTime(0.08, at);
      level.gain.exponentialRampToValueAtTime(0.001, at + 0.16);
      tone.connect(level).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 0.17);
    }
  }

  function renderProgress() {
    const today = dayOf(Date.now());
    const progress = state.daily.find(({ day }) => day === today);
    byId("solo-round-count").textContent = progress?.count ?? 0;
    byId("solo-focus-minutes").textContent = progress?.minutes ?? 0;
  }

  function render() {
    const { mode, timer, minutes } = state;
    const settings = modes[mode];
    const status = timer?.status ?? "waiting";
    const running = status === "running";
    const paused = status === "paused";
    const complete = status === "finished";
    const active = running || paused;
    const nextMode = mode === "focus" ? "break" : "focus";

    byId("dial").dataset.mode = mode;
    byId("duration-label").textContent = minutes[mode] + (mode === "focus" ? " dk odak" : " dk mola");
    paintPhase(status, {
      label: running ? "Sürüyor" : paused ? "Duraklatıldı" : complete ? "Tamamlandı" : "Hazır",
      caption: settings.caption,
      note: complete ? (mode === "focus" ? "Odak turu tamamlandı" : "Mola bitti")
        : paused ? "Devam etmeyi bekliyor"
        : running ? (mode === "focus" ? "Odak zamanı" : "Mola zamanı") : "Başlamaya hazır",
    });

    for (const button of modeButtons) {
      button.disabled = active;
      button.setAttribute("aria-pressed", String(button.dataset.soloMode === mode));
    }
    presets.forEach((button, index) => {
      const value = settings.presets[index];
      button.textContent = value + " dk";
      button.disabled = active;
      button.setAttribute("aria-pressed", String(value === minutes[mode]));
    });
    minutesInput.max = settings.max;
    minutesInput.value = minutes[mode];
    minutesInput.disabled = active;
    const subjectVisible = Boolean(room.groups) && (!active || timer.room === roomKey);
    byId("solo-subject-field").hidden = !subjectVisible;
    subjectInput.disabled = !subjectVisible || active;
    subjectInput.required = subjectVisible;
    if (active && timer.subject && timer.room === roomKey) subjectInput.value = timer.subject;
    byId("solo-duration").hidden = active;
    actions.querySelector(".icon").textContent = running ? "pause" : "play_arrow";
    actions.querySelector("span:last-child").textContent = running ? "Duraklat" : paused ? "Devam et"
      : complete ? modes[nextMode].action : settings.action;
    reset.hidden = !active && !complete;
    sound.checked = state.sound;
    timerNote.hidden = !complete && !timer?.pausedInBackground;
    timerNote.textContent = timer?.pausedInBackground
      ? "Sayaç arka planda durdu. Hazır olduğunda Devam et düğmesine bas."
      : mode === "focus" ? "Tamamlanan odak turun kaydedildi." : "Hazır olduğunda yeni bir odak turu başlat.";
    renderProgress();
    paintCountdown();
  }

  function paintCountdown() {
    const total = state.minutes[state.mode] * 60_000;
    const { timer } = state;
    const remaining = timer?.status === "running" ? Math.max(0, timer.endsAt - Date.now())
      : timer?.status === "paused" ? timer.remaining
      : timer?.status === "finished" ? 0 : total;
    paintTime(remaining, total);
  }

  function recordUntil(timer, until) {
    if (timer?.status !== "running" || !timer.segment) return;
    saveStudyInterval({
      id: timer.segment, room: timer.room, subject: timer.subject, mode: state.mode,
      from: timer.from, to: Math.min(timer.endsAt, until),
    });
  }

  function finishIfDue() {
    const { timer } = state;
    if (timer?.status !== "running" || timer.endsAt > Date.now()) return;
    const latest = restore();
    if (latest && (latest.timer?.id !== timer.id || latest.timer?.status !== "running" || latest.timer.endsAt !== timer.endsAt)) {
      state = latest;
      render();
      return;
    }
    recordUntil(timer, timer.endsAt);
    if (state.mode === "focus") {
      const day = dayOf(timer.endsAt);
      let progress = state.daily.find((value) => value.day === day);
      if (!progress) {
        progress = { day, count: 0, minutes: 0 };
        state.daily = [...state.daily.slice(-6), progress];
      }
      progress.count += 1;
      progress.minutes += state.minutes.focus;
    }
    state.timer = { id: timer.id, room: timer.room, subject: timer.subject, status: "finished" };
    save();
    render();
    notify();
  }

  function resetTo(mode) {
    recordUntil(state.timer, Date.now());
    state.mode = mode;
    state.timer = null;
    save();
    render();
  }

  function updateMinutes(value) {
    if (!validMinutes(value, state.mode)) return;
    state.minutes[state.mode] = value;
    state.timer = null;
    save();
    render();
  }

  function pauseRunning(background = false) {
    const latest = restore() ?? state;
    const { timer } = latest;
    if (timer?.status !== "running" || (background && timer.owner !== owner)) return;
    state = latest;
    const remaining = timer.endsAt - Date.now();
    if (remaining <= 0) {
      finishIfDue();
      return;
    }
    recordUntil(timer, Date.now());
    state.timer = {
      id: timer.id, room: timer.room, subject: timer.subject, status: "paused", remaining,
      ...(background ? { pausedInBackground: true } : {}),
    };
    save();
    render();
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    unlockAudio();
    const { timer } = state;
    const now = Date.now();

    if (timer?.status === "running") {
      pauseRunning();
      return;
    }
    if (timer?.status === "paused") {
      state.timer = {
        id: timer.id, owner, status: "running", endsAt: now + timer.remaining,
        room: timer.room ?? roomKey, subject: timer.subject ?? "", segment: crypto.randomUUID(), from: now,
      };
    } else {
      const chosen = subjectLabel(room, subjectInput.value) ? subjectInput.value : "";
      if (timer?.status === "finished") {
        state.mode = state.mode === "focus" ? "break" : "focus";
      } else {
        state.minutes[state.mode] = minutesInput.valueAsNumber;
      }
      state.timer = {
        id: crypto.randomUUID(), owner, status: "running", endsAt: now + state.minutes[state.mode] * 60_000,
        room: roomKey, subject: chosen, segment: crypto.randomUUID(), from: now,
      };
    }
    save();
    render();
  });

  for (const button of modeButtons) button.addEventListener("click", () => resetTo(button.dataset.soloMode));
  presets.forEach((button, index) => {
    button.addEventListener("click", () => updateMinutes(modes[state.mode].presets[index]));
  });
  minutesInput.addEventListener("change", () => updateMinutes(minutesInput.valueAsNumber));
  subjectInput.addEventListener("change", () => {
    state.subjects = { ...state.subjects, [roomKey]: subjectInput.value };
    save();
  });
  reset.addEventListener("click", () => resetTo(state.mode));
  sound.addEventListener("change", () => {
    state.sound = sound.checked;
    unlockAudio();
    save();
  });
  window.addEventListener("storage", (event) => {
    if (event.key !== storageKey) return;
    state = restore() ?? initialState();
    finishIfDue();
    render();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    finishIfDue();
    render();
  });

  watchBackground(() => pauseRunning(true));
  finishIfDue();
  render();
  setInterval(() => {
    finishIfDue();
    paintCountdown();
  }, 250);
  setInterval(() => {
    if (state.timer?.owner === owner) recordUntil(state.timer, Date.now());
  }, 10_000);
  setInterval(renderProgress, 60_000);
}
