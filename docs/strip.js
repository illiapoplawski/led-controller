// DayBetter P065 BLE protocol, as documented (MIT) by
// github.com/grimsteel/daybetter-led-strip and github.com/jnstockley/daybetter-ble-client
const SERVICE = 0xe065, WRITE = 0xa065, NOTIFY = 0xf065;
const CMD = { hello: 0x00, auth: 0x01, power: 0x11, brightness: 0x13, color: 0x15 };
const CCHIP = [0x43, 0x43, 0x48, 0x49, 0x50];

export const REQUEST_OPTIONS = {
  filters: [{ services: [0xc065] }, { namePrefix: 'P065' }],
  optionalServices: [SERVICE],
};

function crc16(bytes) {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  return [crc & 0xff, crc >> 8];
}

export function packet(command, payload, direction = 0xa0) {
  const body = [direction, command, payload.length + 3, ...payload];
  return new Uint8Array([...body, ...crc16(body)]);
}

/** Returns {command, payload}, or null if the frame is malformed. */
export function parse(bytes) {
  if (bytes.length < 5 || bytes[0] !== 0xa1 || bytes.length !== bytes[2] + 2) return null;
  const crc = crc16(bytes.subarray(0, -2));
  if (crc[0] !== bytes.at(-2) || crc[1] !== bytes.at(-1)) return null;
  return { command: bytes[1], payload: [...bytes.subarray(3, -2)] };
}

export class Strip {
  #writeChar;
  #waiting = null;
  #queue = Promise.resolve();

  constructor(device, { timeout = 5000 } = {}) {
    this.device = device;
    this.timeout = timeout;
  }

  async connect() {
    try {
      const gatt = await this.device.gatt.connect();
      const service = await gatt.getPrimaryService(SERVICE);
      this.#writeChar = await service.getCharacteristic(WRITE);
      const notify = await service.getCharacteristic(NOTIFY);
      notify.addEventListener('characteristicvaluechanged', this.#onNotify);
      await notify.startNotifications();

      // P065 ignores commands until its challenge has been echoed back.
      const challenge = await this.#exchange(CMD.hello, CCHIP);
      if (challenge.length !== 7 || !CCHIP.every((b, i) => challenge[i] === b))
        throw new Error('Unexpected handshake challenge');
      const reply = await this.#exchange(CMD.auth, challenge);
      if (reply.at(-1) !== 1) throw new Error('Strip rejected the handshake');
    } catch (e) {
      this.disconnect();
      throw e;
    }
  }

  disconnect() { this.device.gatt.disconnect(); }

  power(on) { return this.#send(CMD.power, [on ? 1 : 0]); }
  brightness(percent) { return this.#send(CMD.brightness, [percent]); }
  color(rgb) { return this.#send(CMD.color, [...rgb, 0xff]); }

  // Web Bluetooth rejects overlapping writes, so run them one at a time.
  #send(command, payload) {
    const write = this.#queue.then(() =>
      this.#writeChar.writeValueWithResponse(packet(command, payload)));
    this.#queue = write.catch(() => {});
    return write;
  }

  async #exchange(command, payload) {
    let timer;
    const reply = new Promise((resolve, reject) => {
      this.#waiting = { command, resolve };
      timer = setTimeout(() => reject(new Error('Strip did not answer the handshake')), this.timeout);
    });
    try {
      const [answer] = await Promise.all([reply, this.#send(command, payload)]);
      return answer;
    } finally {
      clearTimeout(timer);
      this.#waiting = null;
    }
  }

  #onNotify = ({ target: { value: v } }) => {
    const msg = parse(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    if (msg && msg.command === this.#waiting?.command) this.#waiting.resolve(msg.payload);
  };
}
