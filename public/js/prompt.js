// What the table is waiting for, in words, with the buttons that answer it. A player always sees exactly one of these.
//
// A prompt: { title, detail, deadline, heldSince, mine, buttons: [{ label, command, main }] }
//   mine       true when the table waits for this player
//   deadline   on the table's clock; with `heldSince` the countdown stands still
//   command    to send as it is
import { mayReact, programToRead, rivalOf, turnClockHeldSince } from './view.js';

// These are not in the view as deadlines, so their lengths are written here.
const REACT_MS = 30_000;
const READ_MS = 30_000;
const DECK_ANSWER_MS = 30_000;

const button = (label, command, main = false) => ({ label, command, main });

/** `nameOf(seat)` and `cardName(handle)` give words for a person. `now` is the time on the table's clock. */
export function promptFor(view, { nameOf, cardName, now }) {
  const me = view.viewer;
  const rival = rivalOf(me);
  const them = nameOf(rival);
  const yours = (title, buttons, more) => ({ mine: true, title, buttons, ...more });
  const wait = (title, more) => ({ mine: false, title, buttons: [], ...more });

  if (view.phase === 'waiting') return beforeTheGame({ view, me, rival, them, yours, wait, now });
  if (view.phase === 'mulligan') {
    const deadline = view.mulliganClock?.endsAt;
    if (view.kept[me] || view.mulliganClock?.seat === rival) return wait(`${them} is looking at the opening hand`, { deadline });
    return yours('Keep this hand?', [button('Keep', { type: 'KEEP' }, true), button('Mulligan: 6 new cards', { type: 'MULLIGAN' })], {
      detail: 'You can mulligan once, and then you play with the new hand.',
      deadline,
    });
  }
  if (view.phase !== 'playing') return wait('The game is over');

  // A question comes before everything else: while one is open the table takes no other move from either seat.
  if (view.question) return { mine: true, question: view.question, title: view.question.text, buttons: [], deadline: view.asking?.deadline };
  if (view.asking) {
    const source = view.asking.source?.name;
    return wait(`${them} is choosing${source ? ` for ${source}` : ''}`, { deadline: view.asking.deadline });
  }

  if (view.manual && !view.manual.agreed && !view.manual.pinned) {
    return view.manual.by === me
      ? wait(`You asked ${them} to fix the board by hand`)
      : yours(`${them} asks to fix the board by hand`, [
          button('Agree', { type: 'TABLE_MANUAL', action: 'accept' }, true),
          button('No', { type: 'TABLE_MANUAL', action: 'decline' }),
        ]);
  }
  if (view.manual) {
    const forWhat = view.manual.name ? ` for ${view.manual.name}` : '';
    if (view.manual.pinned && view.manual.by !== me) return wait(`${them} is fixing the board by hand${forWhat}`);
    return yours(`Manual mode${forWhat}: put the board right by hand`, [button('Done', { type: 'TABLE_MANUAL', action: 'done' }, true)], {
      detail: 'Choose a card or a Gig to see what you can do with it. The turn does not pass until this is done.',
    });
  }

  const program = programToRead(view);
  if (program) {
    return yours(`${them} played ${program.face?.name ?? 'a Program'}`, [button('I have read it', { type: 'ACK_PROGRAM', program: program.handle }, true)], {
      card: program.handle,
      deadline: program.resolving?.at + READ_MS,
    });
  }

  if (view.attack) {
    const { attacker, blocker, target, step, at, id } = view.attack;
    const aim = target.kind === 'gig' ? 'Gig area' : cardName(target.card);
    if (mayReact(view)) {
      return yours(`${cardName(attacker)} attacks your ${aim}`, [button(blocker ? 'Done: fight' : 'No block', { type: 'NO_BLOCK', attack: id }, true)], {
        detail: blocker
          ? `${cardName(blocker)} blocks. You can still react with something QUICK or Call a Legend.`
          : 'Choose a ready Unit with BLOCKER to block, something QUICK, or a Legend to Call. Or let it through.',
        deadline: at + REACT_MS,
      });
    }
    if (step === 'react') return wait(`${them} may react to ${cardName(attacker)}`, { deadline: at + REACT_MS });
    return wait('The table is settling the attack');
  }

  const own = view.cards.find((card) => card.zone === 'resolving' && card.controller === me);
  if (own) return wait(`${them} is reading ${own.face?.name ?? 'your Program'}`, { deadline: own.resolving?.at + READ_MS });
  if (view.ending || view.start?.upkeep || view.pending?.length) return wait('The table is at work');

  const clock = { deadline: view.clock?.endsAt, heldSince: turnClockHeldSince(view) };
  if (view.dice.active !== me) return wait(`${them}'s turn`, clock);
  if (view.start) return yours('Start Phase: roll a die from your fixer', [], { ...clock, fixer: true });
  return yours('Your Main Phase', [button('End turn', { type: 'END_TURN' }, true)], {
    ...clock,
    detail: 'Choose a card to see what you can do with it.',
  });
}

