const ink = '#302927'
const milk = '#fffaeb'

function Eyes({ x = 34, y = 53, spread = 28 }: { x?: number; y?: number; spread?: number }) {
  return (
    <g fill={ink} stroke="none">
      <ellipse cx={x} cy={y} rx="3.6" ry="4.4" />
      <ellipse cx={x + spread} cy={y} rx="3.6" ry="4.4" />
    </g>
  )
}

function Blush({ y = 62, x = 26, color = '#ff9c86' }: { y?: number; x?: number; color?: string }) {
  return (
    <g fill={color} stroke="none">
      <ellipse cx={x} cy={y} rx="6" ry="3.6" />
      <ellipse cx={96 - x} cy={y} rx="6" ry="3.6" />
    </g>
  )
}

function Shoulders({ color }: { color: string }) {
  return <path fill={color} d="M17 101Q23 65 48 65Q74 65 80 101" />
}

const blackCat = (
  <>
    <Shoulders color="#363335" />
    <path fill="#fd6949" d="M28 69V82Q48 91 69 82V69Z" />
    <circle fill="#ffda5a" cx="49" cy="88" r="6.5" />
    <path
      fill="#353237"
      d="M15 44C13 30 13 13 17 12Q21 10 36 25Q48 22 60 25Q77 10 81 13Q84 16 81 45C95 69 74 79 49 79C24 79 1 71 15 44Z"
    />
    <path fill="#ffaf92" stroke="none" d="M21 34L20 21L30 29ZM67 29L77 21L76 34Z" />
    <g fill="#fff4ca" stroke="none">
      <ellipse cx="34" cy="51" rx="8.5" ry="10" />
      <ellipse cx="63" cy="51" rx="8.5" ry="10" />
    </g>
    <g stroke="none" fill={ink}>
      <ellipse cx="36" cy="50" rx="4.5" ry="6.4" />
      <ellipse cx="65" cy="50" rx="4.5" ry="6.4" />
    </g>
    <path fill="#ffa18a" stroke="none" d="M45 59Q49 57 53 59Q49 66 45 59" />
    <path fill="none" stroke="#fff3d3" strokeWidth="2.6" d="M44 65Q47 67 49 63Q51 67 55 65" />
    <path d="M18 59L6 57M18 65L8 68M78 59L90 57M78 65L88 68" />
  </>
)

const shiba = (
  <>
    <Shoulders color="#ec8b37" />
    <path fill="#e3553e" d="M25 71L37 95L71 79L68 71Z" />
    <path
      fill="#fbad57"
      d="M16 40Q14 16 22 12Q28 10 37 24Q49 20 61 24Q73 9 78 14Q84 20 81 42C96 66 79 80 47 80C17 80 0 67 16 40Z"
    />
    <path fill="#d77741" stroke="none" d="M22 34Q21 27 24 20L31 28ZM68 28L75 21L76 35Z" />
    <path
      fill={milk}
      stroke="none"
      d="M12.1 54C19 50 23 63 34 59C40 56 39 53 48 53C58 53 58 59 66 60C72 62 80 51 84.1 55Q86 78 47 78C27 78 10 72 12.1 54Z"
    />
    <path stroke={milk} strokeWidth="5" d="M31 39L35 38M62 38L66 39" />
    <Eyes y={49} />
    <Blush y={62} color="#ffa07b" />
    <path fill={ink} d="M44 57Q49 55 53 57Q49 63 44 57" />
    <path fill="#f78375" strokeWidth="2.7" d="M41 64L49 61L56 64Q49 78 41 64Z" />
    <path fill="none" strokeWidth="3" d="M38 62Q43 67 49 60Q54 67 59 62" />
  </>
)

const pup = (
  <>
    <Shoulders color={milk} />
    <path fill="#609ccc" d="M26 71L48 94L72 72Z" />
    <path
      fill={milk}
      d="M19 45Q18 26 34 22C33 15 40 12 47 16C56 10 65 15 63 23Q80 30 77 48C93 71 69 79 49 79C23 79 6 70 19 45Z"
    />
    <path
      fill="#fff6db"
      d="M24 29C13 29 3 48 8 58Q13 67 21 61C25 58 30 34 24 29ZM73 29C83 29 94 50 88 59Q83 66 76 61C71 57 66 33 73 29Z"
    />
    <Eyes y={49} />
    <Blush x={29} y={60} color="#ffb294" />
    <path fill="#f8807a" strokeWidth="2.7" d="M43 61C41 73 56 73 54 61Z" />
    <path fill="none" strokeWidth="3" d="M39 60Q43 65 48 59Q53 65 58 60" />
    <ellipse fill={ink} stroke="none" cx="48" cy="55" rx="6" ry="4.6" />
  </>
)

