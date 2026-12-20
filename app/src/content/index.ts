import xiangyangRaw from '@content/battles/xiangyang/battle.json'
import warsRaw from '@content/wars.json'
import creditsRaw from '@content/credits.json'
import { Battle } from '../schema/battle'
import { Catalog, Credits } from '../schema/catalog'

/** All playable battles. Add a new battle = add its JSON here and link it from wars.json. */
export const battles: Battle[] = [Battle.parse(xiangyangRaw)]
export const battleById = new Map(battles.map((b) => [b.id, b]))

const catalog = Catalog.parse(warsRaw)
export const areas = catalog.areas
export const wars = catalog.wars.sort((a, b) => a.startYear - b.startYear)
export const warById = new Map(wars.map((w) => [w.id, w]))
export const warOfBattle = (battleId: string) => wars.find((w) => w.campaigns.some((c) => c.battle === battleId))

export const credits = Credits.parse(creditsRaw)
