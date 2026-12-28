import { games } from '../src/games/catalog.js'
const active = games.map(({ id }) => id)
const empty = Object.fromEntries(active.map((id) => [id, 0]))
// The compound key lets the lobby skip retired scores without deleting history.
const lookup = `SELECT game, best FROM arcade_scores
  WHERE community_id = ? AND alias = ? AND game IN (${active.map(() => '?').join(',')})`
// Only the authoritative game server can submit a result.
export async function recordBest(db, communityId, alias, game, score) {
  if (!Object.hasOwn(empty, game)) throw new RangeError('未知游戏')
  if (!Number.isSafeInteger(score) || score < 0) throw new RangeError('无效分数')
  await db
    .prepare(
      `
    INSERT INTO arcade_scores (community_id, alias, game, best) VALUES (?, ?, ?, ?)
    ON CONFLICT(community_id, alias, game) DO UPDATE SET best = excluded.best
      WHERE excluded.best > arcade_scores.best
  `,
    )
    .bind(communityId, alias, game, score)
    .run()
}

export async function getScores(db, communityId, alias) {
  const scores = { ...empty }
  const { results } = await db
    .prepare(lookup)
    .bind(communityId, alias, ...active)
    .all()
  for (const { game, best } of results) scores[game] = best
  return scores
}
