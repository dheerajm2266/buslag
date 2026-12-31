"use strict";

// To change map provider, change these two lines (see docs/PREFLIGHT.md).
const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_CREDIT = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';

const LIVE_REFRESH_MS = 20_000;
const DELAY_REFRESH_MS = 5 * 60_000;
const OLD_AFTER_SECONDS = 90;
const HISTORY_DAYS = 14;
const SAME_PLACE_METERS = 300;
const ENOUGH_PREDICTIONS = 100;
const LATE_MINUTES = 5; // the same meaning of "late" as the delay chart
const BOSTON = "America/New_York";
const COLORS = { ink: "#101b2d", muted: "#55637a", line: "#e1e7ef", accent: "#1d5bd8", late: "#c2570c", early: "#2563eb" };

const $ = (id) => document.getElementById(id);
const clock = new Intl.DateTimeFormat("en-US", { timeZone: BOSTON, hour: "numeric", minute: "2-digit" });

const dateAndTime = new Intl.DateTimeFormat("en-US", { timeZone: BOSTON, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const state = { routes: [], route: "", direction: "0", stops: [], arrivals: null, view: "hourly", updatedAt: null, failed: new Set() };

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

/** A row of buttons where one is pressed: a single tap, unlike a dropdown. */
function fillChoices(group, options, value, onPick) {
  group.replaceChildren(...options.map(({ id, label, title }) => {
    const button = element("button", label);
    button.type = "button";
    button.title = title;
    button.setAttribute("aria-pressed", id === value);
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-pressed") === "true") return;
      for (const other of group.children) other.setAttribute("aria-pressed", other === button);
      onPick(id);
    });
    return button;
  }));
}

