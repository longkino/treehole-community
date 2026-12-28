import assert from 'node:assert/strict'
import { creationCode } from './invite-fixtures.mjs'

// A second community must have its own founder. Keep that registration's
// session separate so only the invitation is passed to the browser under test.
export async function createInvitation(browser, origin, inviteCode, communityName) {
  const founder = await browser.newContext()
  try {
    const registration = await founder.request.post(origin + '/api/register', {
      headers: { origin },
      data: {
        username: 'founder-' + creationCode().slice(0, 16),
        password: creationCode(),
        avatar: 1,
        inviteCode,
        communityName,
      },
    })
    assert.equal(registration.status(), 200)
    const [community] = (await registration.json()).communities
    assert.ok(community.isOwner)
    const invitation = await founder.request.get(origin + '/api/communities/' + community.id + '/invite')
    assert.equal(invitation.status(), 200)
    return (await invitation.json()).code
  } finally {
    await founder.close()
  }
}
