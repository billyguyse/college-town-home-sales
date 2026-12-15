function* csvRows(csv) {
  // Consume one field and its delimiter at a time, including quoted commas,
  // escaped quotes, and line breaks inside quoted fields.
  const fieldPattern = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\r|\n|$)/y;
  let row = [];
  while (fieldPattern.lastIndex < csv.length) {
    const field = fieldPattern.exec(csv);
    if (!field) throw new Error("Invalid CSV field");
    row.push(
      field[1] === undefined ? field[2] : field[1].replaceAll('""', '"'),
    );
    if (field[3] !== ",") {
      yield row;
      row = [];
    } else if (fieldPattern.lastIndex === csv.length) {
      row.push("");
      yield row;
    }
  }
}

const el = (id) => document.getElementById(id),
  val = (id) => el(id).value;
const fmt = d3.format(",.2~f"),
  money = (x) =>
    x == null
      ? "—"
      : "$" + (Number.isInteger(x) ? fmt(x) : d3.format(",.2f")(x)),
  pct = (x) => x.toFixed(3) + "%";
const price = (r) => r.p,
  med = (a) => d3.median(a, price),
  mean = (a) => d3.mean(a, price),
  days = (a) => d3.median(a, (r) => r.d);
const valid = (r) => r.p >= 10000 && r.p <= 5000000;
function parse(csv) {
  const it = csvRows(csv.replace(/^\uFEFF/, "")),
    keys = it.next().value;
  return Array.from(it, (row) => {
    const r = Object.fromEntries(keys.map((k, i) => [k, row[i]]));
    const number = (x) => (x === "" ? null : Number(x));
    return {
      id: r.listing_id,
      c: r.city + ", " + r.state,
      u: r.university,
      y: r.sale_date.slice(0, 4),
      m: r.sale_date.slice(5, 7),
      p: number(r.sale_price),
      b: number(r.beds),
      f: { "": "Unknown", 1: "Yes", 0: "No" }[r.has_basement],
      t: number(r.tax_annual_amount),
      l: number(r.miles_to_campus),
      lat: number(r.latitude),
      lon: number(r.longitude),
      d:
        r.list_date && r.contract_date
          ? (Date.parse(r.contract_date) - Date.parse(r.list_date)) / 86400000
          : null,
    };
  });
}
const params = new URLSearchParams(location.search);
const select = (id, label, items, def = items[0]) =>
  "<label>" +
  label +
  '<select id="' +
  id +
  '">' +
  items
    .map(
      (x) => "<option " + (x === def ? "selected" : "") + ">" + x + "</option>",
    )
    .join("") +
  "</select></label>";
const input = (id, label, v) =>
  "<label>" +
  label +
  '<input type="number" step="any" id="' +
  id +
  '" value="' +
  v +
  '"></label>';
