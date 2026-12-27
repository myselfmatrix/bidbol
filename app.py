"""BidBol: a website for auctions, elections and votes.

Python handles pages, accounts and the database. Every bidding and voting
decision is made by the C code in core/core.c, called through engine.py.

Run it:  python app.py   then open http://localhost:5000
"""

import mimetypes
import os
import re
import secrets
import socket
import sqlite3
import time
from contextlib import contextmanager
from datetime import date
from functools import wraps
from pathlib import Path
from urllib.parse import urlencode

import segno
from flask import (
    Flask, abort, flash, g, get_flashed_messages, jsonify, redirect,
    render_template, request, session, url_for,
)
from markupsafe import Markup
from werkzeug.security import check_password_hash, generate_password_hash

import engine

SITE_NAME = "BidBol"
ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("DATA_DIR", ROOT / "data")).resolve()
DATABASE = DATA_DIR / "site.db"

MAX_RUPEES = 1_000_000_000
MAX_DAYS_AHEAD = 365
MAX_OPTIONS = 8
MAX_CANDIDATES = 20
MAX_MESSAGE = 200
FINAL_SECONDS = 20  # how long the final call lasts; a bid during it starts it again
POSTS = ["CR", "Monitor", "Representative"]
REACTIONS = {"fire": "🔥", "clap": "👏", "laugh": "😂", "wow": "😮", "heart": "❤️"}

BID_ERRORS = {
    engine.BID_NOT_STARTED: "Bidding has not opened yet.",
    engine.BID_CLOSED: "Bidding is over.",
    engine.BID_OWN_ITEM: "You cannot bid on your own item.",
    engine.BID_ALREADY_TOP: "You already have the highest bid.",
}

# Ready-made votes: name on the button, question, options.
VOTE_EXAMPLES = {
    "bunk": ("Mass bunk", "Mass bunk tomorrow?", ["I'm in", "I'm going to class"]),
    "day": ("Pick the day", "Which day works for everyone?", ["", "", ""]),  # calendar fields
    "food": ("Canteen order", "What should we order today?", ["Samosa", "Maggi", "Vada pav", "Cold coffee"]),
    "trip": ("Class trip", "Where should the class trip go?", ["Hills", "Beach", "Water park"]),
    "test": ("Move the test", "Should we ask to move the test?", ["Yes, move it", "No, keep the date"]),
}

# The first word of an address, /auction/3 or /vote/3, tells which table to use.
TABLES = {"auction": "auctions", "vote": "polls"}
TITLES = {"auction": "title", "vote": "question AS title"}
USES = {"auction": ("bids", "auction_id"), "vote": ("votes", "poll_id")}


def secret_key():
    # Kept beside the database on purpose: if a free host wipes the data
    # folder, old logins stop working instead of matching a new user's id.
    path = DATA_DIR / "secret.key"
    if not path.exists():
        path.write_text(secrets.token_hex(32))
    return path.read_text()


# Some Windows computers have the wrong type for .js, and browsers then refuse it.
mimetypes.add_type("text/javascript", ".js")

DATA_DIR.mkdir(parents=True, exist_ok=True)
app = Flask(__name__)
app.config.update(
    SECRET_KEY=secret_key(),
    MAX_CONTENT_LENGTH=64 * 1024,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("HTTPS_ONLY") == "1",
)


# ---------- Database ----------

