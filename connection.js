import { addPerson, closeRoom, createRoom, dispatch } from './room.js';

const root = 'youngbin-oh/tile-garden/v3';
const uuid = /^[0-9a-f-]{36}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
let script;

function mqttLibrary() {
  if (!script) script = new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    const fail = () => {
      clearTimeout(timeout);
      tag.remove();
      script = null;
      reject(new Error('온라인 연결 모듈을 불러오지 못했습니다.'));
    };
    const timeout = setTimeout(fail, 7000);
    tag.src = 'https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js';
    tag.onload = () => { clearTimeout(timeout); resolve(window.mqtt); };
    tag.onerror = fail;
    document.head.append(tag);
  });
  return script;
}

async function connect(willTopic) {
  const mqtt = await mqttLibrary();
  return new Promise((resolve, reject) => {
    const client = mqtt.connect('wss://public.cloud.shiftr.io', {
      username: 'public', password: 'public', clientId: 'tg-' + crypto.randomUUID(),
      clean: true, keepalive: 15, reconnectPeriod: 0, connectTimeout: 6000,
      will: willTopic && { topic: willTopic, payload: '', qos: 1, retain: true }
    });
    const failure = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      client.end(true);
      reject(new Error('온라인 서버에 연결할 수 없습니다.'));
    };
    let settled = false;
    const timeout = setTimeout(failure, 7000);
    client.on('error', failure);
    client.once('close', failure);
    client.once('connect', () => {
      settled = true;
      clearTimeout(timeout);
      resolve(client);
    });
  });
}

const publish = (client, topic, data, retain = false) =>
  client.publishAsync(topic, JSON.stringify(data), { qos: 1, retain });

async function keys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
  return { privateKey: pair.privateKey, publicKey: await crypto.subtle.exportKey('jwk', pair.publicKey) };
}

async function sharedKey(privateKey, publicJwk) {
  const publicKey = await crypto.subtle.importKey('jwk', publicJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  return crypto.subtle.deriveKey({ name: 'ECDH', public: publicKey }, privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(value)));
  return { iv: Array.from(iv), bytes: Array.from(new Uint8Array(bytes)) };
}

async function open(key, envelope) {
  const bytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: Uint8Array.from(envelope.iv) }, key, Uint8Array.from(envelope.bytes)
  );
  return JSON.parse(decoder.decode(bytes));
}

function listen(client, prefix, handle) {
  client.on('message', (topic, payload) => {
    if (!topic.startsWith(prefix) || !payload.length || payload.length > 100_000) return;
    Promise.resolve().then(() => handle(topic.slice(prefix.length), JSON.parse(payload.toString()))).catch(() => {});
  });
}

const codeFor = () => {
  const values = crypto.getRandomValues(new Uint16Array(4));
  return Array.from(values, n => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n % 32]).join('');
};

function local(name, code = '') {
  const room = createRoom(code);
  const person = addPerson(room, name);
  return { room, close: () => closeRoom(room), request: (action, body) => structuredClone(dispatch(room, person, action, body)) };
}

export function soloSession(name) {
  return { ...local(name), code: '', online: false };
}

export async function hostSession(name) {
  const code = codeFor();
  const id = crypto.randomUUID();
  const lobby = root + '/' + code;
  const base = lobby + '/room/' + id;
  const manifest = lobby + '/hosts/' + id;
  const pair = await keys();
  const client = await connect(manifest);
  const session = local(name, code);
  const guests = new Map();

  listen(client, base + '/request/', async (guestId, data) => {
    if (!uuid.test(guestId)) return;
    if (data.publicKey && !guests.has(guestId) && guests.size < 64) {
      const guestKey = sharedKey(pair.privateKey, data.publicKey);
      guests.set(guestId, { guestKey, sequence: 0 });
      guestKey.catch(() => guests.delete(guestId));
    }
    const guest = guests.get(guestId);
    if (!guest) return;
    const key = await guest.guestKey;
    const request = await open(key, data.payload);
    if (!Number.isSafeInteger(request.sequence) || request.sequence <= guest.sequence) return;
    guest.sequence = request.sequence;
    let answer;
    try {
      if (request.action === 'join' && !guest.person) guest.person = addPerson(session.room, request.body?.name);
      if (!guest.person) throw new Error('방에 다시 입장해 주세요.');
      answer = { value: request.action === 'join' ? true : dispatch(session.room, guest.person, request.action, request.body) };
    } catch (error) {
      answer = { error: error.message };
    }
    await publish(client, base + '/response/' + guestId, await seal(key, { ...answer, sequence: request.sequence }));
  });

  try {
    await client.subscribeAsync(base + '/request/+', { qos: 1 });
    await publish(client, manifest, { publicKey: pair.publicKey }, true);
  } catch (error) {
    client.end(true);
    throw error;
  }
  return {
    code, online: true,
    request(action, body) {
      if (!client.connected) throw new Error('온라인 연결이 끊겼습니다. 방을 다시 열어 주세요.');
      return session.request(action, body);
    },
    close() {
      session.close();
      if (!client.connected) return;
      client.publish(manifest, '', { qos: 1, retain: true }, () => client.end());
    }
  };
}

export async function joinSession(code, name) {
  if (!/^[A-Z0-9]{4}$/.test(code)) throw new Error('초대 코드는 영문과 숫자 4자리입니다.');
  const lobby = root + '/' + code;
  const client = await connect();
  const id = crypto.randomUUID();
  try {
    const host = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('방을 찾을 수 없습니다. 방장 화면이 열려 있는지 확인해 주세요.')), 3500);
      listen(client, lobby + '/hosts/', (hostId, data) => {
        if (!uuid.test(hostId) || !data.publicKey) return;
        clearTimeout(timer);
        resolve({ id: hostId, publicKey: data.publicKey });
      });
      client.subscribeAsync(lobby + '/hosts/+', { qos: 1 }).catch(error => { clearTimeout(timer); reject(error); });
    });
    const pair = await keys();
    const key = await sharedKey(pair.privateKey, host.publicKey);
    const base = lobby + '/room/' + host.id;
    const response = base + '/response/';
    const pending = new Map();
    let sequence = 0;
    listen(client, response, async (guestId, data) => {
      if (guestId !== id) return;
      const result = await open(key, data);
      const finish = pending.get(result.sequence);
      if (finish) finish(result);
    });
    await client.subscribeAsync(response + id, { qos: 1 });
    const request = async (action, body) => {
      if (!client.connected) throw new Error('온라인 연결이 끊겼습니다. 다시 입장해 주세요.');
      const number = ++sequence;
      const payload = await seal(key, { sequence: number, action, body });
      return new Promise((resolve, reject) => {
        const finish = (result) => {
          clearTimeout(timer);
          pending.delete(number);
          if (result.error) reject(new Error(result.error));
          else resolve(result.value);
        };
        const timer = setTimeout(() => finish({ error: '방장이 응답하지 않습니다. 방장 화면이 열려 있는지 확인해 주세요.' }), 6000);
        pending.set(number, finish);
        publish(client, base + '/request/' + id, {
          payload, ...(action === 'join' ? { publicKey: pair.publicKey } : {})
        }).catch(() => finish({ error: '온라인 요청을 보내지 못했습니다.' }));
      });
    };
    await request('join', { name });
    return { code, online: true, request, close: () => client.end() };
  } catch (error) {
    client.end(true);
    throw error;
  }
}
