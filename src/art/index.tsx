export { AvatarArt, avatarNames } from './avatars'

export function GameArt({ id, size = 44 }: { id: 'party'; size?: number }) {
  return (
    <img
      aria-hidden="true"
      alt=""
      src={'/games/' + id + '.webp'}
      width={size}
      height={size}
      style={{
        display: 'block',
        objectFit: 'cover',
        objectPosition: '80% 50%',
        borderRadius: '25%',
        flexShrink: 0,
      }}
    />
  )
}
