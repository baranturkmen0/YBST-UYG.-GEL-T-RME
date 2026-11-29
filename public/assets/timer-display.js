const dial = document.getElementById("dial");
const time = document.getElementById("timer-value");
const status = document.getElementById("session-status");
const label = document.getElementById("status-label");
const caption = document.getElementById("dial-caption");
const note = document.getElementById("dial-note");

export function paintPhase(phase, words) {
  dial.dataset.status = phase;
  status.dataset.status = phase;
  label.textContent = words.label;
  caption.textContent = words.caption;
  note.textContent = words.note;
}

export function paintTime(remainingMs, totalMs) {
  const seconds = Math.ceil(remainingMs / 1000);
  const minutes = String(Math.floor(seconds / 60)).padStart(2, "0");
  const formatted = minutes + ":" + String(seconds % 60).padStart(2, "0");
  if (time.textContent !== formatted) {
    time.textContent = formatted;
    time.classList.toggle("long-time", minutes.length > 2);
  }
  dial.style.setProperty("--progress", Math.min(100, 100 * remainingMs / totalMs) + "%");
}
