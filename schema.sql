-- Times are Unix seconds (UTC). Money is whole rupees.

CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auctions (
    id          INTEGER PRIMARY KEY,
    owner_id    INTEGER NOT NULL REFERENCES users(id),
    title       TEXT NOT NULL,
    details     TEXT NOT NULL,
    start_price INTEGER NOT NULL,
    increment   INTEGER NOT NULL,
    starts_at   INTEGER NOT NULL,
    ends_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bids (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    auction_id INTEGER NOT NULL REFERENCES auctions(id),
    user_id    INTEGER NOT NULL REFERENCES users(id),
    amount     INTEGER NOT NULL,
    placed_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS bids_by_auction ON bids(auction_id);

CREATE TABLE IF NOT EXISTS polls (
    id        INTEGER PRIMARY KEY,
    owner_id  INTEGER NOT NULL REFERENCES users(id),
    post      TEXT,                        -- only for elections: CR, Monitor...
    question  TEXT NOT NULL,
    details   TEXT NOT NULL,
    secret    INTEGER NOT NULL DEFAULT 0,  -- 1 hides the count until voting closes
    starts_at INTEGER NOT NULL,
    ends_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS options (
    poll_id  INTEGER NOT NULL REFERENCES polls(id),
    position INTEGER NOT NULL,
    label    TEXT NOT NULL,
    note     TEXT NOT NULL DEFAULT '',     -- a candidate's line to the class
    PRIMARY KEY (poll_id, position)
);

-- The primary key is what guarantees one vote per person per poll.
CREATE TABLE IF NOT EXISTS votes (
    poll_id INTEGER NOT NULL REFERENCES polls(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    choice  INTEGER NOT NULL,
    PRIMARY KEY (poll_id, user_id)
);

-- Class chat. kind is "auction" or "vote", item_id is the id in that table.
CREATE TABLE IF NOT EXISTS messages (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    kind    TEXT NOT NULL,
    item_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id),
    text    TEXT NOT NULL,
    sent_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_by_item ON messages(kind, item_id);

CREATE TABLE IF NOT EXISTS reactions (
    kind    TEXT NOT NULL,
    item_id INTEGER NOT NULL,
    name    TEXT NOT NULL,                 -- fire, clap, laugh, wow or heart
    total   INTEGER NOT NULL,
    PRIMARY KEY (kind, item_id, name)
);
