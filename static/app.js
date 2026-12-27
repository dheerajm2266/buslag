"use strict";

// To change map provider, change these two lines (see docs/PREFLIGHT.md).
const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_CREDIT = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';

const LIVE_REFRESH_MS = 20_000;
const DELAY_REFRESH_MS = 5 * 60_000;
const OLD_AFTER_SECONDS = 90;
const HISTORY_DAYS = 14;
const BOSTON = "America/New_York";

const $ = (id) => document.getElementById(id);
const clock = new Intl.DateTimeFormat("en-US", { timeZone: BOSTON, hour: "numeric", minute: "2-digit" });

const dateAndTime = new Intl.DateTimeFormat("en-US", { timeZone: BOSTON, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const state = { routes: [], view: "hourly", updatedAt: null, failed: new Set() };

// ---------- Helpers ----------

async function getJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path} returned ${response.status}`);
  return response.json();
}

/** Run one part of the page. If it fails, keep what is on screen and tell the user. */
async function attempt(name, work) {
  try {
    await work();
    state.failed.delete(name);
  } catch (error) {
    console.error(error);
    state.failed.add(name);
  }
  $("problem").hidden = state.failed.size === 0;
  const missing = [...state.failed].join(" and ");
  $("problem").textContent = `We can't update ${missing} right now. Anything still shown may be out of date. Trying again automatically.`;
}

