"""Checks for the C rules and the website. Run: python -m unittest"""

import atexit
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from functools import partial

folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
atexit.register(folder.cleanup)
os.environ["DATA_DIR"] = folder.name  # never touch the real data

import app as site
import engine

app, connect = site.app, site.connect
# Passwords are hashed slowly on purpose. In tests a single round is enough.
site.generate_password_hash = partial(site.generate_password_hash, method="pbkdf2:sha256:1")


class Rules(unittest.TestCase):
    def test_minimum_bid(self):
        self.assertEqual(engine.minimum_bid(100, 0, 10), 100)
        self.assertEqual(engine.minimum_bid(100, 250, 10), 260)

    def test_check_bid(self):
        def check(amount=110, now=50, owner=False, top=False):
            return engine.check_bid(amount, 100, 100, 10, now, 10, 90, owner, top)
        self.assertEqual(check(), engine.BID_OK)
        self.assertEqual(check(amount=109), engine.BID_TOO_LOW)
        self.assertEqual(check(now=9), engine.BID_NOT_STARTED)
        self.assertEqual(check(now=90), engine.BID_CLOSED)
        self.assertEqual(check(owner=True), engine.BID_OWN_ITEM)
        self.assertEqual(check(top=True), engine.BID_ALREADY_TOP)

    def test_late_bids_add_time(self):
        self.assertEqual(engine.closing_time(100, 500, 20), 500)
        self.assertEqual(engine.closing_time(100, 110, 20), 120)
        self.assertEqual(engine.closing_time(100, 120, 20), 120)

    def test_ranking(self):
        self.assertEqual(engine.rank_bids([(1, 50), (2, 90), (3, 90), (4, 10)]), [2, 3, 1, 4])
        self.assertEqual(engine.rank_bids([]), [])

    def test_tally(self):
        self.assertEqual(engine.tally([0, 1, 1], 2), ([1, 2], [33, 67], 1))
        self.assertEqual(engine.tally([0, 1, 2], 3), ([1, 1, 1], [34, 33, 33], engine.WINNER_TIE))
        self.assertEqual(engine.tally([], 2), ([0, 0], [0, 0], engine.WINNER_NONE))

    def test_percentages_always_total_100(self):
        for options in range(2, 9):
            for votes in range(1, 60):
                choices = [(i * i + i // 3) % options for i in range(votes)]
                self.assertEqual(sum(engine.tally(choices, options)[1]), 100)


class Website(unittest.TestCase):
    people = 0

    def join(self):
        Website.people += 1
        client = app.test_client()
        client.post("/register", data={"username": f"user{self.people}", "password": "password1"})
        return client

    def host(self, client, starts=0, **extra):
        now = int(time.time())
        response = client.post("/auction/new", data={
            "title": "Cycle", "start_price": 100, "increment": 10,
            "starts_at": now + starts, "ends_at": now + starts + 3600, **extra})
        self.assertEqual(response.status_code, 302, response.text)
        return response.location

    def ask(self, client, path="/vote/new", **extra):
        now = int(time.time())
        return client.post(path, data={
            "question": "Mass bunk?", "option": ["Yes", "No"], "starts_at": now, "ends_at": now + 3600, **extra}).location

    def live(self, client, url):
        return client.get(url + "/live").json

    def rows(self, sql, *values):
        """Runs SQL on the test database. An address counts as the id at its end."""
        db = connect()
        rows = db.execute(sql, [v.split("/")[-1] if isinstance(v, str) else v for v in values]).fetchall()
        db.close()
        return rows

    change = rows

    def bid(self, client, url, amount):
        return client.post(url + "/bid", data={"amount": amount}, follow_redirects=True).text

    def test_bidding(self):
        seller, asha, ravi = self.join(), self.join(), self.join()
        url = self.host(seller)
        self.assertIn("cannot bid on your own", self.bid(seller, url, 500))
        self.assertIn("Bid at least ₹100", self.bid(asha, url, 99))
        self.assertIn("You have the highest bid", self.bid(asha, url, 100000))
        self.assertIn("already have the highest", self.bid(asha, url, 200000))
        self.assertIn("Bid at least ₹1,00,010", self.bid(ravi, url, 100005))
        self.assertEqual(asha.post(url + "/end").status_code, 403)
        seller.post(url + "/end")
        self.assertIn("Bidding is over", self.bid(ravi, url, 300000))
        self.assertIn("You won!", asha.get(url).text)

    def test_future_auction_is_closed_until_its_day(self):
        url = self.host(self.join(), starts=86400)
        self.assertIn("not opened yet", self.bid(self.join(), url, 100))
        self.assertIn("Coming up", app.test_client().get("/").text)

    def test_simultaneous_bids_accept_only_one(self):
        url = self.host(self.join())
        clients = [self.join() for _ in range(8)]
        threads = [threading.Thread(target=self.bid, args=(c, url, 100)) for c in clients]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        db = connect()
        count = db.execute("SELECT COUNT(*) FROM bids WHERE auction_id = ?", (url.split("/")[-1],)).fetchone()[0]
        db.close()
        self.assertEqual(count, 1)

    def test_one_vote_each_and_it_can_change(self):
        host, voter = self.join(), self.join()
        url = self.ask(host)
        voter.post(url, data={"choice": 0})
        voter.post(url, data={"choice": 1})
        voter.post(url, data={"choice": 9})
        page = voter.get(url).text
        self.assertIn("1 vote.", " ".join(page.split()))
        host.post(url + "/end")
        self.assertIn("“No” won", voter.get(url).text)

    def test_election(self):
        host, rival, voter = self.join(), self.join(), self.join()
        now = int(time.time())
        times = {"starts_at": now + 3600, "ends_at": now + 7200}
        self.assertIn("Pick one of the posts", host.post("/election/new", data={"post": "King", **times}).text)
        url = host.post("/election/new", data={"post": "CR", "stand": "1", **times}).location
        for _ in range(2):  # standing twice counts once
            self.assertIn("You are standing for CR", rival.post(url + "/stand", follow_redirects=True).text)
        self.assertIn("2 candidates so far", voter.get(url).text)
        voter.post(url, data={"choice": 0})
        db = connect()
        self.assertEqual(db.execute("SELECT COUNT(*) FROM votes WHERE poll_id = ?", (url.split("/")[-1],)).fetchone()[0], 0)
        db.execute("UPDATE polls SET starts_at = ? WHERE id = ?", (now - 1, url.split("/")[-1]))
        db.close()
        self.assertIn("nobody else can stand", voter.post(url + "/stand", follow_redirects=True).text)
        voter.post(url, data={"choice": 1})
        host.post(url + "/end")
        self.assertIn(f"“user{self.people - 1}” won", voter.get(url).text)

    def test_shared_link_returns_after_login(self):
        url = self.ask(self.join())
        visitor = app.test_client()
        self.assertIn("Log in to vote", visitor.get(url).text)
        visitor.get("/login/then" + url)
        reply = visitor.post("/register", data={"username": "newcomer", "password": "password1"})
        self.assertEqual(reply.location, url)
        for trick in ("//evil.example", "/%09/evil.example/x", "/auction/1/../../evil"):
            visitor.get("/login/then" + trick)
            reply = visitor.post("/login", data={"username": "newcomer", "password": "password1"})
            self.assertEqual(reply.location, "/")

    def test_my_activity(self):
        seller, asha = self.join(), self.join()
        url, vote = self.host(seller, title="My old cycle"), self.ask(seller)
        self.assertEqual(app.test_client().get("/me").status_code, 302)
        self.assertIn("Nothing here yet", asha.get("/me").text)
        self.bid(asha, url, 100)
        asha.post(vote, data={"choice": 0})
        page = asha.get("/me").text
        for text in ("You bid on", "My old cycle", "You have the highest bid", "You voted in"):
            self.assertIn(text, page)
        self.assertNotIn("You started", page)
        self.assertNotIn("You bid on", seller.get("/me").text)

    def test_share_link_works_on_other_devices(self):
        url = self.ask(self.join())
        self.assertNotIn('value="http://localhost', app.test_client().get(url).text)
        page = app.test_client().get(url, headers={"Host": "bidbol.example"}).text
        self.assertIn(f'value="http://bidbol.example{url}"', page)
        self.assertIn("<svg", page)

    def test_final_call(self):
        seller, asha = self.join(), self.join()
        url = self.host(seller)
        self.assertEqual(asha.post(url + "/call").status_code, 403)
        self.bid(asha, url, 100)
        seller.post(url + "/call")
        self.assertAlmostEqual(self.live(asha, url)["ends_at"], time.time() + 20, delta=3)

    def test_a_bid_in_the_last_seconds_gives_more_time(self):
        asha = self.join()
        url = self.host(self.join())
        self.change("UPDATE auctions SET ends_at = ? WHERE id = ?", int(time.time()) + 5, url)
        self.bid(asha, url, 100)
        self.assertAlmostEqual(self.live(asha, url)["ends_at"], time.time() + 20, delta=3)

    def test_live_reply(self):
        seller, asha = self.join(), self.join()
        url = self.host(seller)
        reply = asha.post(url + "/bid", data={"amount": 5}, headers={"Accept": "application/json"}).json
        self.assertEqual(reply["message"], "Bid at least ₹100.")
        self.assertEqual((reply["phase"], reply["total"], reply["can_bid"]), ("live", 0, True))
        reply = asha.post(url + "/bid", data={"amount": 150}, headers={"Accept": "application/json"}).json
        self.assertEqual((reply["highest"], reply["minimum"], reply["can_bid"], reply["message"]), (150, 160, False, ""))
        self.assertIn("₹150", reply["parts"]["board"])
        self.assertIn("₹150", asha.get(url + "/live?screen=1").json["parts"]["screen"])
        self.assertIn("₹150", asha.get(url + "/screen").text)
        pulse = asha.get("/pulse").json
        self.assertIn("bid ₹150 on Cycle", pulse["news"]["text"])
        self.assertIn("Cycle", pulse["parts"]["ticker"])

    def test_secret_count(self):
        host, voter = self.join(), self.join()
        url = self.ask(host, question="Move the test?", option=["Zebra", "Apple"], secret="1")
        voter.post(url, data={"choice": 0})
        for page in (host.get(url).text, str(host.get(url + "/live").json), host.get(url + "/screen").text):
            self.assertNotIn("100%", page)
            self.assertNotIn("Zebra” is ahead", page)
        self.assertNotIn("Zebra", host.get("/").text)  # a card on the home page names only the leader
        self.assertIn("secret until voting closes", host.get(url).text)
        host.post(url + "/end")
        self.assertIn("100%", host.get(url).text)
        self.assertIn("Zebra", host.get("/").text)

    def test_candidates_can_write_a_line_and_step_back(self):
        host, rival, voter = self.join(), self.join(), self.join()
        now = int(time.time())
        url = host.post("/election/new", data={
            "post": "Monitor", "stand": "1", "note": "Free chalk for all",
            "starts_at": now + 3600, "ends_at": now + 7200}).location
        rival.post(url + "/stand", data={"note": "Quiet class"})
        rival.post(url + "/stand", data={"note": "Shorter lectures"})
        page = voter.get(url).text
        self.assertIn("Free chalk for all", page)
        self.assertIn("Shorter lectures", page)
        self.assertNotIn("Quiet class", page)
        host.post(url + "/withdraw")
        page = voter.get(url).text
        self.assertNotIn("Free chalk for all", page)
        self.assertIn("1 candidate so far", page)
        self.assertIn('id="option-0"', page)
        self.change("UPDATE polls SET starts_at = ? WHERE id = ?", now - 1, url)
        self.assertIn("nobody else can stand or step back", rival.post(url + "/withdraw", follow_redirects=True).text)

    def test_chat_and_reactions(self):
        host, asha, ravi = self.join(), self.join(), self.join()
        url = self.ask(host)
        self.assertIn("/login", app.test_client().post(url + "/say", data={"text": "hi"}).location)
        asha.post(url + "/say", data={"text": "<b>Hello</b> class"})
        page = ravi.get(url).text
        self.assertIn("&lt;b&gt;Hello&lt;/b&gt; class", page)
        message = self.rows("SELECT id FROM messages WHERE item_id = ?", url)[0][0]
        ravi.post(url + "/unsay", data={"message": message})
        self.assertIn("Hello", ravi.get(url).text)
        host.post(url + "/unsay", data={"message": message})
        self.assertNotIn("Hello", ravi.get(url).text)
        for number in range(7):
            asha.post(url + "/say", data={"text": f"line {number}"})
        self.assertEqual(len(self.rows("SELECT id FROM messages WHERE item_id = ?", url)), 5)
        ravi.post(url + "/react", data={"fire": 3, "clap": 999, "bomb": 5})
        self.assertEqual(self.live(ravi, url)["reactions"], {"fire": 3, "clap": 20, "laugh": 0, "wow": 0, "heart": 0})

    def test_delete_only_while_unused(self):
        host, voter = self.join(), self.join()
        url = self.ask(host)
        host.post(url + "/say", data={"text": "Vote please"})
        self.assertEqual(voter.post(url + "/delete").status_code, 403)
        voter.post(url, data={"choice": 0})
        self.assertIn("cannot be deleted", host.post(url + "/delete", follow_redirects=True).text)
        other = self.host(host, title="Typing mistake")
        self.assertIn("Deleted.", host.post(other + "/delete", follow_redirects=True).text)
        self.assertEqual(host.get(other).status_code, 404)

    def test_pick_the_day(self):
        url = self.ask(self.join(), "/vote/new?example=day", option=["2027-01-09", "", "2027-01-02"])
        page = app.test_client().get(url).text
        self.assertLess(page.index("Sat, 2 Jan"), page.index("Sat, 9 Jan"))

    def test_every_page_opens(self):
        client = self.join()
        items = [self.host(client), self.ask(client)]
        for path in ["/", "/me", "/login", "/register", "/auction/new", "/election/new", "/vote/new",
                     "/vote/new?example=food", "/vote/new?example=day", *items, *[url + "/screen" for url in items]]:
            for visitor in (client, app.test_client()):
                self.assertIn(visitor.get(path).status_code, (200, 302), path)

    def test_old_database_is_upgraded(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as old:
            db = sqlite3.connect(os.path.join(old, "site.db"))
            db.executescript("""
                CREATE TABLE polls (id INTEGER PRIMARY KEY, owner_id INTEGER, question TEXT, details TEXT,
                                    starts_at INTEGER, ends_at INTEGER);
                CREATE TABLE options (poll_id INTEGER, position INTEGER, label TEXT, PRIMARY KEY (poll_id, position));
                INSERT INTO polls VALUES (1, 1, 'Old vote', '', 0, 1);
                INSERT INTO options VALUES (1, 0, 'Yes');""")
            db.close()
            subprocess.run([sys.executable, "-c", "import app"], check=True, env={**os.environ, "DATA_DIR": old})
            db = sqlite3.connect(os.path.join(old, "site.db"))
            self.assertEqual(db.execute("SELECT question, post, secret FROM polls").fetchone(), ("Old vote", None, 0))
            self.assertEqual(db.execute("SELECT label, note FROM options").fetchone(), ("Yes", ""))
            db.close()

    def test_text_is_escaped(self):
        client = self.join()
        self.assertNotIn("<script>alert", client.get(self.host(client, details="<script>alert(1)</script>")).text)


if __name__ == "__main__":
    unittest.main()
