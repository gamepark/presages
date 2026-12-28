/**
 * Fast simulator of a round of Présages, used by the bot to search the moves.
 *
 * The rules engine is exact but costs about 1 ms per move, because it copies the whole game and builds materials. This simulator works
 * on a minimal state (hands, table, phase) and plays thousands of moves per millisecond. It must behave exactly like the rules: the test
 * Sim.spec.ts plays random games with both and compares the legal moves and the states after each move.
 *
 * Players are designated by their seat: their index in game.players. A move is encoded in a number: card + 64 * seat.
 * The Secret is not simulated: it only reveals information, and the simulator already knows everything.
 */

export const PLACE = 0 // actor plays a card in front of themselves (or anyone for The Dream)
export const LAW = 1 // actor chooses < 15 (card 0) or > 15 (card 1)
export const DREAM = 2 // actor (target of The Dream) plays a card in front of aux (the dreamer)
export const JALOUSIE = 3 // actor swaps their card on the table with the card of another seat
export const ANGER = 4 // actor sends back the card of another seat in its hand
export const BETRAYAL = 5 // actor takes the card of another seat and plays a card of their hand in its place
export const ABS_GIVE = 6 // actor gives a card to another seat
export const ABS_RETURN = 7 // actor gives back a card (except blocked) to aux
export const LUCK = 8 // actor discards a card from their hand (except The Fear)
export const ROUND_OVER = 9

export const FEAR = 12
export const LUCK_CARD = 13
export const MIRROR = 14
export const LAW_CARD = 15
export const MISCHIEF = 17
export const DREAM_CARD = 21
export const PRIDE = 22
export const JALOUSIE_CARD = 23
export const SECRET = 24
export const SADNESS = 26
export const ANGER_CARD = 28
export const BETRAYAL_CARD = 29

export type SimState = {
  /** Number of seats */
  n: number
  /** Team of each seat */
  teams: number[]
  /** Cards in the hand of each seat */
  hands: number[][]
  /** Card in front of each seat, 0 if none */
  table: number[]
  /** Seat starting the trick */
  first: number
  /** The Law: 0 = not chosen yet, 1 = > 15, -1 = < 15 */
  law: number
  phase: number
  /** Seat that must decide */
  actor: number
  /** The Dream: seat of the dreamer. Absolute return: seat of the effect player */
  aux: number
  /** Card the actor cannot play (sent back by The Anger) or give back (received with The Absolute) */
  blocked: number
  /** Team that won the round, when phase is ROUND_OVER */
  winnerTeam: number
  /** Seat that made its team win the round */
  roundWinner: number
}

export const moveCard = (move: number) => move & 63
export const moveSeat = (move: number) => move >> 6
export const encodeMove = (card: number, seat: number) => card | (seat << 6)

export const isGreen = (card: number) => card <= 8 || card === MISCHIEF
export const isYellow = (card: number) => card >= 9 && card <= 17
export const isRed = (card: number) => card >= 17 && card <= 25
export const isBlue = (card: number) => card >= 26 || card === MISCHIEF

export function cloneState(s: SimState): SimState {
  return {
    n: s.n,
    teams: s.teams,
    hands: s.hands.map((hand) => hand.slice()),
    table: s.table.slice(),
    first: s.first,
    law: s.law,
    phase: s.phase,
    actor: s.actor,
    aux: s.aux,
    blocked: s.blocked,
    winnerTeam: s.winnerTeam,
    roundWinner: s.roundWinner
  }
}

export function tableCount(s: SimState) {
  let count = 0
  for (let i = 0; i < s.n; i++) if (s.table[i]) count++
  return count
}

function lawOnTable(s: SimState) {
  for (let i = 0; i < s.n; i++) if (s.table[i] === LAW_CARD) return true
  return false
}

/** Cards of the hand that can be played, considering The Law (if no card respects it, any card can be played) */
export function playableCards(s: SimState, hand: number[], blocked: number): number[] {
  const cards = blocked ? hand.filter((card) => card !== blocked) : hand
  if (!lawOnTable(s)) return cards
  const lower = s.law === -1
  const respecting = cards.filter((card) => (lower ? card < LAW_CARD : card > LAW_CARD))
  return respecting.length ? respecting : cards
}