def connect():
    db = sqlite3.connect(DATABASE, timeout=10, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def get_db():
    if "db" not in g:
        g.db = connect()
    return g.db


@app.teardown_appcontext
def close_db(_error):
    db = g.pop("db", None)
    if db is not None:
        db.close()


@contextmanager
def write_lock():
    """Everything inside is saved together, or not at all.

    Taking the lock before reading means that two people acting in the same
    moment are handled one after the other.
    """
    db = get_db()
    db.execute("BEGIN IMMEDIATE")
    g.now = int(time.time())  # waiting for the lock may have taken a while
    try:
        yield db
    except BaseException:
        db.execute("ROLLBACK")
        raise
    db.execute("COMMIT")


def create_tables():
    db = connect()
    # WAL is faster, but it does not work on a network disk, which some hosts use.
    mode = "DELETE" if os.environ.get("NETWORK_DISK") == "1" else "WAL"
    db.execute(f"PRAGMA journal_mode = {mode}")
    db.executescript((ROOT / "schema.sql").read_text(encoding="utf-8"))
    # Databases made by an older version of the site lack these columns.
    for table, column, kind in [
        ("polls", "post", "TEXT"),
        ("polls", "secret", "INTEGER NOT NULL DEFAULT 0"),
        ("options", "note", "TEXT NOT NULL DEFAULT ''"),
    ]:
        if column not in [row["name"] for row in db.execute(f"PRAGMA table_info({table})")]:
            db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")
    db.close()


create_tables()


# ---------- Helpers ----------

class FormError(Exception):
    """Something the user typed needs fixing. The message is shown to them."""


@app.before_request
def load_user():
    g.now = int(time.time())
    g.user = None
    if "user_id" in session:
        g.user = get_db().execute(
            "SELECT id, username FROM users WHERE id = ?", (session["user_id"],)
        ).fetchone()


def phase(item):
    if g.now < item["starts_at"]:
        return "upcoming"
    return "live" if g.now < item["ends_at"] else "ended"


def tone(item):
    """The colour of an item everywhere on the site."""
    if item["kind"] == "auction":
        return "gold"
    return "green" if item["post"] else "blue"


@app.context_processor
def template_values():
    return {
        "site_name": SITE_NAME, "user": g.get("user"), "now": g.get("now", 0),
        "phase": phase, "tone": tone, "faces": REACTIONS, "final_seconds": FINAL_SECONDS,
    }


@app.template_filter("rupees")
def rupees(amount):
    """Indian digit grouping: 1234567 -> ₹12,34,567"""
    digits = str(amount)
    head, tail = digits[:-3], digits[-3:]
    groups = []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return "₹" + ",".join(groups + [tail])


@app.template_filter("lang")
def lang_attribute(text):
    """Marks Hindi headings, which need taller lines than English ones."""
    return Markup('lang="hi"') if re.search("[\u0900-\u097f]", text) else ""


@app.template_global()
def calendar_link(item, link):
    """Opens Google Calendar with this auction or vote filled in."""
    first, last = (time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(item[key])) for key in ("starts_at", "ends_at"))
    return "https://calendar.google.com/calendar/render?" + urlencode(
        {"action": "TEMPLATE", "text": item["title"], "dates": f"{first}/{last}", "details": link})


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if g.user is None:
            page = re.match(r"/(auction|vote)/[0-9]+", request.path)
            if page:
                session["after_login"] = page[0]
            elif request.method == "GET":
                session["after_login"] = request.full_path
            flash("Log in first.")
            return redirect(url_for("login"))
        return view(*args, **kwargs)
    return wrapped


def text_field(name, label, longest, required=True):
    value = request.form.get(name, "").strip()
    if required and not value:
        raise FormError(f"{label} is empty.")
    if len(value) > longest:
        raise FormError(f"{label} can be at most {longest} characters.")
    return value


def number_field(name, label):
    try:
        value = int(request.form.get(name, ""))
    except ValueError:
        raise FormError(f"{label} must be a whole number.") from None
    if not 1 <= value <= MAX_RUPEES:
        raise FormError(f"{label} must be between ₹1 and {rupees(MAX_RUPEES)}.")
    return value


def schedule_fields():
    try:
        starts_at = int(request.form.get("starts_at", ""))
        ends_at = int(request.form.get("ends_at", ""))
    except ValueError:
        raise FormError("Pick a start and an end time.") from None
    starts_at = max(starts_at, g.now)  # a start in the past means "right now"
    if ends_at < starts_at + 60:
        raise FormError("The end must be at least a minute after the start.")
    if ends_at > g.now + MAX_DAYS_AHEAD * 86400:
        raise FormError("The end can be at most a year away.")
    return starts_at, ends_at


def readable_day(text):
    """A calendar date becomes "Sat, 2 Jan". Any other text stays as it is."""
    try:
        day = date.fromisoformat(text)
    except ValueError:
        return text
    return f"{day:%a}, {day.day} {day:%b}"