/** Text is always set as text, never as HTML, so outside data cannot inject code. */
function element(tag, text, className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function fillSelect(select, options, value) {
  select.replaceChildren(...options.map(([id, label]) => new Option(label, id)));
  select.value = value;
  select.disabled = false;
}

const choice = () => ({ route: $("route").value, direction: $("direction").value, stop: $("stop").value });

/** True if the user has not picked something else while we were waiting for an answer. */
function stillChosen(asked) {
  const now = choice();
  return Object.keys(asked).every((key) => asked[key] === now[key]);
}

function plural(count, word) {
  return `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
}

/** Same rounding as MBTA's own signs. */
function untilText(time) {
  const seconds = (new Date(time) - Date.now()) / 1000;
  if (seconds <= 30) return "Now";
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

function delayText(minutes) {
  const rounded = Math.round(minutes);
  if (rounded === 0) return "on schedule";
  return `${Math.abs(rounded)} min ${rounded > 0 ? "late" : "early"}`;
}

// ---------- Map ----------

const map = L.map("map").setView([42.34, -71.09], 12);
L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_CREDIT }).addTo(map);
const stopLayer = L.layerGroup().addTo(map);
const buses = new Map();

function drawStops(stops) {
  stopLayer.clearLayers();
  for (const stop of stops) {
    L.circleMarker([stop.latitude, stop.longitude], { radius: 5, color: "#595959", weight: 2, fillColor: "#fff", fillOpacity: 1 })
      .bindTooltip(element("span", stop.name))
      .on("click", () => {
        $("stop").value = stop.id;
        loadArrivals();
      })
      .addTo(stopLayer);
  }
  if (stops.length) map.fitBounds(stops.map((s) => [s.latitude, s.longitude]), { padding: [20, 20] });
}

function busIcon(bearing) {
  const dot = element("div", "", "bus");
  dot.style.cssText = "width:26px;height:26px";
  if (bearing !== null) {
    dot.classList.add("moving");
    const arrow = document.createElement("i");
    arrow.style.transform = `rotate(${bearing}deg)`;
    dot.append(arrow);
  }
  return L.divIcon({ html: dot, className: "", iconSize: [26, 26] });
}

/** Move buses we already know, add new ones, and remove those that left. */
function drawBuses(vehicles) {
  const present = new Set(vehicles.map((v) => v.id));
  for (const [id, marker] of buses) {
    if (!present.has(id)) {
      marker.remove();
      buses.delete(id);
    }
  }
  for (const v of vehicles) {
    const seen = v.updated_at ? `, location from ${clock.format(new Date(v.updated_at))}` : "";
    const label = `Bus ${v.label ?? v.id}${seen}`;
    let marker = buses.get(v.id);
    if (!marker) {
      marker = L.marker([v.latitude, v.longitude], { zIndexOffset: 1000 }).bindTooltip("").addTo(map);
      buses.set(v.id, marker);
    }
    marker.setLatLng([v.latitude, v.longitude]).setIcon(busIcon(v.bearing)).setTooltipContent(element("span", label));
    marker.getElement().setAttribute("aria-label", label);
  }
}

// ---------- Loading each section ----------

function noteUpdated(fetchedAt) {
  state.updatedAt = new Date(fetchedAt);
  showAge();
}

function showAge() {
  if (!state.updatedAt) return;
  const seconds = Math.max(0, Math.round((Date.now() - state.updatedAt) / 1000));
  const old = seconds > OLD_AFTER_SECONDS;
  const age = seconds < 60 ? `${seconds} sec ago` : `${Math.floor(seconds / 60)} min ago`;
  $("updated").textContent = `Live data updated ${clock.format(state.updatedAt)} (${age})`;
  $("updated").classList.toggle("old", old);
}

const loadBuses = () => attempt("bus locations", async () => {
  const { route, direction } = choice();
  const body = await getJson(`/routes/${route}/vehicles`);
  if (!stillChosen({ route, direction })) return;
  const vehicles = body.vehicles.filter((v) => String(v.direction_id) === direction);
  drawBuses(vehicles);
  $("map-note").textContent = vehicles.length
    ? `${vehicles.length} ${vehicles.length === 1 ? "bus" : "buses"} heading this way. Click a white dot to choose that stop.`
    : "No buses are reporting a location in this direction right now.";
  noteUpdated(body.fetched_at);
});

const loadArrivals = () => attempt("arrivals", async () => {
  const { route, direction, stop } = choice();
  const query = new URLSearchParams({ direction_id: direction, limit: "15" });
  if (stop) query.set("stop_id", stop);
  const body = await getJson(`/routes/${route}/predictions?${query}`);
  if (!stillChosen({ route, direction, stop })) return;

  $("arrivals").replaceChildren(...body.predictions.map((p) => {
    const row = document.createElement("li");
    const scheduled = p.scheduled_time
      ? `Scheduled ${clock.format(new Date(p.scheduled_time))}, predicted ${delayText((new Date(p.predicted_time) - new Date(p.scheduled_time)) / 60000)}`
      : "No matching scheduled time";
    row.append(
      element("span", p.stop_name ?? "Unknown stop"),
      element("span", untilText(p.predicted_time), "when"),
      element("span", scheduled, "muted"),
      element("span", clock.format(new Date(p.predicted_time)), "muted"),
    );
    return row;
  }));
  const lastStop = stop && $("stop").selectedIndex === $("stop").length - 1;
  $("arrivals-note").textContent = body.predictions.length
    ? body.notice
    : lastStop
      ? "Buses end their trip here, so you can't board in this direction. Try the other direction."
      : "No upcoming buses are predicted here. Service may have ended for the day.";
  noteUpdated(body.fetched_at);
});

const loadStops = () => attempt("stops", async () => {
  const { route, direction } = choice();
  const body = await getJson(`/routes/${route}/stops?direction_id=${direction}`);
  if (!stillChosen({ route, direction })) return;
  const chosen = body.stops.some((s) => s.id === $("stop").value) ? $("stop").value : "";
  fillSelect($("stop"), [["", "All stops"], ...body.stops.map((s) => [s.id, s.name])], chosen);
  drawStops(body.stops);
  state.stopsFor = `${route}/${direction}`;
});

// ---------- Delay chart ----------

const hourName = (hour) => `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;
const dayName = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

/** Turn the summary into a continuous axis, leaving a visible gap where nothing was recorded. */
function toBars(body) {
  if (state.view === "hourly") {
    const position = (hour) => (hour - 3 + 24) % 24; // the transit day starts at 3 AM
    const found = new Map(body.hours.map((h) => [position(h.hour), h]));
    const [first, last] = [Math.min(...found.keys()), Math.max(...found.keys())];
    return Array.from({ length: last - first + 1 }, (_, i) => ({
      label: hourName((first + i + 3) % 24),
      data: found.get(first + i),
    }));
  }
  const found = new Map(body.days.map((d) => [d.service_date, d]));
  const bars = [];
  const day = new Date(`${body.days[0].service_date}T12:00:00Z`);
  const last = body.days.at(-1).service_date;
  for (let iso = ""; iso !== last; day.setUTCDate(day.getUTCDate() + 1)) {
    iso = day.toISOString().slice(0, 10);
    bars.push({ label: dayName(iso), data: found.get(iso) });
  }
  return bars;
}

const averageText = (value) => (value === 0 ? "0 min" : `${Math.abs(value)} min ${value > 0 ? "late" : "early"}`);

let chart;
function drawChart(bars) {
  chart?.destroy();
  chart = new Chart($("chart"), {
    type: "bar",
    data: {
      labels: bars.map((b) => b.label),
      datasets: [{
        data: bars.map((b) => b.data?.average_predicted_delay_minutes ?? null),
        backgroundColor: "#257de0",
        maxBarThickness: 24,
        borderRadius: 4,
      }],
    },
    options: {
      animation: false,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          displayColors: false,
          callbacks: {
            label: ({ dataIndex }) => {
              const d = bars[dataIndex].data;
              if (!d) return "Nothing recorded";
              return [
                `Average: ${averageText(d.average_predicted_delay_minutes)}`,
                `Predicted 5+ min late: ${d.predicted_late_percent}%`,
                `Based on ${plural(d.predictions, "prediction")}`,
              ];
            },
          },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: "#595959" } },
        y: {
          suggestedMin: 0,
          suggestedMax: 5,
          title: { display: true, text: "Minutes late (below 0 = early)", color: "#595959" },
          grid: { color: (line) => (line.tick.value === 0 ? "#8a9099" : "#e7e7e7") },
          ticks: { color: "#595959" },
        },
      },
    },
  });
}

