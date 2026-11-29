export function watchBackground(pause) {
  window.addEventListener("blur", pause);
  window.addEventListener("pagehide", pause);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
  });
}

export function inForeground() {
  return !document.hidden && document.hasFocus();
}
