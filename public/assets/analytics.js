import { subjectLabel } from "./study-rooms.js";
import { durationLabel, studyIntervals, studyPeriod, summarizeStudy } from "./study-data.js";
import { fillSubjectOptions } from "./subject-options.js";

const byId = (id) => document.getElementById(id);
const ticks = [1000, 5000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000,
  1_800_000, 3_600_000, 7_200_000, 14_400_000, 36_000_000, 86_400_000, 172_800_000, 345_600_000];
const rows = (values) => values.map((parts) => {
  const row = document.createElement("tr");
  for (const value of parts) {
    const cell = document.createElement("td");
    cell.textContent = value;
    row.append(cell);
  }
  return row;
});

export function mountAnalytics(roomKey, room) {
  const canvas = byId("study-line");
  const subject = byId("analytics-subject");
  const forward = byId("analytics-next");
  let kind = "week";
  let anchor = Date.now();
  let period;
  let result;
  let inspected = 0;
  let plotStart = 0;
  let plotWidth = 1;

  if (room.groups) {
    fillSubjectOptions(subject, room, { first: "Tüm dersler", allowEmpty: true });
    byId("analytics-subject-field").hidden = false;
  }
  byId("analytics-scope").textContent = room.shortName + " · Bu tarayıcıdaki odak ve mola kayıtların.";

  function draw() {
    if (!result) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);

    const palette = getComputedStyle(document.body);
    const focus = palette.getPropertyValue("--accent").trim();
    const rest = palette.getPropertyValue("--study-break").trim();
    const muted = palette.getPropertyValue("--muted").trim();
    const border = palette.getPropertyValue("--border").trim();
    const { buckets } = result;
    const biggest = Math.max(0, ...buckets.flatMap((bucket) => [bucket.focus, bucket.break]));
    const step = ticks.find((tick) => tick >= biggest / 4) ?? biggest / 4;
    const ceiling = step * 4;
    const plotHeight = height - 38;
    plotStart = width < 400 ? 54 : 65;
    plotWidth = Math.max(1, width - plotStart - 20);
    const x = (i) => plotStart + i * plotWidth / (buckets.length - 1);
    const y = (ms) => 10 + plotHeight * (1 - ms / ceiling);

    ctx.font = "11px Inter, sans-serif";
    ctx.fillStyle = muted;
    ctx.strokeStyle = border;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let i = 0; i <= 4; i += 1) {
      const at = y(i * step);
      ctx.beginPath();
      ctx.moveTo(plotStart, at);
      ctx.lineTo(plotStart + plotWidth, at);
      ctx.stroke();
      ctx.fillText(durationLabel(i * step), plotStart - 6, at, plotStart - 8);
    }

    const stride = Math.ceil((buckets.length - 1) / (width < 400 ? 4 : 6));
    ctx.textAlign = "center";
    buckets.forEach((bucket, index) => {
      if (index === buckets.length - 1 || (index % stride === 0 && index < buckets.length - 1 - stride / 2)) {
        ctx.fillText(bucket.label, x(index), height - 13, 48);
      }
    });

    ctx.strokeStyle = muted;
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.moveTo(x(inspected), y(ceiling));
    ctx.lineTo(x(inspected), y(0));
    ctx.stroke();

    for (const [key, color, dash] of [["focus", focus, []], ["break", rest, [5, 4]]]) {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.25;
      ctx.lineJoin = "round";
      ctx.setLineDash(dash);
      buckets.forEach((bucket, index) => {
        if (index === 0) ctx.moveTo(x(index), y(bucket[key]));
        else ctx.lineTo(x(index), y(bucket[key]));
      });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.fillStyle = color;
      ctx.arc(x(inspected), y(buckets[inspected][key]), 4, 0, 2 * Math.PI);
      ctx.fill();
    }
  }

  function inspect(index) {
    inspected = Math.max(0, Math.min(result.buckets.length - 1, index));
    const current = result.buckets[inspected];
    byId("chart-reading").textContent = current.detail + " · " + durationLabel(current.focus) +
      " odak · " + durationLabel(current.break) + " mola";
    draw();
  }

  function render() {
    period = studyPeriod(kind, anchor);
    result = summarizeStudy(period, studyIntervals(), roomKey, subject.value || null);
    const { totals, subjects, buckets } = result;
    const total = totals.focus + totals.break;
    const donut = byId("study-donut");
    donut.style.setProperty("--focus-share", (total ? 100 * totals.focus / total : 0) + "%");
    donut.classList.toggle("empty-donut", !total);
    donut.setAttribute("aria-label", durationLabel(total) + " toplam, " +
      durationLabel(totals.focus) + " odak, " + durationLabel(totals.break) + " mola");
    byId("study-total").textContent = durationLabel(total);
    byId("study-focus").textContent = durationLabel(totals.focus);
    byId("study-break").textContent = durationLabel(totals.break);
    byId("analytics-range").textContent = period.label;
    byId("analytics-empty").hidden = total > 0;
    forward.disabled = period.end > Date.now();
    const points = buckets.findLastIndex(({ focus, break: rest }) => focus + rest > 0);
    inspect(Math.max(0, points));
    byId("study-buckets").replaceChildren(...rows(buckets.map((item) =>
      [item.detail, durationLabel(item.focus), durationLabel(item.break)])));
    byId("subject-totals").hidden = !room.groups || !subjects.length;
    byId("subject-totals-body").replaceChildren(...rows(subjects.map((item) =>
      [subjectLabel(room, item.subject) ?? "Genel çalışma", durationLabel(item.focus),
        durationLabel(item.break), durationLabel(item.focus + item.break)])));
  }

  const periods = document.querySelectorAll("[data-study-period]");
  for (const button of periods) button.addEventListener("click", () => {
    kind = button.dataset.studyPeriod;
    for (const option of periods) option.setAttribute("aria-pressed", String(option === button));
    render();
  });
  byId("analytics-previous").addEventListener("click", () => { anchor = period.start - 1; render(); });
  forward.addEventListener("click", () => { anchor = period.end; render(); });
  subject.addEventListener("change", render);
  function inspectPointer(event) {
    const position = (event.clientX - canvas.getBoundingClientRect().left - plotStart) / plotWidth;
    const index = Math.round(position * (result.buckets.length - 1));
    if (Math.max(0, Math.min(result.buckets.length - 1, index)) !== inspected) inspect(index);
  }
  canvas.addEventListener("pointermove", inspectPointer);
  canvas.addEventListener("pointerdown", inspectPointer);
  canvas.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    inspect(inspected + (event.key === "ArrowLeft" ? -1 : 1));
  });
  window.addEventListener("storage", (event) => {
    if (event.key?.startsWith("ybst-study-interval:")) render();
  });
  new ResizeObserver(draw).observe(canvas);
  byId("personal-history").hidden = false;
  render();
}
