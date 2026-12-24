// Jalali conversion using the jalaali-js break-year algorithm.
// Months and days are 1-based.
const jpBreaks = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181,
  1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178
];

function jpMarch(jy) {
  if (!Number.isInteger(jy) || jy < jpBreaks[0] || jy >= 3178) {
    throw new RangeError("Unsupported Jalali year");
  }

  const div = (a, b) => Math.trunc(a / b);
  const gy = jy + 621;
  let leapJ = -14;
  let prev = jpBreaks[0];
  let jump;

  for (let i = 1; i < jpBreaks.length; i++) {
    const next = jpBreaks[i];
    jump = next - prev;
    if (jy < next) break;
    leapJ += div(jump, 33) * 8 + div(jump % 33, 4);
    prev = next;
  }

  const n = jy - prev;
  leapJ += div(n, 33) * 8 + div((n % 33) + 3, 4);
  if (jump % 33 === 4 && jump - n === 4) leapJ++;

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  return 20 + leapJ - leapG;
}

function jpG2D(gy, gm, gd) {
  const div = (a, b) => Math.trunc(a / b);
  const y = gy + div(gm - 8, 6);
  return div((y + 100100) * 1461, 4)
    + div(153 * ((gm + 9) % 12) + 2, 5)
    + gd - 34840408
    - div(div(y + 100100, 100) * 3, 4) + 752;
}

function jpD2G(jdn) {
  const div = (a, b) => Math.trunc(a / b);
  let j = 4 * jdn + 139361631;
  j += div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(j % 1461, 4) * 5 + 308;
  const gd = div(i % 153, 5) + 1;
  const gm = (div(i, 153) % 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return [gy, gm, gd];
}

function j2g(jy, jm, jd) {
  const start = jpG2D(jy + 621, 3, jpMarch(jy));
  return jpD2G(start + (jm - 1) * 31 - Math.max(jm - 7, 0) + jd - 1);
}

function g2j(gy, gm, gd) {
  const jdn = jpG2D(gy, gm, gd);
  let jy = gy - 621;
  let offset = jdn - jpG2D(gy, 3, jpMarch(jy));
  if (offset < 0) {
    jy--;
    offset = jdn - jpG2D(gy - 1, 3, jpMarch(jy));
  }
  if (offset < 186) {
    return [jy, 1 + Math.floor(offset / 31), 1 + offset % 31];
  }
  offset -= 186;
  return [jy, 7 + Math.floor(offset / 30), 1 + offset % 30];
}

function jalaliPicker(input, { allowEmpty = false } = {}) {
  const months = [
    "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
    "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"
  ];
  const firstYear = 1395, lastYear = 1415;
  const digits = n => n.toLocaleString("fa-IR", { useGrouping: false });

  input.type = "hidden";
  const span = document.createElement("span");
  span.className = "jpick";
  span.dir = "rtl";
  span.lang = "fa";
  input.after(span);

  function makeSelect(label) {
    const select = document.createElement("select");
    select.setAttribute("aria-label", label);
    if (allowEmpty) select.add(new Option("—", ""));
    span.append(select);
    return select;
  }

  const day = makeSelect("روز");
  const month = makeSelect("ماه");
  const year = makeSelect("سال");
  months.forEach((name, i) => month.add(new Option(name, String(i + 1))));
  for (let y = firstYear; y <= lastYear; y++) {
    year.add(new Option(digits(y), String(y)));
  }

  function updateDays(wanted) {
    const m = Number(month.value), y = Number(year.value);
    let count = 31;
    if (m >= 7) count = 30;
    if (m === 12 && y) {
      const [ry, rm, rd] = g2j(...j2g(y, 12, 30));
      count = ry === y && rm === 12 && rd === 30 ? 30 : 29;
    }

    day.options.length = allowEmpty ? 1 : 0;
    for (let d = 1; d <= count; d++) {
      day.add(new Option(digits(d), String(d)));
    }
    day.value = wanted ? String(Math.min(Number(wanted), count)) : "";
  }

  function writeValue() {
    if (!day.value || !month.value || !year.value) {
      input.value = "";
      return;
    }
    const [y, m, d] = j2g(+year.value, +month.value, +day.value);
    input.value = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }

  span.addEventListener("change", event => {
    if (event.target !== day) updateDays(day.value);
    writeValue();
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });

  input._sync = function () {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.value);
    if (match) {
      const [gy, gm, gd] = match.slice(1).map(Number);
      if (gy >= firstYear + 621 && gy <= lastYear + 622) {
        const [y, m, d] = g2j(gy, gm, gd);
        const back = j2g(y, m, d);
        if (y >= firstYear && y <= lastYear &&
            back[0] === gy && back[1] === gm && back[2] === gd) {
          year.value = String(y);
          month.value = String(m);
          updateDays(d);
          return;
        }
      }
    }

    // Empty or unrepresentable value: clear, or use the first selectable date.
    year.value = allowEmpty ? "" : String(firstYear);
    month.value = allowEmpty ? "" : "1";
    updateDays(allowEmpty ? "" : 1);
    writeValue();
  };

  input._sync();
  return span;
}