def share_details(path):
    """The link and QR code that let other people open this address."""
    name, _, port = request.host.partition(":")
    wifi_only = name in ("localhost", "127.0.0.1")
    if wifi_only:
        # "localhost" means a different machine on every phone, so use this
        # computer's Wi-Fi address. Connecting a UDP socket sends nothing.
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            try:
                probe.connect(("10.255.255.255", 1))
                name = probe.getsockname()[0]
            except OSError:
                pass  # no network: keep localhost
    scheme = "https" if app.config["SESSION_COOKIE_SECURE"] else request.scheme
    link = f"{scheme}://{name}{':' + port if port else ''}{path}"
    qr = segno.make(link, micro=False).svg_inline(omitsize=True, border=2, dark="#0f1f2a", light="#fff")
    return {"link": link, "qr": Markup(qr), "wifi_only": wifi_only}


# ---------- Reading auctions and votes ----------
# Table and column names below always come from the fixed lists at the top of
# this file. Anything typed by a user goes in through "?" or ":name".

def find(kind, item_id):
    row = get_db().execute(
        f"SELECT t.*, '{kind}' AS kind, t.{TITLES[kind]}, users.username AS owner"
        f" FROM {TABLES[kind]} t JOIN users ON users.id = t.owner_id WHERE t.id = ?", (item_id,)
    ).fetchone()
    return row or abort(404)


def find_own(kind, item_id):
    item = find(kind, item_id)
    if item["owner_id"] != g.user["id"]:
        abort(403)
    return item


def auction_state(item):
    rows = get_db().execute(
        "SELECT bids.*, users.username FROM bids JOIN users ON users.id = bids.user_id"
        " WHERE auction_id = ?", (item["id"],)
    ).fetchall()
    by_id = {row["id"]: row for row in rows}
    ranked = [by_id[i] for i in engine.rank_bids([(r["id"], r["amount"]) for r in rows])]
    top = ranked[0] if ranked else None
    highest = top["amount"] if top else 0
    winning = bool(top and g.user and top["user_id"] == g.user["id"])
    return {
        "bids": ranked,
        "total": len(ranked),
        "highest": highest,
        "minimum": engine.minimum_bid(item["start_price"], highest, item["increment"]),
        "top": top["username"] if top else None,
        "winning": winning,
        "can_bid": bool(g.user) and phase(item) == "live" and not winning and g.user["id"] != item["owner_id"],
    }


def vote_state(item):
    db = get_db()
    rows = db.execute(
        "SELECT label, note FROM options WHERE poll_id = ? ORDER BY position", (item["id"],)).fetchall()
    votes = {row["user_id"]: row["choice"] for row in db.execute(
        "SELECT user_id, choice FROM votes WHERE poll_id = ?", (item["id"],))}
    counts, percent, winner = engine.tally(list(votes.values()), len(rows))
    hidden = bool(item["secret"]) and phase(item) != "ended"
    if hidden:  # not even the page source may give the count away
        counts, percent, winner = [0] * len(rows), [0] * len(rows), engine.WINNER_NONE
    return {
        "options": [
            {"label": row["label"], "note": row["note"], "count": count, "percent": share}
            for row, count, share in zip(rows, counts, percent)],
        "total": len(votes),
        "winner": winner,
        "hidden": hidden,
        "my_choice": votes.get(g.user["id"]) if g.user else None,
        "standing": bool(item["post"] and g.user and g.user["username"] in [row["label"] for row in rows]),
    }


def page_state(kind, item_id):
    """Everything the page of one auction or vote shows."""
    db, item = get_db(), find(kind, item_id)
    messages = db.execute(
        "SELECT messages.*, users.username FROM messages JOIN users ON users.id = messages.user_id"
        " WHERE kind = ? AND item_id = ? ORDER BY messages.id DESC LIMIT 60", (kind, item_id)).fetchall()
    reactions = dict.fromkeys(REACTIONS, 0) | {row["name"]: row["total"] for row in db.execute(
        "SELECT name, total FROM reactions WHERE kind = ? AND item_id = ?", (kind, item_id))}
    return {
        "item": item, "messages": messages[::-1], "reactions": reactions,
        **(auction_state(item) if kind == "auction" else vote_state(item)),
    }


