# Table client

A small example client for the [choom.gg table](https://dev.choom.gg/docs/build): two people play a whole game of the
Cyberpunk Trading Card Game in the browser. The same page plays in the **sandbox** and in **cross-play**; the key you start
it with decides which.

Plain JavaScript modules, no dependencies, no build step. It draws cards as text: the art is yours to add.

![The table in a browser](docs/table.png)

**You need a key.** Apply at [dev.choom.gg](https://dev.choom.gg); a sandbox key is enough to play a whole game. **Cross-play opens
for one project at a time**: that half of the client needs its own key, which you make once we switch it on for yours.

Fan-made and unofficial. Not approved or endorsed by CD PROJEKT RED or WeirdCo.

## Start

Node 22 or newer. Put your key in a file of its own, outside this folder:

```
CHOOM_KEY_FILE=../sandbox-key.txt npm start
```

**With a sandbox key** (`choom_sbx_`): open http://127.0.0.1:4310 in two browsers, or in one normal and one private window. One
player leaves the code empty and passes on the code that appears; the other types it in.

**With a testing or live key** (`choom_test_`, `choom_live_`): choose a deck and press *Find a game*. While you are testing, your
players meet each other, your testers and the staff of choom.gg.

| Variable | What it is |
|---|---|
| `CHOOM_KEY_FILE` | The file with your key. It is read again for every call, so a new key needs no restart. |
| `CHOOM_KEY` | The key itself, instead of a file. |
| `PORT`, `HOST` | Where the server listens. `127.0.0.1:4310` unless you say otherwise. |
| `HTTPS=1` | Marks the cookie `Secure`. Set it when HTTPS is in front. |
| `PLAYERS_FILE` | Where the players are kept. `data/players.json` unless you say otherwise. |

`npm test` runs the tests: they need no key and no table. `example/headless.mjs` plays two seats without a page.

## The parts

| File | What it does |
|---|---|
| `server.mjs` | Serves the page and answers its few calls. |
| `server/sandbox.mjs` | A game in the sandbox: makes a room for two players who share a code. |
| `server/cross-play.mjs` | A live game: searches, asks how all the searches are going and how each game ended, passes on reports and disputes, deletes players. |
| `server/players.mjs` | Who is asking: a secret in a cookie, and the random `ref` choom.gg sees. Keeps each player's last games. |
| `server/cards.mjs` | Keeps the card file, and asks again when the table has a new build. |
| `public/js/table.js` | The connection: signs in, refreshes, comes back, sends one command at a time. |
| `public/js/view.js` | Reads the view: who can pay, a Unit's power, whose move it is. |
| `public/js/prompt.js` | What the table waits for, in words, with the buttons that answer it. |
| `public/js/moves.js` | What a player can try with a card, and the command for it. |
| `public/js/main.js` | The page's state, and the way from screen to screen. |
| `public/js/board.js`, `dock.js`, `side.js`, `tiles.js`, `lobby.js` | Draw the parts of the page. |
| `public/js/dom.js` | Sixty lines instead of a framework. |

**For an interface of your own, take `table.js`, `view.js`, `prompt.js` and `moves.js`.** They never touch the page.

`server/sandbox.mjs` and `server/cross-play.mjs` have the same six functions: `seek`, `status`, `leave`, `report`, `dispute` and `forget`. That
is the whole difference between the two.

## Ideas to keep

- **The browser opens the table's socket itself.** The server only hands each player the `table` of their own seat.
- **The table is the judge.** The page marks a move that will probably be refused, and still lets the player send it. A refusal
  is shown in the table's own words. So a card this client has never heard of still works.
- **Every view replaces the last one.** Nothing is kept beside it except what the player is in the middle of choosing.
- **Leaving is not conceding.** A player who leaves a running game for good sends `CONCEDE` and then `LEAVE`, so that nobody has to
  wait for them.
- **The server asks choom.gg how a live game ended.** The player's page says it first, so that the list is right at once, but a page
  can be closed too early and can say what it likes. In the sandbox the page is all there is.
- **A search stops when the page has gone quiet.** Otherwise the player is matched while nobody is there.

## Before real players use it

- Put HTTPS in front, and set `HTTPS=1`.
- Add your own sign-in and a limit on calls. As it is, anybody who can open the page is a new player, and one person can use up
  your limits for the day.
- Use a database instead of `data/players.json`, and one server process: `cross-play.mjs` keeps the last answer in memory.
- The first screen says what choom.gg keeps. Add what *you* keep, your own privacy policy and a way to reach you.
- Read the [cross-play terms](https://dev.choom.gg/cross-play-terms) yourself. This client does its best to follow them; they are the
  text that counts.
- Put your own name on it: the title is in `public/index.html`.

## Licence

[MIT](LICENSE): copy it, change it, ship it. The game, its cards and its names belong to their owners.