export function legalMoves(s: SimState): number[] {
  const moves: number[] = []
  const actor = s.actor
  switch (s.phase) {
    case PLACE: {
      for (const card of playableCards(s, s.hands[actor], s.blocked)) {
        if (card === DREAM_CARD) {
          for (let seat = 0; seat < s.n; seat++) if (!s.table[seat]) moves.push(encodeMove(card, seat))
        } else {
          moves.push(encodeMove(card, actor))
        }
      }
      return moves
    }
    case LAW:
      return [0, 1]
    case DREAM:
      for (const card of playableCards(s, s.hands[actor], 0)) moves.push(encodeMove(card, s.aux))
      return moves
    case JALOUSIE:
    case ANGER:
      for (let seat = 0; seat < s.n; seat++) if (seat !== actor && s.table[seat]) moves.push(encodeMove(0, seat))
      return moves
    case BETRAYAL: {
      const cards = playableCards(s, s.hands[actor], 0)
      for (let seat = 0; seat < s.n; seat++) {
        if (seat === actor || !s.table[seat]) continue
        for (const card of cards) moves.push(encodeMove(card, seat))
      }
      return moves
    }
    case ABS_GIVE: {
      const cards = s.hands[actor]
      for (let seat = 0; seat < s.n; seat++) {
        if (seat === actor) continue
        for (const card of cards) moves.push(encodeMove(card, seat))
      }
      return moves
    }
    case ABS_RETURN:
      for (const card of s.hands[actor]) if (card !== s.blocked) moves.push(encodeMove(card, s.aux))
      return moves
    case LUCK:
      for (const card of s.hands[actor]) if (card !== FEAR) moves.push(card)
      return moves
  }
  return moves
}


function removeCard(hand: number[], card: number) {
  const index = hand.indexOf(card)
  if (index === -1) throw new Error(`Card ${card} is not in hand ${hand}`)
  hand.splice(index, 1)
}

/** Plays a move on a copy of the state */
export function play(state: SimState, move: number): SimState {
  const s = cloneState(state)
  playInPlace(s, move)
  return s
}

export function playInPlace(s: SimState, move: number) {
  const card = moveCard(move)
  const seat = moveSeat(move)
  const actor = s.actor
  switch (s.phase) {
    case PLACE:
      removeCard(s.hands[actor], card)
      s.table[seat] = card
      s.blocked = 0
      return trigger(s, card, seat, actor, false)
    case LAW:
      s.law = card ? 1 : -1
      return advance(s)
    case DREAM: {
      const dreamer = s.aux
      removeCard(s.hands[actor], card)
      s.table[dreamer] = card
      return trigger(s, card, dreamer, actor, false)
    }
    case JALOUSIE: {
      const myCard = s.table[actor]
      s.table[actor] = s.table[seat]
      s.table[seat] = myCard
      return advance(s)
    }
    case ANGER: {
      const sentBack = s.table[seat]
      s.table[seat] = 0
      s.hands[seat].push(sentBack)
      s.phase = PLACE
      s.actor = seat
      s.blocked = sentBack
      return
    }
    case BETRAYAL: {
      const taken = s.table[seat]
      removeCard(s.hands[actor], card)
      s.hands[actor].push(taken)
      s.table[seat] = card
      return trigger(s, card, seat, actor, true)
    }
    case ABS_GIVE:
      removeCard(s.hands[actor], card)
      s.hands[seat].push(card)
      s.phase = ABS_RETURN
      s.aux = actor
      s.actor = seat
      s.blocked = card
      return
    case ABS_RETURN:
      removeCard(s.hands[actor], card)
      s.hands[seat].push(card)
      s.blocked = 0
      return advance(s)
    case LUCK:
      removeCard(s.hands[actor], card)
      return checkEndOfRound(s)
  }
  throw new Error(`Cannot play in phase ${s.phase}`)
}

/** Immediate effect of a card placed in front of a seat. activeSeat is the seat that placed it. */
function trigger(s: SimState, card: number, seat: number, activeSeat: number, viaBetrayal: boolean) {
  if (card >= 30) {
    s.phase = ABS_GIVE
    s.actor = seat
    return
  }
  switch (card) {
    case ANGER_CARD:
    case BETRAYAL_CARD:
    case JALOUSIE_CARD:
      if (tableCount(s) === 1) return advance(s)
      s.phase = card === ANGER_CARD ? ANGER : card === BETRAYAL_CARD ? BETRAYAL : JALOUSIE
      s.actor = seat
      return
    case LAW_CARD:
      if (tableCount(s) === s.n) return advance(s)
      s.law = 0
      s.phase = LAW
      s.actor = seat
      return
    case DREAM_CARD:
      if (viaBetrayal || tableCount(s) === s.n || activeSeat === seat) return advance(s)
      s.phase = DREAM
      s.actor = seat
      s.aux = activeSeat
      return
  }
  return advance(s)
}

