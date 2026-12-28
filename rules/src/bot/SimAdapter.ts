import { isCustomMoveType, isMoveItemType, MaterialMove } from '@gamepark/rules-api'
import { LocationType } from '../material/LocationType'
import { MaterialType } from '../material/MaterialType'
import { Memory } from '../Memory'
import { PresagesRules } from '../PresagesRules'
import { CustomMoveType } from '../rules/CustomMoveType'
import { RuleId } from '../rules/RuleId'
import { ABS_GIVE, ABS_RETURN, ANGER, BETRAYAL, DREAM, encodeMove, JALOUSIE, LAW, LUCK, moveCard, moveSeat, PLACE, SimState } from './Sim'

/** Phase of the simulator matching the current rule, undefined if the simulator does not handle it */
export function getSimPhase(rules: PresagesRules): number | undefined {
  const rule = rules.game.rule
  switch (rule?.id) {
    case RuleId.Place:
      return PLACE
    case RuleId.TheLaw:
      return LAW
    case RuleId.TheDream:
      return DREAM
    case RuleId.TheJalousie:
      return JALOUSIE
    case RuleId.TheAnger:
      return ANGER
    case RuleId.TheBetrayal:
      return BETRAYAL
    case RuleId.TheAbsolute:
      return rules.remind(Memory.EffectPlayer) === rule.player ? ABS_GIVE : ABS_RETURN
    case RuleId.TheLuck:
      return LUCK
  }
  return undefined
}

/**
 * Builds the simulator state from the rules state, knowing all the cards.
 * The bot replaces the cards it does not know before searching (see Determinization).
 */
export function toSimState(rules: PresagesRules): SimState {
  const players = rules.players
  const n = players.length
  const seatOf = (player: number) => players.indexOf(player)
  const arcanes = rules.material(MaterialType.Arcane)
  const hands = players.map((player) => arcanes.location(LocationType.Hand).player(player).getItems().map((item) => item.id as number))
  const table = players.map((player) => (arcanes.location(LocationType.Table).player(player).getItem()?.id as number | undefined) ?? 0)
  const phase = getSimPhase(rules)
  if (phase === undefined) throw new Error(`Rule ${rules.game.rule?.id} is not handled by the simulator`)
  const actor = seatOf(rules.game.rule!.player!)
  const blockedIndex = rules.remind<number | undefined>(Memory.BlockedCard)
  let blocked = 0
  let aux = -1
  if (phase === PLACE && blockedIndex !== undefined) blocked = arcanes.getItem(blockedIndex).id as number
  if (phase === ABS_RETURN) {
    aux = seatOf(rules.remind<number>(Memory.EffectPlayer))
    blocked = arcanes.getItem(blockedIndex!).id as number
  }
  if (phase === DREAM) aux = seatOf(rules.remind<number>(Memory.EffectPlayer))
  const lawMemory = rules.remind<number | undefined>(Memory.TheLaw)
  return {
    n,
    teams: players.map((player) => rules.remind<number>(Memory.Team, player)),
    hands,
    table,
    first: seatOf(rules.remind<number>(Memory.FirstPlayer)),
    law: lawMemory === undefined ? 0 : lawMemory > 0 ? 1 : -1,
    phase,
    actor,
    aux,
    blocked,
    winnerTeam: 0,
    roundWinner: -1
  }
}

/** The simulator move matching a legal move of the rules */
export function toSimMove(rules: PresagesRules, move: MaterialMove): number | undefined {
  const players = rules.players
  const seatOf = (player: number) => players.indexOf(player)
  const phase = getSimPhase(rules)
  if (phase === LAW) {
    if (!isCustomMoveType(CustomMoveType.TheLaw)(move)) return undefined
    return move.data > 0 ? 1 : 0
  }
  if (!isMoveItemType(MaterialType.Arcane)(move)) return undefined
  const item = rules.material(MaterialType.Arcane).getItem(move.itemIndex)
  const card = item.id as number
  switch (phase) {
    case JALOUSIE:
    case ANGER:
      // Jalousie moves my card to the location of the other card, Anger moves the other card back to its owner's hand
      return encodeMove(0, seatOf(phase === ANGER ? item.location.player! : move.location.player!))
    case LUCK:
      return card
    default:
      return encodeMove(card, seatOf(move.location.player!))
  }
}

/** The legal move of the rules matching a simulator move */
export function toMaterialMove(rules: PresagesRules, simMove: number, player: number): MaterialMove {
  const move = rules.getLegalMoves(player).find((move) => toSimMove(rules, move) === simMove)
  if (!move) throw new Error(`No legal move matches the simulator move ${moveCard(simMove)}@${moveSeat(simMove)}`)
  return move
}
