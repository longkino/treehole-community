import { useState } from 'react'
import { useRetrySeconds } from './controls'
import { message, rateLimited, requestLimit } from './model'
import { failedPoll } from './polling'

// Scope only the deadline to this login and POST destination. Never retain
// the body, retry automatically, or slow down GETs that share the same URL.
export function useSubmitLimit(path: string) {
  const limit = requestLimit('POST ' + path)
  const fallback = '操作太快了，请稍后重试'
  const [wait, setWait] = useState(() => ({ until: limit.current, reason: fallback }))
  const seconds = useRetrySeconds(wait.until)
  function blocked() {
    // A previous editor can receive its response after this one opens.
    const until = limit.current
    if (!until) return false
    if (until !== wait.until) setWait({ until, reason: fallback })
    return true
  }
  function failure(error: unknown) {
    if (!rateLimited(error)) return message(error)
    limit.current = Date.now() + failedPoll(error).retryAfter
    setWait({ until: limit.current, reason: message(error) })
    return ''
  }
  return { seconds, hint: seconds ? wait.reason : '', blocked, failure }
}