function beforeTheGame({ view, me, rival, them, yours, wait, now }) {
  const change = view.deckChange;
  if (change && change.answer !== 'refused') {
    if (change.seat === me) {
      return wait(change.answer ? 'You may change your deck' : `You asked ${them} to let you change deck`, {
        buttons: [button('Keep my deck', { type: 'DECK_CHANGE', action: 'cancel' }, true)],
      });
    }
    if (change.answer) return wait(`${them} is changing deck`);
    return yours(`${them} asks to change deck`, [
      button('Allow', { type: 'DECK_CHANGE', action: 'allow' }, true),
      button('Refuse', { type: 'DECK_CHANGE', action: 'refuse' }),
    ], { deadline: change.at + DECK_ANSWER_MS, detail: 'With no answer it is allowed.' });
  }
  if (view.presideboardRequired && !view.presideboard) {
    return yours('A deck has a sideboard: show both players\' Legends first', [button('Show the Legends', { type: 'REVEAL_LEGENDS' }, true)]);
  }
  // `presideboard` stays in the view afterwards, so look at who is done and at the time, not at whether it is there.
  const side = view.presideboard;
  if (side && !(side.done.a && side.done.b) && now < side.endsAt) {
    const more = { deadline: side.endsAt, legends: view.rivalLegends };
    return side.done[me]
      ? wait(`${them} is at the sideboard`, more)
      : yours('Your sideboard', [button('I am done', { type: 'PRESIDEBOARD_DONE' }, true)], more);
  }
  const roll = view.rollOff ?? {};
  const legends = view.rivalLegends;
  if (view.rollOffRequired !== false && !roll.winner) {
    if (roll[me] == null) {
      return yours('Roll for who goes first', [button('Roll a d20', { type: 'ROLL_OFF' }, true)], {
        detail: roll[rival] != null ? `${them} rolled ${roll[rival]}.` : roll.round > 1 ? 'A tie: roll again.' : '',
        legends,
      });
    }
    return wait(`You rolled ${roll[me]}. Waiting for ${them}'s roll`, { legends });
  }
  // Without a roll-off, seat a chooses.
  if ((roll.winner ?? 'a') !== me) return wait(`${them} chooses who goes first`, { legends });
  return yours('You choose who goes first', [
    button('I go first', { type: 'START', first: me }, true),
    button(`${them} goes first`, { type: 'START', first: rival }),
  ], { legends });
}

// How long a rival may stay away before the win can be claimed: after a `LEAVE`, and after a dropped line.
const LEFT_MS = 90_000;
const DROPPED_MS = 180_000;

/** What to tell a player whose rival has no connection, or null. `button` is what the player can do about it by now. */
export function absenceOf(view, connected, now, nameOf) {
  const rival = rivalOf(view.viewer);
  if (connected[rival] !== false) return null;
  const them = nameOf(rival);
  if (view.phase === 'waiting') {
    return { text: `${them} is not at the table.`, button: { label: 'Close this table', act: 'closeSetup' } };
  }
  if (view.phase !== 'playing' && view.phase !== 'mulligan') return null;
  const since = view.gone?.[rival];
  const enough = view.goneLeft?.[rival] ? LEFT_MS : DROPPED_MS;
  return {
    text: `${them} ${view.goneLeft?.[rival] ? 'has left' : 'has no connection'}. If they stay away you can claim the win.`,
    since,
    button: since && now - since >= enough ? { label: 'Claim the win', act: 'claimAbsent' } : null,
  };
}

/** How a finished game ended, for the player at seat `view.viewer`. */
export function endingOf(view, nameOf) {
  const me = view.viewer;
  if (view.phase === 'abandoned') {
    // `closed`: the player who was there closed the table. Otherwise somebody was missing for 90 seconds, in a live match.
    const { seat, reason } = view.abandonedBy ?? {};
    if (!seat || reason === 'closed') return { title: 'No game', detail: 'The table was closed before the game began.' };
    return { title: 'No game', detail: `${seat === me ? 'You were' : `${nameOf(seat)} was`} not at the table in time.` };
  }
  const { winner, kind, forfeit, rule } = view.outcome ?? {};
  // Nobody has won until the staff of choom.gg have looked at it.
  if (kind === 'disputed') return { title: 'No agreed result', detail: 'The two players say different things about who won.' };
  const loser = winner === me ? `${nameOf(rivalOf(me))} ` : 'You ';
  const why =
    forfeit === 'left' ? `${loser}left the table.`
    : forfeit === 'rope' ? `${loser}let two turns in a row run out.`
    : kind === 'concede' ? `${loser}conceded.`
    : rule === '1.14' ? `${loser}had no card left to draw.`
    : rule === 'time' ? 'Time was called.'
    : rule ? `${winner === me ? 'You' : nameOf(winner)} had ${view.outcome.gigs ?? 'enough'} Gigs.`
    : 'Both players reported this result.';
  return { title: winner ? (winner === me ? 'You win' : `${nameOf(winner)} wins`) : 'A draw', detail: why };
}

/** The same in one word, for the player's own record. */
export function resultOf(view) {
  if (view.phase === 'abandoned') return 'no game';
  const { winner, kind } = view.outcome ?? {};
  return kind === 'disputed' ? 'disputed' : !winner ? 'draw' : winner === view.viewer ? 'won' : 'lost';
}
