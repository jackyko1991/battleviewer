import xiangyangRaw from '@content/battles/xiangyang/battle.json'
import warsRaw from '@content/wars.json'
import creditsRaw from '@content/credits.json'
import songYuanStrategy from '@content/strategy/song-yuan.json'
import { Battle } from '../schema/battle'
import { Catalog, Credits } from '../schema/catalog'
import { Strategy } from '../schema/strategy'

/** All playable battles. Add a new battle = add its JSON here and link it from wars.json. */
export const battles: Battle[] = [Battle.parse(xiangyangRaw)]
export const battleById = new Map(battles.map((b) => [b.id, b]))

const catalog = Catalog.parse(warsRaw)
export const areas = catalog.areas
export const wars = catalog.wars.sort((a, b) => a.startYear - b.startYear)
export const warById = new Map(wars.map((w) => [w.id, w]))
export const warOfBattle = (battleId: string) => wars.find((w) => w.campaigns.some((c) => c.battle === battleId))

export const credits = Credits.parse(creditsRaw)

/** Strategic views (戰略) by war id. Wars without one get a summary page centred on their location. */
export const strategies: Strategy[] = [Strategy.parse(songYuanStrategy)]
export const strategyByWar = new Map(strategies.map((s) => [s.war, s]))
