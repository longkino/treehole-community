// Only change the backing buffer during the instructions. The CSS viewport,
// touch coordinates and board texture stay at their original sizes.
export class RoundResolution {
  previous = 0
  costs = []
  sampled = false

  sample(seconds, now, visible) {
    if (this.sampled || seconds > -0.35) return false
    if (!visible || seconds < -2.55 || !this.previous || now - this.previous > 240) {
      this.costs.length = 0
      this.previous = visible ? now : 0
      return false
    }
    this.costs.push(now - this.previous)
    this.previous = now
    if (this.costs.length < 12) return false
    if (this.costs.length > 12) this.costs.shift()
    // Ignore one-off hitches, including the first font paint. Don't trade
    // sharpness for speed on a device already rendering at 30+ fps.
    this.sampled = this.costs.filter((ms) => ms >= 39).length >= 7
    return this.sampled
  }
}
