import { MaterialMove } from '@gamepark/rules-api'
import { uniqBy } from 'es-toolkit'
import { ArcaneCard } from '../../../material/ArcaneCard'
import { Memory } from '../../../Memory'
import { PlayerId } from '../../../PlayerId'
import { RuleId } from '../../RuleId'
import { ArcaneEffect } from '../ArcaneEffect'

export class TheLawDescription extends ArcaneEffect {
  onPlaceTo(_cardId: ArcaneCard, target: PlayerId): MaterialMove[] {
    // Count the players who have played, not the cards: with The Betrayal, the card taken back is still on the table at this point
    if (uniqBy(this.table, (item) => item.location.player).length === this.game.players.length) return []
    if (this.getActivePlayer() === target) return [this.startRule(RuleId.TheLaw)]
    return [this.startPlayerTurn(RuleId.TheLaw, target)]
  }

  canBePlayed(card: ArcaneCard) {
    if (this.theLaw < 0) return card < 15
    return card > 15
  }

  get theLaw() {
    return this.remind<number>(Memory.TheLaw)
  }
}
