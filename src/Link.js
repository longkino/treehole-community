import { Role } from '@ariakit/react-core/role/role'
import { createElement } from 'react'

// Also used at build time by the static missing-page view.
/** @param {import('react').ComponentPropsWithRef<'a'>} props */
export function Link(props) {
  return createElement(Role.a, { ...props, 'data-ui': 'link' })
}