function save() {
  document
    .querySelectorAll("select,input[type=number]")
    .forEach((e) => params.set(e.id, e.value));
  history.replaceState(null, "", "?" + params + location.hash);
}
function bind(node, render) {
  node.querySelectorAll("input,select").forEach((e) => {
    if (params.has(e.id) && e.type !== "range") {
      const before = e.value;
      e.value = params.get(e.id);
      if (e.selectedIndex === -1) e.value = before;
    }
    e.oninput = () => {
      render(e.id);
      save();
    };
  });
  render();
}
function build(raw, atlas) {
  const rows = raw.filter(valid);
  const unique = (k) =>
    Array.from(
      new Set(raw.map((r) => r[k]).filter((x) => x != null && x !== "")),
    ).sort(k === "b" ? d3.ascending : undefined);
  const cities = unique("c"),
    campuses = unique("u"),
    beds = unique("b"),
    years = unique("y");
  const city = (a, c) => a.filter((r) => r.c === c),
    camp = (a, u) => a.filter((r) => r.u === u);
  el("intro").textContent =
    fmt(raw.length) +
    " sales   •   " +
    cities.length +
    " cities   •   " +
    campuses.length +
    " campuses   •   " +
    years[0] +
    "–" +
    years.at(-1);
  const dates = raw.filter((r) => r.y);
  el("coverage").textContent =
    `Coverage runs from March ${years[0]} to March ${years.at(-1)}. Both years are partial. ${fmt(raw.length - dates.length)} sales lack a closing date.`;
  document.querySelector("main").hidden = false;
  const all = (id, name, items) => select(id, name, ["Any", ...items]);
  const [min, max] = d3.extent(rows, (r) => r.l);
  const handle = (id, v) =>
    `<input aria-label="${id} distance" id="${id}" type="range" min="${min}" max="${max}" value="${v}" step="0.1">`;
  el("filters").innerHTML =
    all("town", "City", cities) +
    all("year", "Sale year", years) +
    all("bed", "Bedrooms", beds) +
    all("feature", "Basement", ["Yes", "No", "Unknown"]) +
    input("low", "Min price ($)", 10000) +
    input("high", "Max price ($)", 5000000) +
    '<div class="wide">Distance to campus (mi)<div class="rail">' +
    handle("near", min) +
    handle("far", max) +
    "</div></div>" +
    input("start", "Min miles", min) +
    input("end", "Max miles", max) +
    '<div class="wide">' +
    all("uni", "Campus area", campuses) +
    "</div>";
  const states = topojson.feature(atlas, atlas.objects.states);
  states.features = states.features.filter(
    (s) => +s.id < 60 && ![2, 15].includes(+s.id),
  );
  const project = d3.geoAlbersUsa().fitExtent(
    [
      [10, 10],
      [790, 445],
    ],
    states,
  );
  const map = d3.select("#map").append("svg").attr("viewBox", "0 0 800 455");
  map
    .selectAll("path")
    .data(states.features)
    .join("path")
    .attr("d", d3.geoPath(project));
  const coords = (a) => [d3.mean(a, (r) => r.lon), d3.mean(a, (r) => r.lat)];
  const centers = new Map(cities.map((c) => [c, coords(city(raw, c))]));
  function choose(u, c = "Any") {
    el("uni").value = u;
    el("town").value = c;
    explore();
    save();
  }
  const markers = campuses.map((u) => {
    const a = camp(raw, u),
      [x, y] = project(
        [0, 1].map((i) => d3.mean(a, (r) => centers.get(r.c)[i])),
      );
    const pin = document.createElement("button");
    const group = a.filter(valid);
    const description =
      u +
      "\n" +
      fmt(group.length) +
      " valid sales · " +
      money(med(group)) +
      " median\nSelect to toggle campus";
    pin.onfocus = pin.onmouseenter = () => showTip(pin, description);
    pin.onblur = pin.onmouseleave = hideTip;
    pin.setAttribute("aria-label", u);
    // Offset nearby controls while preserving their geographic anchors.
    const dx =
      u === "Purdue University"
        ? 16
        : u === "University of Illinois Urbana-Champaign"
          ? -16
          : 0;
    if (dx)
      map
        .append("line")
        .attr("x1", x)
        .attr("x2", x + dx)
        .attr("y1", y)
        .attr("y2", y)
        .attr("stroke", "var(--ink)")
        .attr("stroke-width", 3);
    pin.style.left = (x + dx) / 8 + "%";
    pin.style.top = y / 4.55 + "%";
    pin.onclick = () => {
      hideTip();
      choose(pin.getAttribute("aria-pressed") === "true" ? "Any" : u);
    };
    el("map").append(pin);
    return pin;
  });
  const defaults = new Map(
    Array.from(
      el("filters").querySelectorAll("select,input[type=number]"),
      (field) => [field, field.value],
    ),
  );
  function showFilters() {
    const active = el("active");
    active.replaceChildren();
    for (const [field, initial] of defaults) {
      if (field.value === initial) continue;
      const chip = document.createElement("button");
      const label = field.labels[0].firstChild.textContent;
      chip.textContent = label + " · " + (field.value || "Missing") + " ×";
      chip.setAttribute("aria-label", "Remove " + label + " filter");
      chip.onclick = () => {
        field.value = initial;
        explore();
        save();
        field.focus();
      };
      active.append(chip);
    }
    const count = active.childElementCount;
    el("reset").textContent = count
      ? "Reset filters (" + count + ")"
      : "Reset filters";
    el("reset").disabled = !count;
  }
  for (const [num, slider] of [
    ["start", "near"],
    ["end", "far"],
  ]) {
    const field = el(num);
    field.min = min;
    field.max = max;
    field.onchange = () => {
      if (!field.value) field.value = field.defaultValue;
      field.value = Math.max(min, Math.min(max, +field.value));
      if (+val("start") > +val("end"))
        field.value = val(num === "start" ? "end" : "start");
      explore();
      save();
    };
    el(slider).setAttribute(
      "aria-label",
      (num === "start" ? "Minimum" : "Maximum") + " distance in miles",
    );
  }
  let sort = 1,
    dir = -1;
  function explore(id) {
    if (id === "town") el("uni").value = "Any";
    if (id === "uni") el("town").value = "Any";
    const lo = el("start"),
      hi = el("end");
    if (id === "near") lo.value = Math.min(+val(id), +hi.value);
    if (id === "far") hi.value = Math.max(+val(id), +lo.value);
    for (const [handle, field] of [
      [el("near"), lo],
      [el("far"), hi],
    ]) {
      // Keep sub-tenth precision for typed ranges.
      handle.step = Number.isInteger(+field.value * 10) ? "0.1" : "any";
      handle.value = field.value || field.defaultValue;
    }
    showFilters();
    const pos = (k) => (100 * (+val(k) - min)) / (max - min) + "%";
    document.querySelector(".rail").style.background =
      `linear-gradient(to right,var(--line) ${pos("near")},var(--accent) ${pos("near")} ${pos("far")},var(--line) ${pos("far")})`;
    const u = val("uni"),
      c = val("town");
    const selectedCity = city(raw, c);
    markers.forEach((p, i) => {
      const selected =
        u === campuses[i] || selectedCity.some((r) => r.u === campuses[i]);
      p.classList.toggle("active", selected);
      p.setAttribute("aria-pressed", String(selected));
      p.textContent = selected ? "✓" : "";
    });
    el("location").textContent =
      [u, c].filter((x) => x !== "Any").join(" · ") || "All campus areas";
    const places = el("places");
    places.replaceChildren();
    map.selectAll("circle").remove();
    if (u !== "Any")
      for (const name of new Set(camp(raw, u).map((r) => r.c))) {
        const b = document.createElement("button");
        b.textContent = name;
        b.setAttribute("aria-pressed", String(name === c));
        b.onclick = () => {
          choose(u, name === c ? "Any" : name);
          Array.from(places.children)
            .find((e) => e.textContent === name)
            ?.focus();
        };
        b.classList.toggle("active", name === c);
        places.append(b);
        const [x, y] = project(centers.get(name));
        map.append("circle").attr("cx", x).attr("cy", y).attr("r", 16);
      }
    const match = (s, x) => s === "Any" || s === String(x);
    const y = val("year"),
      bed = val("bed"),
      f = val("feature"),
      low = +val("low"),
      high = +val("high");
    const bad =
      ["low", "high", "start", "end"].some((k) => !val(k)) ||
      low > high ||
      +lo.value > +hi.value;
    const a = bad
      ? []
      : rows.filter(
          (r) =>
            match(u, r.u) &&
            match(c, r.c) &&
            match(y, r.y) &&
            match(bed, r.b) &&
            match(f, r.f) &&
            r.p >= low &&
            r.p <= high &&
            r.l >= +lo.value &&
            r.l <= +hi.value,
        );
    el("stats").innerHTML =
      [
        ["Median sale price", money(med(a))],
        ["Qualifying sales", fmt(a.length)],
        ["Median days on market", days(a) ?? "—"],
      ]
        .map(
          ([label, x]) =>
            '<div class="card">' + label + "<strong>" + x + "</strong></div>",
        )
        .join("") +
      (a.length
        ? ""
        : '<p class="wide">' +
          (bad
            ? "Enter both limits for each range. Minimum must be at or below maximum."
            : "No sales match these filters. Remove a filter above or widen the price or distance range.") +
          "</p>");
    const list = d3
      .rollups(
        a,
        (g) => [med(g), g.length],
        (r) => r.c,
      )
      .map(([k, v]) => [k, ...v])
      .sort((a, b) => dir * d3.ascending(a[sort], b[sort]));
    el("results").innerHTML =
      "<table><thead><tr>" +
      ["City", "Median price", "Sales"]
        .map(
          (x, i) =>
            `<th scope="col" ${sort === i ? 'aria-sort="' + (dir === 1 ? "ascending" : "descending") + '"' : ""}><button>${x}<svg aria-hidden="true" width="16" height="18" viewBox="0 0 16 18"><path opacity="${sort !== i || dir === 1 ? 1 : 0.18}" d="M3 8L8 2L13 8Z"/><path opacity="${sort !== i || dir === -1 ? 1 : 0.18}" d="M3 10L8 16L13 10Z"/></svg></button></th>`,
        )
        .join("") +
      "</tr></thead><tbody>" +
      list
        .map(
          ([k, v, n]) =>
            `<tr><td>${k}</td><td>${money(v)}</td><td>${fmt(n)}</td></tr>`,
        )
        .join("") +
      "</tbody></table>";
    if (!list.length)
      el("results").querySelector("tbody").innerHTML =
        '<tr><td colspan="3">No city results. Check your ranges or clear the active filters.</td></tr>';
    el("results")
      .querySelectorAll("button")
      .forEach(
        (b, i) =>
          (b.onclick = () => {
            dir = sort === i ? -dir : 1;
            sort = i;
            explore();
            el("results")
              .querySelectorAll("button")
              [i].focus({ preventScroll: true });
          }),
      );
  }
  bind(el("filters"), explore);
  el("reset").onclick = () => {
    for (const [field, initial] of defaults) field.value = initial;
    explore();
    save();
    el("town").focus({ preventScroll: true });
  };
  const pair = el("pair");
  pair.innerHTML = ["left", "right"]
    .map(
      (id, i) =>
        `<div class="card">${select(id, i ? "Second city" : "First city", cities, i ? "Madison, WI" : cities[0])}<div class="metrics"></div></div>`,
    )
    .join("");
  bind(pair, () => {
    const names = [val("left"), val("right")];
    const metrics = names.map((name) => {
      const group = city(rows, name);
      return [med(group), group.length, days(group)];
    });
    const labels = [
      "Median sale price",
      "Qualifying sales",
      "Median days on market",
    ];
    pair.querySelectorAll(".metrics").forEach((box, i) => {
      box.innerHTML = metrics[i]
        .map((v, j) => {
          const scale = Math.max(...metrics.map((m) => m[j]));
          return `<div>${labels[j]}<strong>${j === 0 ? money(v) : fmt(v)}</strong><div class="track"><i style="--size:${(100 * v) / scale}%"></i></div></div>`;
        })
        .join("");
    });
    const delta = metrics[0][0] - metrics[1][0];
    el("difference").textContent =
      names[0] === names[1]
        ? "Choose two different cities to compare markets."
        : delta
          ? names[delta > 0 ? 0 : 1] +
            " has a " +
            money(Math.abs(delta)) +
            " higher median sale price."
          : "Both cities have the same median price.";
  });
  const months =
    "January February March April May June July August September October November December".split(
      " ",
    );
  const extreme = (a, unit, low = false) => {
    const v = (low ? d3.min : d3.max)(a, (r) => r[1]);
    return v == null
      ? "No qualifying sales. Try fewer bedrooms or a wider valid price range"
      : a
          .filter((r) => r[1] === v)
          .map((r) => r[0])
          .join(" and ") +
          " (" +
          unit(v) +
          ")";
  };
  const day = (x) => x + " days",
    count = (x) => fmt(x) + " sales";
  function chart(a, unit, type = "bar", lowest = false) {
    const best = (lowest ? d3.min : d3.max)(a, (r) => r[1]);
    const max = d3.max(a, (r) => (r[1] == null ? 0 : Math.abs(r[1]))) || 1;
    return (
      '<div class="' +
      type +
      '">' +
      a
        .map(
          ([k, v, n]) =>
            `<div class="row${v != null && v === best ? " leader" : ""}"><span>${k}</span><div class="track"><i class="${v < 0 ? "negative" : ""}" style="--size:${v == null ? 0 : (100 * Math.abs(v)) / max}%"></i></div><b>${v == null ? "—" : unit(v)}</b>${n == null ? "" : "<span>" + n + "</span>"}</div>`,
        )
        .join("") +
      "</div>"
    );
  }
  const desc = (a) => a.sort((x, y) => y[1] - x[1]);
  const captions = [
    null,
    ["Median sale price", "City", "Price (USD)", "Highest price"],
    ["Mean premium over median", "City", "Gap (%)", "Largest gap"],
    ["Mean sale price rankings", "City", "Rank · all → valid", "First place"],
    ["Median price change · 2024–2025", "Campus", "Change (%)", "Largest gain"],
    ["Time from listing to contract", "Campus", "Median days", "Fastest"],
    ["Annual tax burden", "Campus", "Tax / sale price (%)", "Highest burden"],
    [
      "Median price by bedroom selection",
      "City",
      "Price (USD)",
      "Lowest price",
    ],
    ["Time to contract within budget", "City", "Median days", "Fastest"],
    ["Monthly closings", "Month", "Sales", "Most sales"],
    ["Sales by distance to campus", "Distance (mi)", "Sales", "Most sales"],
  ];
  function question(i, title, controls, answer) {
    el("jump").insertAdjacentHTML("beforeend", `<a href="#q${i}">Q${i}</a>`);
    const box = document.createElement("article");
    box.id = "q" + i;
    box.className = "card";
    el("questions").append(box);
    box.innerHTML = `<h3><em>Q${i}</em> ${title}</h3><div class="controls grid">${controls}</div><div aria-live="polite"></div>`;
    box.insertAdjacentHTML(
      "beforeend",
      `<div class="question-links flex"><a href="#analysis">All questions ↑</a><a href="${i === 10 ? "#insights" : "#q" + (i + 1)}">${i === 10 ? "Insights" : "Q" + (i + 1)} →</a></div>`,
    );
    bind(box, () => {
      const [text, plot = ""] = answer();
      const [heading, category, metric, key] = captions[i];
      const result = box.querySelector("[aria-live]");
      result.innerHTML = '<p class="answer">' + text + "</p>";
      if (!plot) return;
      result.insertAdjacentHTML(
        "beforeend",
        `<figure><figcaption>${heading}<small>${category} · ${metric}</small></figcaption>${plot}</figure>`,
      );
      const leader = result.querySelector(".leader");
      if (leader)
        result
          .querySelector("figcaption")
          .insertAdjacentHTML("beforeend", `<span>${key}</span>`);
      const points = result.querySelectorAll(".row");
      points.forEach((row, index) => {
        row.tabIndex = index === 0 ? 0 : -1;
        row.setAttribute("role", "group");
        row.onkeydown = (e) => {
          const next = {
            ArrowDown: index + 1,
            ArrowRight: index + 1,
            ArrowUp: index - 1,
            ArrowLeft: index - 1,
            Home: 0,
            End: points.length - 1,
          }[e.key];
          if (next == null) return;
          e.preventDefault();
          if (!points[next]) return;
          row.tabIndex = -1;
          points[next].tabIndex = 0;
          points[next].focus();
        };
        const detail = row.querySelector("span:last-child")?.textContent;
        const tip = [
          row.firstChild.textContent,
          metric + " · " + row.querySelector("b").textContent,
          detail,
        ]
          .filter(Boolean)
          .join("\n");
        row.setAttribute("aria-label", tip);
        row.onfocus = row.onmouseenter = row.onclick = () => showTip(row, tip);
        row.onblur = row.onmouseleave = hideTip;
      });
    });
  }
  const citiesBy = (a, fn) =>
    cities.map((c) => {
      const g = city(a, c);
      return [c, fn(g), count(g.length)];
    });
  const q1 = desc(citiesBy(rows, med));
  question(1, "Which city has the highest median sale price?", "", () => [
    "Highest median · " + extreme(q1, money),
    chart(q1, money),
  ]);
  const gaps = desc(
    cities.map((c) => {
      const a = city(raw, c);
      return [
        c,
        ((mean(a) - med(a)) * 100) / med(a),
        money(mean(a)) + " mean · " + money(med(a)) + " median",
      ];
    }),
  );
  const ath = city(raw, gaps[0][0]),
    peak = d3.max(ath, price),
    without = ath.filter((r) => r.p !== peak);
  question(2, "Where is the mean furthest above the median?", "", () => [
    `Largest gap · ${extreme(gaps, pct)}. Across all prices, the ${money(peak)} sale pulls the mean up to ${money(mean(ath))}. Excluding that one sale brings it to ${money(mean(without))}. The median is ${money(med(ath))}.`,
    chart(gaps, pct),
  ]);
  const rank = (a) => {
    const list = desc(citiesBy(a, mean));
    return new Map(
      list.map(([c, v]) => [c, list.findIndex((r) => r[1] === v) + 1]),
    );
  };
  const before = rank(raw),
    after = rank(rows);
  const shifts = Array.from(before, ([c, r]) => [c, r, after.get(c)]);
  question(
    3,
    "How does screening prices change mean price rankings?",
    "",
    () => [
      shifts
        .filter(([c, r, s]) => r !== s)
        .map(
          ([c, r, s]) =>
            c +
            " " +
            (s < r ? "rises " : "falls ") +
            Math.abs(s - r) +
            " (" +
            r +
            " → " +
            s +
            ")",
        )
        .join(". ") + ". All other ranks hold.",
      "<p>All prices → valid prices · #1 is the highest mean</p>" +
        shifts
          .map(
            ([c, r, s]) =>
              `<div class="row${r === 1 || s === 1 ? " leader" : ""}"><span>${c}</span><svg viewBox="0 0 200 20"><line x1="${r * 10}" y1="5" x2="${s * 10}" y2="15" stroke="currentColor" stroke-width="2"/><circle cx="${r * 10}" cy="5" r="4"/><circle cx="${s * 10}" cy="15" r="4" fill="currentColor"/></svg><b>#${r} → #${s}</b></div>`,
          )
          .join(""),
    ],
  );
  const areas = campuses.map((u) => [u, camp(rows, u)]);
  const growth = desc(
    areas.map(([u, a]) => {
      const [x, y] = ["2024", "2025"].map((y) =>
        med(a.filter((r) => r.y === y)),
      );
      return [u, (100 * (y - x)) / x, money(x) + " → " + money(y)];
    }),
  );
  question(4, "How did campus medians change from 2024 to 2025?", "", () => [
    "Largest increase · " +
      extreme(growth, pct) +
      ". Declines · " +
      growth
        .filter((r) => r[1] < 0)
        .map(([u, v]) => u + " (" + pct(v) + ")")
        .join(" and ") +
      ". Bars show magnitude, with declines in orange.",
    chart(growth, pct),
  ]);
  const speed = desc(areas.map(([u, a]) => [u, days(a)]));
  question(5, "Which campuses go under contract fastest?", "", () => [
    "Fastest · " +
      extreme(speed, day, true) +
      ". Slowest · " +
      extreme(speed, day),
    chart(speed, day, "bar", true),
  ]);
  const tax = desc(
    areas.map(([u, a]) => {
      const b = a.filter((r) => r.t > 0 && r.t < r.p / 10);
      return [u, (100 * d3.sum(b, (r) => r.t)) / d3.sum(b, price)];
    }),
  );
  question(6, "How much of sale value goes to annual property tax?", "", () => [
    "Highest burden · " +
      extreme(tax, pct) +
      ". Lowest · " +
      extreme(tax, pct, true),
    chart(tax, pct),
  ]);
  question(
    7,
    "Which city is cheapest for a given bedroom count?",
    select("exact", "Exact bedrooms", beds, 3),
    () => {
      const a = citiesBy(
        rows.filter((r) => r.b === +val("exact")),
        med,
      );
      return [
        "Lowest median · " + extreme(a, money, true),
        chart(a, money, "bar", true),
      ];
    },
  );
  question(
    8,
    "Where do homes go under contract fastest in this price range?",
    input("floor", "Min price ($)", 10000) +
      input("ceiling", "Max price ($)", 5000000),
    () => {
      if (!val("floor") || !val("ceiling") || +val("floor") > +val("ceiling"))
        return ["Enter both bounds with minimum ≤ maximum."];
      const a = citiesBy(
        rows.filter(
          (r) => r.d != null && r.p >= +val("floor") && r.p <= +val("ceiling"),
        ),
        days,
      );
      return [
        "Fastest median · " +
          extreme(a, day, true) +
          ". Counts require both dates.",
        chart(a, day, "bar", true),
      ];
    },
  );
  question(
    9,
    "Which month has the most closings?",
    select("market", "City", cities) + select("period", "Year", years, "2025"),
    () => {
      const a = city(raw, val("market")).filter((r) => r.y === val("period"));
      const totals = months.map((m, i) => [
        m,
        a.filter((r) => +r.m === i + 1).length,
      ]);
      return [
        (a.length ? "Busiest · " : "No closings recorded. All months tie · ") +
          extreme(totals, count) +
          ". All prices included.",
        chart(totals, fmt, "columns"),
      ];
    },
  );
  question(
    10,
    "How close to campus can this budget buy?",
    select("area", "Campus area", campuses, "Purdue University") +
      input("budget", "Max price ($)", 400000) +
      select("least", "Minimum bedrooms", beds, 3),
    () => {
      if (!val("budget"))
        return ["Enter a maximum budget to see distance and qualifying sales."];
      const a = camp(rows, val("area")).filter(
        (r) => r.p <= +val("budget") && r.b >= +val("least") && r.l != null,
      );
      if (!a.length)
        return [
          "0 qualifying sales. Median unavailable. Raise the budget or reduce bedrooms.",
        ];
      const bins = d3
        .bin()
        .value((r) => r.l)
        .domain([0, Math.ceil(max)])
        .thresholds(d3.range(1, max))(a);
      return [
        `Median distance · ${fmt(d3.median(a, (r) => r.l))} miles across ${count(a.length)}. Sales by distance in miles, upper bounds excluded.`,
        chart(
          bins.map((b) => [b.x0 + "–" + b.x1, b.length]),
          fmt,
          "columns",
        ),
      ];
    },
  );
  el("story").innerHTML =
    `<h3><em>P1</em> How extreme prices affect city rankings</h3>
 <p>Of ${fmt(raw.length)} recorded sales, ${raw.filter((r) => r.p < 10000).length} fall below $10,000 and ${raw.filter((r) => r.p > 5000000).length} exceed $5 million. Removing these observations lowers the overall mean from ${money(mean(raw))} to ${money(mean(rows))}. The median stays at ${money(med(rows))}. A few extreme prices can move the total by millions while leaving the middle of the distribution untouched.</p>
 <table><caption>Athens sale prices before and after screening</caption><tr><th>Athens, GA</th><th>Mean</th><th>Median</th></tr>${[
   ["All prices", ath],
   ["Valid prices", city(rows, "Athens, GA")],
 ]
   .map(
     ([k, a]) =>
       `<tr><td>${k}</td><td>${money(mean(a))}</td><td>${money(med(a))}</td></tr>`,
   )
   .join("")}</table>
 <p>Athens illustrates why this matters for buyers comparing markets. Its highest recorded sale alone is ${money(peak)}. With every price included, Athens ranks #${before.get(gaps[0][0])} by mean price, ahead of Madison and State College. After screening, Athens slips to #${after.get(gaps[0][0])}, behind both. The unchanged Athens median gives a more stable picture of what a typical buyer paid. The data cannot establish whether the largest sale was a recording error or an unusual transaction.</p>
 <p>Timing comparisons have a different limitation. Of ${fmt(rows.length)} valid sales, only ${fmt(rows.filter((r) => r.d != null).length)} have both dates needed to measure time on market. Off-market transactions and new construction can lack listing dates. Counting those blanks as immediate contracts would make cities with more missing records look faster. Compare the qualifying counts alongside the medians before drawing conclusions about demand.</p>`;
  // Keep native select interactions while allowing the visible label to wrap.
  document.querySelectorAll("select").forEach((select) => {
    const field = document.createElement("span");
    field.className = "choice";
    const label = document.createElement("span");
    label.setAttribute("aria-hidden", "true");
    select.before(field);
    field.append(select, label);
    const sync = () => (label.textContent = select.value);
    sync();
    document.addEventListener("input", sync);
    document.addEventListener("click", sync);
  });
  markSection();
  if (location.hash) el(location.hash.slice(1))?.scrollIntoView();
}
const tooltip = document.createElement("div");
tooltip.id = "chart-tip";
tooltip.hidden = true;
document.body.append(tooltip);
function hideTip() {
  tooltip.hidden = true;
}
function showTip(row, text) {
  tooltip.textContent = text;
  tooltip.hidden = false;
  const rect = row.getBoundingClientRect();
  tooltip.style.left =
    Math.max(
      8,
      Math.min(
        innerWidth - tooltip.offsetWidth - 8,
        rect.left + rect.width / 2 - tooltip.offsetWidth / 2,
      ),
    ) + "px";
  tooltip.style.top =
    (rect.top >
    tooltip.offsetHeight + document.querySelector("header").offsetHeight + 10
      ? rect.top - tooltip.offsetHeight - 6
      : rect.bottom + 6) + "px";
}
window.addEventListener("scroll", () => {
  const point = document.activeElement;
  if (
    point?.matches(".row:focus-visible, #map button:focus-visible") &&
    !tooltip.hidden
  ) {
    const rect = point.getBoundingClientRect();
    if (
      rect.top > document.querySelector("header").offsetHeight &&
      rect.bottom < innerHeight
    ) {
      showTip(point, tooltip.textContent);
      return;
    }
  }
  hideTip();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") hideTip();
});
document.addEventListener("pointerdown", hideTip);
const nav = document.querySelectorAll("nav a");
function markSection() {
  const active =
    Array.from(nav)
      .filter((a) => el(a.hash.slice(1)).getBoundingClientRect().top <= 130)
      .pop() || nav[0];
  nav.forEach((a) => {
    a.classList.toggle("current", a === active);
    if (a === active) a.setAttribute("aria-current", "location");
    else a.removeAttribute("aria-current");
  });
}
window.addEventListener("scroll", markSection);
el("theme").onclick = () => {
  const dark = document.body.classList.toggle("dark");
  el("theme").setAttribute("aria-pressed", String(dark));
  el("theme").textContent = dark ? "☀" : "☾";
  try {
    localStorage.dark = dark;
  } catch {
    /* Storage can be disabled. */
  }
};
try {
  if (localStorage.dark === "true") el("theme").click();
} catch {
  /* Keep the default theme. */
}
el("retry").onclick = () => location.reload();
Promise.all([
  d3.text("data/college_town_home_sales.csv"),
  d3.json("assets/states-10m.json"),
])
  .then(([csv, atlas]) => build(parse(csv), atlas))
  .catch((e) => {
    el("intro").textContent =
      "Sales or map data could not load. Check your connection and retry.";
    el("retry").hidden = false;
    console.error(e);
  })
  .finally(() => {
    el("loading").hidden = true;
  });
