import { MaterialMove, playAction } from '@gamepark/rules-api'
import { sample } from 'es-toolkit'
import { describe, expect, it } from 'vitest'
import { Memory } from '../Memory'
import { PresagesRules } from '../PresagesRules'
import { PresagesSetup } from '../PresagesSetup'
import { ABS_RETURN, DREAM, legalMoves, play, ROUND_OVER, SimState } from './Sim'
import { getSimPhase, toSimMove, toSimState } from './SimAdapter'

const GAMES = Number(process.env.SIM_GAMES ?? 30)

const normalize = (s: SimState) => ({
  hands: s.hands.map((hand) => hand.slice().sort((a, b) => a - b)),
  table: s.table,
  first: s.first,
  law: s.table.includes(15) ? s.law : 0,
  phase: s.phase,
  actor: s.actor,
  aux: s.phase === DREAM || s.phase === ABS_RETURN ? s.aux : -1,
  blocked: s.blocked
})

/** Plays random moves while the rules are in a phase the simulator skips (The Secret, the start of a round) */
function playUntilSimPhase(rules: PresagesRules) {
  while (!rules.isOver() && getSimPhase(rules) === undefined) {
    const player = rules.players.find((player) => rules.isTurnToPlay(player))!
    playAction(rules, sample(rules.getLegalMoves(player)), player)
  }
}

describe('Sim', () => {
  it.each([4, 5, 6])('plays exactly like the rules with %i players', { timeout: 600000 }, (players) => {
    for (let game = 0; game < GAMES; game++) {
      const rules = new PresagesRules(new PresagesSetup().setup({ players }))
      playUntilSimPhase(rules)
      while (!rules.isOver()) {
        const state = toSimState(rules)
        const player = rules.game.rule!.player!
        const ruleMoves = rules.getLegalMoves(player)
        const simMoves = ruleMoves.map((move) => toSimMove(rules, move))
        expect(simMoves.slice().sort((a, b) => a! - b!)).toEqual(legalMoves(state).sort((a, b) => a - b))
        const index = Math.floor(Math.random() * ruleMoves.length)
        const move: MaterialMove = ruleMoves[index]
        const next = play(state, simMoves[index]!)
        const roundsBefore = rules.remind(Memory.RoundWinner) === undefined ? 0 : 1
        const helpBefore = JSON.stringify(rules.game.items[2])
        playAction(rules, move, player)
        playUntilSimPhase(rules)
        const roundEnded = rules.isOver() || JSON.stringify(rules.game.items[2]) !== helpBefore || (roundsBefore === 0 && rules.remind(Memory.RoundWinner) !== undefined)
        if (next.phase === ROUND_OVER) {
          expect(roundEnded).toBe(true)
          const winner = rules.isOver() ? rules.remind<number[]>(Memory.Winners)[0] : rules.remind<number>(Memory.RoundWinner)
          expect(rules.players[next.roundWinner]).toBe(winner)
        } else {
          expect(roundEnded).toBe(false)
          expect(normalize(toSimState(rules)), `after ${simMoves[index]} from ${JSON.stringify(state)}`).toEqual(normalize(next))
          expect(normalize(toSimState(rules))).toEqual(normalize(next))
        }
      }
    }
  })
})
