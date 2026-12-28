// Only disclose that another code is needed. No information about a community is returned.
export const INVALID_CODE = '邀请码无效或已过期，请向社区成员索取新码'
export const CREATION_DISABLED = '已有账号不能创建新社区，请使用邀请码加入社区'
// Format only. Membership, expiry and redemption are checked by the store.
export const validCodeShape = (value) => typeof value === 'string' && /^[\w-]{43}$/.test(value)
