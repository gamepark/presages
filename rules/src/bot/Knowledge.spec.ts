import { playAction } from '@gamepark/rules-api'
import { sample } from 'es-toolkit'
import { describe, expect, it } from 'vitest'
import { LocationType } from '../material/LocationType'
import { MaterialType } from '../material/MaterialType'
import { Memory } from '../Memory'
import { PresagesRules } from '../PresagesRules'
import { PresagesSetup } from '../PresagesSetup'
import { observe } from './Determinization'
import { DECK, EVERYBODY, getPossibleHolders, Knowledge } from './Knowledge'
import { getSimPhase } from './SimAdapter'

function playRandomGame(players: number, check: (rules: PresagesRules) => void) {
  const rules = new PresagesRules(new PresagesSetup().setup({ players }))
  while (!rules.isOver()) {
    check(rules)
    const player = rules.players.find((player) => rules.isTurnToPlay(player))!
    playAction(rules, sample(rules.getLegalMoves(player)), player)
  }
}

describe('Knowledge', () => {
  it.each([4, 5, 6])('is always true with %i players', { timeout: 120000 }, (players) => {
    let entries = 0
    for (let game = 0; game < 100; game++) {
      playRandomGame(players, (rules) => {
        const knowledge = rules.remind<Knowledge | undefined>(Memory.Knowledge) ?? {}
        for (const item of rules.material(MaterialType.Arcane).getItems()) {
          const card = item.id as number
          // During The Secret, a card shown is in the hand of the player who sees it, but it still belongs to its owner
          if (item.location.rotation === 3) continue
          const holder = item.location.type === LocationType.Hand ? item.location.player! : item.location.type === LocationType.Deck ? DECK : undefined
          for (const observer of rules.players) {
            const holders = getPossibleHolders(knowledge, card, observer)
            if (!holders) continue
            entries++
            expect(holder, `card ${card} for observer ${observer}: ${JSON.stringify(knowledge[card])}`).toBeDefined()
            expect(holders).toContain(holder)
          }
        }
      })
    }
    expect(entries).toBeGreaterThan(1000)
  })

  it('only shows to a player what they know', { timeout: 120000 }, () => {
    let privateEntries = 0
    for (let game = 0; game < 50; game++) {
      playRandomGame(4, (rules) => {
        const knowledge = rules.remind<Knowledge | undefined>(Memory.Knowledge) ?? {}
        for (const player of [...rules.players, undefined]) {
          const view = (rules.getView(player).memory[Memory.Knowledge] ?? {}) as Knowledge
          for (const card in view) {
            for (const observer in view[card]) {
              expect([String(EVERYBODY), String(player)]).toContain(observer)
              if (Number(observer) !== EVERYBODY) privateEntries++
              expect(view[card][observer]).toEqual(player === undefined ? knowledge[card][EVERYBODY] : getPossibleHolders(knowledge, Number(card), player))
            }
          }
        }
      })
    }
    expect(privateEntries).toBeGreaterThan(0)
  })

  it('is the only source of the bot about the hidden cards', { timeout: 120000 }, () => {
    let checks = 0
    for (let game = 0; game < 30; game++) {
      playRandomGame(4, (rules) => {
        if (getSimPhase(rules) === undefined) return
        const player = rules.game.rule!.player!
        const observation = JSON.stringify(observe(rules, player))
        // Swap two cards the player knows nothing about between the other hands and the deck: they must not see the difference
        const knowledge = rules.remind<Knowledge | undefined>(Memory.Knowledge) ?? {}
        const unknown = rules
          .material(MaterialType.Arcane)
          .location((location) => (location.type === LocationType.Hand && location.player !== player) || location.type === LocationType.Deck)
          .filter((item) => !getPossibleHolders(knowledge, item.id as number, player))
          .getIndexes()
        if (unknown.length < 2) return
        const [a, b] = [sample(unknown), sample(unknown)]
        const items = rules.game.items[MaterialType.Arcane]!
        const swapped = new PresagesRules(JSON.parse(JSON.stringify(rules.game)))
        const swappedItems = swapped.game.items[MaterialType.Arcane]!
        swappedItems[a].id = items[b].id
        swappedItems[b].id = items[a].id
        expect(JSON.stringify(observe(swapped, player))).toEqual(observation)
        checks++
      })
    }
    expect(checks).toBeGreaterThan(100)
  })
})