def list_items(auction_filter="1", vote_filter="1", values=None):
    """Auctions and votes for the lists, newest first."""
    db = get_db()
    # With MAX(), SQLite takes b.user_id from the row that has the highest bid.
    auctions = db.execute(
        "SELECT a.*, 'auction' AS kind, u.username AS owner, MAX(b.amount) AS highest,"
        " b.user_id AS top_user, COUNT(b.id) AS total"
        " FROM auctions a JOIN users u ON u.id = a.owner_id LEFT JOIN bids b ON b.auction_id = a.id"
        f" WHERE {auction_filter} GROUP BY a.id ORDER BY a.id DESC LIMIT 100", values or {}).fetchall()
    votes = [dict(row) for row in db.execute(
        "SELECT p.*, 'vote' AS kind, p.question AS title, u.username AS owner"
        " FROM polls p JOIN users u ON u.id = p.owner_id"
        f" WHERE {vote_filter} ORDER BY p.id DESC LIMIT 100", values or {})]

    options = {vote["id"]: [] for vote in votes}
    marks = ",".join("?" * len(options))
    for row in db.execute(
            "SELECT o.poll_id, o.label, COUNT(v.user_id) AS count FROM options o"
            " LEFT JOIN votes v ON v.poll_id = o.poll_id AND v.choice = o.position"
            f" WHERE o.poll_id IN ({marks}) GROUP BY o.poll_id, o.position", list(options)):
        options[row["poll_id"]].append(row)
    for vote in votes:
        rows = options[vote["id"]]
        percent, winner = engine.shares([row["count"] for row in rows])
        hidden = vote["secret"] and phase(vote) != "ended"
        vote.update(
            labels=[row["label"] for row in rows], total=sum(row["count"] for row in rows),
            shares=[] if hidden else percent, leader=None if hidden or winner < 0 else winner)
    return [*auctions, *votes]


# ---------- Home ----------

def class_records():
    """Numbers to beat, for the bottom of the home page. Only those that exist."""
    db = get_db()
    records = []
    sale = db.execute(
        "SELECT a.id, a.title, MAX(b.amount) AS best, u.username FROM bids b"
        " JOIN auctions a ON a.id = b.auction_id JOIN users u ON u.id = b.user_id"
        " WHERE a.ends_at <= ?", (g.now,)).fetchone()
    if sale["best"]:
        records.append(("Biggest sale", rupees(sale["best"]), f"{sale['title']}, won by {sale['username']}", "auction", sale["id"]))
    busy = db.execute(
        "SELECT a.id, a.title, COUNT(*) AS best FROM bids b JOIN auctions a ON a.id = b.auction_id"
        " GROUP BY a.id ORDER BY best DESC LIMIT 1").fetchone()
    if busy:
        records.append(("Most bids", busy["best"], busy["title"], "auction", busy["id"]))
    turnout = db.execute(
        "SELECT p.id, p.question, COUNT(*) AS best FROM votes v JOIN polls p ON p.id = v.poll_id"
        " GROUP BY p.id ORDER BY best DESC LIMIT 1").fetchone()
    if turnout:
        records.append(("Most votes", turnout["best"], turnout["question"], "vote", turnout["id"]))
    return records


def home_state():
    groups = {"live": [], "upcoming": [], "ended": []}
    for item in list_items():
        groups[phase(item)].append(item)
    groups["live"].sort(key=lambda item: item["ends_at"])
    groups["upcoming"].sort(key=lambda item: item["starts_at"])
    groups["ended"].sort(key=lambda item: item["ends_at"], reverse=True)
    groups["ended"] = groups["ended"][:12]
    return {"groups": groups, "records": class_records()}


def latest_news():
    """The last bid and the number of votes, so the home page can react to them."""
    db = get_db()
    bid = db.execute(
        "SELECT b.id, b.amount, u.username, a.title FROM bids b JOIN users u ON u.id = b.user_id"
        " JOIN auctions a ON a.id = b.auction_id ORDER BY b.id DESC LIMIT 1").fetchone()
    return {
        "bid": bid["id"] if bid else 0,
        "text": f"{bid['username']} bid {rupees(bid['amount'])} on {bid['title']}" if bid else "",
        "votes": db.execute("SELECT COUNT(*) FROM votes").fetchone()[0],
    }


