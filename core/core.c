/*
 * core.c - the rules of bidding and voting.
 *
 * Python (engine.py) loads this file as a shared library and calls it for
 * every decision: is this bid allowed, who is winning, how many votes did each
 * option get. This file never touches the database or the network.
 */
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>

#ifdef _WIN32
#define API __declspec(dllexport)
#else
#define API
#endif

/* ---------- Bidding ---------- */

enum {
    BID_OK = 0,
    BID_CLOSED = 1,
    BID_OWN_ITEM = 2,
    BID_ALREADY_TOP = 3,
    BID_TOO_LOW = 4,
    BID_NOT_STARTED = 5
};

typedef struct {
    int64_t id;     /* smaller id = placed earlier */
    int64_t amount; /* whole rupees */
} Bid;

/* Lowest amount the next bidder may offer. highest is 0 when nobody has bid. */
API int64_t minimum_bid(int64_t start_price, int64_t highest, int64_t increment)
{
    if (highest <= 0)
        return start_price;
    return highest + increment;
}

/* Decide whether a bid is allowed. Returns one of the BID_ codes above. */
API int check_bid(int64_t amount, int64_t start_price, int64_t highest,
                  int64_t increment, int64_t now, int64_t starts_at,
                  int64_t ends_at, int is_owner, int is_top_bidder)
{
    if (now < starts_at)
        return BID_NOT_STARTED;
    if (now >= ends_at)
        return BID_CLOSED;
    if (is_owner)
        return BID_OWN_ITEM;
    if (is_top_bidder)
        return BID_ALREADY_TOP;
    if (amount < minimum_bid(start_price, highest, increment))
        return BID_TOO_LOW;
    return BID_OK;
}

/*
 * When the auction closes after a bid that arrives at `now`. With less than
 * `window` seconds left, everyone gets the full window again, so nobody can
 * win by sneaking in a bid at the very end.
 */
API int64_t closing_time(int64_t now, int64_t ends_at, int64_t window)
{
    return ends_at - now < window ? now + window : ends_at;
}

/* Highest amount first. If two amounts match, the earlier bid wins. */
static int compare_bids(const void *left, const void *right)
{
    const Bid *a = left;
    const Bid *b = right;

    if (a->amount != b->amount)
        return a->amount < b->amount ? 1 : -1;
    if (a->id != b->id)
        return a->id > b->id ? 1 : -1;
    return 0;
}

/* Sort bids in place so that bids[0] is the winner. */
API void rank_bids(Bid *bids, size_t count)
{
    if (count > 1)
        qsort(bids, count, sizeof(Bid), compare_bids);
}

/* ---------- Voting ---------- */

enum { WINNER_NONE = -1, WINNER_TIE = -2 };

/*
 * Count votes. choices[i] is the option number picked by voter i.
 * Fills counts[0..options-1] and returns how many votes were valid.
 */
API int32_t count_votes(const int32_t *choices, size_t votes,
                        int32_t *counts, size_t options)
{
    int32_t valid = 0;

    for (size_t i = 0; i < options; i++)
        counts[i] = 0;

    for (size_t i = 0; i < votes; i++) {
        if (choices[i] >= 0 && (size_t)choices[i] < options) {
            counts[choices[i]]++;
            valid++;
        }
    }
    return valid;
}

/* Index of the leading option, or WINNER_NONE / WINNER_TIE. */
API int32_t find_winner(const int32_t *counts, size_t options)
{
    int32_t best = 0;
    int32_t winner = WINNER_NONE;

    for (size_t i = 0; i < options; i++) {
        if (counts[i] > best) {
            best = counts[i];
            winner = (int32_t)i;
        } else if (best > 0 && counts[i] == best) {
            winner = WINNER_TIE;
        }
    }
    return winner;
}

/*
 * Whole-number percentages that always add up to exactly 100.
 * Plain rounding turns 1-1-1 into 33+33+33 = 99, so the points left over
 * go to the options with the largest remainders.
 */
API void vote_percentages(const int32_t *counts, int32_t *percent, size_t options)
{
    int64_t total = 0;
    int64_t given = 0;

    for (size_t i = 0; i < options; i++)
        total += counts[i];

    for (size_t i = 0; i < options; i++) {
        percent[i] = total ? (int32_t)((int64_t)counts[i] * 100 / total) : 0;
        given += percent[i];
    }
    if (total == 0)
        return;

    for (; given < 100; given++) {
        size_t pick = 0;
        int64_t largest = -1;

        for (size_t i = 0; i < options; i++) {
            /* Goes negative once an option has had its extra point. */
            int64_t left = (int64_t)counts[i] * 100 - (int64_t)percent[i] * total;
            if (left > largest) {
                largest = left;
                pick = i;
            }
        }
        percent[pick]++;
    }
}
