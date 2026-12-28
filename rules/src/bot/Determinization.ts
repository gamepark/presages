import { LocationType } from '../material/LocationType'
import { MaterialType } from '../material/MaterialType'
import { Memory } from '../Memory'
import { PresagesRules } from '../PresagesRules'
import { DECK, getPossibleHolders, Knowledge } from './Knowledge'
import { SimState } from './Sim'
import { toSimState } from './SimAdapter'

/**
 * Everything a player is allowed to know when they must decide: their hand, the cards on the table and in the discard, the size of the other
 * hands, and what they remember about the cards hidden in the other hands (see {@link Knowledge}). The bot never reads anything else from
 * the game, so it does not cheat even though it runs on the server with the complete game state.
 */
export type Observation = {
  /** Seat of the observer */
  seat: number
  /** State of the simulator, where the hidden cards are replaced by 0 */
  state: SimState
  /** Number of cards left in the deck: they are not used during the round */
  deckSize: number
  /** Cards the observer cannot see, wherever they are */
  hiddenCards: number[]
  /** For each hidden card, the locations where it can be: a seat, or {@link DECK_LOCATION} */
  possibleLocations: number[][]
}

export const DECK_LOCATION = -1

export function observe(rules: PresagesRules, player: number): Observation {
  const players = rules.players
  const seat = players.indexOf(player)
  const fullState = toSimState(rules)
  const arcanes = rules.material(MaterialType.Arcane)
  const visible = new Set<number>([...fullState.hands[seat], ...fullState.table.filter((card) => card)])
  for (const item of arcanes.location(LocationType.Discard).getItems()) visible.add(item.id as number)
  // The cards of the game are public: 1 to 29 and the Absolutes dealt face up at the beginning
  const hiddenCards = arcanes
    .getItems()
    .map((item) => item.id as number)
    .filter((card) => !visible.has(card))
    .sort((a, b) => a - b)
  const knowledge = rules.remind<Knowledge | undefined>(Memory.Knowledge) ?? {}
  const otherSeats = players.map((_, index) => index).filter((index) => index !== seat)
  const allLocations = [DECK_LOCATION, ...otherSeats]
  const possibleLocations = hiddenCards.map((card) => {
    const holders = getPossibleHolders(knowledge, card, player)
    if (!holders) return allLocations
    const locations = holders.map((holder) => (holder === DECK ? DECK_LOCATION : players.indexOf(holder))).filter((location) => location !== seat)
    return locations.length ? locations : allLocations
  })
  // The card the observer cannot play is always in their own hand (sent back by The Anger, or received with The Absolute)
  const state: SimState = { ...fullState, hands: fullState.hands.map((hand, index) => (index === seat ? hand : hand.map(() => 0))) }
  return { seat, state, deckSize: arcanes.location(LocationType.Deck).length, hiddenCards, possibleLocations }
}

/**
 * A state of the simulator where the hidden cards are dealt at random, according to what the observer knows.
 * If no deal respects the knowledge (it should not happen), the knowledge is ignored.
 */
export function determinize(observation: Observation, random: () => number): SimState {
  const { state, hiddenCards, possibleLocations, deckSize } = observation
  const capacity = new Map<number, number>([[DECK_LOCATION, deckSize]])
  state.hands.forEach((hand, seat) => {
    if (seat !== observation.seat) capacity.set(seat, hand.length)
  })
  const deal = dealHiddenCards(hiddenCards, possibleLocations, capacity, random) ?? dealHiddenCards(hiddenCards, undefined, capacity, random)!
  const hands = state.hands.map((hand, seat) => (seat === observation.seat ? hand.slice() : []))
  hiddenCards.forEach((card, index) => {
    if (deal[index] !== DECK_LOCATION) hands[deal[index]].push(card)
  })
  return { ...state, hands, table: state.table.slice() }
}

/**
 * Deals the hidden cards in the locations, respecting their capacities and the possible locations of each card.
 * The most constrained cards are dealt first, each in a random location weighted by the remaining capacity.
 */
function dealHiddenCards(
  cards: number[],
  possibleLocations: number[][] | undefined,
  initialCapacity: Map<number, number>,
  random: () => number
): number[] | undefined {
  const allLocations = [...initialCapacity.keys()]
  for (let attempt = 0; attempt < 20; attempt++) {
    const capacity = new Map(initialCapacity)
    const order = cards.map((_, index) => index)
    shuffle(order, random)
    if (possibleLocations) order.sort((a, b) => possibleLocations[a].length - possibleLocations[b].length)
    const deal: number[] = Array.from({ length: cards.length }, () => 0)
    let failed = false
    for (const index of order) {
      const locations = (possibleLocations?.[index] ?? allLocations).filter((location) => (capacity.get(location) ?? 0) > 0)
      const total = locations.reduce((sum, location) => sum + capacity.get(location)!, 0)
      if (total === 0) {
        failed = true
        break
      }
      let pick = random() * total
      let chosen = locations[locations.length - 1]
      for (const location of locations) {
        pick -= capacity.get(location)!
        if (pick < 0) {
          chosen = location
          break
        }
      }
      deal[index] = chosen
      capacity.set(chosen, capacity.get(chosen)! - 1)
    }
    if (!failed) return deal
  }
  return undefined
}

export function shuffle<T>(array: T[], random: () => number) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const tmp = array[i]
    array[i] = array[j]
    array[j] = tmp
  }
}

/** Seeded random generator, so that the bot always plays the same move in the same situation */
export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashString(value: string) {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