const rabbit = (
  <>
    <Shoulders color="#fffaf0" />
    <path
      fill="#fffaf0"
      d="M28 37C21 19 23 6 31 6C39 6 42 23 43 33Q47 32 53 33C55 16 61 5 68 8C76 11 73 29 67 37C77 42 85 60 78 71C70 85 26 85 17 71C11 61 17 43 28 37Z"
    />
    <path stroke="#ffa7a0" strokeWidth="6" d="M31 16L35 32M66 17L61 33" />
    <Eyes x={33} y={57} spread={30} />
    <Blush x={26} y={67} color="#ffab9c" />
    <path fill="none" strokeWidth="3" d="M45 62L51 68M51 62L45 68" />
    <g transform="translate(67 38) rotate(20)" fill="#f1605e" strokeWidth="2.7">
      <path d="M0 0Q-15 -14 -12 1Q-15 13 0 4Q15 13 12 0Q15 -14 0 0Z" />
      <circle r="4" cy="1.5" />
    </g>
  </>
)

const frog = (
  <>
    <Shoulders color="#ffcd54" />
    <path fill="#ffdc69" d="M22 71Q15 88 43 89L48 78L53 89Q81 87 74 71Z" />
    <path fill="#94ce71" d="M14 45C6 20 31 10 43 28H53C69 9 90 24 82 46C98 69 77 80 48 80C17 80 -2 66 14 45Z" />
    <g fill={milk} stroke="none">
      <circle cx="28" cy="37" r="11" />
      <circle cx="68" cy="37" r="11" />
      <path d="M19 71C25 58 72 58 78 71Q52 85 19 71" />
    </g>
    <Eyes x={29} y={38} spread={38} />
    <Blush x={21} y={56} />
    <path fill="none" d="M32 54Q47 65 64 54" />
  </>
)

const panda = (
  <>
    <Shoulders color="#383338" />
    <circle cx="21" cy="30" r="14" fill="#383338" />
    <circle cx="75" cy="30" r="14" fill="#383338" />
    <path fill="#8ac58e" d="M26 70Q43 101 71 77L67 71Z" />
    <path fill={milk} d="M11 55C15 32 29 22 48 22C69 22 83 34 85 56C87 74 67 80 47 80C25 80 8 72 11 55Z" />
    <g fill="#383338" stroke="none">
      <ellipse cx="30" cy="51" rx="9.5" ry="12" transform="rotate(33 30 51)" />
      <ellipse cx="66" cy="51" rx="9.5" ry="12" transform="rotate(-33 66 51)" />
      <circle cx="33" cy="49" r="3" fill={milk} />
      <circle cx="63" cy="49" r="3" fill={milk} />
    </g>
    <Blush y={64} />
    <path fill={ink} d="M45 57Q48 55 51 57Q48 61 45 57Z" />
    <path fill="none" strokeWidth="3" d="M43 63Q49 69 54 63" />
    <path fill="#92cf69" strokeWidth="2.7" d="M48 22Q44 9 58 8Q59 20 48 22ZM47 21Q37 22 35 12Q47 11 47 21Z" />
  </>
)

const duck = (
  <>
    <Shoulders color="#ffdb56" />
    <path
      fill="#ffdb56"
      d="M16 55C10 37 27 25 39 24Q30 11 41 13Q46 14 48 19Q56 10 61 17Q63 21 57 25C77 28 82 43 80 54Q94 82 47 82Q2 82 16 55Z"
    />
    <Eyes x={31} y={49} spread={34} />
    <Blush x={23} y={58} />
    <path fill="#fa8a40" d="M33 62C36 57 39 59 42 55Q48 50 55 55C59 59 66 58 64 65Q61 71 48 71Q30 71 33 62Z" />
    <path fill="none" strokeWidth="2.4" d="M39 63Q46 66 56 63" />
  </>
)

const bear = (
  <>
    <Shoulders color="#b87b56" />
    <circle cx="23" cy="29" r="14" fill="#ba7c58" />
    <circle cx="73" cy="29" r="14" fill="#ba7c58" />
    <circle cx="23" cy="30" r="7" fill="#ffcd96" stroke="none" />
    <circle cx="73" cy="30" r="7" fill="#ffcd96" stroke="none" />
    <path fill="#ba7c58" d="M11 57C14 34 28 22 48 22C68 22 84 35 85 57C86 75 63 81 47 81C28 81 9 74 11 57Z" />
    <path fill="none" d="M23 49Q28 54 33 49M63 49Q68 54 73 49" />
    <Blush x={24} y={59} color="#f89e76" />
    <ellipse cx="48" cy="59" rx="14" ry="13" fill="#ffdcaf" stroke="none" />
    <ellipse cx="48" cy="55" rx="6" ry="4" fill={ink} stroke="none" />
    <path fill="none" strokeWidth="3" d="M48 57V61M43 63Q47 65 48 61Q49 65 53 63" />
    <path fill="#d4edff" strokeWidth="2.5" d="M55 67Q66 65 63 75C60 80 54 77 55 67Z" />
  </>
)

