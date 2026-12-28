import { isMoveItemsAtOnce, isMoveItemType, MaterialGame, MaterialItem, MaterialMove } from '@gamepark/rules-api'
import { LocationType } from '../material/LocationType'
import { MaterialType } from '../material/MaterialType'
import { Memory } from '../Memory'
import { PresagesRules } from '../PresagesRules'
import { Visibility } from '../rules/Visibility'

/**
 * What each player knows about the location of the cards that are not visible to everybody, so that the bots can have a perfect memory
 * without seeing the cards of the others: the rules only give them the current state of the game, not its history.
 *
 * For each card, the list of the possible holders of the card for each observer. A holder is a player id, or {@link DECK} for the cards
 * that were not dealt. The observer {@link EVERYBODY} stands for the knowledge shared by all players. A card that has no entry for an
 * observer can be anywhere they cannot see.
 *
 * Players learn where cards are when:
 * - a card goes back from the table to a hand (end of trick, The Anger, The Betrayal): everybody knows it,
 * - a card is given with The Absolute: the giver and the receiver know it; the others only know it may have changed hands,
 * - a card is shown with The Secret: the player who sees it knows it,
 * - a player does not respect The Law: everybody knows they have no card respecting it.
 *
 * Private knowledge is removed from the views of the other players, see {@link getKnowledgeView}.
 */
export type Knowledge = Record<number, Record<number, number[]>>

export const EVERYBODY = 0
export const DECK = 0

const getKnowledge = (rules: PresagesRules) => rules.remind<Knowledge | undefined>(Memory.Knowledge) ?? {}

/** The possible holders of a card according to an observer, or undefined if they know nothing about it */
export function getPossibleHolders(knowledge: Knowledge, card: number, observer: number): number[] | undefined {
  const entry = knowledge[card]
  return entry ? (entry[observer] ?? entry[EVERYBODY]) : undefined
}

/**
 * Updates the knowledge of the players before a move is played. Called by {@link PresagesRules.play}.
 */
export function updateKnowledge(rules: PresagesRules, move: MaterialMove) {
  if (isMoveItemsAtOnce(move) && move.itemType === MaterialType.Arcane && move.location.type === LocationType.Deck) {
    rules.forget(Memory.Knowledge) // End of round: all the cards are shuffled
    return
  }
  if (!isMoveItemType(MaterialType.Arcane)(move)) return
  const item = rules.material(MaterialType.Arcane).getItem(move.itemIndex) as MaterialItem | undefined
  const card = item?.id as number | undefined
  if (!item || card === undefined) return // Hidden card in a client view
  const from = item.location
  const to = move.location
  const knowledge = getKnowledge(rules)
  if (to.type === LocationType.Table || to.type === LocationType.Discard) {
    if (to.type === LocationType.Table && from.type === LocationType.Hand) inferFromTheLaw(rules, knowledge, card, from.player!)
    delete knowledge[card]
  } else if (to.type === LocationType.Hand) {
    if (from.type === LocationType.Table) {
      knowledge[card] = { [EVERYBODY]: [to.player!] }
    } else if (from.type === LocationType.Hand && from.player !== to.player) {
      if (to.rotation === Visibility.TEMPORARY_VISIBLE_FOR_ME) {
        setPossibleHolders(rules, knowledge, card, (observer, holders) => (observer === to.player ? [from.player!] : holders))
      } else if (to.rotation === Visibility.HIDDEN_FOR_EVERYONE) {
        hiddenTransfer(rules, knowledge, card, from.player!, to.player!)
      }
    } else if (from.type === LocationType.Deck) {
      delete knowledge[card]
    }
  } else {
    return
  }
  if (Object.keys(knowledge).length) rules.memorize(Memory.Knowledge, knowledge)
  else rules.forget(Memory.Knowledge)
}

/**
 * Changes the possible holders of a card for every observer, then stores them in the most compact way.
 */
function setPossibleHolders(rules: PresagesRules, knowledge: Knowledge, card: number, update: (observer: number, holders?: number[]) => number[] | undefined) {
  const entries: Record<number, number[]> = {}
  for (const observer of rules.players) {
    const holders = update(observer, getPossibleHolders(knowledge, card, observer))
    if (holders) entries[observer] = holders.slice().sort((a, b) => a - b)
  }
  const values = Object.values(entries)
  if (values.length === 0) {
    delete knowledge[card]
  } else if (values.length === rules.players.length && values.every((holders) => holders.join() === values[0].join())) {
    knowledge[card] = { [EVERYBODY]: values[0] }
  } else {
    knowledge[card] = entries
  }
}

/**
 * A card is given secretly from a player to another (The Absolute): both know where it is.
 * For the others, any card that may have been in the hand of the giver may now be in the hand of the receiver.
 */
function hiddenTransfer(rules: PresagesRules, knowledge: Knowledge, card: number, giver: number, receiver: number) {
  const cards = new Set([card, ...Object.keys(knowledge).map(Number)])
  for (const other of cards) {
    setPossibleHolders(rules, knowledge, other, (observer, holders) => {
      if (observer === giver || observer === receiver) return other === card ? [receiver] : holders
      if (holders?.includes(giver) && !holders.includes(receiver)) return [...holders, receiver]
      return holders
    })
  }
}

/**
 * When a player plays a card that does not respect The Law, everybody knows that they had no card respecting it in their hand.
 */
function inferFromTheLaw(rules: PresagesRules, knowledge: Knowledge, card: number, player: number) {
  const arcanes = rules.material(MaterialType.Arcane)
  if (!arcanes.location(LocationType.Table).id(15).length) return
  const law = rules.remind<number | undefined>(Memory.TheLaw)
  const respects = (id: number) => (law !== undefined && law < 0 ? id < 15 : id > 15)
  if (respects(card)) return
  const blockedIndex = rules.remind<number | undefined>(Memory.BlockedCard)
  const blockedCard = blockedIndex !== undefined ? (arcanes.getItem(blockedIndex)?.id as number | undefined) : undefined
  const holders = [DECK, ...rules.players]
  const hiddenCards = arcanes.location((location) => location.type === LocationType.Hand || location.type === LocationType.Deck)
  for (const hiddenCard of hiddenCards.getItems()) {
    const id = hiddenCard.id as number | undefined
    if (id === undefined || !respects(id) || id === blockedCard) continue
    setPossibleHolders(rules, knowledge, id, (_observer, possibleHolders) => {
      const result = (possibleHolders ?? holders).filter((holder) => holder !== player)
      return result.length ? result : possibleHolders
    })
  }
}

/**
 * The knowledge a player is allowed to see: what everybody knows, and what they know themselves.
 */
export function getKnowledgeView(game: MaterialGame, player?: number): Knowledge | undefined {
  const knowledge = game.memory[Memory.Knowledge] as Knowledge | undefined
  if (!knowledge) return undefined
  const view: Knowledge = {}
  for (const card in knowledge) {
    const entry = knowledge[card]
    if (player !== undefined && entry[player]) view[card] = { [player]: entry[player] }
    else if (entry[EVERYBODY]) view[card] = { [EVERYBODY]: entry[EVERYBODY] }
  }
  return view
}
