import { ABS_GIVE, ABS_RETURN, legalMoves, LUCK, moveCard, play, PLACE, ROUND_OVER, SimState, tableCount } from './Sim'

/**
 * Weights of the evaluation function, fitted by logistic regression on the winner of the round in 18,000 positions of games between bots.
 *
 * Score of a player at the beginning of a trick: handSize[cards] + position * (place in the next trick, 0 first to 1 last)
 * + qualityFactor[cards] * average quality of their cards. Score of a team: sum of its players + minHand[fewest cards of a member].
 * The winning chance of a team is the softmax of the team scores.
 */
export type EvaluationWeights = {
  /** Index = number of cards in hand */
  handSize: number[]
  position: number
  /** Index = number of cards in hand */
  qualityFactor: number[]
  /** Index = number of cards of the player of the team who has the fewest */
  minHand: number[]
  /** Value of holding each card (index = card): high for the cards that help to win a trick or get rid of others, like The Absolute */
  quality: number[]
  /** Value of each card of difference in the hands at the end of a round, only to choose between moves that win or lose anyway */
  tieBreak: number
}

export const defaultWeights: EvaluationWeights = {
  handSize: [0, 0, 1.537, 1.398, 1.416, 1.411, 1.4],
  position: 0.41,
  qualityFactor: [0, 0, 1, 1.882, 2.054, 2.301, 2.4],
  minHand: [0, 0, 0, -1.147, -2.09, -2.911, -3.6],
  quality: [
    0, -0.262, -0.117, -0.026, -0.172, -0.132, -0.527, -0.514, -0.442, -0.215, -0.43, -0.474, -0.722, -0.184, -0.021, 0.574, -0.481, -0.579,
    -0.571, -0.36, -0.637, 0.323, -0.092, 0.469, -0.388, -0.248, -0.547, -0.085, 0.601, 1.856, 0.93, 0.76, 0.627, 0.652, 0.714, 0.721
  ],
  tieBreak: 0.002
}

class BudgetExceeded extends Error {}

/**
 * Alpha-beta search on a state of the simulator where all the cards are known (a determinization), from the point of view of a team.
 * The other teams are all considered as allied against it (paranoid search, it only matters with 6 players).
 *
 * The search stops at the beginning of a trick once it has searched the given number of tricks, or at the end of the round.
 * Values are winning chances between -1 (the round is lost) and 1 (the round is won).
 */
export class Search {
  nodes = 0
  /** True if the search went until the end of the round everywhere: searching more tricks would not change anything */
  complete = true
  /** Maximum depth in moves, beyond which positions are evaluated in the middle of a trick: only when a trick is too big to search */
  maxPlies = Infinity
  /** True if the search was stopped by maxPlies somewhere */
  pliesLimitReached = false

  constructor(
    private readonly team: number,
    private readonly weights: EvaluationWeights,
    private readonly budget = Infinity
  ) {}

  /**
   * @returns the value of each legal move of the root state, or undefined if the budget of nodes is exceeded
   */
  searchRoot(state: SimState, moves: number[], tricks: number): number[] | undefined {
    try {
      return moves.map((move) => this.value(play(state, move), tricks, 1, -Infinity, Infinity))
    } catch (error) {
      if (error instanceof BudgetExceeded) return undefined
      throw error
    }
  }

  private value(s: SimState, tricks: number, ply: number, alpha: number, beta: number): number {
    if (s.phase === ROUND_OVER) return this.evaluateRoundOver(s)
    if (s.phase === PLACE && tableCount(s) === 0 && --tricks === 0) {
      this.complete = false
      return this.evaluate(s)
    }
    if (ply >= this.maxPlies) {
      this.pliesLimitReached = true
      return this.evaluate(s, true)
    }
    if (++this.nodes > this.budget) throw new BudgetExceeded()
    const moves = this.getMovesOfInterest(s)
    if (s.teams[s.actor] === this.team) {
      let best = -Infinity
      for (const move of moves) {
        const value = this.value(play(s, move), tricks, ply + 1, alpha, beta)
        if (value > best) {
          best = value
          if (best > alpha) alpha = best
          if (alpha >= beta) break
        }
      }
      return best
    } else {
      let best = Infinity
      for (const move of moves) {
        const value = this.value(play(s, move), tricks, ply + 1, alpha, beta)
        if (value < best) {
          best = value
          if (best < beta) beta = best
          if (alpha >= beta) break
        }
      }
      return best
    }
  }

  /**
   * Below the root, the choices of cards to get rid of with The Absolute and The Luck are reduced to the worst card of the hand:
   * they multiply the size of the tree and the worst card is nearly always the right choice.
   */
  getMovesOfInterest(s: SimState): number[] {
    const moves = legalMoves(s)
    if (s.phase !== ABS_GIVE && s.phase !== ABS_RETURN && s.phase !== LUCK) return moves
    let worst = -1
    for (const move of moves) {
      if (worst === -1 || this.weights.quality[moveCard(move)] < this.weights.quality[worst]) worst = moveCard(move)
    }
    return moves.filter((move) => moveCard(move) === worst)
  }

  /**
   * The round is won or lost. Between rounds that are won or lost anyway, prefer to have made the teammates discard rather than the
   * opponents: the remaining cards do not matter for the next round, but a human expects their partner to play like that.
   */
  evaluateRoundOver(s: SimState): number {
    let difference = 0
    for (let seat = 0; seat < s.n; seat++) difference += s.teams[seat] === this.team ? -s.hands[seat].length : s.hands[seat].length
    return (s.winnerTeam === this.team ? 1 : -1) + difference * this.weights.tieBreak
  }

  /**
   * Winning chances at the beginning of a trick, estimated from the number of cards in each hand, their quality, and the order of play.
   * In the middle of a trick, the cards on the table are counted as if they were still in the hands, so that the players who have already
   * played are not favored.
   */
  evaluate(s: SimState, midTrick = false): number {
    const w = this.weights
    const maxSize = w.handSize.length - 1
    const scores = [0, 0, 0, 0]
    const minSizes = [maxSize, maxSize, maxSize, maxSize]
    const present = [false, false, false, false]
    for (let seat = 0; seat < s.n; seat++) {
      const hand = s.hands[seat]
      const onTable = midTrick && s.table[seat] ? 1 : 0
      const cards = hand.length + onTable
      const size = cards < maxSize ? cards : maxSize
      let quality = onTable ? w.quality[s.table[seat]] : 0
      for (let i = 0; i < hand.length; i++) quality += w.quality[hand[i]]
      const team = s.teams[seat]
      scores[team] += w.handSize[size] + (w.position * ((seat - s.first + s.n) % s.n)) / (s.n - 1) + (w.qualityFactor[size] * quality) / cards
      if (size < minSizes[team]) minSizes[team] = size
      present[team] = true
    }
    // Softmax of the team scores: with 2 teams, 2 * chance - 1 = tanh(difference / 2)
    const mine = scores[this.team] + w.minHand[minSizes[this.team]]
    let sum = 0
    for (let team = 1; team <= 3; team++) {
      if (present[team]) sum += Math.exp(scores[team] + w.minHand[minSizes[team]] - mine)
    }
    return 0.95 * (2 / sum - 1)
  }
}