const tabby = (
  <>
    <Shoulders color="#fff6df" />
    <path
      fill="#f5a94e"
      d="M15 40L17 18Q18 11 25 15L38 24Q49 22 59 24L72 15Q79 11 80 18L82 42C96 71 73 80 48 80C21 80 -1 68 15 40Z"
    />
    <path fill="#ffdfbc" stroke="none" d="M22 32L23 21L32 27ZM65 27L74 21L75 33Z" />
    <path stroke="#c06628" d="M39 28L40 34M48 26V35M57 28L56 34" />
    <ellipse cx="48" cy="65" rx="25" ry="13" stroke="none" fill="#fff6df" />
    <path fill="none" d="M24 52Q30 42 36 52M60 52Q66 42 72 52M6 54L19 56M7 65L19 63M90 54L77 56M89 65L77 63" />
    <path fill="#ff877a" strokeWidth="2.8" d="M39 61Q48 61 48 57Q50 61 57 61Q48 81 39 61Z" />
    <path fill={ink} d="M45 56Q48 54 51 56L48 58Z" />
  </>
)

const seal = (
  <>
    <path fill="#f4fbff" d="M8 92C10 47 20 26 47 26C76 26 86 53 88 92V100H8Z" />
    <path fill="#649cd8" d="M26 29C18 26 20 17 28 15Q28 9 34 9Q38 9 39 12Q59 11 56 22L55 27L28 34Z" />
    <path d="M26 29L55 22" />
    <Eyes x={31} y={53} spread={34} />
    <Blush />
    <ellipse cx="48" cy="57" rx="5" ry="3.7" fill={ink} stroke="none" />
    <path
      fill="none"
      strokeWidth="3"
      d="M48 58V61M40 63Q47 68 48 61Q50 68 56 63M33 66L16 69M34 71L21 78M63 66L80 69M62 71L75 78"
    />
  </>
)

const fox = (
  <>
    <Shoulders color="#ec7238" />
    <path
      fill="#fb8751"
      d="M14 44Q10 25 17 10Q29 10 39 26H57Q68 10 80 10Q87 25 82 44L89 54L83 56L88 62L49 83L9 62L14 56L8 54Z"
    />
    <path fill="#613c35" stroke="none" d="M20 38Q17 31 20 20Q26 22 31 30ZM66 30Q70 23 77 20Q80 31 77 38Z" />
    <path
      fill={milk}
      stroke="none"
      d="M13 52C28 51 35 63 48 63C65 63 69 50 85 52L79 55L85 61L49 81L12 61L18 55Z"
    />
    <path fill="none" d="M23 46Q30 56 37 50M59 50Q66 56 73 46" />
    <ellipse fill={ink} cx="48" cy="61" rx="5" ry="3.5" />
    <path fill="none" strokeWidth="2.8" d="M48 62V66M41 68Q47 71 48 66Q49 71 55 68" />
  </>
)

const penguin = (
  <>
    <path fill="#41506c" d="M12 100C9 49 11 22 43 19Q40 7 51 13Q64 7 57 20C85 24 88 53 84 100Z" />
    <path
      fill={milk}
      stroke="none"
      d="M24 94C31 73 17 78 19 53C20 31 39 26 48 41C61 24 77 35 78 54C79 73 67 77 72 94Q48 105 24 94Z"
    />
    <path fill="#fc685b" d="M16 73C39 81 62 80 81 73L83 82C66 91 27 90 14 82Z" />
    <path fill="#e7584a" d="M60 78L69 77L77 99L63 99Z" />
    <Eyes />
    <path fill="#ffc33f" d="M39 61Q48 51 57 61Q49 74 39 61Z" />
    <Blush x={28} y={64} />
  </>
)

// IDs are persisted with the account. Append new artwork without reordering existing IDs.
const portraits = [
  ['黑猫', '#ffda76', blackCat],
  ['柴犬', '#ffdfbd', shiba],
  ['白狗', '#bce2fc', pup],
  ['兔子', '#ffd2df', rabbit],
  ['青蛙', '#d6efbd', frog],
  ['熊猫', '#dad4fa', panda],
  ['小鸭', '#bcebe1', duck],
  ['棕熊', '#ffde99', bear],
  ['橘猫', '#fcd0c4', tabby],
  ['海豹', '#bfe7f4', seal],
  ['狐狸', '#ffe6af', fox],
  ['企鹅', '#c9dbff', penguin],
] as const

export const avatarNames = portraits.map(([name]) => name)

export function AvatarArt({ index, size = 40 }: { index: number; size?: number }) {
  const [, background, face] = portraits[index] ?? portraits[0]
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 96 96"
      style={{ display: 'block', borderRadius: '50%', flexShrink: 0, overflow: 'hidden' }}
    >
      <rect width="96" height="96" fill={background} />
      <g stroke={ink} strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
        {face}
      </g>
    </svg>
  )
}