def render_parts(names, state):
    """The pieces of a page that change while it is open, by name."""
    return {name: render_template(f"parts/{name}.html", **state) for name in names}


@app.get("/")
def home():
    return render_template("home.html", news=latest_news(), **home_state())


@app.get("/pulse")
def pulse():
    return jsonify(now=time.time(), news=latest_news(), parts=render_parts(["ticker", "lists"], home_state()))


@app.get("/me")
@login_required
def mine():
    me = {"me": g.user["id"], "name": g.user["username"]}
    return render_template("mine.html", groups=[
        ("You started", list_items("a.owner_id = :me", "p.owner_id = :me", me)),
        ("You are standing in", list_items("0", "p.post IS NOT NULL AND p.id IN"
                                           " (SELECT poll_id FROM options WHERE label = :name)", me)),
        ("You bid on", list_items("a.id IN (SELECT auction_id FROM bids WHERE user_id = :me)", "0", me)),
        ("You voted in", list_items("0", "p.id IN (SELECT poll_id FROM votes WHERE user_id = :me)", me)),
    ])


# ---------- Accounts ----------

@app.route("/register", methods=["GET", "POST"])
def register():
    if request.method == "POST":
        try:
            username = text_field("username", "Username", 20)
            password = request.form.get("password", "")
            if len(username) < 2 or " " in username or not username.isprintable():
                raise FormError("Username needs at least 2 characters and no spaces.")
            if len(password) < 8:
                raise FormError("Password needs at least 8 characters.")
            try:
                user_id = get_db().execute(
                    "INSERT INTO users (username, password_hash) VALUES (?, ?)",
                    (username, generate_password_hash(password)),
                ).lastrowid
            except sqlite3.IntegrityError:
                raise FormError("That username is taken.") from None
            return start_session(user_id)
        except FormError as error:
            flash(str(error))
    return render_template("account.html", new=True)


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        user = get_db().execute(
            "SELECT * FROM users WHERE username = ?", (request.form.get("username", "").strip(),)
        ).fetchone()
        if user and check_password_hash(user["password_hash"], request.form.get("password", "")):
            return start_session(user["id"])
        flash("Wrong username or password.")
    return render_template("account.html", new=False)


@app.get("/login/then/<path:path>")
def new_session(path):
    """Log in or join, then return to the auction or vote that was being viewed."""
    if not re.fullmatch(r"(auction|vote)/[0-9]+", path):
        abort(404)  # never send anyone to an address made up by a link
    session["after_login"] = "/" + path
    return redirect(url_for("register" if "join" in request.args else "login"))


def start_session(user_id):
    destination = session.get("after_login") or url_for("home")
    session.clear()
    session.permanent = True  # stay logged in for a month, even if the phone closes the browser
    session["user_id"] = user_id
    return redirect(destination)


@app.post("/logout")
def logout():
    session.clear()
    return redirect(url_for("home"))


# ---------- Pages and actions shared by auctions and votes ----------

@app.get("/<any(auction, vote):kind>/<int:item_id>")
def item(kind, item_id):
    state = page_state(kind, item_id)
    return render_template(f"{kind}.html", share=share_details(request.path), **state)


@app.get("/<any(auction, vote):kind>/<int:item_id>/screen")
def screen(kind, item_id):
    """The same auction or vote, made for a projector."""
    state = page_state(kind, item_id)
    return render_template("screen.html", share=share_details(url_for("item", kind=kind, item_id=item_id)), **state)


@app.get("/<any(auction, vote):kind>/<int:item_id>/live")
def live(kind, item_id):
    """What open pages ask for every two seconds."""
    state = page_state(kind, item_id)
    names = ["board", "bids", "chat"] if kind == "auction" else ["ballot", "count", "chat"]
    return jsonify(
        now=time.time(), phase=phase(state["item"]), ends_at=state["item"]["ends_at"],
        total=state["total"], top=state.get("top"), highest=state.get("highest"),
        minimum=state.get("minimum"), can_bid=state.get("can_bid"),
        reactions=state["reactions"], message=" ".join(get_flashed_messages()),
        parts=render_parts(["screen"] if "screen" in request.args else names, state))


