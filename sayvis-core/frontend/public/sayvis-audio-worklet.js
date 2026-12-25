/* Capture mono samples without sending audio to an output device. */
class SayvisCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Float32Array(2048)
    this.used = 0
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0]
    if (!input) return true
    let position = 0
    while (position < input.length) {
      const count = Math.min(input.length - position, this.buffer.length - this.used)
      this.buffer.set(input.subarray(position, position + count), this.used)
      this.used += count
      position += count
      if (this.used === this.buffer.length) {
        this.port.postMessage(this.buffer, [this.buffer.buffer])
        this.buffer = new Float32Array(2048)
        this.used = 0
      }
    }
    return true
  }
}
registerProcessor('sayvis-capture', SayvisCaptureProcessor)
