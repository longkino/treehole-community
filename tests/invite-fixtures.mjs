import { createHash, randomBytes } from 'node:crypto'

export const creationCode = () => randomBytes(32).toString('base64url')

export function inviteSpec(code, expiresAt = Date.now() + 60_000) {
  const hash = createHash('sha256').update(code).digest('base64url')
  return hash + ':' + expiresAt
}

// A second community must start with its own account and single-use grant.
export async function registerFounder(env, founder, communityName) {
  const inviteCode = creationCode()
  env.CREATION_INVITES += ',' + inviteSpec(inviteCode)
  const profile = await founder('/register', {
    username: 'founder-' + randomBytes(6).toString('hex'),
    password: creationCode(),
    avatar: 3,
    inviteCode,
    communityName,
  })
  return profile.communities[0]
}

export async function joinOtherCommunity(env, founder, member, name) {
  const { id } = await registerFounder(env, founder, name)
  const { code } = await founder('/communities/' + id + '/invite')
  return (await member('/communities/join', { code })).community
}