def answer(kind, item_id):
    """After an action: fresh results for the page's script, or the whole page."""
    if request.headers.get("Accept") == "application/json":
        return live(kind, item_id)
    return redirect(url_for("item", kind=kind, item_id=item_id))


@app.post("/<any(auction, vote):kind>/<int:item_id>/say")
@login_required
def say(kind, item_id):
    find(kind, item_id)
    try:
        text = text_field("text", "Message", MAX_MESSAGE)
        with write_lock() as db:
            recent = db.execute(
                "SELECT COUNT(*) FROM messages WHERE user_id = ? AND sent_at > ?",
                (g.user["id"], g.now - 10)).fetchone()[0]
            if recent >= 5:
                raise FormError("Slow down a little. Try again in a few seconds.")
            db.execute(
                "INSERT INTO messages (kind, item_id, user_id, text, sent_at) VALUES (?, ?, ?, ?, ?)",
                (kind, item_id, g.user["id"], text, g.now))
    except FormError as error:
        flash(str(error))
    return answer(kind, item_id)


@app.post("/<any(auction, vote):kind>/<int:item_id>/unsay")
@login_required
def unsay(kind, item_id):
    """People can delete their own messages; the owner can delete any message."""
    owner = find(kind, item_id)["owner_id"] == g.user["id"]
    get_db().execute(
        "DELETE FROM messages WHERE id = ? AND kind = ? AND item_id = ? AND (user_id = ? OR ?)",
        (request.form.get("message", type=int), kind, item_id, g.user["id"], owner))
    return answer(kind, item_id)


@app.post("/<any(auction, vote):kind>/<int:item_id>/react")
@login_required
def react(kind, item_id):
    find(kind, item_id)
    with write_lock() as db:
        for name in REACTIONS:
            # The page collects quick taps and sends them together.
            times = min(request.form.get(name, 0, type=int), 20)
            if times > 0:
                db.execute(
                    "INSERT INTO reactions (kind, item_id, name, total) VALUES (?, ?, ?, ?)"
                    " ON CONFLICT (kind, item_id, name) DO UPDATE SET total = total + excluded.total",
                    (kind, item_id, name, times))
    return answer(kind, item_id)


@app.post("/<any(auction, vote):kind>/<int:item_id>/end")
@login_required
def end(kind, item_id):
    with write_lock() as db:
        if phase(find_own(kind, item_id)) != "ended":
            db.execute(
                f"UPDATE {TABLES[kind]} SET starts_at = MIN(starts_at, ?), ends_at = ? WHERE id = ?",
                (g.now, g.now, item_id))
    return redirect(url_for("item", kind=kind, item_id=item_id))


@app.post("/<any(auction, vote):kind>/<int:item_id>/delete")
@login_required
def delete(kind, item_id):
    """For mistakes: possible only while nobody has bid or voted."""
    uses, column = USES[kind]
    with write_lock() as db:
        find_own(kind, item_id)
        if db.execute(f"SELECT 1 FROM {uses} WHERE {column} = ? LIMIT 1", (item_id,)).fetchone():
            flash("People have already used it, so it cannot be deleted.")
            return redirect(url_for("item", kind=kind, item_id=item_id))
        if kind == "vote":
            db.execute("DELETE FROM options WHERE poll_id = ?", (item_id,))
        for table in ("messages", "reactions"):
            db.execute(f"DELETE FROM {table} WHERE kind = ? AND item_id = ?", (kind, item_id))
        db.execute(f"DELETE FROM {TABLES[kind]} WHERE id = ?", (item_id,))
    flash("Deleted.")
    return redirect(url_for("home"))


# ---------- Auctions ----------

