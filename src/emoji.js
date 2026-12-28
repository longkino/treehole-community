// These shortcuts are a convenience. The keyboard can send any single RGI emoji.
export const emojiOptions = [
  { emoji: '👍', name: '赞' },
  { emoji: '😂', name: '笑哭' },
  { emoji: '🤗', name: '抱抱' },
  { emoji: '😢', name: '难过' },
  { emoji: '😮', name: '惊讶' },
  { emoji: '🎉', name: '庆祝' },
]

export const emojiName = (emoji) => emojiOptions.find((item) => item.emoji === emoji)?.name ?? emoji

function group(name, symbols) {
  return { name, emojis: symbols.split(' ') }
}
export const emojiGroups = [
  group(
    '笑脸',
    '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 🫠 😉 😊 😇 🥰 😍 🤩 😘 😗 ☺️ 😚 😙 🥲 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🫢 🫣 🤫 🤔 🫡 🤐 🤨 😐 😑 😶 🫥 😏 😒 🙄 😬 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🤧 🥵 🥶 🥴 😵 🤯 🤠 🥳 🥸 😎 🤓 🧐',
  ),
  group(
    '心情',
    '😕 🫤 😟 🙁 ☹️ 😮 😯 😲 😳 🥺 🥹 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 💩 🤡 👻 👽 🤖 🙈 🙉 🙊 😺 😸 😹 😻 😼 😽 🙀 😿 😾',
  ),
  group(
    '手势',
    '👋 🤚 🖐️ ✋ 🖖 🫱 🫲 🫳 🫴 👌 🤌 🤏 ✌️ 🤞 🫰 🤟 🤘 🤙 👈 👉 👆 🖕 👇 ☝️ 🫵 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 🫶 👐 🤲 🤝 🙏 ✍️ 💅 🤳 💪 👀 🧠 🫂 🙋 🙇 🤦 🤷 🙅 🙆 💁 🧑‍💻 👩‍🚀',
  ),
  group(
    '爱心',
    '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 🩷 🩵 🩶 💔 ❤️‍🔥 ❤️‍🩹 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 💌 💋 💐 🌹 🥀 💍 🎁 🎀 🎈 🎉 🎊 ✨ 💫 💥 💯 🔥 💦 💨 💬 💭 💤',
  ),
  group(
    '动物',
    '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐻‍❄️ 🐨 🐯 🦁 🐮 🐷 🐽 🐸 🐵 🐒 🦍 🐔 🐧 🐦 🐤 🦆 🦉 🦅 🐺 🐗 🐴 🦄 🐝 🐛 🦋 🐌 🐞 🐢 🐍 🦖 🐙 🦑 🦐 🦞 🦀 🐡 🐠 🐟 🐬 🐳 🦈 🐊 🐘 🦒 🦘 🦥 🦦 🦔 🐿️ 🐾 🐉',
  ),
  group(
    '自然',
    '🌱 🌿 ☘️ 🍀 🍃 🍂 🍁 🍄 🌾 🌵 🌴 🌲 🌳 🪴 🌸 🌼 🌻 🌺 🌷 🪷 🌰 🪻 🌍 🌙 🌛 🌚 🌝 🌞 ⭐ 🌟 🌠 🌌 ☀️ 🌤️ ⛅ ☁️ 🌧️ ⛈️ ⚡ ❄️ ☃️ 🌬️ 🌈 ☔ 💧 🌊 🌋 ⛰️ 🏝️',
  ),
  group(
    '美食',
    '🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍒 🍑 🥭 🍍 🥝 🥥 🥑 🍆 🌽 🌶️ 🥒 🍅 🥕 🍠 🥚 🍳 🍞 🥐 🍗 🍖 🍔 🍟 🍕 🌭 🌮 🍜 🍝 🍣 🍤 🍙 🍚 🍱 🥟 🍢 🍡 🍧 🍨 🍦 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 ☕ 🍵 🧋 🥤 🍺 🍻 🥂 🍷',
  ),
  group(
    '玩乐',
    '⚽ 🏀 🏈 ⚾ 🎾 🏐 🎱 🏓 🏸 🥊 🛹 🎿 🏊 🚴 🏆 🥇 🏅 🎯 🎳 🎮 🕹️ 🎲 🧩 🧸 🪄 🃏 🀄 🎭 🎨 🎤 🎧 🎼 🎵 🎶 🎸 🥁 🎹 🎬 📷 🎡 🎢 🚲 🛵 🚗 🚄 ✈️ 🚀 🛸 ⛵ 🏕️ 🗺️',
  ),
  group(
    '符号',
    '✅ ❌ ⭕ ❓ ❗ ⁉️ ‼️ ⚠️ ⛔ 🚫 💢 💮 💡 📌 📍 ✏️ 📝 📚 📰 🕯️ 🪙 💰 💸 💎 🔑 🔒 🔓 📣 🔔 🔕 🎓 👑 🕶️ ⏰ ⏳ 📱 💻 🔋 🛠️ 🧲 🧯 🪧 🧻 🗑️ ☑️ ✔️ ➕ ➖ ➡️ ⬆️ ⬇️ ⬅️ 🆗 🆙 🆒 🆘 🏁',
  ),
]

// Use Unicode's set of complete, recommended emoji sequences. Older browsers
// without string properties do a coarse check and defer to the Worker.
const rgi = (() => {
  try {
    return new RegExp('^\\p{RGI_Emoji}$', 'v')
  } catch {
    return null
  }
})()
export function parseEmoji(value) {
  if (typeof value !== 'string' || !value || value.length > 64 || /[\s\u0000-\u001f]/u.test(value)) return null
  if (/^\p{Emoji_Modifier}\uFE0F?$/u.test(value) || /\uFE0F\uFE0F/u.test(value)) return null
  if (!rgi) {
    const one =
      /^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)$/u
    return one.test(value) ? value : null
  }
  if (rgi.test(value)) return value
  // Accept the text-presentation forms some keyboards emit, without
  // creating a second counter for the very same symbol.
  const qualified = /^[0-9#*]\u20e3$/u.test(value)
    ? value[0] + '\ufe0f\u20e3'
    : /^.\ufe0f$/u.test(value)
      ? value.slice(0, -1)
      : value + '\ufe0f'
  return rgi.test(qualified) ? qualified : null
}
