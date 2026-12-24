"""حساب دنگ — Shared expenses calculator (Flask + SQLite)."""
import os, sqlite3, time, uuid
from fractions import Fraction
from flask import Flask, g, jsonify, request, render_template, abort, send_file
import re
from io import BytesIO
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

BASE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("DB_PATH", os.path.join(BASE, "data.sqlite3"))
app = Flask(__name__)

SCHEMA = """
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS groups_ (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES groups_(id) ON DELETE CASCADE,
  name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES groups_(id) ON DELETE CASCADE,
  title TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0),
  payer_id TEXT NOT NULL REFERENCES people(id), date TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS shares (
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id), amount INTEGER NOT NULL,
  PRIMARY KEY (expense_id, person_id));
CREATE TABLE IF NOT EXISTS settlements (
  id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES groups_(id) ON DELETE CASCADE,
  from_id TEXT NOT NULL REFERENCES people(id), to_id TEXT NOT NULL REFERENCES people(id),
  amount INTEGER NOT NULL CHECK(amount > 0), date TEXT NOT NULL, created_at INTEGER NOT NULL);
"""

def db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
    return g.db

@app.teardown_appcontext
def close_db(_):
    d = g.pop("db", None)
    if d: d.close()

def pick_unit(amount, n):
    """Largest rounding unit (1000, 100, 10, 1) that still gives everyone a share."""
    return 1  # no rounding: balances are computed exactly (see compute)

def equal_split(amount, ids, payer=None):
    """Equal shares rounded to a sensible unit (1,000 toman for normal amounts).
    Leftover units go to the payer first, then the others; any remainder below
    the unit also goes to the payer, so nobody gets odd 1-toman shares."""
    n = len(ids)
    unit = pick_unit(amount, n)
    units, sub = divmod(amount, unit)
    base, rest = divmod(units, n)
    order = ([payer] if payer in ids else []) + [p for p in ids if p != payer]
    out = {pid: base * unit for pid in ids}
    for pid in order[:rest]:
        out[pid] += unit
    if sub:
        out[order[0]] += sub
    return [(pid, out[pid]) for pid in ids]

def init_db():
    con = sqlite3.connect(DB_PATH)
    con.executescript(SCHEMA)
    if not con.execute("SELECT 1 FROM groups_").fetchone():
        con.execute("INSERT INTO groups_ VALUES ('default', 'گروه من')")
    # re-split existing expenses with the rounding rule
    for eid, amount, payer in con.execute("SELECT id, amount, payer_id FROM expenses").fetchall():
        ids = [r[0] for r in con.execute("SELECT person_id FROM shares WHERE expense_id=? ORDER BY rowid", (eid,))]
        if not ids: continue
        new = equal_split(amount, ids, payer)
        con.execute("DELETE FROM shares WHERE expense_id=?", (eid,))
        con.executemany("INSERT INTO shares VALUES (?,?,?)", [(eid, p, a) for p, a in new])
    con.commit(); con.close()

def nid(p): return f"{p}-{uuid.uuid4().hex[:12]}"
def err(msg, code=400): return jsonify({"error": msg}), code
def body(): return request.get_json(force=True, silent=True) or {}
def clean(s): return (s or "").strip()