const loadDelays = () => attempt("delay trends", async () => {
  const { route } = choice();
  const view = state.view;
  const body = await getJson(`/routes/${route}/delays/${view}?days=${HISTORY_DAYS}`);
  if (!stillChosen({ route }) || view !== state.view) return;

  const recorded = view === "hourly" ? body.hours : body.days;
  $("delays").hidden = recorded.length === 0;
  if (recorded.length === 0) {
    $("delays-note").textContent = "No history yet for this route. It builds up while MetroPulse is running.";
    return;
  }
  const total = recorded.reduce((sum, r) => sum + r.predictions, 0);
  $("delays-note").textContent =
    `Average predicted delay by ${view === "hourly" ? "hour of day" : "day"}, both directions, over up to ${HISTORY_DAYS} days ` +
    `(${plural(total, "prediction")}, last recorded ${dateAndTime.format(new Date(body.last_collected_at))}). ${body.notice}`;

  const bars = toBars(body);
  drawChart(bars);
  $("bucket-title").textContent = view === "hourly" ? "Hour" : "Day";
  $("delays-table").replaceChildren(...bars.filter((b) => b.data).map(({ label, data }) => {
    const row = document.createElement("tr");
    row.append(
      element("td", label),
      element("td", averageText(data.average_predicted_delay_minutes)),
      element("td", `${data.predicted_late_percent}%`),
      element("td", data.predictions.toLocaleString("en-US")),
    );
    return row;
  }));
});

// ---------- Reacting to the user and the clock ----------

function clearLive() {
  drawBuses([]);
  $("arrivals").replaceChildren();
  $("arrivals-note").textContent = "Loading predictions…";
  $("map-note").textContent = "Loading buses…";
}

function changeDirection() {
  clearLive();
  stopLayer.clearLayers();
  fillSelect($("stop"), [["", "All stops"]], "");
  loadStops();
  loadBuses();
  loadArrivals();
}

function changeRoute() {
  const route = state.routes.find((r) => r.id === $("route").value);
  const directions = route.direction_names.map((name, i) => [
    i,
    route.direction_destinations[i] ? `${name} to ${route.direction_destinations[i]}` : name,
  ]);
  fillSelect($("direction"), directions, "0");
  $("delays").hidden = true;
  $("delays-note").textContent = "Loading history…";
  changeDirection();
  loadDelays();
}

const loadRoutes = () => attempt("routes", async () => {
  state.routes = (await getJson("/routes")).routes;
  fillSelect($("route"), state.routes.map((r) => [r.id, `${r.id}: ${r.name}`]), state.routes[0].id);
  changeRoute();
});

function refreshLive() {
  if (document.hidden) return; // do not spend requests on a tab nobody is looking at
  if (!state.routes.length) return void loadRoutes();
  if (state.stopsFor !== `${$("route").value}/${$("direction").value}`) loadStops();
  loadBuses();
  loadArrivals();
}

$("route").addEventListener("change", changeRoute);
$("direction").addEventListener("change", changeDirection);
$("stop").addEventListener("change", loadArrivals);
for (const button of document.querySelectorAll("[data-view]")) {
  button.addEventListener("click", () => {
    state.view = button.dataset.view;
    for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", b === button);
    loadDelays();
  });
}
document.addEventListener("visibilitychange", refreshLive);
setInterval(refreshLive, LIVE_REFRESH_MS);
setInterval(() => !document.hidden && state.routes.length && loadDelays(), DELAY_REFRESH_MS);
setInterval(showAge, 1000);
loadRoutes();