const choice = () => ({ route: state.route, direction: state.direction, stop: $("stop").value });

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
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} hr` + (minutes % 60 ? ` ${minutes % 60} min` : "");
}

function delayText(minutes) {
  const rounded = Math.round(minutes);
  if (rounded === 0) return "on schedule";
  return `${Math.abs(rounded)} min ${rounded > 0 ? "late" : "early"}`;
}

function delayKind(minutes) {
  const rounded = Math.round(minutes);
  if (minutes >= LATE_MINUTES) return "late";
  return rounded > 0 ? "slow" : rounded < 0 ? "early" : "good";
}

/** What locals call it, and short enough to tell the many Mass Ave stops apart on a phone. */
const stopName = (name) => name.replaceAll("Massachusetts Ave", "Mass Ave");

const calmMotion = matchMedia("(prefers-reduced-motion: reduce)");
function fadeIn(node) {
  if (calmMotion.matches) return;
  node.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: "ease-out" });
}

// ---------- Links ----------

const SAVED = "buslag-choices";

/** Keep the choices in the address for refreshing and sharing, and in the browser for the next visit. */
function saveLink() {
  const { route, direction, stop } = choice();
  const query = new URLSearchParams({ route, direction });
  if (stop) query.set("stop", stop);
  history.replaceState(null, "", `?${query}`);
  try {
    localStorage.setItem(SAVED, query);
  } catch { /* private browsing can block this; the site works without it */ }
}

function savedChoices() {
  try {
    return new URLSearchParams(location.search || localStorage.getItem(SAVED) || "");
  } catch {
    return new URLSearchParams(location.search);
  }
}

// ---------- Map ----------

const map = L.map("map", { zoomControl: false, zoomSnap: 0.25 }).setView([42.34, -71.09], 12);
L.control.zoom({ position: "topright" }).addTo(map);
// Buses glide to a new position, but must stick to the map while it zooms.
map.on("zoomstart", () => $("map").classList.add("zooming"));
map.on("zoomend", () => setTimeout(() => $("map").classList.remove("zooming"), 50));
L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_CREDIT }).addTo(map);
const stopLayer = L.layerGroup().addTo(map);
const stopDots = new Map();
const buses = new Map();

function drawStops(stops) {
  stopLayer.clearLayers();
  stopDots.clear();
  for (const stop of stops) {
    const dot = L.circleMarker([stop.latitude, stop.longitude])
      .bindTooltip(element("span", stopName(stop.name)), { offset: [8, 0] })
      .on("click", () => chooseStop(stop.id))
      .addTo(stopLayer);
    stopDots.set(stop.id, dot);
  }
  markChosenStop();
  fitRoute();
}

function fitRoute() {
  const points = [...stopDots.values()].map((dot) => dot.getLatLng());
  const { x: width, y: height } = map.getSize();
  // With less room than the padding needs, Leaflet would jump to its closest zoom instead.
  if (!points.length || width < 150 || height < 150) return;
  // Leave space for the label above, and below for the map credit and the phone's arrivals sheet.
  // No animation: Leaflet ignores a second fit while the first is still zooming.
  map.fitBounds(points, { animate: false, paddingTopLeft: [24, 60], paddingBottomRight: [24, 40] });
}

// Fit again whenever the map changes size, for example when a phone is turned sideways.
new ResizeObserver(() => {
  map.invalidateSize({ pan: false });
  fitRoute();
}).observe($("map"));

function markChosenStop() {
  for (const [id, dot] of stopDots) {
    const chosen = id === $("stop").value;
    dot.setRadius(chosen ? 10 : 5);
    dot.setStyle({ color: chosen ? "#fff" : COLORS.accent, weight: chosen ? 3 : 2, fillColor: chosen ? COLORS.ink : "#fff", fillOpacity: 1 });
    if (chosen) dot.bringToFront();
  }
}

function busDot(bearing) {
  const dot = element("div", "", "bus");
  if (bearing !== null) {
    const arrow = document.createElement("i");
    arrow.style.transform = `rotate(${bearing}deg)`;
    dot.append(arrow);
  }
  return dot;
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
      const icon = L.divIcon({ html: "", className: "bus-marker", iconSize: [32, 32] });
      marker = L.marker([v.latitude, v.longitude], { icon, zIndexOffset: 1000 }).bindTooltip("").addTo(map);
      buses.set(v.id, marker);
    }
    marker.setLatLng([v.latitude, v.longitude]).setTooltipContent(element("span", label));
    marker.getElement().replaceChildren(busDot(v.bearing));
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
  $("updated").textContent = `Updated ${age}`;
  $("updated").classList.toggle("old", old);
}

function headingTo() {
  const end = state.routes.find((r) => r.id === state.route)?.direction_destinations[state.direction];
  return end ? `to ${end}` : "heading this way";
}

const loadBuses = () => attempt("bus locations", async () => {
  const { route, direction } = choice();
  const body = await getJson(`/routes/${route}/vehicles`);
  if (!stillChosen({ route, direction })) return;
  const vehicles = body.vehicles.filter((v) => String(v.direction_id) === direction);
  drawBuses(vehicles);
  $("map-note").textContent = vehicles.length
    ? `${vehicles.length} ${vehicles.length === 1 ? "bus" : "buses"} ${headingTo()}`
    : "No buses on the map right now";
  noteUpdated(body.fetched_at);
});

const loadArrivals = () => attempt("arrivals", async () => {
  const { route, direction, stop } = choice();
  if (!stop) {
    state.arrivals = null;
    return drawArrivals();
  }
  const query = new URLSearchParams({ direction_id: direction, stop_id: stop, limit: "6" });
  const body = await getJson(`/routes/${route}/predictions?${query}`);
  if (!stillChosen({ route, direction, stop })) return;
  state.arrivals = body.predictions;
  drawArrivals();
  noteUpdated(body.fetched_at);
});

/** Also runs on a timer, so the countdown stays right even if new data stops coming. */
function drawArrivals() {
  const stop = $("stop").value;
  // An arrival a few seconds ago is a bus still at the stop.
  const coming = (state.arrivals ?? []).filter((p) => new Date(p.predicted_time) > Date.now() - 60_000);
  $("arrivals").replaceChildren(...coming.map((p, i) => {
    const row = document.createElement("li");
    if (i === 0) row.append(element("span", "Next bus", "label"));
    row.append(
      element("span", untilText(p.predicted_time), "when"),
      element("span", clock.format(new Date(p.predicted_time)), "time"),
    );
    if (p.scheduled_time) {
      const delay = (new Date(p.predicted_time) - new Date(p.scheduled_time)) / 60000;
      row.append(element("span", delayText(delay), `status ${delayKind(delay)}`));
    }
    return row;
  }));

  if (coming.length && state.shownFor !== stop) fadeIn($("arrivals"));
  state.shownFor = coming.length ? stop : null;
  document.querySelector(".panel").classList.toggle("no-stop", !stop);

  const lastStop = stop && $("stop").selectedIndex === $("stop").length - 1;
  $("arrivals-note").textContent =
    !stop ? "Choose your stop, or tap a dot on the map. We'll remember it on this device."
    : !state.arrivals ? "Loading…"
    : coming.length ? "Predicted by MBTA, not confirmed."
    : state.arrivals.length ? "Waiting for new predictions…"
    : lastStop ? "Buses end here in this direction. Try the other direction."
    : "No buses predicted here right now. Service may have ended for the day.";
}

const loadStops = () => attempt("stops", async () => {
  const { route, direction } = choice();
  const body = await getJson(`/routes/${route}/stops?direction_id=${direction}`);
  if (!stillChosen({ route, direction })) return;
  // The stop may come from a link or last visit, or from the other side of the street.
  const wanted = $("stop").value || state.wantedStop;
  const near = state.nearStop && nearestStop(body.stops, state.nearStop);
  const chosen = body.stops.some((s) => s.id === wanted) ? wanted
    : near && metersBetween(near, state.nearStop) < SAME_PLACE_METERS ? near.id
    : "";
  state.wantedStop = state.nearStop = null;
  fillSelect($("stop"), [["", "Choose your stop"], ...body.stops.map((s) => [s.id, stopName(s.name)])], chosen);
  state.stops = body.stops;
  $("nearest").disabled = body.stops.length < 2;
  drawStops(body.stops);
  saveLink();
  loadArrivals();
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

/** The three headline numbers above the chart. */
function drawStats(bars) {
  const found = bars.filter((b) => b.data);
  const total = found.reduce((sum, b) => sum + b.data.predictions, 0);
  const weighted = (key) => found.reduce((sum, b) => sum + b.data[key] * b.data.predictions, 0) / total;
  $("stat-average").textContent = averageText(Number(weighted("average_predicted_delay_minutes").toFixed(1)));
  $("stat-late").textContent = `${weighted("predicted_late_percent").toFixed(1)}%`;

  // A handful of buses can make a quiet hour look terrible, so those don't count here.
  const solid = found.filter((b) => b.data.predictions >= ENOUGH_PREDICTIONS);
  const worst = solid.reduce((a, b) =>
    a && a.data.average_predicted_delay_minutes >= b.data.average_predicted_delay_minutes ? a : b, null);
  $("stat-worst-title").textContent = state.view === "hourly" ? "Most delayed hour" : "Most delayed day";
  const ranLate = worst && worst.data.average_predicted_delay_minutes > 0;
  $("stat-worst").textContent = ranLate ? `${worst.label} ` : worst ? "None late on average" : "Not enough data";
  if (ranLate) $("stat-worst").append(element("span", averageText(worst.data.average_predicted_delay_minutes)));
}

let chart;
function drawChart(bars) {
  // Animate when the user asks for a different chart, not on the regular refresh.
  const shown = `${state.route}/${state.view}`;
  const animate = state.chartFor !== shown && !calmMotion.matches;
  state.chartFor = shown;
  chart?.destroy();
  const average = (bar) => bar.data?.average_predicted_delay_minutes ?? null;
  const ticks = { color: COLORS.muted, font: { family: "system-ui, sans-serif", size: 12 } };
  chart = new Chart($("chart"), {
    type: "bar",
    data: {
      labels: bars.map((b) => b.label),
      datasets: [{
        data: bars.map(average),
        backgroundColor: bars.map((b) => (average(b) > 0 ? COLORS.late : COLORS.early)),
        maxBarThickness: 24,
        borderRadius: 4,
      }],
    },
    options: {
      animation: animate ? { duration: 350 } : false,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          displayColors: false,
          backgroundColor: COLORS.ink,
          padding: 12,
          cornerRadius: 10,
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
        x: { grid: { display: false }, border: { display: false }, ticks: { ...ticks, maxRotation: 0, autoSkipPadding: 12 } },
        y: {
          suggestedMin: -1,
          suggestedMax: 3,
          border: { display: false },
          title: { display: true, text: "Minutes late (below 0 = early)", color: COLORS.muted },
          grid: { color: (line) => (line.tick.value === 0 ? "#8592a6" : COLORS.line) },
          ticks: { ...ticks, precision: 0 },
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
    $("delays-note").textContent = "No history yet for this route. It builds up while BusLag is running.";
    return;
  }
  const total = recorded.reduce((sum, r) => sum + r.predictions, 0);
  $("delays-note").textContent =
    `Average predicted delay, both directions, last ${HISTORY_DAYS} days. Predictions, not confirmed arrivals.`;
  $("delays-detail").textContent =
    `${plural(total, "prediction")}, last recorded ${dateAndTime.format(new Date(body.last_collected_at))}. ${body.notice}`;

  const bars = toBars(body);
  drawStats(bars);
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

// ---------- Nearest stop ----------

const metersBetween = (a, b) => map.distance([a.latitude, a.longitude], [b.latitude, b.longitude]);
const nearestStop = (stops, place) =>
  stops.reduce((a, b) => (a && metersBetween(a, place) <= metersBetween(b, place) ? a : b), null);

function distanceText(meters) {
  const miles = meters / 1609.34;
  return miles < 0.1 ? "less than 0.1 miles" : `about ${miles.toFixed(1)} miles`;
}

/** The location is used here in the browser and never sent to our server. */
function findNearest() {
  const asked = choice();
  const say = (text) => { $("nearest-note").textContent = text; };
  if (!navigator.geolocation) return say("This browser can't share a location. Choose a stop from the list.");
  $("nearest").disabled = true;
  say("Finding your location…");

  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      if (!stillChosen(asked)) return;
      $("nearest").disabled = false;
      // Leave out the last stop: nobody can board there.
      const nearest = nearestStop(state.stops.slice(0, -1), coords);
      chooseStop(nearest.id);
      say(`Nearest in this direction, ${distanceText(metersBetween(nearest, coords))} away.`);
    },
    (error) => {
      if (!stillChosen(asked)) return;
      $("nearest").disabled = false;
      say(error.code === error.PERMISSION_DENIED
        ? "Location is turned off for this site. Choose a stop from the list."
        : "We couldn't find your location. Choose a stop from the list.");
    },
    { timeout: 10_000, maximumAge: 60_000 },
  );
}

// ---------- Reacting to the user and the clock ----------

function chooseStop(id) {
  $("stop").value = id;
  $("nearest-note").textContent = "";
  $("nearest").disabled = false;
  state.arrivals = null; // never show the old stop's times under the new name
  drawArrivals();
  markChosenStop();
  saveLink();
  loadArrivals();
}

function clearLive() {
  drawBuses([]);
  state.arrivals = null;
  $("arrivals").replaceChildren();
  $("arrivals-note").textContent = "Loading…";
  $("map-note").textContent = "Loading buses…";
}

function changeDirection(direction) {
  state.direction = direction;
  clearLive();
  stopLayer.clearLayers();
  stopDots.clear();
  $("nearest").disabled = true;
  $("nearest-note").textContent = "";
  fillSelect($("stop"), [["", "Loading stops…"]], "");
  $("stop").disabled = true;
  loadStops();
  loadBuses();
}

function changeRoute(id, direction = "0") {
  state.route = id;
  const route = state.routes.find((r) => r.id === id);
  $("delays-title").textContent = `How late does bus ${id} usually run?`;
  const directions = route.direction_names.map((name, i) => {
    const end = route.direction_destinations[i];
    return { id: String(i), label: end || name, title: name };
  });
  fillChoices($("direction"), directions, direction, (picked) => {
    // Turning around usually means crossing the street, so look for the stop opposite.
    state.nearStop = state.stops.find((s) => s.id === $("stop").value) ?? null;
    state.wantedStop = state.nearStop?.id ?? null;
    changeDirection(picked);
  });
  $("delays").hidden = true;
  $("delays-note").textContent = "Loading history…";
  changeDirection(direction);
  loadDelays();
}

const loadRoutes = () => attempt("routes", async () => {
  state.routes = (await getJson("/routes")).routes;
  const names = new Intl.ListFormat("en-US").format(state.routes.map((r) => r.id));
  $("covers").textContent = ` for ${state.routes.length === 1 ? "bus" : "buses"} ${names}`;
  const saved = savedChoices();
  const known = state.routes.find((r) => r.id === saved.get("route"));
  const first = (known ?? state.routes[0]).id;
  fillChoices($("route"), state.routes.map((r) => ({ id: r.id, label: r.id, title: r.name })), first, (id) => {
    state.wantedStop = state.nearStop = null;
    changeRoute(id);
  });
  if (known) state.wantedStop = saved.get("stop");
  changeRoute(first, known && saved.get("direction") === "1" ? "1" : "0");
});

function refreshLive() {
  if (document.hidden) return; // do not spend requests on a tab nobody is looking at
  if (!state.routes.length) return void loadRoutes();
  if (state.stopsFor !== `${state.route}/${state.direction}`) loadStops();
  else loadArrivals();
  loadBuses();
}

$("stop").addEventListener("change", () => chooseStop($("stop").value));
$("nearest").addEventListener("click", findNearest);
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
setInterval(() => state.arrivals && drawArrivals(), 10_000);
loadRoutes();