@app.route("/auction/new", methods=["GET", "POST"])
@login_required
def new_auction():
    if request.method == "POST":
        try:
            title = text_field("title", "Item name", 80)
            details = text_field("details", "Description", 1000, required=False)
            start_price = number_field("start_price", "Starting price")
            increment = number_field("increment", "Minimum raise")
            starts_at, ends_at = schedule_fields()
            item_id = get_db().execute(
                "INSERT INTO auctions (owner_id, title, details, start_price, increment,"
                " starts_at, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (g.user["id"], title, details, start_price, increment, starts_at, ends_at),
            ).lastrowid
            return redirect(url_for("item", kind="auction", item_id=item_id))
        except FormError as error:
            flash(str(error))
    return render_template("new_auction.html")


@app.post("/auction/<int:item_id>/bid")
@login_required
def place_bid(item_id):
    try:
        amount = number_field("amount", "Your bid")
        with write_lock() as db:
            item = find("auction", item_id)
            state = auction_state(item)
            result = engine.check_bid(
                amount, item["start_price"], state["highest"], item["increment"],
                g.now, item["starts_at"], item["ends_at"],
                item["owner_id"] == g.user["id"], state["winning"],
            )
            if result == engine.BID_TOO_LOW:
                raise FormError(f"Bid at least {rupees(state['minimum'])}.")
            if result != engine.BID_OK:
                raise FormError(BID_ERRORS[result])
            db.execute(
                "INSERT INTO bids (auction_id, user_id, amount, placed_at) VALUES (?, ?, ?, ?)",
                (item_id, g.user["id"], amount, g.now))
            db.execute(
                "UPDATE auctions SET ends_at = ? WHERE id = ?",
                (engine.closing_time(g.now, item["ends_at"], FINAL_SECONDS), item_id))
    except FormError as error:
        flash(str(error))
    return answer("auction", item_id)


@app.post("/auction/<int:item_id>/call")
@login_required
def final_call(item_id):
    """Going once, going twice: the auction closes soon unless somebody bids."""
    with write_lock() as db:
        if phase(find_own("auction", item_id)) == "live":
            db.execute(
                "UPDATE auctions SET ends_at = MIN(ends_at, ?) WHERE id = ?",
                (g.now + FINAL_SECONDS, item_id))
    return answer("auction", item_id)


# ---------- Votes ----------

@app.route("/vote/new", methods=["GET", "POST"])
@login_required
def new_vote():
    example = request.args.get("example")
    _, question, options = VOTE_EXAMPLES.get(example, ("", "", ["", ""]))
    if request.method == "POST":
        question = request.form.get("question", "")
        options = request.form.getlist("option")
        try:
            question = text_field("question", "Question", 140)
            details = text_field("details", "Details", 1000, required=False)
            labels = [label.strip() for label in options if label.strip()]
            if example == "day":
                labels = [readable_day(label) for label in sorted(labels)]
            if not 2 <= len(labels) <= MAX_OPTIONS:
                raise FormError(f"Add between 2 and {MAX_OPTIONS} options.")
            if len({label.casefold() for label in labels}) != len(labels):
                raise FormError("Two options are the same.")
            if max(map(len, labels)) > 80:
                raise FormError("An option can be at most 80 characters.")
            starts_at, ends_at = schedule_fields()
            with write_lock() as db:
                item_id = db.execute(
                    "INSERT INTO polls (owner_id, question, details, secret, starts_at, ends_at)"
                    " VALUES (?, ?, ?, ?, ?, ?)",
                    (g.user["id"], question, details, "secret" in request.form, starts_at, ends_at),
                ).lastrowid
                db.executemany(
                    "INSERT INTO options (poll_id, position, label) VALUES (?, ?, ?)",
                    [(item_id, position, label) for position, label in enumerate(labels)])
            return redirect(url_for("item", kind="vote", item_id=item_id))
        except FormError as error:
            flash(str(error))
    return render_template(
        "new_vote.html", question=question, options=options, max_options=MAX_OPTIONS,
        examples=VOTE_EXAMPLES, example=example)