function advance(s: SimState) {
  for (let i = 0; i < s.n; i++) {
    const seat = (s.first + i) % s.n
    if (!s.table[seat]) {
      s.phase = PLACE
      s.actor = seat
      s.blocked = 0
      return
    }
  }
  resolveTrick(s)
}

/** Seat of the card that wins the trick */
export function trickWinner(table: number[]): number {
  let hasMirror = false
  let hasSadness = false
  for (const card of table) {
    if (card === MIRROR) hasMirror = true
    else if (card === SADNESS) hasSadness = true
  }
  if (hasMirror) {
    let best = 0
    for (let seat = 1; seat < table.length; seat++) if (table[seat] < table[best]) best = seat
    return best
  }
  let max = 0
  for (let seat = 1; seat < table.length; seat++) if (table[seat] > table[max]) max = seat
  if (!hasSadness) return max
  let second = -1
  for (let seat = 0; seat < table.length; seat++) {
    if (seat !== max && (second === -1 || table[seat] > table[second])) second = seat
  }
  return second
}

/** True if the card is discarded by one of the effects of the cards on the table (The Fear and the winning card excepted) */
export function isDiscardedByEffect(card: number, table: number[]): boolean {
  if (card === FEAR) return false
  for (const effect of table) {
    if (canDiscard(effect, card, table)) return true
  }
  return false
}

function canDiscard(effect: number, card: number, table: number[]): boolean {
  switch (effect) {
    case 1:
      return isGreen(card) && !table.some((other) => isGreen(other) && other > card)
    case 2:
      return card === 2 && count(table, isGreen) > 1
    case 3:
      return card === 3 && table.some(isYellow)
    case 4:
      return card === 4 && table.some(isRed)
    case 5:
      return card === 5 && table.some(isBlue)
    case 6:
      return card === 6 && !table.some((other) => other < 6)
    case 7:
      return card === 7 && count(table, isGreen) === 1
    case 8:
      return isGreen(card) && !table.some((other) => isGreen(other) && other < card)
    case 9:
      return isYellow(card) && !table.some((other) => isYellow(other) && other > card)
    case 10:
      return card === 10 && table.some((other) => other >= 30)
    case 11:
      return card === 11 && count(table, isYellow) === 1
    case 16:
      return isYellow(card) && !table.some((other) => isYellow(other) && other < card)
    case 18:
      return isRed(card) && !table.some((other) => isRed(other) && other > card)
    case 19:
      return card === 19 && count(table, isRed) === 1
    case 20:
      return !table.some((other) => other < card)
    case 25:
      return isRed(card) && !table.some((other) => isRed(other) && other < card)
    case 27:
      return isYellow(card)
  }
  return false
}

const count = (table: number[], predicate: (card: number) => boolean) => {
  let result = 0
  for (const card of table) if (predicate(card)) result++
  return result
}

export type TrickOutcome = {
  winner: number
  /** discarded[seat] is true if the card in front of the seat is discarded */
  discarded: boolean[]
}

export function trickOutcome(table: number[]): TrickOutcome {
  const winner = trickWinner(table)
  return { winner, discarded: table.map((card, seat) => seat === winner || isDiscardedByEffect(card, table)) }
}

function resolveTrick(s: SimState) {
  const { winner, discarded } = trickOutcome(s.table)
  let luckSeat = -1
  let forced = -1
  for (let seat = 0; seat < s.n; seat++) {
    const card = s.table[seat]
    if (card === PRIDE) forced = (seat + 1) % s.n
    if (discarded[seat]) {
      if (card === LUCK_CARD) luckSeat = seat
    } else {
      s.hands[seat].push(card)
    }
    s.table[seat] = 0
  }
  s.first = forced !== -1 ? forced : winner
  s.law = 0
  s.blocked = 0
  if (luckSeat !== -1 && s.hands[luckSeat].some((card) => card !== FEAR)) {
    s.phase = LUCK
    s.actor = luckSeat
    return
  }
  checkEndOfRound(s)
}

function checkEndOfRound(s: SimState) {
  let winner = -1
  for (let seat = 0; seat < s.n; seat++) {
    const hand = s.hands[seat]
    if (hand.length > 1) continue
    if (winner === -1) {
      winner = seat
      continue
    }
    const best = s.hands[winner]
    if (hand.length < best.length || (hand.length === best.length && (hand[0] ?? 0) > (best[0] ?? 0))) winner = seat
  }
  if (winner !== -1) {
    s.phase = ROUND_OVER
    s.winnerTeam = s.teams[winner]
    s.roundWinner = winner
    return
  }
  s.phase = PLACE
  s.actor = s.first
}
