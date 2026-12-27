# BidBol

A website where a class can sell things to the highest bidder, elect a CR, plan a mass bunk or pick a day, with live results.

- **Auctions:** set a starting price and a minimum raise. The highest bid at the end wins.
- **Final call:** the seller can start "Going once, going twice". A bid in the last 20 seconds gives everyone 20 seconds again, so nobody wins by being sneaky.
- **Votes:** ask a question with 2 to 8 options. Each person has one vote and can change it until voting closes. The count can stay secret until then.
- **Elections:** start one for CR, Monitor or Representative. Classmates can stand, with one line to the class, until voting opens.
- **Calendar:** choose when each one opens and closes, up to a year ahead. Before that it is listed under "Coming up", with a link to add it to Google Calendar.
- **Big screen:** a view for a projector, with the price or the count in huge letters and a QR code to join.
- **Class chat and reactions** on every auction and vote.
- **3D opening:** plays on the first visit and on every reload. You can skip it, or play it with sound.
- Dark mode, a phone layout with a bottom menu, and a "Me" page with everything you started, bid on or voted in.

Pages that are open update every 2 seconds without a refresh. Anyone can look, but you need an account to bid, vote or start something. No real payments are involved.

## Run it on Windows

You need Python and gcc on PATH (`gcc --version` must work). Open a terminal in this folder and run:

```
py -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python app.py
```

Then open http://localhost:5000. Phones on the same Wi-Fi can scan the QR code on any auction or vote.
The first run compiles the C code by itself. Accounts, auctions and votes are saved in the `data` folder. Delete that folder to start fresh.

## Run the tests

```
.venv\Scripts\python -m unittest
```

They use a temporary folder, so your real data is not touched.

## How it works

C makes the decisions: it checks if a bid is allowed, ranks the bids, works out the closing time, counts votes and finds the winner.
Python does the rest: pages, accounts and the database.

| File | What it does |
| --- | --- |
| `core/core.c` | The bidding and vote counting rules, in C |
| `engine.py` | Compiles `core.c` with gcc and lets Python call it (using ctypes) |
| `app.py` | The website: pages, login, saving and reading data (Flask) |
| `schema.sql` | The database tables (SQLite) |
| `templates/` | The HTML pages. The pieces in `parts/` are sent again whenever something changes |
| `static/stage.js` | The 3D gavel, coins and cards (three.js) |
| `static/home.js`, `static/screen.js` | The home page and the big screen, which both use that stage |
| `static/site.js` | Live updates, countdowns, chat and reactions on every page |
| `static/sound.js` | All sounds, made from plain waves without audio files |
| `static/style.css` | The design, in light and dark |
| `test_app.py` | The tests |
| `Dockerfile`, `render.yaml` | Setup for hosting on Render |

## Put it online for free

### PythonAnywhere (keeps your data)

Sign up for a free account. Below, write your own username there instead of `USERNAME`.

1. Open **Consoles > Bash** and run:

   ```
   git clone https://github.com/myselfmatrix/bidbol
   cd bidbol
   python3.13 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   .venv/bin/python engine.py
   ```

2. Open **Web > Add a new web app > Manual configuration > Python 3.13**.
3. On the Web page, set **Virtualenv** to `/home/USERNAME/bidbol/.venv`.
4. Under **Static files**, add the URL `/static/` with the directory `/home/USERNAME/bidbol/static`.
5. Click the **WSGI configuration file**, delete everything in it, write this and save:

   ```python
   import os, sys
   os.environ.update(HTTPS_ONLY="1", NETWORK_DISK="1")
   sys.path.insert(0, "/home/USERNAME/bidbol")
   from app import app as application
   ```

6. Press **Reload**. The site is at `https://USERNAME.pythonanywhere.com`.

A free site is switched off after a month unless you log in and extend it on the Web page.
To bring in a newer version later, run `cd bidbol && git pull` in the console and press **Reload**.

### Render (quicker, but forgets everything)

In Render, choose **New > Blueprint** and pick this repository. The free plan sleeps after 15 minutes without visitors, and **all accounts, auctions and votes are erased** whenever it sleeps, restarts or is deployed again. That is fine for showing the site, not for a real election.

Neither of these two has been tried with this project yet, so the first time may need a small fix.

## Made with

[Flask](https://flask.palletsprojects.com), [three.js](https://threejs.org) (MIT), [segno](https://github.com/heuer/segno) and the [Anek](https://github.com/EkType/Anek) font (OFL). The licences are in `static/vendor`.