@app.post("/vote/<int:item_id>")
@login_required
def cast_vote(item_id):
    choice = request.form.get("choice", type=int)
    with write_lock() as db:
        item = find("vote", item_id)
        count = db.execute("SELECT COUNT(*) FROM options WHERE poll_id = ?", (item_id,)).fetchone()[0]
        if phase(item) != "live":
            flash("Voting is not open.")
        elif choice is None or not 0 <= choice < count:
            flash("Pick one of the options.")
        else:
            # A second vote from the same person replaces the first one.
            db.execute(
                "INSERT INTO votes (poll_id, user_id, choice) VALUES (?, ?, ?)"
                " ON CONFLICT (poll_id, user_id) DO UPDATE SET choice = excluded.choice",
                (item_id, g.user["id"], choice))
    return answer("vote", item_id)


# ---------- Elections ----------
# An election is a vote whose options are people. Anyone can stand or step
# back until voting opens; after that the list of candidates is fixed.

@app.route("/election/new", methods=["GET", "POST"])
@login_required
def new_election():
    if request.method == "POST":
        try:
            post = request.form.get("post")
            if post not in POSTS:
                raise FormError("Pick one of the posts.")
            details = text_field("details", "Details", 1000, required=False)
            note = text_field("note", "Your line", 80, required=False)
            starts_at, ends_at = schedule_fields()
            if starts_at < g.now + 60:
                raise FormError("Voting must open later, so people have time to stand.")
            with write_lock() as db:
                item_id = db.execute(
                    "INSERT INTO polls (owner_id, post, question, details, secret, starts_at, ends_at)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (g.user["id"], post, f"Who should be our {post}?", details,
                     "secret" in request.form, starts_at, ends_at),
                ).lastrowid
                if "stand" in request.form:
                    db.execute(
                        "INSERT INTO options (poll_id, position, label, note) VALUES (?, 0, ?, ?)",
                        (item_id, g.user["username"], note))
            return redirect(url_for("item", kind="vote", item_id=item_id))
        except FormError as error:
            flash(str(error))
    return render_template("new_election.html", posts=POSTS)


def change_candidates(item_id, change):
    """Runs `change` on the list of (name, line) pairs, if voting has not opened."""
    with write_lock() as db:
        item = find("vote", item_id)
        if not item["post"]:
            abort(404)
        if phase(item) != "upcoming":
            raise FormError("Voting has opened, so nobody else can stand or step back.")
        rows = change([tuple(row) for row in db.execute(
            "SELECT label, note FROM options WHERE poll_id = ? ORDER BY position", (item_id,))])
        db.execute("DELETE FROM options WHERE poll_id = ?", (item_id,))
        db.executemany(
            "INSERT INTO options (poll_id, position, label, note) VALUES (?, ?, ?, ?)",
            [(item_id, position, *row) for position, row in enumerate(rows)])


@app.post("/vote/<int:item_id>/stand")
@login_required
def stand(item_id):
    me = g.user["username"]
    try:
        note = text_field("note", "Your line", 80, required=False)

        def add_me(rows):
            if me in dict(rows):  # already standing: change the line
                return [(name, note if name == me else line) for name, line in rows]
            if len(rows) >= MAX_CANDIDATES:
                raise FormError(f"There are already {MAX_CANDIDATES} candidates.")
            return [*rows, (me, note)]
        change_candidates(item_id, add_me)
    except FormError as error:
        flash(str(error))
    return redirect(url_for("item", kind="vote", item_id=item_id))


@app.post("/vote/<int:item_id>/withdraw")
@login_required
def withdraw(item_id):
    try:
        change_candidates(item_id, lambda rows: [row for row in rows if row[0] != g.user["username"]])
    except FormError as error:
        flash(str(error))
    return redirect(url_for("item", kind="vote", item_id=item_id))


# ---------- Errors ----------

@app.errorhandler(403)
@app.errorhandler(404)
@app.errorhandler(413)
def show_error(error):
    title, text = {
        403: ("Not yours to end.", "Only the person who started this can do that."),
        404: ("Going, going, gone.", "This page does not exist, or it was deleted."),
        413: ("That is a lot.", "The text you sent is too long."),
    }[error.code]
    return render_template("error.html", title=title, text=text), error.code


if __name__ == "__main__":
    # 0.0.0.0 lets phones on the same Wi-Fi open the site too.
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)))
