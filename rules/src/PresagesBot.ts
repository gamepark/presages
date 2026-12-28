import { isCustomMoveType, isMoveItemType, MaterialGame, MaterialMove } from '@gamepark/rules-api'
import { minBy } from 'es-toolkit'
import { determinize, hashString, mulberry32, observe, Observation } from './bot/Determinization'
import { getPossibleHolders, Knowledge } from './bot/Knowledge'
import { defaultWeights, EvaluationWeights, Search } from './bot/Search'
import { legalMoves, SimState } from './bot/Sim'
import { getSimPhase, toMaterialMove } from './bot/SimAdapter'
import { LocationType } from './material/LocationType'
import { MaterialType } from './material/MaterialType'
import { Memory } from './Memory'
import { PresagesRules } from './PresagesRules'
import { CustomMoveType } from './rules/CustomMoveType'
import { RuleId } from './rules/RuleId'

export type BotOptions = {
  /** Number of random deals of the hidden cards searched */
  samples: number
  /** Maximum number of positions searched for one decision, all deals included */
  budget: number
  /** Maximum number of tricks searched ahead */
  maxTricks: number
  /** Two moves whose values differ by less than this are considered equivalent, the shortest search decides between them */
  equivalence: number
  weights: EvaluationWeights
}

export const defaultBotOptions: BotOptions = {
  samples: 40,
  budget: 400000,
  maxTricks: 3,
  equivalence: 0.01,
  weights: defaultWeights
}

/**
 * AI used to play the bots of the 2 and 3 players games (they play the empty seats) and the tutorial opponents.
 *
 * The bot does not cheat: it only uses what its player can see and remember (see {@link observe}). It deals the cards it does not know at
 * random many times, according to what it remembers, searches the best moves in each of these deals with an alpha-beta search
 * on a fast simulator of the rules (see Sim.ts), and plays the move that is the best on average.
 *
 * When several moves are equivalent (for instance the round is won whatever happens), it plays the one that is the best at the end of
 * the current trick: a human expects their partner to make the teammates discard and the opponents keep their cards.
 */
export const PresagesBot = (game: MaterialGame, player: number, options: BotOptions = defaultBotOptions): MaterialMove[] => {
  const rules = new PresagesRules(game)
  const legal = rules.getLegalMoves(player)
  if (legal.length <= 1) return legal
  switch (rules.game.rule?.id) {
    case RuleId.TheSecretForMe:
      return [chooseSecret(rules, player, legal)]
    case RuleId.TheSecretForOther:
      return [chooseCardToShow(rules, player, legal)]
  }
  if (getSimPhase(rules) === undefined) return [legal[0]]
  const observation = observe(rules, player)
  return [toMaterialMove(rules, chooseSimMove(observation, options), player)]
}

/** Values of each legal move, averaged on all the deals, and the move chosen */
export type Decision = {
  moves: number[]
  values: number[]
  shortValues: number[]
  tricks: number
  move: number
}

export function decide(observation: Observation, options: BotOptions = defaultBotOptions): Decision {
  const random = mulberry32(hashString(JSON.stringify(observation)))
  const deals: SimState[] = []
  for (let i = 0; i < options.samples; i++) deals.push(determinize(observation, random))
  const moves = legalMoves(observation.state)
  const team = observation.state.teams[observation.seat]
  let values: number[] | undefined
  let shortValues: number[] | undefined
  let tricks = 0
  let nodesLeft = options.budget
  let dealsSearched = 0
  for (let depth = 1; depth <= options.maxTricks; depth++) {
    const search = new Search(team, options.weights, nodesLeft)
    const results = searchDeals(search, depth === 1 ? deals : deals.slice(0, dealsSearched), moves, depth)
    // The first search may stop before the end of the deals when the trick is big; the deeper searches must search the same deals
    if (depth === 1 ? results.deals < MIN_DEALS : results.deals < dealsSearched) break
    dealsSearched = results.deals
    nodesLeft -= search.nodes
    values = results.values
    shortValues ??= values
    tricks = depth
    if (search.complete || results.deals < deals.length || search.nodes * 8 > nodesLeft) break // One trick deeper costs much more
  }
  if (!values || !shortValues) {
    // Even the current trick is too big to search: search less moves ahead, evaluating the positions in the middle of the trick
    for (let maxPlies = 2; ; maxPlies++) {
      const search = new Search(team, options.weights, options.budget / 2)
      search.maxPlies = maxPlies
      const results = searchDeals(search, deals.slice(0, MIN_DEALS), moves, 1)
      if (results.deals < MIN_DEALS) break
      values = results.values
      tricks = 1
      if (!search.pliesLimitReached) break
    }
    if (!values) throw new Error('The bot could not even search its own moves') // Only one node per move at depth 2
    shortValues = values
  }
  const best = Math.max(...values)
  const candidates = moves.map((_, index) => index).filter((index) => values![index] >= best - options.equivalence)
  const chosen = candidates.reduce((a, b) => (shortValues![b] > shortValues![a] ? b : a))
  return { moves, values, shortValues, tricks, move: moves[chosen] }
}

/** Minimum number of deals searched to take a decision */
const MIN_DEALS = 8

/** Searches the deals until the budget of the search is exceeded, and averages the values of the moves */
function searchDeals(search: Search, deals: SimState[], moves: number[], tricks: number) {
  const totals = moves.map(() => 0)
  let count = 0
  for (const deal of deals) {
    const dealValues = search.searchRoot(deal, moves, tricks)
    if (!dealValues) break
    dealValues.forEach((value, index) => (totals[index] += value))
    count++
  }
  return { deals: count, values: totals.map((total) => total / Math.max(count, 1)) }
}

function chooseSimMove(observation: Observation, options: BotOptions): number {
  return decide(observation, options).move
}

/**
 * The Secret: ask the opponent closest to winning the round to show a card.
 */
function chooseSecret(rules: PresagesRules, player: number, legal: MaterialMove[]): MaterialMove {
  const team = rules.remind(Memory.Team, player)
  const opponents = rules.players.filter((other) => rules.remind(Memory.Team, other) !== team)
  const handSize = (other: number) => rules.material(MaterialType.Arcane).location(LocationType.Hand).player(other).length
  const target = minBy(opponents, handSize)!
  const askTarget = legal.find((move) => isCustomMoveType(CustomMoveType.SeeCard)(move) && move.data === target)
  if (askTarget) return askTarget
  // Otherwise show a card to a teammate
  const showToTeammate = legal.filter((move) => isMoveItemType(MaterialType.Arcane)(move) && rules.remind(Memory.Team, move.location.player) === team)
  return showToTeammate[0] ?? legal[0]
}

/**
 * The Secret: show a card the other player already knows if possible, otherwise the lowest card.
 */
function chooseCardToShow(rules: PresagesRules, player: number, legal: MaterialMove[]): MaterialMove {
  const viewer = rules.remind<number>(Memory.EffectPlayer)
  const knowledge = rules.remind<Knowledge | undefined>(Memory.Knowledge) ?? {}
  const arcanes = rules.material(MaterialType.Arcane)
  const cardOf = (move: MaterialMove) => (isMoveItemType(MaterialType.Arcane)(move) ? (arcanes.getItem(move.itemIndex).id as number) : 0)
  const known = legal.find((move) => getPossibleHolders(knowledge, cardOf(move), viewer)?.join() === String(player))
  return known ?? minBy(legal, cardOf)!
}