def apportion(values):
    """Round to whole tomans with largest remainder so the rounded total stays exact."""
    rounded = {pid: int(v // 1) for pid, v in values.items()}
    remaining = round(sum(values.values(), Fraction(0))) - sum(rounded.values())
    ranked = sorted(values, key=lambda pid: values[pid] - rounded[pid], reverse=True)
    for pid in ranked[:max(remaining, 0)]:
        rounded[pid] += 1
    return rounded

def compute(gid):
    d = db()
    people = [dict(r) for r in d.execute("SELECT * FROM people WHERE group_id=? ORDER BY rowid", (gid,))]
    bal = {p["id"]: {"paid": Fraction(0), "share": Fraction(0), "sent": 0, "received": 0} for p in people}
    expenses = []
    for e in d.execute("SELECT * FROM expenses WHERE group_id=? ORDER BY date DESC, created_at DESC", (gid,)):
        e = dict(e)
        e["shares"] = [dict(s) for s in d.execute("SELECT person_id, amount FROM shares WHERE expense_id=?", (e["id"],))]
        bal[e["payer_id"]]["paid"] += e["amount"]
        # exact equal share (no per-expense rounding, so totals never drift)
        each = Fraction(e["amount"], len(e["shares"])) if e["shares"] else Fraction(0)
        for s in e["shares"]:
            bal[s["person_id"]]["share"] += each
        expenses.append(e)
    settlements = [dict(r) for r in d.execute("SELECT * FROM settlements WHERE group_id=? ORDER BY date DESC, created_at DESC", (gid,))]
    for s in settlements:
        bal[s["from_id"]]["sent"] += s["amount"]; bal[s["to_id"]]["received"] += s["amount"]
    net = {pid: b["paid"] - b["share"] + b["sent"] - b["received"] for pid, b in bal.items()}
    # greedy minimal transfers on exact values, rounded only at the end
    debt = sorted([[pid, -v] for pid, v in net.items() if v < 0], key=lambda x: -x[1])
    cred = sorted([[pid, v] for pid, v in net.items() if v > 0], key=lambda x: -x[1])
    transfers, i, j = [], 0, 0
    while i < len(debt) and j < len(cred):
        amt = min(debt[i][1], cred[j][1])
        if round(amt) > 0: transfers.append({"from_id": debt[i][0], "to_id": cred[j][0], "amount": round(amt)})
        debt[i][1] -= amt; cred[j][1] -= amt
        if debt[i][1] == 0: i += 1
        if cred[j][1] == 0: j += 1
    # display: whole tomans that add up; net follows the remaining transfers,
    # so leftover fractions under 1 toman never show as a debt
    paid = apportion({pid: b["paid"] for pid, b in bal.items()})
    share = apportion({pid: b["share"] for pid, b in bal.items()})
    for pid, b in bal.items():
        b["paid"], b["share"], b["net"] = paid[pid], share[pid], 0
    for t in transfers:
        bal[t["to_id"]]["net"] += t["amount"]; bal[t["from_id"]]["net"] -= t["amount"]
    total = sum(e["amount"] for e in expenses)
    return {"people": people, "expenses": expenses, "settlements": settlements,
            "balances": bal, "transfers": transfers, "total": total}

@app.get("/")
def index(): return render_template("index.html")

@app.get("/api/report")
def report():
    rows = db().execute("""
        SELECT e.id, e.group_id, g.name AS group_name, e.title, e.amount,
               e.date, payer.name AS payer_name, member.name AS share_name
        FROM expenses AS e
        JOIN groups_ AS g ON g.id = e.group_id
        JOIN people AS payer ON payer.id = e.payer_id
        LEFT JOIN shares AS s ON s.expense_id = e.id
        LEFT JOIN people AS member ON member.id = s.person_id
        ORDER BY e.date DESC, e.id DESC, member.name, member.id
    """)
    expenses = {}
    for row in rows:
        eid = row["id"]
        if eid not in expenses:
            expenses[eid] = {k: row[k] for k in row.keys() if k != "share_name"}
            expenses[eid]["shares"] = []
        if row["share_name"] is not None:
            expenses[eid]["shares"].append({"name": row["share_name"]})

    for e in expenses.values():
        for s in e["shares"]:
            s["share"] = e["amount"] / len(e["shares"])
    return jsonify(list(expenses.values()))

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
INVALID_SHEET_CHARS = re.compile(r"[\[\]:*?/\\]")
INVALID_XML_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")


def validate_text(value, max_length=None):
    if (
        not isinstance(value, str)
        or (max_length is not None and len(value) > max_length)
        or INVALID_XML_CHARS.search(value)
    ):
        abort(400, description="Invalid text value.")
    return value


def sheet_name(raw_name, used):
    base = INVALID_SHEET_CHARS.sub("", validate_text(raw_name)).strip() or "Sheet"
    name = base[:31]
    index = 2
    while name.casefold() in used:
        suffix = f" ({index})"
        name = base[: 31 - len(suffix)] + suffix
        index += 1
    used.add(name.casefold())
    return name


@app.post("/api/report.xlsx")
def report_xlsx():
    data = request.get_json()
    if not isinstance(data, dict):
        abort(400, description="Expected a JSON object.")
    title = validate_text(data.get("title"))
    sheets = data.get("sheets")
    if not isinstance(sheets, list) or not sheets:
        abort(400, description="Expected a nonempty sheets array.")

    workbook = Workbook()
    workbook.remove(workbook.active)
    workbook.properties.title = title
    used_names = set()
    header_font = Font(bold=True)
    header_fill = PatternFill(fill_type="solid", fgColor="FFD9D9D9")

    for spec in sheets:
        if not isinstance(spec, dict):
            abort(400, description="Expected a sheet object.")
        headers, rows = spec.get("headers"), spec.get("rows")
        if not isinstance(headers, list) or len(headers) > 16384:
            abort(400, description="Invalid headers array.")
        if not isinstance(rows, list) or len(rows) > 1048575:
            abort(400, description="Invalid rows array.")

        ws = workbook.create_sheet(sheet_name(spec.get("name"), used_names))
        ws.sheet_view.rightToLeft = True
        ws.freeze_panes = "A2"
        widths = {}

        def write_row(row_number, values, is_header=False):
            if not isinstance(values, list) or len(values) > 16384:
                abort(400, description="Invalid worksheet row.")
            for col, value in enumerate(values, 1):
                cell = ws.cell(row_number, col)
                if isinstance(value, str):
                    cell.value = validate_text(value, 32767)
                    cell.data_type = "s"  # Keep formula-like input as literal text.
                    width = max(map(len, value.splitlines()), default=0)
                elif not is_header and type(value) in (int, float):
                    if not -1.7976931348623157e308 <= value <= 1.7976931348623157e308:
                        abort(400, description="Number outside the supported range.")
                    cell.value = value
                    cell.number_format = "#,##0"
                    width = len(format(value, ",.0f"))
                else:
                    abort(400, description="Invalid worksheet cell value.")
                if is_header:
                    cell.font = header_font
                    cell.fill = header_fill
                widths[col] = max(widths.get(col, 10), min(50, width + 2))

        write_row(1, headers, is_header=True)
        for row_number, row in enumerate(rows, 2):
            write_row(row_number, row)
        for col, width in widths.items():
            ws.column_dimensions[get_column_letter(col)].width = width

    output = BytesIO()
    workbook.save(output)
    output.seek(0)
    return send_file(
        output,
        as_attachment=True,
        download_name="report.xlsx",
        mimetype=XLSX_MIME,
    )


@app.get("/api/groups")
def groups(): return jsonify([dict(r) for r in db().execute("SELECT * FROM groups_ ORDER BY rowid")])

@app.post("/api/groups")
def add_group():
    name = clean(body().get("name"))
    if not name: return err("نام گروه لازم است")
    gid = nid("g"); db().execute("INSERT INTO groups_ VALUES (?,?)", (gid, name)); db().commit()
    return jsonify({"id": gid, "name": name})

@app.put("/api/groups/<gid>")
def rename_group(gid):
    name = clean(body().get("name"))
    if not name: return err("نام گروه لازم است")
    db().execute("UPDATE groups_ SET name=? WHERE id=?", (name, gid)); db().commit()
    return jsonify({"ok": True})

@app.delete("/api/groups/<gid>")
def delete_group(gid):
    d = db()
    if d.execute("SELECT COUNT(*) FROM groups_").fetchone()[0] <= 1:
        return err("آخرین گروه را نمی‌توان حذف کرد")
    for t in ("settlements", "expenses", "people"):
        if t == "expenses":
            d.execute("DELETE FROM shares WHERE expense_id IN (SELECT id FROM expenses WHERE group_id=?)", (gid,))
        d.execute(f"DELETE FROM {t} WHERE group_id=?", (gid,))
    d.execute("DELETE FROM groups_ WHERE id=?", (gid,)); d.commit()
    return jsonify({"ok": True})

@app.get("/api/groups/<gid>/state")
def state(gid): return jsonify(compute(gid))

@app.post("/api/groups/<gid>/people")
def add_person(gid):
    name = clean(body().get("name"))
    if not name: return err("نام لازم است")
    pid = nid("p"); db().execute("INSERT INTO people VALUES (?,?,?)", (pid, gid, name)); db().commit()
    return jsonify({"id": pid})

@app.put("/api/people/<pid>")
def rename_person(pid):
    name = clean(body().get("name"))
    if not name: return err("نام لازم است")
    db().execute("UPDATE people SET name=? WHERE id=?", (name, pid)); db().commit()
    return jsonify({"ok": True})

@app.delete("/api/people/<pid>")
def delete_person(pid):
    d = db()
    used = d.execute("""SELECT (SELECT COUNT(*) FROM expenses WHERE payer_id=:p)
        + (SELECT COUNT(*) FROM shares WHERE person_id=:p)
        + (SELECT COUNT(*) FROM settlements WHERE from_id=:p OR to_id=:p)""", {"p": pid}).fetchone()[0]
    if used: return err("این شخص در هزینه یا تسویه‌ای ثبت شده و قابل حذف نیست")
    d.execute("DELETE FROM people WHERE id=?", (pid,)); d.commit()
    return jsonify({"ok": True})

def save_expense(gid, eid=None):
    b = body(); d = db()
    title = clean(b.get("title"))
    try: amount = int(b.get("amount") or 0)
    except (TypeError, ValueError): amount = 0
    payer = b.get("payer_id"); date = clean(b.get("date")) or time.strftime("%Y-%m-%d")
    parts = [p for p in (b.get("participants") or []) if p]
    ids = {r[0] for r in d.execute("SELECT id FROM people WHERE group_id=?", (gid,))}
    if not title: return err("عنوان لازم است")
    if amount <= 0: return err("مبلغ باید بیشتر از صفر باشد")
    if payer not in ids: return err("پرداخت‌کننده نامعتبر است")
    if not parts or not set(parts) <= ids: return err("حداقل یک نفر سهیم انتخاب کنید")
    now = int(time.time() * 1000)
    if eid:
        d.execute("UPDATE expenses SET title=?, amount=?, payer_id=?, date=? WHERE id=? AND group_id=?",
                  (title, amount, payer, date, eid, gid))
        d.execute("DELETE FROM shares WHERE expense_id=?", (eid,))
    else:
        eid = nid("e")
        d.execute("INSERT INTO expenses VALUES (?,?,?,?,?,?,?)", (eid, gid, title, amount, payer, date, now))
    d.executemany("INSERT INTO shares VALUES (?,?,?)", [(eid, p, a) for p, a in equal_split(amount, parts, payer)])
    d.commit()
    return jsonify({"id": eid})

@app.post("/api/groups/<gid>/expenses")
def add_expense(gid): return save_expense(gid)

@app.put("/api/groups/<gid>/expenses/<eid>")
def edit_expense(gid, eid): return save_expense(gid, eid)

@app.delete("/api/expenses/<eid>")
def delete_expense(eid):
    d = db(); d.execute("DELETE FROM shares WHERE expense_id=?", (eid,))
    d.execute("DELETE FROM expenses WHERE id=?", (eid,)); d.commit()
    return jsonify({"ok": True})

@app.post("/api/groups/<gid>/settlements")
def add_settlement(gid):
    b = body(); d = db()
    ids = {r[0] for r in d.execute("SELECT id FROM people WHERE group_id=?", (gid,))}
    f, t = b.get("from_id"), b.get("to_id")
    try: amount = int(b.get("amount") or 0)
    except (TypeError, ValueError): amount = 0
    if f not in ids or t not in ids or f == t: return err("پرداخت‌کننده و دریافت‌کننده را درست انتخاب کنید")
    if amount <= 0: return err("مبلغ باید بیشتر از صفر باشد")
    sid = nid("s")
    d.execute("INSERT INTO settlements VALUES (?,?,?,?,?,?,?)",
              (sid, gid, f, t, amount, clean(b.get("date")) or time.strftime("%Y-%m-%d"), int(time.time()*1000)))
    d.commit(); return jsonify({"id": sid})

@app.delete("/api/settlements/<sid>")
def delete_settlement(sid):
    db().execute("DELETE FROM settlements WHERE id=?", (sid,)); db().commit()
    return jsonify({"ok": True})

init_db()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=True)
